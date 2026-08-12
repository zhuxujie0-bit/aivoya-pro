import {
  DiscoveryJobStore,
  DiscoveryJobStoreError,
  DiscoveryScheduleStore,
  DiscoveryScheduleStoreError,
  discoveryScheduleOccurrenceIdentities,
  materializeDiscoverySchedulePayload,
  withTenantTransaction,
  type DiscoveryScheduleClaim,
  type DiscoverySchedulePolicyFailureCode,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'

export type DiscoveryScheduleMaterializationResult = 'ADMITTED' | 'SKIPPED' | 'PAUSED' | 'RETRY'

type TransactionRunner = <T>(
  context: TenantTransactionContext,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>

export type DiscoveryScheduleMaterializerDependencies = Readonly<{
  schedules: Pick<DiscoveryScheduleStore, 'assertActiveRequester' | 'recordAdmitted' | 'settlePolicyFailure'>
  discoveryJobs: Pick<DiscoveryJobStore, 'createDiscoveryJob'>
  transactionRunner?: TransactionRunner
  now?: () => Date
}>

export class DiscoveryScheduleMaterializer {
  private readonly runTransaction: TransactionRunner
  private readonly clock: () => Date

  constructor(private readonly dependencies: DiscoveryScheduleMaterializerDependencies) {
    this.runTransaction = dependencies.transactionRunner ?? withTenantTransaction
    this.clock = dependencies.now ?? (() => new Date())
  }

  async materialize(
    claim: DiscoveryScheduleClaim,
    signal?: AbortSignal,
  ): Promise<DiscoveryScheduleMaterializationResult> {
    if (signal?.aborted) return 'RETRY'

    let identities: ReturnType<typeof discoveryScheduleOccurrenceIdentities>
    let payload: ReturnType<typeof materializeDiscoverySchedulePayload>
    try {
      if (!isValidDate(this.clock())) return 'RETRY'
      identities = discoveryScheduleOccurrenceIdentities({
        tenantId: claim.tenantId,
        scheduleId: claim.scheduleId,
        revision: claim.revision,
        scheduledFor: claim.scheduledFor,
      })
      payload = materializeDiscoverySchedulePayload(claim.requestTemplate, claim.scheduledFor)
    } catch {
      return 'RETRY'
    }

    const context: TenantTransactionContext = {
      tenantId: claim.tenantId,
      actorId: claim.createdById,
      requestId: identities.occurrenceId,
    }

    try {
      await this.runTransaction(context, async (tx) => {
        await this.dependencies.schedules.assertActiveRequester(tx, claim)
        const discoveryJob = await this.dependencies.discoveryJobs.createDiscoveryJob(tx, {
          jobId: identities.jobId,
          discoveryRequestId: identities.discoveryRequestId,
          tenantId: claim.tenantId,
          actorId: claim.createdById,
          requestId: identities.occurrenceId,
          correlationId: identities.occurrenceId,
          maxAttempts: claim.maxAttempts,
          payload,
        })
        const admissionNow = this.freshLeaseTime(claim)
        if (!admissionNow) {
          throw new DiscoveryScheduleStoreError('DISCOVERY_SCHEDULE_LEASE_LOST')
        }
        if (discoveryJob.created) {
          await this.dependencies.schedules.recordAdmitted(tx, claim, identities, admissionNow)
        }
      })
      return 'ADMITTED'
    } catch (error: unknown) {
      const policyCode = stablePolicyCode(error)
      if (!policyCode || signal?.aborted) return 'RETRY'
      try {
        return await this.runTransaction(context, async (tx) => {
          const settlementNow = this.freshLeaseTime(claim)
          if (!settlementNow) return 'RETRY'
          return this.dependencies.schedules.settlePolicyFailure(tx, claim, policyCode, settlementNow)
        })
      } catch {
        return 'RETRY'
      }
    }
  }

  private freshLeaseTime(claim: DiscoveryScheduleClaim): Date | null {
    const now = this.clock()
    return isValidDate(now)
      && isValidDate(claim.leaseUntil)
      && now.getTime() < claim.leaseUntil.getTime()
      ? now
      : null
  }
}

function isValidDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime())
}

function stablePolicyCode(error: unknown): DiscoverySchedulePolicyFailureCode | null {
  if (error instanceof DiscoveryScheduleStoreError) {
    return error.code === 'REQUESTER_INACTIVE' ? error.code : null
  }
  if (!(error instanceof DiscoveryJobStoreError)) return null
  switch (error.code) {
    case 'DISCOVERY_QUOTA_EXCEEDED':
    case 'DISCOVERY_RATE_LIMITED':
    case 'DISCOVERY_FEATURE_DISABLED':
    case 'DISCOVERY_QUOTA_NOT_CONFIGURED':
    case 'DISCOVERY_RATE_LIMIT_NOT_CONFIGURED':
      return error.code
    default:
      return null
  }
}
