import { Prisma } from '../generated/prisma/client.js'
import { JobStore } from '../jobs/job-store.js'

export type GenerationStoreErrorCode =
  | 'GENERATION_NOT_FOUND'
  | 'GENERATION_INVALID'
  | 'GENERATION_INPUT_CONFLICT'
  | 'GENERATION_FENCE_LOST'
  | 'GENERATION_STATE_CONFLICT'

export class GenerationStoreError extends Error {
  constructor(readonly code: GenerationStoreErrorCode) {
    super(code)
    this.name = 'GenerationStoreError'
  }
}

export type CreatePendingGenerationInput = Readonly<{
  jobId: string
  generationRecordId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  businessKey: string
  purpose: 'VALUE_PROPOSITION' | 'EMAIL' | 'LINKEDIN' | 'WHATSAPP' | 'PRODUCT_INTRODUCTION'
  promptTemplateKey: string
  promptTemplateVersion: string
  requestHash: string
  requestSnapshot: Prisma.InputJsonObject
  reservedUnits: bigint
  maxAttempts: number
}>

export type BeginGenerationProcessingInput = Readonly<{
  generationRecordId: string
  generation: number
  providerKey: string
  model: string
  startedAt: Date
}>

export type FinishGenerationProcessingInput = Readonly<{
  generationRecordId: string
  generation: number
  completedAt: Date
  settledUnits: bigint
}> & ({
  outcome: 'SUCCEEDED'
  responseHash: string
  responseSnapshot: Prisma.InputJsonObject
  inputTokens: number
  outputTokens: number
} | {
  outcome: 'FAILED'
  errorCode: string
  inputTokens?: number
  outputTokens?: number
})

export class GenerationStore {
  constructor(private readonly jobs: JobStore) {}

  async createPending(
    tx: Prisma.TransactionClient,
    input: CreatePendingGenerationInput,
    beforeCreate: () => Promise<void> = async () => undefined,
  ) {
    validatePending(input)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.tenantId}:${input.businessKey}`}, ${0n}))`
    const existing = await tx.backgroundJob.findUnique({
      where: { tenantId_type_businessKey: {
        tenantId: input.tenantId, type: 'content.generate-text.v1', businessKey: input.businessKey,
      } },
      include: { generationRecord: true },
    })
    if (existing) {
      if (!existing.generationRecord) throw new GenerationStoreError('GENERATION_INVALID')
      return { created: false as const, job: existing, record: existing.generationRecord }
    }

    await beforeCreate()
    const job = await this.jobs.createContentGenerationJob(tx, input)
    const record = await tx.generationRecord.create({ data: {
      id: input.generationRecordId,
      tenantId: input.tenantId,
      backgroundJobId: job.id,
      purpose: input.purpose,
      promptTemplateKey: input.promptTemplateKey,
      promptTemplateVersion: input.promptTemplateVersion,
      requestHash: input.requestHash,
      requestSnapshot: input.requestSnapshot,
      reservedUnits: input.reservedUnits,
      createdById: input.actorId,
    } })
    return { created: true as const, job, record }
  }

  getById(tx: Prisma.TransactionClient, id: string) {
    return tx.generationRecord.findUnique({ where: { id } })
  }

  getByBackgroundJobId(tx: Prisma.TransactionClient, backgroundJobId: string) {
    return tx.generationRecord.findFirst({ where: { backgroundJobId } })
  }

  async freezeInputs(tx: Prisma.TransactionClient, input: {
    generationRecordId: string
    knowledgeVersionIds: readonly string[]
  }) {
    if (input.knowledgeVersionIds.length === 0 || input.knowledgeVersionIds.length > 128
      || new Set(input.knowledgeVersionIds).size !== input.knowledgeVersionIds.length) {
      throw new GenerationStoreError('GENERATION_INPUT_CONFLICT')
    }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`generation-inputs:${input.generationRecordId}`}, ${0n}))`
    const record = await tx.generationRecord.findUnique({
      where: { id: input.generationRecordId }, select: { id: true, tenantId: true, requestSnapshot: true },
    })
    if (!record) throw new GenerationStoreError('GENERATION_NOT_FOUND')
    const existing = await this.listInputs(tx, input.generationRecordId)
    if (existing.length > 0) {
      if (!sameOrderedInputs(existing, input.knowledgeVersionIds)) {
        throw new GenerationStoreError('GENERATION_INPUT_CONFLICT')
      }
      return existing
    }
    const candidateEntries = await tx.knowledgeVersion.findMany({
      where: { id: { in: [...input.knowledgeVersionIds] } }, select: { entryId: true },
    })
    if (candidateEntries.length !== input.knowledgeVersionIds.length) {
      throw new GenerationStoreError('GENERATION_INPUT_CONFLICT')
    }
    const entryIds = [...new Set(candidateEntries.map(({ entryId }) => entryId))].sort()
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM knowledge_entries
      WHERE id IN (${Prisma.join(entryIds.map((id) => Prisma.sql`${id}::uuid`))})
      ORDER BY id FOR UPDATE
    `)
    const visible = await tx.knowledgeVersion.findMany({
      where: { id: { in: [...input.knowledgeVersionIds] } },
      select: {
        id: true, versionNumber: true, _count: { select: { evidence: true } },
        entry: { select: {
          productId: true, dimension: true, status: true, deletedAt: true, currentVersionNumber: true,
        } },
      },
    })
    const productId = requestProductId(record.requestSnapshot)
    if (visible.length !== input.knowledgeVersionIds.length
      || visible.some((version) => version.entry.productId !== productId
        || version.entry.status !== 'ACTIVE' || version.entry.deletedAt !== null
        || version.entry.currentVersionNumber !== version.versionNumber || version._count.evidence === 0)
      || !visible.some(({ entry }) => entry.dimension === 'FACTS')
      || !visible.some(({ entry }) => entry.dimension === 'ADVANTAGES' || entry.dimension === 'BENEFITS')) {
      throw new GenerationStoreError('GENERATION_INPUT_CONFLICT')
    }
    await tx.generationInput.createMany({ data: input.knowledgeVersionIds.map((knowledgeVersionId, ordinal) => ({
      tenantId: record.tenantId,
      generationRecordId: input.generationRecordId,
      knowledgeVersionId,
      ordinal,
    })) })
    return this.listInputs(tx, input.generationRecordId)
  }

  listInputs(tx: Prisma.TransactionClient, generationRecordId: string) {
    return tx.generationInput.findMany({ where: { generationRecordId }, orderBy: { ordinal: 'asc' } })
  }

  async beginProcessing(tx: Prisma.TransactionClient, input: BeginGenerationProcessingInput) {
    validateGenerationNumber(input.generation)
    if (Number.isNaN(input.startedAt.getTime())) throw new GenerationStoreError('GENERATION_INVALID')
    const locked = await this.lockProcessingState(tx, input.generationRecordId)
    assertFence(locked, input.generation)
    if (locked.generationStatus === 'SUCCEEDED') {
      return tx.generationRecord.findUniqueOrThrow({ where: { id: input.generationRecordId } })
    }
    return tx.generationRecord.update({ where: { id: input.generationRecordId }, data: {
      status: 'RUNNING', providerKey: cleanRequired(input.providerKey, 64), model: cleanRequired(input.model, 160),
      startedAt: input.startedAt, completedAt: null, errorCode: null,
      responseHash: null, responseSnapshot: Prisma.DbNull, inputTokens: null, outputTokens: null, settledUnits: null,
    } })
  }

  async finishProcessing(tx: Prisma.TransactionClient, input: FinishGenerationProcessingInput) {
    validateGenerationNumber(input.generation)
    if (input.settledUnits < 0n || Number.isNaN(input.completedAt.getTime())) {
      throw new GenerationStoreError('GENERATION_INVALID')
    }
    const locked = await this.lockProcessingState(tx, input.generationRecordId)
    assertFence(locked, input.generation)
    if (locked.generationStatus === input.outcome) {
      return tx.generationRecord.findUniqueOrThrow({ where: { id: input.generationRecordId } })
    }
    if (locked.generationStatus !== 'RUNNING') throw new GenerationStoreError('GENERATION_STATE_CONFLICT')
    if (input.outcome === 'FAILED') {
      if (!validOptionalTokenCount(input.inputTokens) || !validOptionalTokenCount(input.outputTokens)) {
        throw new GenerationStoreError('GENERATION_INVALID')
      }
      return tx.generationRecord.update({ where: { id: input.generationRecordId }, data: {
        status: 'FAILED', errorCode: cleanRequired(input.errorCode, 100), completedAt: input.completedAt,
        settledUnits: input.settledUnits,
        ...(input.inputTokens === undefined ? {} : { inputTokens: input.inputTokens }),
        ...(input.outputTokens === undefined ? {} : { outputTokens: input.outputTokens }),
      } })
    }
    if (!/^[a-f0-9]{64}$/u.test(input.responseHash) || !Number.isInteger(input.inputTokens)
      || input.inputTokens < 0 || !Number.isInteger(input.outputTokens) || input.outputTokens < 0) {
      throw new GenerationStoreError('GENERATION_INVALID')
    }
    return tx.generationRecord.update({ where: { id: input.generationRecordId }, data: {
      status: 'SUCCEEDED', responseHash: input.responseHash, responseSnapshot: input.responseSnapshot,
      inputTokens: input.inputTokens, outputTokens: input.outputTokens, settledUnits: input.settledUnits,
      completedAt: input.completedAt, errorCode: null,
    } })
  }

  private async lockProcessingState(tx: Prisma.TransactionClient, generationRecordId: string) {
    const [locked] = await tx.$queryRaw<Array<{
      generationStatus: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED'
      jobGeneration: number
      jobStatus: string
    }>>`
      SELECT record.status::text AS "generationStatus", job.generation AS "jobGeneration", job.status::text AS "jobStatus"
      FROM generation_records record
      JOIN background_jobs job ON job.tenant_id = record.tenant_id AND job.id = record.background_job_id
      WHERE record.id = ${generationRecordId}::uuid
      FOR UPDATE OF record, job
    `
    if (!locked) throw new GenerationStoreError('GENERATION_NOT_FOUND')
    return locked
  }
}

function validatePending(input: CreatePendingGenerationInput): void {
  if (!input.businessKey.trim() || input.businessKey.length > 255 || !/^[a-f0-9]{64}$/u.test(input.requestHash)
    || input.reservedUnits <= 0n || !Number.isInteger(input.maxAttempts) || input.maxAttempts < 1
    || !validRequired(input.promptTemplateKey, 120) || !validRequired(input.promptTemplateVersion, 64)) {
    throw new GenerationStoreError('GENERATION_INVALID')
  }
}

function sameOrderedInputs(
  existing: readonly { knowledgeVersionId: string; ordinal: number }[],
  expected: readonly string[],
): boolean {
  return existing.length === expected.length
    && existing.every((row, ordinal) => row.ordinal === ordinal && row.knowledgeVersionId === expected[ordinal])
}

function assertFence(
  locked: { jobGeneration: number; jobStatus: string },
  generation: number,
): void {
  if (locked.jobGeneration !== generation || locked.jobStatus !== 'RUNNING') {
    throw new GenerationStoreError('GENERATION_FENCE_LOST')
  }
}

function validateGenerationNumber(value: number): void {
  if (!Number.isInteger(value) || value < 0) throw new GenerationStoreError('GENERATION_INVALID')
}

function cleanRequired(value: string, maximum: number): string {
  const cleaned = value.trim()
  if (!cleaned || cleaned.length > maximum) throw new GenerationStoreError('GENERATION_INVALID')
  return cleaned
}

function validRequired(value: string, maximum: number): boolean {
  const cleaned = value.trim()
  return cleaned.length > 0 && cleaned.length <= maximum
}

function validOptionalTokenCount(value: number | undefined): boolean {
  return value === undefined || (Number.isInteger(value) && value >= 0)
}

function requestProductId(snapshot: Prisma.JsonValue): string {
  if (typeof snapshot !== 'object' || snapshot === null || Array.isArray(snapshot)) {
    throw new GenerationStoreError('GENERATION_INVALID')
  }
  const productId = snapshot.productId
  if (typeof productId !== 'string' || !isUuid(productId)) throw new GenerationStoreError('GENERATION_INVALID')
  return productId
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
}
