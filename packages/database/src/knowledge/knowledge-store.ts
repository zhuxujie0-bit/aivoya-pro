import { createHash, randomUUID } from 'node:crypto'

import { isSafeArchiveEntryPath } from '@aivoya/contracts'

import type { Prisma } from '../generated/prisma/client.js'
import { AuditService } from '../audit/audit.service.js'
import { EventStore } from '../events/event-store.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'

export type KnowledgeDimension =
  | 'FACTS'
  | 'ADVANTAGES'
  | 'BENEFITS'
  | 'ROLES'
  | 'SCENARIOS'
  | 'LIMITS'
  | 'CREDIBILITY'

export type DirectKnowledgeEvidenceLocator =
  | { type: 'PAGE'; pageNumber: number }
  | { type: 'PARAGRAPH'; paragraphNumber: number }
  | { type: 'TABLE'; tableNumber: number }
  | { type: 'TEXT_RANGE'; startOffset: number; endOffset: number }
  | { type: 'TIME_RANGE'; startMs: number; endMs: number }
  | { type: 'SHEET_CELL'; sheetName: string; cellRange: string }
  | { type: 'SLIDE'; slideNumber: number }
  | { type: 'WHOLE_FILE' }

export type KnowledgeEvidenceLocator =
  | DirectKnowledgeEvidenceLocator
  | { type: 'ARCHIVE_ENTRY'; path: string; locator: DirectKnowledgeEvidenceLocator }

export type ExtractionEvidenceInput = Readonly<{
  locator: KnowledgeEvidenceLocator
  excerpt: string
  confidence: number
}>

export type ExtractionKnowledgeInput = Readonly<{
  /**
   * Targets an existing logical entry. The current schema has no semantic extraction key,
   * so omitting this value necessarily creates a new logical entry instead of guessing a match.
   */
  entryId?: string
  dimension: KnowledgeDimension
  title: string
  body: string
  confidence: number
  evidence: readonly ExtractionEvidenceInput[]
}>

export type CommitExtractionInput = Readonly<{
  parseJobId: string
  productId: string
  productFileId: string
  sourceAgentRunId?: string
  entries: readonly ExtractionKnowledgeInput[]
}>

export type ReadExtractionEvidenceInput = Readonly<{
  parseJobId: string
  productId: string
  productFileId: string
}>

export type ReadExtractionEvidenceResult = Readonly<{
  tenantId: string
  productId: string
  productFileId: string
  parseJobId: string
  sourceFileSha256: string
  versions: readonly Readonly<{
    id: string
    entryId: string
    dimension: KnowledgeDimension
    title: string
    body: string
    confidence: number
    origin: 'AI_EXTRACTED' | 'HUMAN_REVISED' | 'ROLLBACK'
    createdAt: Date
    evidence: readonly Readonly<{
      id: string
      productFileId: string
      locator: KnowledgeEvidenceLocator
      excerpt: string
      excerptSha256: string
      confidence: number
      createdAt: Date
    }>[]
  }>[]
}>

export type KnowledgeStoreErrorCode =
  | 'KNOWLEDGE_NOT_FOUND'
  | 'KNOWLEDGE_VERSION_CONFLICT'
  | 'KNOWLEDGE_DELETED'
  | 'KNOWLEDGE_EVIDENCE_NOT_FOUND'
  | 'KNOWLEDGE_TARGET_VERSION_NOT_FOUND'
  | 'KNOWLEDGE_EXTRACTION_SOURCE_NOT_FOUND'
  | 'KNOWLEDGE_EXTRACTION_SOURCE_MISMATCH'
  | 'KNOWLEDGE_EXTRACTION_INVALID'

export class KnowledgeStoreError extends Error {
  constructor(readonly code: KnowledgeStoreErrorCode) {
    super(code)
    this.name = 'KnowledgeStoreError'
  }
}

type KnowledgeStatus = 'ACTIVE' | 'DOUBTED' | 'DELETED'

export class KnowledgeStore {
  constructor(
    private readonly audit = new AuditService(),
    private readonly events = new EventStore(),
  ) {}

  async commitExtraction(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: CommitExtractionInput,
  ) {
    validateExtraction(input)
    const [source] = await tx.$queryRaw<Array<{
      id: string
      productId: string
      productFileId: string
      fileProductId: string
      fileStatus: string
    }>>`
      SELECT pj.id,
             pj.product_id AS "productId",
             pj.product_file_id AS "productFileId",
             pf.product_id AS "fileProductId",
             pf.status::text AS "fileStatus"
      FROM parse_jobs pj
      JOIN product_files pf
        ON pf.tenant_id = pj.tenant_id AND pf.id = pj.product_file_id
      WHERE pj.id = ${input.parseJobId}::uuid
      FOR UPDATE OF pj, pf
    `
    if (!source) throw new KnowledgeStoreError('KNOWLEDGE_EXTRACTION_SOURCE_NOT_FOUND')
    if (source.productId !== input.productId || source.productFileId !== input.productFileId
      || source.fileProductId !== source.productId
      || source.fileStatus === 'DELETED') {
      throw new KnowledgeStoreError('KNOWLEDGE_EXTRACTION_SOURCE_MISMATCH')
    }

    const prior = await tx.knowledgeVersion.findMany({
      where: { sourceParseJobId: input.parseJobId },
      orderBy: [{ versionNumber: 'asc' }, { id: 'asc' }],
      select: { id: true },
    })
    if (prior.length > 0) return extractionResult(input, prior.map(({ id }) => id), true)

    const versionIds: string[] = []
    for (const candidate of input.entries) {
      const created = candidate.entryId
        ? await this.appendExtractedVersion(tx, context, input, candidate)
        : await this.createExtractedEntry(tx, context, input, candidate)
      versionIds.push(created.versionId)
      await this.events.append(tx, {
        tenantId: context.tenantId,
        visibility: 'TENANT',
        name: created.advancedCurrent ? 'knowledge.updated' : 'knowledge.review_required',
        schemaVersion: 1,
        aggregateType: 'knowledge_entry',
        aggregateId: created.entryId,
        resourceVersion: created.resourceVersion,
        publicPayload: {
          knowledgeEntryId: created.entryId,
          productId: input.productId,
          versionId: created.versionId,
          current: created.advancedCurrent,
        },
        requestId: context.requestId,
        actorId: context.actorId,
        occurredAt: created.createdAt,
      })
    }

    await tx.productFile.update({
      where: { id: input.productFileId },
      data: { status: 'PARSED' },
    })
    await this.audit.append(tx, context, {
      action: 'KNOWLEDGE_EXTRACTION_COMMITTED',
      resourceType: 'product_file',
      resourceId: input.productFileId,
      outcome: 'SUCCESS',
      after: { status: 'PARSED', knowledgeVersionCount: versionIds.length },
      metadata: { parseJobId: input.parseJobId, versionIds },
    })
    return extractionResult(input, versionIds, false)
  }

  async readExtractionEvidence(
    tx: Prisma.TransactionClient,
    input: ReadExtractionEvidenceInput,
  ): Promise<ReadExtractionEvidenceResult> {
    const [source] = await tx.$queryRaw<Array<{
      id: string
      tenantId: string
      productId: string
      productFileId: string
      fileProductId: string
      fileStatus: string
      fileDeletedAt: Date | null
      sourceFileSha256: string
    }>>`
      SELECT pj.id,
             pj.tenant_id AS "tenantId",
             pj.product_id AS "productId",
             pj.product_file_id AS "productFileId",
             pf.product_id AS "fileProductId",
             pf.status::text AS "fileStatus",
             pf.deleted_at AS "fileDeletedAt",
             pf.sha256 AS "sourceFileSha256"
      FROM parse_jobs pj
      JOIN products p
        ON p.tenant_id = pj.tenant_id AND p.id = pj.product_id
      JOIN product_files pf
        ON pf.tenant_id = pj.tenant_id AND pf.id = pj.product_file_id
      WHERE pj.tenant_id = app_private.current_tenant_id()
        AND pj.id = ${input.parseJobId}::uuid
      FOR UPDATE OF pj, pf
    `
    if (!source) throw new KnowledgeStoreError('KNOWLEDGE_EXTRACTION_SOURCE_NOT_FOUND')
    if (source.productId !== input.productId
      || source.productFileId !== input.productFileId
      || source.fileProductId !== source.productId
      || source.fileStatus === 'DELETED'
      || source.fileDeletedAt !== null) {
      throw new KnowledgeStoreError('KNOWLEDGE_EXTRACTION_SOURCE_MISMATCH')
    }

    const versions = await tx.knowledgeVersion.findMany({
      where: { tenantId: source.tenantId, sourceParseJobId: input.parseJobId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        entryId: true,
        title: true,
        body: true,
        confidence: true,
        origin: true,
        createdAt: true,
        entry: { select: { productId: true, dimension: true } },
        evidence: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            productFileId: true,
            locatorType: true,
            archiveEntryPath: true,
            pageNumber: true,
            paragraphNumber: true,
            tableNumber: true,
            slideNumber: true,
            sheetName: true,
            cellRange: true,
            startOffset: true,
            endOffset: true,
            startMs: true,
            endMs: true,
            excerpt: true,
            excerptSha256: true,
            confidence: true,
            createdAt: true,
          },
        },
      },
    })
    if (versions.length === 0) throw new KnowledgeStoreError('KNOWLEDGE_EXTRACTION_SOURCE_NOT_FOUND')
    if (versions.some((version) => version.entry.productId !== input.productId
      || version.evidence.some((evidence) => evidence.productFileId !== input.productFileId))) {
      throw new KnowledgeStoreError('KNOWLEDGE_EXTRACTION_SOURCE_MISMATCH')
    }

    return {
      tenantId: source.tenantId,
      productId: input.productId,
      productFileId: input.productFileId,
      parseJobId: input.parseJobId,
      sourceFileSha256: source.sourceFileSha256,
      versions: versions.map((version) => ({
        id: version.id,
        entryId: version.entryId,
        dimension: version.entry.dimension,
        title: version.title,
        body: version.body,
        confidence: version.confidence,
        origin: version.origin,
        createdAt: version.createdAt,
        evidence: version.evidence.map((evidence) => ({
          id: evidence.id,
          productFileId: evidence.productFileId,
          locator: evidenceLocator(evidence),
          excerpt: evidence.excerpt,
          excerptSha256: evidence.excerptSha256,
          confidence: evidence.confidence,
          createdAt: evidence.createdAt,
        })),
      })),
    }
  }

  async get(tx: Prisma.TransactionClient, id: string) {
    const entry = await tx.knowledgeEntry.findUnique({ where: { id } })
    if (!entry || entry.currentVersionNumber < 1) return null
    const currentVersion = await tx.knowledgeVersion.findUnique({
      where: { tenantId_entryId_versionNumber: {
        tenantId: entry.tenantId,
        entryId: entry.id,
        versionNumber: entry.currentVersionNumber,
      } },
      include: { evidence: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    })
    if (!currentVersion) throw new KnowledgeStoreError('KNOWLEDGE_NOT_FOUND')
    return { ...entry, currentVersion: mapVersion(currentVersion) }
  }

  async listByProduct(tx: Prisma.TransactionClient, input: {
    productId: string
    limit: number
    cursor?: string | undefined
    includeDoubted?: boolean | undefined
    includeDeleted?: boolean | undefined
  }) {
    validateLimit(input.limit)
    const product = await tx.product.findUnique({ where: { id: input.productId }, select: { id: true } })
    if (!product) throw new KnowledgeStoreError('KNOWLEDGE_NOT_FOUND')
    const statuses: KnowledgeStatus[] = ['ACTIVE']
    if (input.includeDoubted) statuses.push('DOUBTED')
    if (input.includeDeleted) statuses.push('DELETED')
    const cursor = input.cursor ? decodeEntryCursor(input.cursor) : undefined
    if (cursor) {
      const anchor = await tx.knowledgeEntry.findFirst({
        where: { id: cursor.id, productId: input.productId, status: { in: statuses } },
        select: { updatedAt: true },
      })
      if (!anchor || anchor.updatedAt.toISOString() !== cursor.updatedAt.toISOString()) invalidCursor()
    }
    const rows = await tx.knowledgeEntry.findMany({
      where: { productId: input.productId, status: { in: statuses } },
      ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: input.limit + 1,
    })
    const hasMore = rows.length > input.limit
    const selected = hasMore ? rows.slice(0, input.limit) : rows
    const items = await Promise.all(selected.map(({ id }) => this.get(tx, id)))
    const last = selected.at(-1)
    return {
      items: items.filter((item): item is NonNullable<typeof item> => item !== null),
      nextCursor: hasMore && last ? encodeEntryCursor(last.updatedAt, last.id) : null,
    }
  }

  async listCurrentForGeneration(tx: Prisma.TransactionClient, productId: string) {
    const entries = await tx.knowledgeEntry.findMany({
      where: { productId, status: 'ACTIVE', deletedAt: null },
      orderBy: [{ dimension: 'asc' }, { updatedAt: 'desc' }, { id: 'asc' }],
      select: { id: true },
    })
    const current = await Promise.all(entries.map(({ id }) => this.get(tx, id)))
    return current.filter((item): item is NonNullable<typeof item> => item !== null)
  }

  async history(tx: Prisma.TransactionClient, input: {
    entryId: string
    limit: number
    cursor?: string | undefined
  }) {
    validateLimit(input.limit)
    const entry = await tx.knowledgeEntry.findUnique({ where: { id: input.entryId }, select: { id: true } })
    if (!entry) throw new KnowledgeStoreError('KNOWLEDGE_NOT_FOUND')
    const cursor = input.cursor ? decodeHistoryCursor(input.cursor) : undefined
    if (cursor) {
      const anchor = await tx.knowledgeVersion.findFirst({
        where: { id: cursor.id, entryId: input.entryId, versionNumber: cursor.versionNumber },
        select: { id: true },
      })
      if (!anchor) invalidCursor()
    }
    const rows = await tx.knowledgeVersion.findMany({
      where: {
        entryId: input.entryId,
        ...(cursor ? { versionNumber: { lt: cursor.versionNumber } } : {}),
      },
      orderBy: { versionNumber: 'desc' },
      take: input.limit + 1,
      include: { evidence: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    })
    const hasMore = rows.length > input.limit
    const selected = hasMore ? rows.slice(0, input.limit) : rows
    const last = selected.at(-1)
    return {
      items: selected.map(mapVersion),
      nextCursor: hasMore && last ? encodeHistoryCursor(last.versionNumber, last.id) : null,
    }
  }

  async revise(tx: Prisma.TransactionClient, context: TenantTransactionContext, input: {
    id: string
    version: number
    title: string
    body: string
    evidenceIds: readonly string[]
  }) {
    validateContent(input.title, input.body)
    if (new Set(input.evidenceIds).size !== input.evidenceIds.length) {
      throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_NOT_FOUND')
    }
    await this.lockEntry(tx, input.id)
    const current = await this.requireCurrent(tx, input.id)
    if (current.entry.status === 'DELETED') throw new KnowledgeStoreError('KNOWLEDGE_DELETED')
    const selectedEvidence = input.evidenceIds.length === 0 ? [] : await tx.knowledgeEvidence.findMany({
      where: { id: { in: [...input.evidenceIds] }, knowledgeVersionId: current.version.id },
    })
    if (selectedEvidence.length !== input.evidenceIds.length) {
      throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_NOT_FOUND')
    }
    const nextVersionNumber = await this.nextVersionNumber(tx, input.id)
    const advanced = await tx.knowledgeEntry.updateMany({
      where: { id: input.id, version: input.version, status: { not: 'DELETED' } },
      data: {
        currentVersionNumber: nextVersionNumber,
        updatedById: context.actorId,
        version: { increment: 1 },
      },
    })
    if (advanced.count !== 1) await this.throwConflict(tx, input.id)
    const created = await tx.knowledgeVersion.create({
      data: {
        tenantId: context.tenantId,
        entryId: input.id,
        versionNumber: nextVersionNumber,
        title: input.title.trim(),
        body: input.body.trim(),
        confidence: current.version.confidence,
        origin: 'HUMAN_REVISED',
        sourceAgentRunId: current.version.sourceAgentRunId,
        createdById: context.actorId,
      },
    })
    if (selectedEvidence.length > 0) await tx.knowledgeEvidence.createMany({
      data: selectedEvidence.map((evidence) => ({
        ...copyEvidence(context.tenantId, evidence),
        knowledgeVersionId: created.id,
      })),
    })
    const result = await this.getOrThrow(tx, input.id)
    await this.recordVersionCommand(tx, context, 'KNOWLEDGE_REVISED', result, current.version.id, created.id, {
      eventPayload: { beforeVersionId: current.version.id, origin: 'HUMAN_REVISED' },
    })
    const [run] = await tx.$queryRaw<Array<{ runId: string; agentId: string }>>`
      SELECT "runId", "agentId"
      FROM app_private.source_agent_run_for_knowledge_version(
        ${current.version.id}::uuid,
        ${result.productId}::uuid
      )
    `
    if (run) {
      await this.events.append(tx, {
        tenantId: context.tenantId, visibility: 'TENANT',
        name: 'agent.run.signal_authorized', schemaVersion: 1,
        aggregateType: 'agent_run', aggregateId: run.runId, resourceVersion: result.version,
        publicPayload: {
          runId: run.runId, agentId: run.agentId, reflectionSignals: ['humanCorrection'],
          authority: 'HUMAN_REVISED_KNOWLEDGE', knowledgeEntryId: result.id,
          knowledgeVersionId: created.id,
        },
        requestId: context.requestId, actorId: context.actorId, occurredAt: result.updatedAt,
      })
    }
    return result
  }

  async doubt(tx: Prisma.TransactionClient, context: TenantTransactionContext, input: { id: string; version: number }) {
    const current = await this.getOrThrow(tx, input.id)
    if (current.status === 'DOUBTED') {
      await this.recordNoopStatusCommand(tx, context, 'KNOWLEDGE_DOUBTED', current)
      return current
    }
    if (current.status === 'DELETED') throw new KnowledgeStoreError('KNOWLEDGE_DELETED')
    const changed = await tx.knowledgeEntry.updateMany({
      where: { id: input.id, version: input.version, status: 'ACTIVE' },
      data: { status: 'DOUBTED', updatedById: context.actorId, version: { increment: 1 } },
    })
    if (changed.count !== 1) await this.throwConflict(tx, input.id)
    const result = await this.getOrThrow(tx, input.id)
    await this.recordStatusCommand(tx, context, 'KNOWLEDGE_DOUBTED', current, result)
    return result
  }

  async delete(tx: Prisma.TransactionClient, context: TenantTransactionContext, input: { id: string; version: number }) {
    const current = await this.getOrThrow(tx, input.id)
    if (current.status === 'DELETED') {
      await this.recordNoopStatusCommand(tx, context, 'KNOWLEDGE_DELETED', current)
      return current
    }
    const deletedAt = new Date()
    const changed = await tx.knowledgeEntry.updateMany({
      where: { id: input.id, version: input.version, status: { not: 'DELETED' } },
      data: {
        status: 'DELETED',
        deletedAt,
        updatedById: context.actorId,
        version: { increment: 1 },
      },
    })
    if (changed.count !== 1) await this.throwConflict(tx, input.id)
    const result = await this.getOrThrow(tx, input.id)
    await this.recordStatusCommand(tx, context, 'KNOWLEDGE_DELETED', current, result, {
      restoreStatus: current.status,
    })
    return result
  }

  async restore(tx: Prisma.TransactionClient, context: TenantTransactionContext, input: { id: string; version: number }) {
    const current = await this.getOrThrow(tx, input.id)
    if (current.status !== 'DELETED') {
      await this.recordNoopStatusCommand(tx, context, 'KNOWLEDGE_RESTORED', current)
      return current
    }
    const deletionAudits = await tx.auditEvent.findMany({
      where: {
        resourceType: 'knowledge_entry',
        resourceId: input.id,
        action: 'KNOWLEDGE_DELETED',
        outcome: 'SUCCESS',
      },
      orderBy: { occurredAt: 'desc' },
      select: { metadata: true },
    })
    const restoreStatus = deletionAudits
      .map(({ metadata }) => readRestoreStatus(metadata))
      .find((status) => status !== undefined) ?? 'ACTIVE'
    const changed = await tx.knowledgeEntry.updateMany({
      where: { id: input.id, version: input.version, status: 'DELETED' },
      data: {
        status: restoreStatus,
        deletedAt: null,
        updatedById: context.actorId,
        version: { increment: 1 },
      },
    })
    if (changed.count !== 1) await this.throwConflict(tx, input.id)
    const result = await this.getOrThrow(tx, input.id)
    await this.recordStatusCommand(tx, context, 'KNOWLEDGE_RESTORED', current, result)
    return result
  }

  async rollback(tx: Prisma.TransactionClient, context: TenantTransactionContext, input: {
    id: string
    version: number
    targetVersionId: string
  }) {
    await this.lockEntry(tx, input.id)
    const current = await this.requireCurrent(tx, input.id)
    if (current.entry.status === 'DELETED') throw new KnowledgeStoreError('KNOWLEDGE_DELETED')
    const target = await tx.knowledgeVersion.findFirst({
      where: { id: input.targetVersionId, entryId: input.id },
      include: { evidence: true },
    })
    if (!target) throw new KnowledgeStoreError('KNOWLEDGE_TARGET_VERSION_NOT_FOUND')
    const nextVersionNumber = await this.nextVersionNumber(tx, input.id)
    const advanced = await tx.knowledgeEntry.updateMany({
      where: { id: input.id, version: input.version, status: { not: 'DELETED' } },
      data: {
        currentVersionNumber: nextVersionNumber,
        updatedById: context.actorId,
        version: { increment: 1 },
      },
    })
    if (advanced.count !== 1) await this.throwConflict(tx, input.id)
    const created = await tx.knowledgeVersion.create({
      data: {
        tenantId: context.tenantId,
        entryId: input.id,
        versionNumber: nextVersionNumber,
        title: target.title,
        body: target.body,
        confidence: target.confidence,
        origin: 'ROLLBACK',
        restoredFromVersionId: target.id,
        createdById: context.actorId,
      },
    })
    if (target.evidence.length > 0) await tx.knowledgeEvidence.createMany({
      data: target.evidence.map((evidence) => ({
        ...copyEvidence(context.tenantId, evidence),
        knowledgeVersionId: created.id,
      })),
    })
    const result = await this.getOrThrow(tx, input.id)
    await this.recordVersionCommand(tx, context, 'KNOWLEDGE_ROLLED_BACK', result, current.version.id, created.id, {
      restoredFromVersionId: target.id,
    })
    return result
  }

  private async createExtractedEntry(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: CommitExtractionInput,
    candidate: ExtractionKnowledgeInput,
  ) {
    const entryId = randomUUID()
    await tx.knowledgeEntry.create({ data: {
      id: entryId,
      tenantId: context.tenantId,
      productId: input.productId,
      dimension: candidate.dimension,
      currentVersionNumber: 1,
      createdById: context.actorId,
      updatedById: context.actorId,
    } })
    const version = await tx.knowledgeVersion.create({
      data: extractedVersionData(context, input, candidate, entryId, 1),
    })
    await tx.knowledgeEvidence.createMany({
      data: candidate.evidence.map((evidence) => ({
        ...evidenceData(context.tenantId, input.productFileId, evidence),
        knowledgeVersionId: version.id,
      })),
    })
    return {
      entryId,
      versionId: version.id,
      createdAt: version.createdAt,
      resourceVersion: 1,
      advancedCurrent: true,
    }
  }

  private async appendExtractedVersion(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: CommitExtractionInput,
    candidate: ExtractionKnowledgeInput,
  ) {
    const [entry] = await tx.$queryRaw<Array<{
      id: string
      productId: string
      dimension: KnowledgeDimension
      status: KnowledgeStatus
      currentVersionNumber: number
      version: number
    }>>`
      SELECT id,
             product_id AS "productId",
             dimension::text AS dimension,
             status::text AS status,
             current_version_number AS "currentVersionNumber",
             version
      FROM knowledge_entries
      WHERE id = ${candidate.entryId!}::uuid
      FOR UPDATE
    `
    if (!entry) throw new KnowledgeStoreError('KNOWLEDGE_NOT_FOUND')
    if (entry.productId !== input.productId || entry.dimension !== candidate.dimension) {
      throw new KnowledgeStoreError('KNOWLEDGE_EXTRACTION_SOURCE_MISMATCH')
    }
    const current = await tx.knowledgeVersion.findUniqueOrThrow({
      where: { tenantId_entryId_versionNumber: {
        tenantId: context.tenantId,
        entryId: entry.id,
        versionNumber: entry.currentVersionNumber,
      } },
      select: { origin: true },
    })
    const nextVersionNumber = await this.nextVersionNumber(tx, entry.id)
    const version = await tx.knowledgeVersion.create({
      data: extractedVersionData(context, input, candidate, entry.id, nextVersionNumber),
    })
    await tx.knowledgeEvidence.createMany({
      data: candidate.evidence.map((evidence) => ({
        ...evidenceData(context.tenantId, input.productFileId, evidence),
        knowledgeVersionId: version.id,
      })),
    })
    const advancedCurrent = entry.status !== 'DELETED' && current.origin === 'AI_EXTRACTED'
    let resourceVersion = entry.version
    if (advancedCurrent) {
      const changed = await tx.knowledgeEntry.updateMany({
        where: { id: entry.id, version: entry.version },
        data: {
          currentVersionNumber: nextVersionNumber,
          updatedById: context.actorId,
          version: { increment: 1 },
        },
      })
      if (changed.count !== 1) throw new KnowledgeStoreError('KNOWLEDGE_VERSION_CONFLICT')
      resourceVersion += 1
    }
    return {
      entryId: entry.id,
      versionId: version.id,
      createdAt: version.createdAt,
      resourceVersion,
      advancedCurrent,
    }
  }

  private async requireCurrent(tx: Prisma.TransactionClient, id: string) {
    const entry = await tx.knowledgeEntry.findUnique({ where: { id } })
    if (!entry || entry.currentVersionNumber < 1) throw new KnowledgeStoreError('KNOWLEDGE_NOT_FOUND')
    const version = await tx.knowledgeVersion.findUnique({
      where: { tenantId_entryId_versionNumber: {
        tenantId: entry.tenantId,
        entryId: entry.id,
        versionNumber: entry.currentVersionNumber,
      } },
    })
    if (!version) throw new KnowledgeStoreError('KNOWLEDGE_NOT_FOUND')
    return { entry, version }
  }

  private async lockEntry(tx: Prisma.TransactionClient, id: string): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM knowledge_entries
      WHERE id = ${id}::uuid
      FOR UPDATE
    `
    if (rows.length === 0) throw new KnowledgeStoreError('KNOWLEDGE_NOT_FOUND')
  }

  private async getOrThrow(tx: Prisma.TransactionClient, id: string) {
    const entry = await this.get(tx, id)
    if (!entry) throw new KnowledgeStoreError('KNOWLEDGE_NOT_FOUND')
    return entry
  }

  private async nextVersionNumber(tx: Prisma.TransactionClient, entryId: string) {
    const latest = await tx.knowledgeVersion.aggregate({
      where: { entryId },
      _max: { versionNumber: true },
    })
    return (latest._max.versionNumber ?? 0) + 1
  }

  private async throwConflict(tx: Prisma.TransactionClient, id: string): Promise<never> {
    const entry = await tx.knowledgeEntry.findUnique({ where: { id }, select: { status: true } })
    if (!entry) throw new KnowledgeStoreError('KNOWLEDGE_NOT_FOUND')
    if (entry.status === 'DELETED') throw new KnowledgeStoreError('KNOWLEDGE_DELETED')
    throw new KnowledgeStoreError('KNOWLEDGE_VERSION_CONFLICT')
  }

  private async recordVersionCommand(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    action: string,
    result: Awaited<ReturnType<KnowledgeStore['getOrThrow']>>,
    beforeVersionId: string,
    afterVersionId: string,
    metadata?: Record<string, unknown> & { eventPayload?: Prisma.InputJsonObject },
  ) {
    await this.audit.append(tx, context, {
      action,
      resourceType: 'knowledge_entry',
      resourceId: result.id,
      outcome: 'SUCCESS',
      before: { version: result.version - 1, currentVersionId: beforeVersionId },
      after: { version: result.version, currentVersionId: afterVersionId },
      ...(metadata ? { metadata: withoutEventPayload(metadata) } : {}),
    })
    await this.events.append(tx, {
      tenantId: context.tenantId,
      visibility: 'TENANT',
      name: 'knowledge.updated',
      schemaVersion: 1,
      aggregateType: 'knowledge_entry',
      aggregateId: result.id,
      resourceVersion: result.version,
      publicPayload: {
        knowledgeEntryId: result.id,
        productId: result.productId,
        versionId: afterVersionId,
        ...(metadata?.eventPayload ?? {}),
      },
      requestId: context.requestId,
      actorId: context.actorId,
      occurredAt: result.updatedAt,
    })
  }

  private async recordStatusCommand(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    action: string,
    before: Awaited<ReturnType<KnowledgeStore['getOrThrow']>>,
    after: Awaited<ReturnType<KnowledgeStore['getOrThrow']>>,
    metadata?: Record<string, unknown>,
  ) {
    await this.audit.append(tx, context, {
      action,
      resourceType: 'knowledge_entry',
      resourceId: after.id,
      outcome: 'SUCCESS',
      before: { version: before.version, status: before.status },
      after: { version: after.version, status: after.status },
      ...(metadata ? { metadata } : {}),
    })
    await this.events.append(tx, {
      tenantId: context.tenantId,
      visibility: 'TENANT',
      name: 'knowledge.updated',
      schemaVersion: 1,
      aggregateType: 'knowledge_entry',
      aggregateId: after.id,
      resourceVersion: after.version,
      publicPayload: { knowledgeEntryId: after.id, productId: after.productId, status: after.status },
      requestId: context.requestId,
      actorId: context.actorId,
      occurredAt: after.updatedAt,
    })
  }

  private async recordNoopStatusCommand(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    action: string,
    current: Awaited<ReturnType<KnowledgeStore['getOrThrow']>>,
  ) {
    await this.audit.append(tx, context, {
      action,
      resourceType: 'knowledge_entry',
      resourceId: current.id,
      outcome: 'SUCCESS',
      before: { version: current.version, status: current.status },
      after: { version: current.version, status: current.status },
      metadata: { noOp: true },
    })
  }
}

function withoutEventPayload(
  metadata: Record<string, unknown> & { eventPayload?: Prisma.InputJsonObject },
): Record<string, unknown> {
  const result = { ...metadata }
  delete result.eventPayload
  return result
}

function extractionResult(input: CommitExtractionInput, versionIds: string[], replayed: boolean) {
  return {
    productId: input.productId,
    productFileId: input.productFileId,
    knowledgeVersionCount: versionIds.length,
    versionIds,
    replayed,
  }
}

function extractedVersionData(
  context: TenantTransactionContext,
  input: CommitExtractionInput,
  candidate: ExtractionKnowledgeInput,
  entryId: string,
  versionNumber: number,
): Prisma.KnowledgeVersionUncheckedCreateInput {
  return {
    id: randomUUID(),
    tenantId: context.tenantId,
    entryId,
    versionNumber,
    title: candidate.title.trim(),
    body: candidate.body.trim(),
    confidence: candidate.confidence,
    origin: 'AI_EXTRACTED',
    sourceParseJobId: input.parseJobId,
    ...(input.sourceAgentRunId === undefined ? {} : { sourceAgentRunId: input.sourceAgentRunId }),
    createdById: context.actorId,
  }
}

function evidenceData(tenantId: string, productFileId: string, input: ExtractionEvidenceInput) {
  const locator = input.locator.type === 'ARCHIVE_ENTRY' ? input.locator.locator : input.locator
  return {
    id: randomUUID(),
    tenantId,
    productFileId,
    locatorType: locator.type,
    ...(input.locator.type === 'ARCHIVE_ENTRY' ? { archiveEntryPath: input.locator.path } : {}),
    ...locatorColumns(locator),
    excerpt: input.excerpt,
    excerptSha256: createHash('sha256').update(input.excerpt, 'utf8').digest('hex'),
    confidence: input.confidence,
  }
}

function copyEvidence(tenantId: string, evidence: {
  productFileId: string
  locatorType: 'PAGE' | 'PARAGRAPH' | 'TABLE' | 'TEXT_RANGE' | 'TIME_RANGE' | 'SHEET_CELL' | 'SLIDE' | 'WHOLE_FILE'
  archiveEntryPath: string | null
  pageNumber: number | null
  paragraphNumber: number | null
  tableNumber: number | null
  slideNumber: number | null
  sheetName: string | null
  cellRange: string | null
  startOffset: number | null
  endOffset: number | null
  startMs: number | null
  endMs: number | null
  excerpt: string
  excerptSha256: string
  confidence: number
}) {
  return {
    id: randomUUID(),
    tenantId,
    productFileId: evidence.productFileId,
    locatorType: evidence.locatorType,
    archiveEntryPath: evidence.archiveEntryPath,
    pageNumber: evidence.pageNumber,
    paragraphNumber: evidence.paragraphNumber,
    tableNumber: evidence.tableNumber,
    slideNumber: evidence.slideNumber,
    sheetName: evidence.sheetName,
    cellRange: evidence.cellRange,
    startOffset: evidence.startOffset,
    endOffset: evidence.endOffset,
    startMs: evidence.startMs,
    endMs: evidence.endMs,
    excerpt: evidence.excerpt,
    excerptSha256: evidence.excerptSha256,
    confidence: evidence.confidence,
  }
}

function locatorColumns(locator: DirectKnowledgeEvidenceLocator) {
  switch (locator.type) {
    case 'PAGE': return { pageNumber: locator.pageNumber }
    case 'PARAGRAPH': return { paragraphNumber: locator.paragraphNumber }
    case 'TABLE': return { tableNumber: locator.tableNumber }
    case 'TEXT_RANGE': return { startOffset: locator.startOffset, endOffset: locator.endOffset }
    case 'TIME_RANGE': return { startMs: locator.startMs, endMs: locator.endMs }
    case 'SHEET_CELL': return { sheetName: locator.sheetName, cellRange: locator.cellRange }
    case 'SLIDE': return { slideNumber: locator.slideNumber }
    case 'WHOLE_FILE': return {}
  }
}

function mapVersion<T extends {
  evidence: Array<{
    id: string
    productFileId: string
    locatorType: 'PAGE' | 'PARAGRAPH' | 'TABLE' | 'TEXT_RANGE' | 'TIME_RANGE' | 'SHEET_CELL' | 'SLIDE' | 'WHOLE_FILE'
    archiveEntryPath: string | null
    pageNumber: number | null
    paragraphNumber: number | null
    tableNumber: number | null
    slideNumber: number | null
    sheetName: string | null
    cellRange: string | null
    startOffset: number | null
    endOffset: number | null
    startMs: number | null
    endMs: number | null
    excerpt: string
    confidence: number
    createdAt: Date
  }>
}>(version: T) {
  return {
    ...version,
    evidence: version.evidence.map((evidence) => ({
      id: evidence.id,
      productFileId: evidence.productFileId,
      locator: evidenceLocator(evidence),
      excerpt: evidence.excerpt,
      confidence: evidence.confidence,
      createdAt: evidence.createdAt,
    })),
  }
}

function evidenceLocator(evidence: {
  locatorType: 'PAGE' | 'PARAGRAPH' | 'TABLE' | 'TEXT_RANGE' | 'TIME_RANGE' | 'SHEET_CELL' | 'SLIDE' | 'WHOLE_FILE'
  archiveEntryPath: string | null
  pageNumber: number | null
  paragraphNumber: number | null
  tableNumber: number | null
  slideNumber: number | null
  sheetName: string | null
  cellRange: string | null
  startOffset: number | null
  endOffset: number | null
  startMs: number | null
  endMs: number | null
}): KnowledgeEvidenceLocator {
  const locator = directEvidenceLocator(evidence)
  return evidence.archiveEntryPath === null || evidence.archiveEntryPath === undefined
    ? locator
    : { type: 'ARCHIVE_ENTRY', path: evidence.archiveEntryPath, locator }
}

function directEvidenceLocator(evidence: {
  locatorType: 'PAGE' | 'PARAGRAPH' | 'TABLE' | 'TEXT_RANGE' | 'TIME_RANGE' | 'SHEET_CELL' | 'SLIDE' | 'WHOLE_FILE'
  pageNumber: number | null
  paragraphNumber: number | null
  tableNumber: number | null
  slideNumber: number | null
  sheetName: string | null
  cellRange: string | null
  startOffset: number | null
  endOffset: number | null
  startMs: number | null
  endMs: number | null
}): DirectKnowledgeEvidenceLocator {
  switch (evidence.locatorType) {
    case 'PAGE': return { type: 'PAGE', pageNumber: evidence.pageNumber! }
    case 'PARAGRAPH': return { type: 'PARAGRAPH', paragraphNumber: evidence.paragraphNumber! }
    case 'TABLE': return { type: 'TABLE', tableNumber: evidence.tableNumber! }
    case 'TEXT_RANGE': return { type: 'TEXT_RANGE', startOffset: evidence.startOffset!, endOffset: evidence.endOffset! }
    case 'TIME_RANGE': return { type: 'TIME_RANGE', startMs: evidence.startMs!, endMs: evidence.endMs! }
    case 'SHEET_CELL': return { type: 'SHEET_CELL', sheetName: evidence.sheetName!, cellRange: evidence.cellRange! }
    case 'SLIDE': return { type: 'SLIDE', slideNumber: evidence.slideNumber! }
    case 'WHOLE_FILE': return { type: 'WHOLE_FILE' }
  }
}

function validateExtraction(input: CommitExtractionInput) {
  // A non-empty commit is required because sourceParseJobId on immutable versions is the only
  // schema-backed replay marker; the current schema cannot durably deduplicate an empty result.
  if (input.entries.length < 1 || input.entries.length > 1000) invalidExtraction()
  const targetedEntryIds = input.entries.flatMap(({ entryId }) => entryId ? [entryId] : [])
  if (new Set(targetedEntryIds).size !== targetedEntryIds.length) invalidExtraction()
  for (const entry of input.entries) {
    validateContent(entry.title, entry.body)
    validateConfidence(entry.confidence)
    if (entry.evidence.length < 1 || entry.evidence.length > 1000) invalidExtraction()
    for (const evidence of entry.evidence) {
      if (evidence.excerpt.length < 1 || evidence.excerpt.length > 4000) invalidExtraction()
      validateConfidence(evidence.confidence)
      validateLocator(evidence.locator)
    }
  }
}

function validateContent(title: string, body: string) {
  if (title.trim().length < 1 || title.trim().length > 240
    || body.trim().length < 1 || body.trim().length > 20_000) invalidExtraction()
}

function validateConfidence(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 100) invalidExtraction()
}

function validateLocator(locator: KnowledgeEvidenceLocator) {
  if (locator.type === 'ARCHIVE_ENTRY') {
    if (!isSafeArchiveEntryPath(locator.path)) invalidExtraction()
    validateDirectLocator(locator.locator)
    return
  }
  validateDirectLocator(locator)
}

function validateDirectLocator(locator: DirectKnowledgeEvidenceLocator) {
  switch (locator.type) {
    case 'PAGE':
      if (!positiveInteger(locator.pageNumber)) invalidExtraction()
      break
    case 'PARAGRAPH':
      if (!positiveInteger(locator.paragraphNumber)) invalidExtraction()
      break
    case 'TABLE':
      if (!positiveInteger(locator.tableNumber)) invalidExtraction()
      break
    case 'SLIDE':
      if (!positiveInteger(locator.slideNumber)) invalidExtraction()
      break
    case 'TEXT_RANGE':
      if (!nonnegativeInteger(locator.startOffset) || !positiveInteger(locator.endOffset)
        || locator.endOffset <= locator.startOffset) invalidExtraction()
      break
    case 'TIME_RANGE':
      if (!nonnegativeInteger(locator.startMs) || !positiveInteger(locator.endMs)
        || locator.endMs <= locator.startMs) invalidExtraction()
      break
    case 'SHEET_CELL':
      if (locator.sheetName.trim().length < 1 || locator.sheetName.length > 160
        || locator.cellRange.trim().length < 1 || locator.cellRange.length > 64) invalidExtraction()
      break
    case 'WHOLE_FILE':
      break
    default:
      invalidExtraction()
  }
}

function invalidExtraction(): never {
  throw new KnowledgeStoreError('KNOWLEDGE_EXTRACTION_INVALID')
}

function positiveInteger(value: number) {
  return Number.isInteger(value) && value > 0
}

function nonnegativeInteger(value: number) {
  return Number.isInteger(value) && value >= 0
}

function validateLimit(limit: number) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('INVALID_LIMIT')
}

function encodeEntryCursor(updatedAt: Date, id: string) {
  return Buffer.from(JSON.stringify({ updatedAt: updatedAt.toISOString(), id })).toString('base64url')
}

function decodeEntryCursor(value: string): { updatedAt: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { updatedAt?: unknown; id?: unknown }
    const updatedAt = new Date(String(parsed.updatedAt))
    if (Number.isNaN(updatedAt.getTime()) || !uuid(parsed.id)) invalidCursor()
    return { updatedAt, id: parsed.id as string }
  } catch {
    return invalidCursor()
  }
}

function encodeHistoryCursor(versionNumber: number, id: string) {
  return Buffer.from(JSON.stringify({ versionNumber, id })).toString('base64url')
}

function decodeHistoryCursor(value: string): { versionNumber: number; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { versionNumber?: unknown; id?: unknown }
    if (!positiveInteger(Number(parsed.versionNumber)) || !uuid(parsed.id)) invalidCursor()
    return { versionNumber: Number(parsed.versionNumber), id: parsed.id as string }
  } catch {
    return invalidCursor()
  }
}

function invalidCursor(): never {
  throw new RangeError('INVALID_CURSOR')
}

function uuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
}

function readRestoreStatus(metadata: Prisma.JsonValue | null | undefined): 'ACTIVE' | 'DOUBTED' | undefined {
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    && metadata.restoreStatus === 'DOUBTED') return 'DOUBTED'
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    && metadata.restoreStatus === 'ACTIVE') return 'ACTIVE'
  return undefined
}
