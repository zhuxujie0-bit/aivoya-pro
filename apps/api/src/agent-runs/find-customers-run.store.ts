import { Prisma } from '@aivoya/database'
import { EventStore, OutboxStore, sha256 } from '@aivoya/database'

/**
 * Canonical background job type for the find-customers agent chain
 * (观澜→猎影→知音). Declared here as a local constant so this store compiles
 * ahead of the Integrate agent's shared edit that adds it to
 * `@aivoya/contracts` jobTypeSchema. The BackgroundJob.type column is a plain
 * VarChar(120) (see packages/database schema.prisma), so writing this string
 * needs no contract change to persist — only the runtime envelope validation
 * in the worker relies on the enum, which Integrate wires up.
 */
export const FIND_CUSTOMERS_JOB_TYPE = 'agent.find-customers.v1' as const
export type FindCustomersJobType = typeof FIND_CUSTOMERS_JOB_TYPE

export const FIND_CUSTOMERS_SCHEMA_VERSION = 1

export type FindCustomersRunStoreErrorCode =
  | 'FIND_CUSTOMERS_INPUT_INVALID'
  | 'FIND_CUSTOMERS_IDEMPOTENCY_CONFLICT'
  | 'FIND_CUSTOMERS_RUN_NOT_FOUND'

export class FindCustomersRunStoreError extends Error {
  constructor(readonly code: FindCustomersRunStoreErrorCode, message?: string) {
    super(message ?? code)
    this.name = 'FindCustomersRunStoreError'
  }
}

/**
 * The 析微(xiwei) product knowledge the web already computed, passed through
 * verbatim as the chain seed (NOT recomputed in the worker).
 */
export type FindCustomersProductInput = Readonly<{
  productName: string
  confidence: number
  summary: string
  knowledge: Readonly<{
    facts: readonly string[]
    advantages: readonly string[]
    benefits: readonly string[]
    roles: readonly string[]
    scenarios: readonly string[]
    limits: readonly string[]
    credibility: readonly string[]
  }>
}>

export type FindCustomersStrategyInput = Readonly<{
  targetMarkets?: ReadonlyArray<Readonly<{ country: string; reason: string }>> | undefined
  searchKeywords?: readonly string[] | undefined
}>

export type CreateFindCustomersRunInput = Readonly<{
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  idempotencyKey: string
  findCustomersRunId: string
  product: FindCustomersProductInput
  strategy?: FindCustomersStrategyInput
  maxAttempts: number
}>

export type FindCustomersRunCreated = Readonly<{
  jobId: string
  findCustomersRunId: string
  status: string
  replayed: boolean
}>

/**
 * Read-back view of a find-customers run. `result` is the raw JSON persisted by
 * the worker to background_jobs.result (shape validated end-to-end by the
 * worker's findCustomersJobResultSchema); the web poll adapts it into the
 * existing growth-run agent-card shape.
 */
export type FindCustomersRunView = Readonly<{
  jobId: string
  findCustomersRunId: string
  type: FindCustomersJobType
  status: string
  generation: number
  attempts: number
  progress: number
  result: Prisma.JsonValue | null
  errorCode: string | null
  createdAt: string
  updatedAt: string
}>

/**
 * FindCustomersRunStore — analogous to ContentAssetWorkflowStore but with no
 * artifact/checkpoint tables. It persists a background_jobs row (type
 * 'agent.find-customers.v1', status ACCEPTED, input=envelope payload), enqueues
 * one outbox event (which the worker's OutboxDispatcher forwards to BullMQ), and
 * appends a job.accepted system event — the exact enqueue ceremony JobStore and
 * ProductionContentAssetWorkflow use. Idempotency is keyed by
 * (tenantId, type, businessKey) where businessKey embeds sha256(idempotencyKey):
 * a duplicate create replays the existing job instead of throwing.
 */
export class FindCustomersRunStore {
  constructor(
    private readonly outbox: OutboxStore,
    private readonly events: EventStore,
  ) {}

  async createOrReplay(
    tx: Prisma.TransactionClient,
    input: CreateFindCustomersRunInput,
  ): Promise<FindCustomersRunCreated> {
    const idempotencyKeyHash = sha256(input.idempotencyKey)
    const businessKey = `find-customers:${idempotencyKeyHash}`

    const existing = await tx.backgroundJob.findUnique({
      where: {
        tenantId_type_businessKey: {
          tenantId: input.tenantId,
          type: FIND_CUSTOMERS_JOB_TYPE,
          businessKey,
        },
      },
    })
    if (existing) {
      const runId = findCustomersRunIdOf(existing.input)
      return {
        jobId: existing.id,
        findCustomersRunId: runId ?? input.findCustomersRunId,
        status: existing.status,
        replayed: true,
      }
    }

    const envelopePayload = toEnvelopePayload(input)
    let job
    try {
      job = await tx.backgroundJob.create({
        data: {
          id: input.findCustomersRunId,
          tenantId: input.tenantId,
          type: FIND_CUSTOMERS_JOB_TYPE,
          businessKey,
          status: 'ACCEPTED',
          requestedById: input.actorId,
          requestId: input.requestId,
          correlationId: input.correlationId,
          input: envelopePayload,
          maxAttempts: input.maxAttempts,
        },
      })
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Raced with a concurrent create carrying the same idempotency key.
        const raced = await tx.backgroundJob.findUnique({
          where: {
            tenantId_type_businessKey: {
              tenantId: input.tenantId,
              type: FIND_CUSTOMERS_JOB_TYPE,
              businessKey,
            },
          },
        })
        if (raced) {
          const runId = findCustomersRunIdOf(raced.input)
          return {
            jobId: raced.id,
            findCustomersRunId: runId ?? input.findCustomersRunId,
            status: raced.status,
            replayed: true,
          }
        }
      }
      throw new FindCustomersRunStoreError('FIND_CUSTOMERS_IDEMPOTENCY_CONFLICT')
    }

    await this.outbox.enqueue(tx, {
      tenantId: input.tenantId,
      backgroundJobId: job.id,
      eventType: FIND_CUSTOMERS_JOB_TYPE,
      schemaVersion: FIND_CUSTOMERS_SCHEMA_VERSION,
      aggregateType: 'background_job',
      aggregateId: job.id,
      dedupeKey: `job:${job.id}:0`,
      internalPayload: {
        jobId: job.id,
        tenantId: input.tenantId,
        generation: 0,
        type: FIND_CUSTOMERS_JOB_TYPE,
        schemaVersion: FIND_CUSTOMERS_SCHEMA_VERSION,
      },
      publicPayload: {},
    })

    await this.events.append(tx, {
      tenantId: input.tenantId,
      visibility: 'TENANT',
      name: 'job.accepted',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: job.id,
      resourceVersion: 0,
      publicPayload: { jobId: job.id, type: job.type, status: job.status },
      requestId: input.requestId,
      correlationId: input.correlationId,
      actorId: input.actorId,
      occurredAt: job.createdAt,
    })

    return {
      jobId: job.id,
      findCustomersRunId: input.findCustomersRunId,
      status: job.status,
      replayed: false,
    }
  }

  async getView(tx: Prisma.TransactionClient, jobId: string): Promise<FindCustomersRunView> {
    const job = await tx.backgroundJob.findUnique({ where: { id: jobId } })
    if (!job || job.type !== FIND_CUSTOMERS_JOB_TYPE) {
      throw new FindCustomersRunStoreError('FIND_CUSTOMERS_RUN_NOT_FOUND')
    }
    const runId = findCustomersRunIdOf(job.input) ?? job.id
    return {
      jobId: job.id,
      findCustomersRunId: runId,
      type: FIND_CUSTOMERS_JOB_TYPE,
      status: job.status,
      generation: job.generation,
      attempts: job.attemptCount,
      progress: job.progress,
      result: job.result ?? null,
      errorCode: job.errorCode ?? null,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    }
  }
}

function toEnvelopePayload(input: CreateFindCustomersRunInput): Prisma.InputJsonObject {
  const payload: Prisma.InputJsonObject = {
    findCustomersRunId: input.findCustomersRunId,
    product: {
      productName: input.product.productName,
      confidence: input.product.confidence,
      summary: input.product.summary,
      knowledge: {
        facts: [...input.product.knowledge.facts],
        advantages: [...input.product.knowledge.advantages],
        benefits: [...input.product.knowledge.benefits],
        roles: [...input.product.knowledge.roles],
        scenarios: [...input.product.knowledge.scenarios],
        limits: [...input.product.knowledge.limits],
        credibility: [...input.product.knowledge.credibility],
      },
    },
  }
  if (input.strategy) {
    const strategy: Prisma.InputJsonObject = {
      ...(input.strategy.targetMarkets
        ? {
            targetMarkets: input.strategy.targetMarkets.map((market) => ({
              country: market.country,
              reason: market.reason,
            })),
          }
        : {}),
      ...(input.strategy.searchKeywords
        ? { searchKeywords: [...input.strategy.searchKeywords] }
        : {}),
    }
    return { ...payload, strategy }
  }
  return payload
}

function findCustomersRunIdOf(input: Prisma.JsonValue): string | undefined {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const value = (input as Record<string, unknown>).findCustomersRunId
    if (typeof value === 'string') return value
  }
  return undefined
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
  )
}
