import { randomUUID } from 'node:crypto'
import type { NodeConfig } from '@aivoya/config'
import {
  EventStore,
  OutboxStore,
  QuotaService,
  jobQuotaOperationKeys,
  withTenantTransaction,
} from '@aivoya/database'
import {
  FindCustomersRunStore,
  FindCustomersRunStoreError,
  type CreateFindCustomersRunInput,
  type FindCustomersProductInput,
  type FindCustomersRunView,
  type FindCustomersStrategyInput,
} from './find-customers-run.store.js'

const MAX_ATTEMPTS = 3

// Reuse the dev entitlement seeded by db:seed (same bucket content-assets/echo use). The worker's
// JobRunner.succeed() commits this reservation on SUCCESS; without a reservation the commit throws
// QUOTA_RESERVATION_NOT_FOUND and the job loops in RUNNING (design risk #7).
const FIND_CUSTOMERS_ENTITLEMENT_KEY = 'phase0.test.jobs'
const FIND_CUSTOMERS_PERIOD_KEY = 'development'

export type FindCustomersWorkflowContext = Readonly<{
  tenantId: string
  actorId: string
  requestId: string
}>

export type CreateFindCustomersRunRequest = Readonly<{
  product: FindCustomersProductInput
  strategy?: FindCustomersStrategyInput
}>

export type FindCustomersWorkflowErrorCode =
  | 'FIND_CUSTOMERS_INPUT_INVALID'
  | 'FIND_CUSTOMERS_IDEMPOTENCY_CONFLICT'
  | 'FIND_CUSTOMERS_RUN_NOT_FOUND'

export class FindCustomersWorkflowError extends Error {
  constructor(readonly code: FindCustomersWorkflowErrorCode, readonly status: number) {
    super(code)
    this.name = 'FindCustomersWorkflowError'
  }
}

/**
 * Production find-customers workflow: createRun persists the run + enqueues the
 * job through the transactional outbox (the worker's OutboxDispatcher forwards
 * it to BullMQ where FindCustomersProcessor runs 观澜→猎影→知音); getRun reads
 * the persisted view (background_jobs.result once the worker completes). EXACT
 * mirror of ProductionContentAssetWorkflow.createJob but with no artifact store.
 */
export class ProductionFindCustomersWorkflow {
  private readonly store: FindCustomersRunStore
  private readonly quota: QuotaService

  constructor(config: NodeConfig) {
    const reliable = config.reliability
    this.store = new FindCustomersRunStore(
      new OutboxStore({
        batchSize: reliable.outboxBatchSize,
        leaseMs: reliable.outboxLeaseMs,
        maxAttempts: reliable.outboxMaxAttempts,
        maxAgeMs: reliable.outboxMaxAgeHours * 60 * 60 * 1_000,
        maxDelayMs: reliable.outboxMaxDelayMs,
      }),
      new EventStore(),
    )
    this.quota = new QuotaService()
  }

  async createRun(
    context: FindCustomersWorkflowContext,
    input: CreateFindCustomersRunRequest,
    options: Readonly<{ idempotencyKey: string }>,
  ): Promise<Readonly<{ view: FindCustomersRunView; replayed: boolean }>> {
    const findCustomersRunId = randomUUID()
    try {
      const created = await withTenantTransaction(context, async (tx) => {
        const storeInput: CreateFindCustomersRunInput = {
          tenantId: context.tenantId,
          actorId: context.actorId,
          requestId: context.requestId,
          correlationId: context.requestId,
          idempotencyKey: options.idempotencyKey,
          findCustomersRunId,
          product: input.product,
          ...(input.strategy ? { strategy: input.strategy } : {}),
          maxAttempts: MAX_ATTEMPTS,
        }
        const result = await this.store.createOrReplay(tx, storeInput)
        // Reserve quota (idempotent by operationKey) so the worker can commit it on success.
        await this.quota.reserve(tx, context, {
          entitlementKey: FIND_CUSTOMERS_ENTITLEMENT_KEY,
          periodKey: FIND_CUSTOMERS_PERIOD_KEY,
          amount: 1n,
          operationKey: jobQuotaOperationKeys(result.jobId, 0).reserve,
        })
        return result
      })
      const view = await withTenantTransaction(context, (tx) => this.store.getView(tx, created.jobId))
      return { view, replayed: created.replayed }
    } catch (error) {
      throw mapStoreError(error)
    }
  }

  async getRun(context: FindCustomersWorkflowContext, jobId: string): Promise<FindCustomersRunView> {
    try {
      return await withTenantTransaction(context, (tx) => this.store.getView(tx, jobId))
    } catch (error) {
      throw mapStoreError(error)
    }
  }
}

function mapStoreError(error: unknown): unknown {
  if (error instanceof FindCustomersWorkflowError) return error
  if (error instanceof FindCustomersRunStoreError) {
    if (error.code === 'FIND_CUSTOMERS_RUN_NOT_FOUND') {
      return new FindCustomersWorkflowError(error.code, 404)
    }
    if (error.code === 'FIND_CUSTOMERS_IDEMPOTENCY_CONFLICT') {
      return new FindCustomersWorkflowError(error.code, 409)
    }
    return new FindCustomersWorkflowError('FIND_CUSTOMERS_INPUT_INVALID', 400)
  }
  if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
    return new FindCustomersWorkflowError('FIND_CUSTOMERS_RUN_NOT_FOUND', 404)
  }
  return error
}
