import { ConflictException, HttpException, Inject, Injectable, NotFoundException } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import {
  AuditService,
  EventStore,
  IdempotencyError,
  IdempotentCommandService,
  OutboxStore,
  Prisma,
  QuotaError,
  QuotaService,
  TEST_JOB_ENTITLEMENT_KEY,
  TEST_JOB_PERIOD_KEY,
  TEST_JOB_QUOTA_AMOUNT,
  jobQuotaOperationKeys,
  sha256,
} from '@aivoya/database'
import type { AuthContext } from '../auth/auth-context.js'

export const SYSTEM_JOBS_NODE_CONFIG = Symbol('SYSTEM_JOBS_NODE_CONFIG')

@Injectable()
export class JobRecoveryService {
  private readonly outbox: OutboxStore
  private readonly events = new EventStore()

  constructor(
    @Inject(IdempotentCommandService)
    private readonly idempotency: IdempotentCommandService,
    @Inject(QuotaService)
    private readonly quota: QuotaService,
    @Inject(AuditService)
    private readonly audit: AuditService,
    @Inject(SYSTEM_JOBS_NODE_CONFIG)
    config: NodeConfig,
  ) {
    const reliable = config.reliability
    this.outbox = new OutboxStore({
      batchSize: reliable.outboxBatchSize,
      leaseMs: reliable.outboxLeaseMs,
      maxAttempts: reliable.outboxMaxAttempts,
      maxAgeMs: reliable.outboxMaxAgeHours * 60 * 60 * 1_000,
      maxDelayMs: reliable.outboxMaxDelayMs,
    })
  }

  async retry(
    auth: AuthContext,
    requestId: string,
    key: string | undefined,
    jobId: string,
    reason: string,
  ) {
    const context = { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
    try {
      return await this.idempotency.execute({
        context,
        scope: `POST /api/v1/system/jobs/${jobId}/retry`,
        idempotencyKey: key,
        method: 'POST',
        routeTemplate: '/api/v1/system/jobs/:id/retry',
        contentType: 'application/json',
        body: { reason },
      }, async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id
          FROM background_jobs
          WHERE id = ${jobId}::uuid
          FOR UPDATE
        `)
        if (locked.length === 0) throw new NotFoundException({ code: 'JOB_NOT_FOUND' })
        const current = await tx.backgroundJob.findUniqueOrThrow({ where: { id: jobId } })
        if (!['DEAD', 'BLOCKED'].includes(current.status)) {
          throw new ConflictException({ code: 'JOB_NOT_RECOVERABLE' })
        }
        const generation = current.generation + 1
        const previousQuotaKeys = jobQuotaOperationKeys(jobId, current.generation)
        const previousReservation = await tx.usageLedger.findUnique({
          where: {
            tenantId_operationKey: {
              tenantId: context.tenantId,
              operationKey: previousQuotaKeys.reserve,
            },
          },
          select: {
            action: true,
            amount: true,
            bucket: { select: { entitlementKey: true, periodKey: true } },
          },
        })
        if (previousReservation?.action === 'RESERVE') {
          const previousSettlement = await tx.usageLedger.findFirst({
            where: {
              tenantId: context.tenantId,
              reserveOperationKey: previousQuotaKeys.reserve,
            },
            select: { id: true },
          })
          if (previousSettlement === null) {
            await this.quota.release(tx, context, {
              operationKey: previousQuotaKeys.release,
              reserveOperationKey: previousQuotaKeys.reserve,
            })
          }
        }
        const quotaSpec = jobRetryQuotaSpec(current.type, previousReservation)
        await this.quota.reserve(tx, context, {
          ...quotaSpec,
          operationKey: jobQuotaOperationKeys(jobId, generation).reserve,
        })
        const updated = await tx.backgroundJob.updateMany({
          where: { id: jobId, generation: current.generation, status: current.status },
          data: {
            generation,
            status: 'ACCEPTED',
            attemptCount: 0,
            progress: 0,
            result: Prisma.DbNull,
            errorCode: null,
            errorMessage: null,
            startedAt: null,
            finishedAt: null,
            heartbeatAt: null,
            resourceVersion: { increment: 1 },
          },
        })
        if (updated.count !== 1) {
          throw new ConflictException({ code: 'JOB_NOT_RECOVERABLE' })
        }
        const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: jobId } })
        await this.outbox.enqueue(tx, {
          tenantId: job.tenantId,
          backgroundJobId: job.id,
          eventType: job.type,
          schemaVersion: 1,
          aggregateType: 'background_job',
          aggregateId: job.id,
          dedupeKey: `job:${job.id}:${generation}`,
          internalPayload: {
            jobId: job.id,
            tenantId: job.tenantId,
            generation,
            type: job.type,
            schemaVersion: 1,
          },
          publicPayload: {},
        })
        await this.events.append(tx, {
          tenantId: job.tenantId,
          visibility: 'TENANT',
          name: 'job.accepted',
          schemaVersion: 1,
          aggregateType: 'background_job',
          aggregateId: job.id,
          resourceVersion: job.resourceVersion,
          publicPayload: { jobId: job.id, status: job.status, generation },
          requestId,
          ...(job.correlationId === null ? {} : { correlationId: job.correlationId }),
          actorId: auth.actorId,
          occurredAt: new Date(),
        })
        await this.audit.append(tx, context, {
          action: 'background_job.manual_retry',
          resourceType: 'background_job',
          resourceId: job.id,
          before: { status: current.status, generation: current.generation },
          after: { status: job.status, generation, reasonHash: sha256(reason) },
          outcome: 'SUCCESS',
        })
        return { statusCode: 202, body: { jobId: job.id, generation, status: 'ACCEPTED' as const } }
      })
    } catch (error: unknown) {
      if (error instanceof IdempotencyError) {
        throw new HttpException({ code: error.code, message: error.message }, error.statusCode)
      }
      if (error instanceof QuotaError && error.code === 'QUOTA_EXCEEDED') {
        throw new ConflictException({ code: error.code })
      }
      if (hasCode(error, 'P2025')) throw new NotFoundException({ code: 'JOB_NOT_FOUND' })
      throw error
    }
  }
}

export function jobRetryQuotaSpec(
  type: string,
  previousReservation: Readonly<{
    action: string
    amount: bigint
    bucket: Readonly<{ entitlementKey: string; periodKey: string }>
  }> | null | undefined,
) {
  if (previousReservation?.action === 'RESERVE') {
    return {
      entitlementKey: previousReservation.bucket.entitlementKey,
      periodKey: previousReservation.bucket.periodKey,
      amount: previousReservation.amount,
    }
  }
  if (type !== 'system.test.echo.v1') {
    throw new ConflictException({ code: 'JOB_QUOTA_RESERVATION_NOT_FOUND' })
  }
  return {
    entitlementKey: TEST_JOB_ENTITLEMENT_KEY,
    periodKey: TEST_JOB_PERIOD_KEY,
    amount: TEST_JOB_QUOTA_AMOUNT,
  }
}

function hasCode(error: unknown, expected: string): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === expected)
}
