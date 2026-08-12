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

    let now: Date
    let identities: ReturnType<typeof discoveryScheduleOccurrenceIdentities>
    let payload: ReturnType<typeof materializeDiscoverySchedulePayload>
    try {
      now = this.clock()
      if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return 'RETRY'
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
        if (discoveryJob.created) {
          await this.dependencies.schedules.recordAdmitted(tx, claim, identities, now)
        }
      })
      return 'ADMITTED'
    } catch (error: unknown) {
      const policyCode = stablePolicyCode(error)
      if (!policyCode || signal?.aborted) return 'RETRY'
      try {
        return await this.runTransaction(context, (tx) => (
          this.dependencies.schedules.settlePolicyFailure(tx, claim, policyCode, now)
        ))
      } catch {
        return 'RETRY'
      }
    }
  }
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
