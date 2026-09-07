import {
  productEvidenceBusinessOutcomeSchema,
  productEvidenceRequestSnapshotSchema,
  productEvidenceResultSnapshotSchema,
  productPrepareEvidenceJobInputSchema,
  productPrepareEvidenceJobResultSchema,
  type ProductEvidenceBusinessOutcome,
  type ProductEvidenceProfile,
  type ProductEvidenceRequestSnapshot,
  type ProductEvidenceResultSnapshot,
  type ProductPrepareEvidenceJobResult,
} from '@aivoya/contracts'
import type { Prisma } from '../generated/prisma/client.js'
import { canonicalValueHash } from '../idempotency/canonical-request.js'
import { JobStore } from '../jobs/job-store.js'

export type ProductJobStoreErrorCode =
  | 'PRODUCT_NOT_FOUND'
  | 'PRODUCT_ARCHIVED'
  | 'PRODUCT_FILE_NOT_FOUND'
  | 'PRODUCT_FILE_UNAVAILABLE'
  | 'PRODUCT_EVIDENCE_RESULT_NOT_FOUND'
  | 'PRODUCT_EVIDENCE_RESULT_CONFLICT'

export class ProductJobStoreError extends Error {
  constructor(readonly code: ProductJobStoreErrorCode) {
    super(code)
    this.name = 'ProductJobStoreError'
  }
}

export type CreateParseJobInput = Readonly<{
  jobId: string
  parseJobId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  productId: string
  productFileId: string
  pipelineVersion: string
  maxAttempts: number
}>

export type CreateEvidencePreparationJobInput = Readonly<{
  jobId: string
  parseJobId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  productId: string
  productFileId: string
  profiles: readonly ProductEvidenceProfile[]
  parserVersion: string
  preprocessVersion: string
  modelVersion: string
  promptVersion: string
  maxAttempts: number
}>

export function normalizeProductEvidenceRequestSnapshot(input: {
  tenantId: string
  productId: string
  productFileId: string
  sourceFileSha256: string
  profiles: readonly ProductEvidenceProfile[]
  parserVersion: string
  preprocessVersion: string
  modelVersion: string
  promptVersion: string
}): ProductEvidenceRequestSnapshot {
  return productEvidenceRequestSnapshotSchema.parse({
    tenantId: input.tenantId,
    productId: input.productId,
    productFileId: input.productFileId,
    sourceFileSha256: input.sourceFileSha256,
    profiles: [...input.profiles].sort(),
    parserVersion: input.parserVersion,
    preprocessVersion: input.preprocessVersion,
    modelVersion: input.modelVersion,
    promptVersion: input.promptVersion,
  })
}

export function computeProductEvidenceRequestFingerprint(snapshot: ProductEvidenceRequestSnapshot): string {
  return canonicalValueHash(snapshot)
}

export class ProductJobStore {
  constructor(private readonly jobs: JobStore) {}

  async createParseJob(
    tx: Prisma.TransactionClient,
    input: CreateParseJobInput,
    beforeCreate: () => Promise<void> = async () => undefined,
  ) {
    const businessKey = `product-parse:${input.productFileId}:${input.pipelineVersion}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.tenantId}:${businessKey}`}, ${0n}))`

    const [product] = await tx.$queryRaw<Array<{ id: string; status: 'ACTIVE' | 'ARCHIVED' }>>`
      SELECT id, status::text AS status
      FROM products
      WHERE id = ${input.productId}::uuid
      FOR UPDATE
    `
    if (!product) throw new ProductJobStoreError('PRODUCT_NOT_FOUND')
    if (product.status !== 'ACTIVE') throw new ProductJobStoreError('PRODUCT_ARCHIVED')

    const file = await tx.productFile.findFirst({
      where: { id: input.productFileId, productId: input.productId, deletedAt: null },
      select: { id: true, status: true },
    })
    if (!file) throw new ProductJobStoreError('PRODUCT_FILE_NOT_FOUND')

    const existing = await tx.parseJob.findFirst({
      where: {
        tenantId: input.tenantId,
        productFileId: input.productFileId,
        pipelineVersion: input.pipelineVersion,
        requestFingerprint: null,
      },
      include: { backgroundJob: true },
    })
    if (existing) return { created: false as const, parseJob: existing, job: existing.backgroundJob }
    if (!['READY', 'PARSED', 'FAILED'].includes(file.status)) {
      throw new ProductJobStoreError('PRODUCT_FILE_UNAVAILABLE')
    }

    await beforeCreate()

    const job = await this.jobs.createProductParseJob(tx, {
      ...input,
      businessKey,
    })
    const parseJob = await tx.parseJob.create({ data: {
      id: input.parseJobId,
      tenantId: input.tenantId,
      productId: input.productId,
      productFileId: input.productFileId,
      backgroundJobId: job.id,
      pipelineVersion: input.pipelineVersion,
      requestedById: input.actorId,
    } })
    return { created: true as const, parseJob, job }
  }

  async createEvidencePreparationJob(
    tx: Prisma.TransactionClient,
    input: CreateEvidencePreparationJobInput,
    beforeCreate: () => Promise<void> = async () => undefined,
  ) {
    const request = productPrepareEvidenceJobInputSchema.parse({
      parseJobId: input.parseJobId,
      profiles: [...input.profiles],
      parserVersion: input.parserVersion,
      preprocessVersion: input.preprocessVersion,
      modelVersion: input.modelVersion,
      promptVersion: input.promptVersion,
    })

    // Serialize all preparations for one file. This lock is intentionally independent of the
    // request fingerprint so a changed file identity cannot race an older preparation.
    const fileBusinessKey = `product-evidence:${input.productFileId}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.tenantId}:${fileBusinessKey}`}, ${0n}))`

    const [product] = await tx.$queryRaw<Array<{ id: string; status: 'ACTIVE' | 'ARCHIVED' }>>`
      SELECT id, status::text AS status
      FROM products
      WHERE id = ${input.productId}::uuid
      FOR UPDATE
    `
    if (!product) throw new ProductJobStoreError('PRODUCT_NOT_FOUND')
    if (product.status !== 'ACTIVE') throw new ProductJobStoreError('PRODUCT_ARCHIVED')

    const file = await tx.productFile.findFirst({
      where: { tenantId: input.tenantId, id: input.productFileId, productId: input.productId, deletedAt: null },
      select: { id: true, status: true, sha256: true },
    })
    if (!file) throw new ProductJobStoreError('PRODUCT_FILE_NOT_FOUND')
    if (!['READY', 'PARSED', 'FAILED'].includes(file.status)) {
      throw new ProductJobStoreError('PRODUCT_FILE_UNAVAILABLE')
    }

    const requestSnapshot = normalizeProductEvidenceRequestSnapshot({
      tenantId: input.tenantId,
      productId: input.productId,
      productFileId: input.productFileId,
      sourceFileSha256: file.sha256,
      profiles: request.profiles,
      parserVersion: request.parserVersion,
      preprocessVersion: request.preprocessVersion,
      modelVersion: request.modelVersion,
      promptVersion: request.promptVersion,
    })
    const requestFingerprint = computeProductEvidenceRequestFingerprint(requestSnapshot)
    const existing = await tx.parseJob.findFirst({
      where: {
        tenantId: input.tenantId,
        productFileId: input.productFileId,
        requestFingerprint,
      },
      include: { backgroundJob: true },
    })
    if (existing) return { created: false as const, parseJob: existing, job: existing.backgroundJob }

    await beforeCreate()

    const job = await this.jobs.createProductEvidencePreparationJob(tx, {
      ...input,
      businessKey: `product-evidence:${input.productFileId}:${requestFingerprint}`,
      profiles: requestSnapshot.profiles,
      parserVersion: requestSnapshot.parserVersion,
      preprocessVersion: requestSnapshot.preprocessVersion,
      modelVersion: requestSnapshot.modelVersion,
      promptVersion: requestSnapshot.promptVersion,
    })
    const parseJob = await tx.parseJob.create({ data: {
      id: input.parseJobId,
      tenantId: input.tenantId,
      productId: input.productId,
      productFileId: input.productFileId,
      backgroundJobId: job.id,
      pipelineVersion: 'v2',
      requestedById: input.actorId,
      requestFingerprint,
      requestSnapshot: requestSnapshot as Prisma.InputJsonObject,
    } })
    return { created: true as const, parseJob, job }
  }

  /**
   * Records the processor's immutable business result. The result is deliberately not enriched or
   * assigned a confidence value here; that is the processor's evidence contract responsibility.
   */
  async completeEvidenceJob(
    tx: Prisma.TransactionClient,
    input: {
      parseJobId: string
      resultSnapshot: unknown
      businessOutcome: ProductEvidenceBusinessOutcome
    },
  ) {
    const outcome = productEvidenceBusinessOutcomeSchema.parse(input.businessOutcome)
    // Parse the public result first, then the complete immutable hard-evidence snapshot. The
    // former guards the job-facing result shape; the latter ensures every persisted source block
    // remains available for replay and semantic citations.
    const publicResult = productPrepareEvidenceJobResultSchema.parse(input.resultSnapshot)
    const resultSnapshot = productEvidenceResultSnapshotSchema.parse(publicResult)
    if (resultSnapshot.businessOutcome !== outcome) {
      throw new ProductJobStoreError('PRODUCT_EVIDENCE_RESULT_CONFLICT')
    }
    const existing = await tx.parseJob.findFirst({
      where: { id: input.parseJobId, requestFingerprint: { not: null } },
    })
    if (!existing) throw new ProductJobStoreError('PRODUCT_EVIDENCE_RESULT_NOT_FOUND')
    const requestSnapshot = productEvidenceRequestSnapshotSchema.safeParse(existing.requestSnapshot)
    if (!requestSnapshot.success
      || existing.pipelineVersion !== 'v2'
      || resultSnapshot.parseJobId !== input.parseJobId
      || resultSnapshot.tenantId !== requestSnapshot.data.tenantId
      || resultSnapshot.productId !== requestSnapshot.data.productId
      || resultSnapshot.productFileId !== requestSnapshot.data.productFileId
      || resultSnapshot.sourceFileSha256 !== requestSnapshot.data.sourceFileSha256
      || resultSnapshot.profiles.length !== requestSnapshot.data.profiles.length
      || resultSnapshot.profiles.some((profile, index) => profile !== requestSnapshot.data.profiles[index])) {
      throw new ProductJobStoreError('PRODUCT_EVIDENCE_RESULT_CONFLICT')
    }
    const resultFingerprint = canonicalValueHash(resultSnapshot)
    if (existing.resultSnapshot !== null) {
      if (existing.resultFingerprint !== resultFingerprint || existing.businessOutcome !== outcome) {
        throw new ProductJobStoreError('PRODUCT_EVIDENCE_RESULT_CONFLICT')
      }
      await this.markFileParsed(tx, existing.tenantId, existing.productFileId)
      return existing
    }
    const updated = await tx.parseJob.update({
      where: { id: input.parseJobId },
      data: {
        resultSnapshot: resultSnapshot as Prisma.InputJsonObject,
        resultFingerprint,
        businessOutcome: outcome,
      },
    })
    await this.markFileParsed(tx, existing.tenantId, existing.productFileId)
    return updated
  }

  /**
   * Evidence v2 completion is the v2 pipeline's "parsed" moment: mirror the v1
   * semantics by promoting the source ProductFile to PARSED so downstream gates
   * (content-asset generation, detail-page state) see a finished file. Only
   * READY/PROCESSING are promoted — a FAILED or already-PARSED file is left alone.
   */
  private async markFileParsed(
    tx: Prisma.TransactionClient,
    tenantId: string,
    productFileId: string,
  ): Promise<void> {
    await tx.productFile.updateMany({
      where: { tenantId, id: productFileId, status: { in: ['READY', 'PROCESSING'] } },
      data: { status: 'PARSED' },
    })
  }

  /** Backward-compatible name used by the initial V2 processor integration. */
  async recordEvidenceResult(
    tx: Prisma.TransactionClient,
    input: {
      parseJobId: string
      resultSnapshot: ProductPrepareEvidenceJobResult | ProductEvidenceResultSnapshot
      businessOutcome: ProductEvidenceBusinessOutcome
    },
  ) {
    return this.completeEvidenceJob(tx, input)
  }

  async listParseJobs(tx: Prisma.TransactionClient, input: {
    productId: string
    limit: number
    cursor?: string | undefined
  }) {
    const product = await tx.product.findUnique({ where: { id: input.productId }, select: { id: true } })
    if (!product) throw new ProductJobStoreError('PRODUCT_NOT_FOUND')
    const cursor = input.cursor ? decodeCursor(input.cursor) : undefined
    if (cursor) {
      const anchor = await tx.parseJob.findFirst({
        where: { id: cursor.id, productId: input.productId },
        select: { createdAt: true },
      })
      if (!anchor || anchor.createdAt.toISOString() !== cursor.createdAt.toISOString()) {
        throw new RangeError('INVALID_CURSOR')
      }
    }
    const rows = await tx.parseJob.findMany({
      where: { productId: input.productId },
      ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: input.limit + 1,
      include: { backgroundJob: true },
    })
    const hasMore = rows.length > input.limit
    const items = hasMore ? rows.slice(0, input.limit) : rows
    const itemsWithImageProgress = await Promise.all(items.map(async (row) => ({
      ...row,
      imageProgress: await this.jobs.getImageProgress(tx, row.backgroundJob.id),
    })))
    const last = items.at(-1)
    return {
      items: itemsWithImageProgress,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    }
  }
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id })).toString('base64url')
}

function decodeCursor(value: string): { createdAt: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { createdAt?: unknown; id?: unknown }
    const createdAt = new Date(String(parsed.createdAt))
    if (Number.isNaN(createdAt.getTime()) || typeof parsed.id !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(parsed.id)) {
      throw new Error()
    }
    return { createdAt, id: parsed.id }
  } catch {
    throw new RangeError('INVALID_CURSOR')
  }
}
