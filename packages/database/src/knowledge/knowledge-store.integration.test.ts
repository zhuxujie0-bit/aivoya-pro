import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { KnowledgeStore } from './knowledge-store.js'

describe('KnowledgeStore', () => {
  let admin: DatabaseClient
  let worker: DatabaseClient
  let actorId: string
  let tenantId: string
  let otherTenantId: string
  const store = new KnowledgeStore()

  beforeAll(async () => {
    admin = getPostgres16Fixture().createAdminClient()
    worker = createDatabaseClient(getPostgres16Fixture().urls.worker)
    const actor = await admin.user.create({
      data: { emailNormalized: `knowledge-${randomUUID()}@aivoya.local`, displayName: 'Knowledge reviewer' },
    })
    actorId = actor.id
    const [tenant, otherTenant] = await Promise.all([
      admin.tenant.create({
        data: { slug: `knowledge-${randomUUID()}`, name: 'Knowledge', createdById: actor.id },
      }),
      admin.tenant.create({
        data: { slug: `knowledge-other-${randomUUID()}`, name: 'Other knowledge', createdById: actor.id },
      }),
    ])
    tenantId = tenant.id
    otherTenantId = otherTenant.id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('atomically commits evidence-backed extraction, marks the file parsed, audits, and deduplicates delivery', async () => {
    const source = await seedSource()
    const extraction = {
      parseJobId: source.parseJobId,
      productId: source.productId,
      productFileId: source.productFileId,
      entries: [
        {
          dimension: 'FACTS' as const,
          title: 'Precision geometry',
          body: 'The gear is fineblanked to a controlled profile.',
          confidence: 94,
          evidence: [pageEvidence(2, 'Fineblanked controlled tooth profile', 97)],
        },
        {
          dimension: 'BENEFITS' as const,
          title: 'Quiet adjustment',
          body: 'The profile reduces adjustment noise.',
          confidence: 82,
          evidence: [pageEvidence(3, 'Reduced noise during recliner adjustment', 88)],
        },
      ],
    }

    const failedContext = context()
    await expect(withWorkerTransaction(failedContext, async (tx) => {
      await store.commitExtraction(tx, failedContext, extraction)
      throw new Error('fail after knowledge commit')
    })).rejects.toThrow('fail after knowledge commit')
    await expect(admin.knowledgeVersion.count({ where: { sourceParseJobId: source.parseJobId } })).resolves.toBe(0)
    await expect(admin.productFile.findUniqueOrThrow({ where: { id: source.productFileId } }))
      .resolves.toMatchObject({ status: 'PROCESSING' })

    const deliveries = await Promise.all(Array.from({ length: 8 }, () => commitExtraction(extraction)))
    expect(deliveries.filter(({ replayed }) => !replayed)).toHaveLength(1)
    expect(deliveries.filter(({ replayed }) => replayed)).toHaveLength(7)
    const committed = deliveries.find(({ replayed }) => !replayed)!
    expect(committed).toMatchObject({
      productId: source.productId,
      productFileId: source.productFileId,
      knowledgeVersionCount: 2,
      replayed: false,
    })
    expect(committed.versionIds).toHaveLength(2)

    const versions = await admin.knowledgeVersion.findMany({
      where: { sourceParseJobId: source.parseJobId }, include: { evidence: true },
    })
    expect(versions).toHaveLength(2)
    expect(versions.every((version) => version.versionNumber === 1
      && version.origin === 'AI_EXTRACTED' && version.evidence.length === 1)).toBe(true)
    expect(versions.map((version) => version.evidence[0]?.excerptSha256))
      .toEqual(versions.map(() => expect.stringMatching(/^[a-f0-9]{64}$/u)))
    await expect(admin.productFile.findUniqueOrThrow({ where: { id: source.productFileId } }))
      .resolves.toMatchObject({ status: 'PARSED' })
    await expect(admin.auditEvent.findFirst({
      where: { tenantId, action: 'KNOWLEDGE_EXTRACTION_COMMITTED', resourceId: source.productFileId },
    })).resolves.toMatchObject({ outcome: 'SUCCESS' })

    const replay = await commitExtraction(extraction)
    expect(replay).toMatchObject({ knowledgeVersionCount: 2, replayed: true })
    await expect(admin.knowledgeVersion.count({ where: { sourceParseJobId: source.parseJobId } })).resolves.toBe(2)

  })

  it('rejects a same-tenant parse row whose file belongs to another product', async () => {
    const first = await seedSource()
    const second = await seedSource()
    const inconsistentJob = await admin.backgroundJob.create({ data: {
      tenantId,
      type: 'product.parse.v1',
      businessKey: `inconsistent:${randomUUID()}`,
      requestedById: actorId,
      requestId: randomUUID(),
      input: { parseJobId: randomUUID() },
    } })
    const inconsistent = await admin.parseJob.create({ data: {
      tenantId,
      productId: first.productId,
      productFileId: second.productFileId,
      backgroundJobId: inconsistentJob.id,
      pipelineVersion: `v-${randomUUID()}`,
      requestedById: actorId,
    } })
    await expect(commitExtraction({
      parseJobId: inconsistent.id,
      productId: first.productId,
      productFileId: second.productFileId,
      entries: [{
        dimension: 'FACTS', title: 'Invalid link', body: 'Must not persist', confidence: 90,
        evidence: [pageEvidence(1, 'Wrong product file', 90)],
      }],
    })).rejects.toMatchObject({ code: 'KNOWLEDGE_EXTRACTION_SOURCE_MISMATCH' })
    await expect(admin.knowledgeVersion.count({ where: { sourceParseJobId: inconsistent.id } })).resolves.toBe(0)
  })

  it('creates immutable human revisions with only explicitly retained current evidence', async () => {
    const source = await seedSource()
    const committed = await commitExtraction({
      parseJobId: source.parseJobId,
      productId: source.productId,
      productFileId: source.productFileId,
      entries: [{
        dimension: 'ADVANTAGES', title: 'Two citations', body: 'Original body', confidence: 91,
        evidence: [
          pageEvidence(1, 'First source excerpt', 90),
          { locator: { type: 'TEXT_RANGE' as const, startOffset: 8, endOffset: 28 }, excerpt: 'Second source excerpt', confidence: 86 },
        ],
      }],
    })
    const entryId = (await admin.knowledgeVersion.findUniqueOrThrow({ where: { id: committed.versionIds[0]! } })).entryId
    const original = await withTenantTransaction(context(), (tx) => store.get(tx, entryId))
    const retainedId = original!.currentVersion.evidence.find(({ excerpt }) => excerpt === 'Second source excerpt')!.id

    const revised = await withTenantTransaction(context(), (tx) => store.revise(tx, context(), {
      id: entryId,
      version: original!.version,
      title: 'Reviewed advantage',
      body: 'A human-reviewed advantage.',
      evidenceIds: [retainedId],
    }))
    expect(revised).toMatchObject({
      version: 2,
      currentVersion: {
        versionNumber: 2,
        title: 'Reviewed advantage',
        body: 'A human-reviewed advantage.',
        confidence: 91,
        origin: 'HUMAN_REVISED',
      },
    })
    expect(revised.currentVersion.evidence.map(({ id }) => id)).not.toContain(retainedId)
    expect(revised.currentVersion.evidence.map(({ excerpt }) => excerpt)).toEqual(['Second source excerpt'])
    const revisionEvent = await admin.systemEvent.findFirstOrThrow({
      where: {
        tenantId,
        name: 'knowledge.updated',
        aggregateId: entryId,
        resourceVersion: revised.version,
      },
    })
    expect(revisionEvent.publicPayload).toEqual({
      knowledgeEntryId: entryId,
      productId: source.productId,
      beforeVersionId: original!.currentVersion.id,
      versionId: revised.currentVersion.id,
      origin: 'HUMAN_REVISED',
    })
    await expect(admin.knowledgeVersion.findMany({
      where: { id: { in: [original!.currentVersion.id, revised.currentVersion.id] } },
      include: { evidence: true },
    })).resolves.toHaveLength(2)
    await expect(withTenantTransaction(context(), (tx) => store.revise(tx, context(), {
      id: entryId, version: 1, title: 'Stale', body: 'Stale', evidenceIds: [],
    }))).rejects.toMatchObject({ code: 'KNOWLEDGE_VERSION_CONFLICT' })
    await expect(admin.knowledgeVersion.update({ where: { id: original!.currentVersion.id }, data: { body: 'mutated' } }))
      .rejects.toThrow('knowledge_versions is append-only')
  })

  it('preserves archive member provenance through revision and rollback copies', async () => {
    const source = await seedSource()
    const committed = await commitExtraction({
      parseJobId: source.parseJobId,
      productId: source.productId,
      productFileId: source.productFileId,
      entries: [{
        dimension: 'FACTS', title: 'Archived source', body: 'Original body', confidence: 92,
        evidence: [{
          locator: {
            type: 'ARCHIVE_ENTRY',
            path: 'technical/specs.xlsx',
            locator: { type: 'SHEET_CELL', sheetName: 'Specs', cellRange: 'C7' },
          },
          excerpt: 'Archived cell evidence',
          confidence: 93,
        }],
      }],
    })
    const originalVersion = await admin.knowledgeVersion.findUniqueOrThrow({
      where: { id: committed.versionIds[0]! }, include: { evidence: true },
    })
    const original = await withTenantTransaction(context(), (tx) => store.get(tx, originalVersion.entryId))
    expect(original?.currentVersion.evidence[0]?.locator).toEqual({
      type: 'ARCHIVE_ENTRY',
      path: 'technical/specs.xlsx',
      locator: { type: 'SHEET_CELL', sheetName: 'Specs', cellRange: 'C7' },
    })

    const revised = await withTenantTransaction(context(), (tx) => store.revise(tx, context(), {
      id: originalVersion.entryId,
      version: original!.version,
      title: 'Reviewed archive source',
      body: 'Reviewed body',
      evidenceIds: [originalVersion.evidence[0]!.id],
    }))
    expect(revised.currentVersion.evidence[0]?.locator).toEqual(original?.currentVersion.evidence[0]?.locator)

    const withoutEvidence = await withTenantTransaction(context(), (tx) => store.revise(tx, context(), {
      id: originalVersion.entryId,
      version: revised.version,
      title: 'No retained citation',
      body: 'Intervening body',
      evidenceIds: [],
    }))
    const rolledBack = await withTenantTransaction(context(), (tx) => store.rollback(tx, context(), {
      id: originalVersion.entryId,
      version: withoutEvidence.version,
      targetVersionId: revised.currentVersion.id,
    }))
    expect(rolledBack.currentVersion.evidence[0]?.locator).toEqual(original?.currentVersion.evidence[0]?.locator)
    expect(new Set([
      originalVersion.evidence[0]!.id,
      revised.currentVersion.evidence[0]!.id,
      rolledBack.currentVersion.evidence[0]!.id,
    ]).size).toBe(3)
  })

  it('atomically persists a human-correction signal even before the source Run closes asynchronously', async () => {
    const source = await seedSource()
    const job = await admin.parseJob.findUniqueOrThrow({ where: { id: source.parseJobId } })
    const run = await admin.agentRun.create({ data: {
      tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED', runKey: `knowledge:${randomUUID()}`,
      chainId: randomUUID(), jobId: job.backgroundJobId, jobGeneration: 0, jobAttemptNumber: 1,
      entityType: 'product', entityId: source.productId, goal: 'Extract knowledge.',
      status: 'RUNNING', profileVersion: '2.0.0',
      profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0', runtimeVersion: 'journal-v1',
      startedAt: new Date(),
    } })
    const committed = await commitExtraction({
      parseJobId: source.parseJobId, productId: source.productId, productFileId: source.productFileId,
      sourceAgentRunId: run.id,
      entries: [{ dimension: 'FACTS', title: 'Original', body: 'AI value', confidence: 91,
        evidence: [pageEvidence(1, 'Current evidence', 95)] }],
    })
    const version = await admin.knowledgeVersion.findUniqueOrThrow({
      where: { id: committed.versionIds[0]! }, include: { evidence: true },
    })
    const current = await withTenantTransaction(context(), (tx) => store.get(tx, version.entryId))
    const revised = await withTenantTransaction(context(), (tx) => store.revise(tx, context(), {
      id: version.entryId, version: current!.version, title: 'Human correction', body: 'Corrected value',
      evidenceIds: [version.evidence[0]!.id],
    }))

    await expect(admin.knowledgeVersion.findUniqueOrThrow({
      where: { id: revised.currentVersion.id },
    })).resolves.toMatchObject({ sourceAgentRunId: run.id, origin: 'HUMAN_REVISED' })

    await expect(admin.systemEvent.findFirstOrThrow({ where: {
      tenantId, name: 'agent.run.signal_authorized', aggregateType: 'agent_run', aggregateId: run.id,
    } })).resolves.toMatchObject({
      publicPayload: {
        runId: run.id, agentId: 'xiwei', authority: 'HUMAN_REVISED_KNOWLEDGE',
        reflectionSignals: ['humanCorrection'], knowledgeEntryId: version.entryId,
        knowledgeVersionId: revised.currentVersion.id,
      },
    })
  })

  it('doubts, excludes, soft-deletes, and restores the last non-deleted status', async () => {
    const source = await seedSource()
    const entryId = await commitOne(source, 'LIMITS')
    const initial = await withTenantTransaction(context(), (tx) => store.get(tx, entryId))

    const doubted = await withTenantTransaction(context(), (tx) => store.doubt(tx, context(), {
      id: entryId, version: initial!.version,
    }))
    expect(doubted).toMatchObject({ status: 'DOUBTED', version: 2, deletedAt: null })
    const doubtReplay = await withTenantTransaction(context(), (tx) => store.doubt(tx, context(), {
      id: entryId, version: initial!.version,
    }))
    expect(doubtReplay).toMatchObject({ status: 'DOUBTED', version: 2 })
    const generation = await withTenantTransaction(context(), (tx) => store.listCurrentForGeneration(tx, source.productId))
    expect(generation.map(({ id }) => id)).not.toContain(entryId)

    const deleted = await withTenantTransaction(context(), (tx) => store.delete(tx, context(), {
      id: entryId, version: doubted.version,
    }))
    expect(deleted).toMatchObject({ status: 'DELETED', version: 3, deletedAt: expect.any(Date) })
    const deleteNoop = await withTenantTransaction(context(), (tx) => store.delete(tx, context(), {
      id: entryId, version: deleted.version,
    }))
    expect(deleteNoop).toMatchObject({ status: 'DELETED', version: 3 })
    const defaultPage = await withTenantTransaction(context(), (tx) => store.listByProduct(tx, {
      productId: source.productId, limit: 20,
    }))
    expect(defaultPage.items.map(({ id }) => id)).not.toContain(entryId)

    const restored = await withTenantTransaction(context(), (tx) => store.restore(tx, context(), {
      id: entryId, version: deleted.version,
    }))
    expect(restored).toMatchObject({ status: 'DOUBTED', version: 4, deletedAt: null })
    const included = await withTenantTransaction(context(), (tx) => store.listByProduct(tx, {
      productId: source.productId, includeDoubted: true, limit: 20,
    }))
    expect(included.items.map(({ id }) => id)).toContain(entryId)
  })

  it('rolls back by inserting a new monotonic version and paginates history newest first', async () => {
    const source = await seedSource()
    const entryId = await commitOne(source, 'CREDIBILITY')
    const v1 = await withTenantTransaction(context(), (tx) => store.get(tx, entryId))
    const v2 = await withTenantTransaction(context(), (tx) => store.revise(tx, context(), {
      id: entryId, version: v1!.version, title: 'Reviewed once', body: 'First review', evidenceIds: [],
    }))
    const v3 = await withTenantTransaction(context(), (tx) => store.revise(tx, context(), {
      id: entryId, version: v2.version, title: 'Reviewed twice', body: 'Second review', evidenceIds: [],
    }))
    const rolledBack = await withTenantTransaction(context(), (tx) => store.rollback(tx, context(), {
      id: entryId, version: v3.version, targetVersionId: v2.currentVersion.id,
    }))
    expect(rolledBack).toMatchObject({
      version: 4,
      currentVersion: {
        versionNumber: 4,
        title: 'Reviewed once',
        body: 'First review',
        origin: 'ROLLBACK',
        restoredFromVersionId: v2.currentVersion.id,
      },
    })

    const firstPage = await withTenantTransaction(context(), (tx) => store.history(tx, {
      entryId, limit: 2,
    }))
    expect(firstPage.items.map(({ versionNumber }) => versionNumber)).toEqual([4, 3])
    expect(firstPage.nextCursor).not.toBeNull()
    const secondPage = await withTenantTransaction(context(), (tx) => store.history(tx, {
      entryId, limit: 2, cursor: firstPage.nextCursor!,
    }))
    expect(secondPage.items.map(({ versionNumber }) => versionNumber)).toEqual([2, 1])
    expect(secondPage.nextCursor).toBeNull()
    expect([...firstPage.items, ...secondPage.items][0]).toMatchObject({
      origin: 'ROLLBACK', restoredFromVersionId: v2.currentVersion.id,
    })
  })

  it('preserves a human current version when a later extraction proposes an AI version', async () => {
    const firstSource = await seedSource()
    const entryId = await commitOne(firstSource, 'ROLES')
    const first = await withTenantTransaction(context(), (tx) => store.get(tx, entryId))
    const human = await withTenantTransaction(context(), (tx) => store.revise(tx, context(), {
      id: entryId, version: first!.version, title: 'Human role', body: 'Engineering buyer', evidenceIds: [],
    }))
    const laterSource = await seedSource(firstSource.productId)
    await commitExtraction({
      parseJobId: laterSource.parseJobId,
      productId: laterSource.productId,
      productFileId: laterSource.productFileId,
      entries: [{
        entryId, dimension: 'ROLES', title: 'AI role', body: 'Procurement buyer', confidence: 78,
        evidence: [pageEvidence(1, 'Procurement persona', 80)],
      }],
    })

    const current = await withTenantTransaction(context(), (tx) => store.get(tx, entryId))
    expect(current).toMatchObject({
      version: human.version,
      currentVersion: { id: human.currentVersion.id, title: 'Human role', origin: 'HUMAN_REVISED' },
    })
    const history = await withTenantTransaction(context(), (tx) => store.history(tx, { entryId, limit: 10 }))
    expect(history.items.map(({ versionNumber, origin }) => [versionNumber, origin])).toEqual([
      [3, 'AI_EXTRACTED'], [2, 'HUMAN_REVISED'], [1, 'AI_EXTRACTED'],
    ])
  })

  it('serializes a human revision with a concurrent AI review proposal', async () => {
    const firstSource = await seedSource()
    const entryId = await commitOne(firstSource, 'ADVANTAGES')
    const first = await withTenantTransaction(context(), (tx) => store.get(tx, entryId))
    const human = await withTenantTransaction(context(), (tx) => store.revise(tx, context(), {
      id: entryId, version: first!.version, title: 'Human current', body: 'Human current body', evidenceIds: [],
    }))
    const laterSource = await seedSource(firstSource.productId)
    const aiContext = context()
    const humanContext = context()
    const [ai, revised] = await Promise.all([
      withWorkerTransaction(aiContext, (tx) => store.commitExtraction(tx, aiContext, {
        parseJobId: laterSource.parseJobId,
        productId: laterSource.productId,
        productFileId: laterSource.productFileId,
        entries: [{
          entryId, dimension: 'ADVANTAGES', title: 'AI proposal', body: 'AI proposal body', confidence: 80,
          evidence: [pageEvidence(2, 'AI proposal evidence', 82)],
        }],
      })),
      withTenantTransaction(humanContext, (tx) => store.revise(tx, humanContext, {
        id: entryId, version: human.version, title: 'Human concurrent', body: 'Human concurrent body', evidenceIds: [],
      })),
    ])
    expect(ai.knowledgeVersionCount).toBe(1)
    expect(revised.currentVersion.origin).toBe('HUMAN_REVISED')
    const current = await withTenantTransaction(context(), (tx) => store.get(tx, entryId))
    expect(current!.currentVersion).toMatchObject({ title: 'Human concurrent', origin: 'HUMAN_REVISED' })
    const history = await withTenantTransaction(context(), (tx) => store.history(tx, { entryId, limit: 10 }))
    expect(history.items.map(({ versionNumber }) => versionNumber)).toEqual([4, 3, 2, 1])
  })

  it('isolates tenants and permits exactly one of concurrent optimistic revisions', async () => {
    const source = await seedSource()
    const entryId = await commitOne(source, 'SCENARIOS')
    const current = await withTenantTransaction(context(), (tx) => store.get(tx, entryId))
    const outsider = context(otherTenantId)
    await expect(withTenantTransaction(outsider, (tx) => store.get(tx, entryId))).resolves.toBeNull()
    await expect(withTenantTransaction(outsider, (tx) => store.revise(tx, outsider, {
      id: entryId, version: current!.version, title: 'Cross tenant', body: 'Forbidden', evidenceIds: [],
    }))).rejects.toMatchObject({ code: 'KNOWLEDGE_NOT_FOUND' })

    const attempts = await Promise.allSettled(Array.from({ length: 8 }, (_, index) => {
      const requestContext = context()
      return withTenantTransaction(requestContext, (tx) => store.revise(tx, requestContext, {
        id: entryId,
        version: current!.version,
        title: 'Concurrent review',
        body: `Concurrent review ${index}`,
        evidenceIds: [],
      }))
    }))
    expect(attempts.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
    expect(attempts.filter(({ status }) => status === 'rejected')).toHaveLength(7)
    expect(attempts.filter(({ status }) => status === 'rejected')
      .every((attempt) => attempt.reason instanceof Error
        && (attempt.reason as { code?: string }).code === 'KNOWLEDGE_VERSION_CONFLICT')).toBe(true)
    await expect(admin.knowledgeVersion.count({ where: { entryId } })).resolves.toBe(2)
  })

  function context(selectedTenantId = tenantId): TenantTransactionContext {
    return { tenantId: selectedTenantId, actorId, requestId: randomUUID() }
  }

  async function commitExtraction(input: Parameters<KnowledgeStore['commitExtraction']>[2]) {
    const workerContext = context()
    return withWorkerTransaction(workerContext, (tx) => store.commitExtraction(tx, workerContext, input))
  }

  function withWorkerTransaction<T>(
    transactionContext: TenantTransactionContext,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${transactionContext.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${transactionContext.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${transactionContext.requestId}, true)`
      return callback(tx)
    })
  }

  async function commitOne(
    source: Awaited<ReturnType<typeof seedSource>>,
    dimension: 'FACTS' | 'ADVANTAGES' | 'BENEFITS' | 'ROLES' | 'SCENARIOS' | 'LIMITS' | 'CREDIBILITY',
  ): Promise<string> {
    const committed = await commitExtraction({
      parseJobId: source.parseJobId,
      productId: source.productId,
      productFileId: source.productFileId,
      entries: [{
        dimension, title: `${dimension} title`, body: `${dimension} body`, confidence: 90,
        evidence: [pageEvidence(1, `${dimension} evidence`, 90)],
      }],
    })
    return (await admin.knowledgeVersion.findUniqueOrThrow({ where: { id: committed.versionIds[0]! } })).entryId
  }

  async function seedSource(productId?: string) {
    const product = productId
      ? await admin.product.findUniqueOrThrow({ where: { id: productId } })
      : await admin.product.create({ data: {
        tenantId, name: `Product ${randomUUID()}`, createdById: actorId, updatedById: actorId,
      } })
    const productFileId = randomUUID()
    const upload = await admin.fileUpload.create({ data: {
      tenantId,
      providerKey: 's3',
      providerUploadId: randomUUID(),
      objectKey: `tenants/${tenantId}/uploads/${randomUUID()}/source.pdf`,
      originalName: 'source.pdf',
      declaredMimeType: 'application/pdf',
      declaredSize: 100n,
      detectedMimeType: 'application/pdf',
      verifiedSize: 100n,
      sha256: 'a'.repeat(64),
      status: 'COMPLETED',
      partSize: 5_242_880n,
      partCount: 1,
      expiresAt: new Date(Date.now() + 60_000),
      completedAt: new Date(),
      consumedAt: new Date(),
      consumerType: 'PRODUCT_FILE',
      consumerId: productFileId,
      createdById: actorId,
    } })
    const productFile = await admin.productFile.create({ data: {
      id: productFileId,
      tenantId,
      productId: product.id,
      uploadId: upload.id,
      objectKey: upload.objectKey,
      originalName: upload.originalName,
      mimeType: upload.detectedMimeType!,
      size: upload.verifiedSize!,
      sha256: upload.sha256!,
      kind: 'DOCUMENT',
      status: 'PROCESSING',
      createdById: actorId,
    } })
    const backgroundJob = await admin.backgroundJob.create({ data: {
      tenantId,
      type: 'product.parse.v1',
      businessKey: `parse:${productFile.id}:${randomUUID()}`,
      requestedById: actorId,
      requestId: randomUUID(),
      input: { productFileId: productFile.id },
    } })
    const parseJob = await admin.parseJob.create({ data: {
      tenantId,
      productId: product.id,
      productFileId: productFile.id,
      backgroundJobId: backgroundJob.id,
      pipelineVersion: `v-${randomUUID()}`,
      requestedById: actorId,
    } })
    return { productId: product.id, productFileId: productFile.id, parseJobId: parseJob.id }
  }
})

function pageEvidence(pageNumber: number, excerpt: string, confidence: number) {
  return { locator: { type: 'PAGE' as const, pageNumber }, excerpt, confidence }
}
