import { randomUUID } from 'node:crypto'
import { ConflictException, HttpException, Inject, Injectable, NotFoundException } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import type { JobView } from '@aivoya/contracts'
import {
  AuditService,
  EventStore,
  IdempotencyError,
  IdempotentCommandService,
  JobStore,
  OutboxStore,
  QuotaError,
  QuotaService,
  TEST_JOB_ENTITLEMENT_KEY,
  TEST_JOB_PERIOD_KEY,
  TEST_JOB_QUOTA_AMOUNT,
  jobQuotaOperationKeys,
  sha256,
  withTenantTransaction,
} from '@aivoya/database'
import type { AuthContext } from '../auth/auth-context.js'

export const SYSTEM_TEST_NODE_CONFIG = Symbol('SYSTEM_TEST_NODE_CONFIG')
export const TEST_JOB_COMMAND_HOOK = Symbol('TEST_JOB_COMMAND_HOOK')

export type TestJobCommandHook = Readonly<{
  createJobId?: () => string
  afterQuotaReserve?: () => Promise<void>
}>

@Injectable()
export class TestJobsService {
  private readonly jobs: JobStore

  constructor(
    @Inject(IdempotentCommandService)
    private readonly idempotency: IdempotentCommandService,
    @Inject(QuotaService)
    private readonly quota: QuotaService,
    @Inject(AuditService)
    private readonly audit: AuditService,
    @Inject(SYSTEM_TEST_NODE_CONFIG)
    private readonly config: NodeConfig,
    @Inject(TEST_JOB_COMMAND_HOOK)
    private readonly hook: TestJobCommandHook,
  ) {
    const reliable = config.reliability
    this.jobs = new JobStore(new OutboxStore({
      batchSize: reliable.outboxBatchSize,
      leaseMs: reliable.outboxLeaseMs,
      maxAttempts: reliable.outboxMaxAttempts,
      maxAgeMs: reliable.outboxMaxAgeHours * 60 * 60 * 1_000,
      maxDelayMs: reliable.outboxMaxDelayMs,
    }), new EventStore())
  }

  async create(
    auth: AuthContext,
    requestId: string,
    key: string | undefined,
    body: { text: string },
  ) {
    const context = { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
    try {
      return await this.idempotency.execute({
        context,
        scope: 'POST /api/v1/dev/test-jobs',
        idempotencyKey: key,
        method: 'POST',
        routeTemplate: '/api/v1/dev/test-jobs',
        contentType: 'application/json',
        body,
      }, async (tx) => {
        const jobId = this.hook.createJobId?.() ?? randomUUID()
        await this.quota.reserve(tx, context, {
          entitlementKey: TEST_JOB_ENTITLEMENT_KEY,
          periodKey: TEST_JOB_PERIOD_KEY,
          amount: TEST_JOB_QUOTA_AMOUNT,
          operationKey: jobQuotaOperationKeys(jobId, 0).reserve,
        })
        await this.hook.afterQuotaReserve?.()
        const job = await this.jobs.createEchoJob(tx, {
          ...context,
          jobId,
          correlationId: randomUUID(),
          businessKey: `echo:${sha256(key ?? '')}`,
          text: body.text,
          maxAttempts: this.config.reliability.jobAttempts,
        })
        await this.audit.append(tx, context, {
          action: 'JOB_ACCEPTED',
          resourceType: 'background_job',
          resourceId: job.id,
          outcome: 'SUCCESS',
          after: { type: job.type, status: job.status, generation: job.generation },
        })
        return {
          statusCode: 202,
          body: { jobId: job.id, status: 'ACCEPTED' as const },
          headers: { location: `/api/v1/dev/test-jobs/${job.id}` },
        }
      })
    } catch (error: unknown) {
      if (error instanceof IdempotencyError) {
        throw new HttpException({ code: error.code, message: error.message }, error.statusCode)
      }
      if (error instanceof QuotaError && error.code === 'QUOTA_EXCEEDED') {
        throw new ConflictException({ code: error.code })
      }
      throw error
    }
  }

  async get(auth: AuthContext, requestId: string, id: string): Promise<JobView> {
    try {
      return await withTenantTransaction(
        { tenantId: auth.tenantId, actorId: auth.actorId, requestId },
        (tx) => this.jobs.getView(tx, id),
      )
    } catch (error: unknown) {
      if (hasCode(error, 'P2025')) throw new NotFoundException({ code: 'JOB_NOT_FOUND' })
      throw error
    }
  }
}

function hasCode(error: unknown, expected: string): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === expected)
}
