import {
  buyerDiscoveryRequestPayloadSchema,
  type BuyerDiscoveryRequestPayload,
} from '@aivoya/contracts'

import type { Prisma } from '../generated/prisma/client.js'
import { canonicalValueHash } from '../idempotency/canonical-request.js'
import {
  BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
  BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY,
  BUYER_DISCOVERY_RUN_QUOTA_AMOUNT,
  buyerDiscoveryHourPeriodKey,
  buyerDiscoveryMonthPeriodKey,
  buyerDiscoveryRateLimitOperationKeys,
  jobQuotaOperationKeys,
} from '../jobs/job-quota.js'
import { JobStore } from '../jobs/job-store.js'
import { QuotaError, QuotaService } from '../quota/quota.service.js'
import {
  DiscoveryRequestStore,
  DiscoveryRequestStoreError,
} from './discovery-request-store.js'
import {
  LIVE_BUYER_DISCOVERY_FEATURE_KEY,
  TenantFeatureFlagStore,
} from './tenant-feature-flag-store.js'

export type DiscoveryJobStoreErrorCode =
  | 'DISCOVERY_REQUEST_CONFLICT'
  | 'DISCOVERY_FEATURE_DISABLED'
  | 'DISCOVERY_ADMISSION_UNAVAILABLE'
  | 'DISCOVERY_QUOTA_NOT_CONFIGURED'
  | 'DISCOVERY_QUOTA_EXCEEDED'
  | 'DISCOVERY_RATE_LIMIT_NOT_CONFIGURED'
  | 'DISCOVERY_RATE_LIMITED'

export class DiscoveryJobStoreError extends Error {
  constructor(readonly code: DiscoveryJobStoreErrorCode) {
    super(code)
    this.name = 'DiscoveryJobStoreError'
  }
}

export type CreateDiscoveryJobInput = Readonly<{
  jobId: string
  discoveryRequestId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  maxAttempts: number
  payload: BuyerDiscoveryRequestPayload
}>

export type DiscoveryJobStoreDependencies = Readonly<{
  jobs: Pick<JobStore, 'createBuyerDiscoveryJob'>
  requests: Pick<DiscoveryRequestStore, 'findById' | 'create'>
  featureFlags: Pick<TenantFeatureFlagStore, 'isEnabled'>
  quota: Pick<QuotaService, 'reserve' | 'commit'>
  now?: () => Date
}>

export class DiscoveryJobStore {
  constructor(private readonly dependencies: DiscoveryJobStoreDependencies) {}

  async createDiscoveryJob(
    tx: Prisma.TransactionClient,
    input: CreateDiscoveryJobInput,
    beforeCreate: () => Promise<void> = async () => undefined,
  ) {
    const payload = buyerDiscoveryRequestPayloadSchema.parse(input.payload)
    if (payload.tenantId !== input.tenantId) {
      throw new DiscoveryRequestStoreError('DISCOVERY_REQUEST_SCOPE_MISMATCH')
    }
    const businessKey = `buyer-discovery-request:${input.discoveryRequestId}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.tenantId}:${businessKey}`}, ${0n}))`
    const existingRequest = await this.dependencies.requests.findById(tx, {
      tenantId: input.tenantId,
      discoveryRequestId: input.discoveryRequestId,
    })
    if (existingRequest) {
      if (existingRequest.requestedById !== input.actorId
        || existingRequest.requestFingerprint !== canonicalValueHash(payload)) {
        throw new DiscoveryJobStoreError('DISCOVERY_REQUEST_CONFLICT')
      }
      const existingJob = await tx.backgroundJob.findUnique({ where: { id: existingRequest.backgroundJobId } })
      if (!existingJob) throw new DiscoveryJobStoreError('DISCOVERY_REQUEST_CONFLICT')
      return { created: false as const, request: existingRequest, job: existingJob }
    }
    await this.admit(tx, input, payload)
    await beforeCreate()
    const job = await this.dependencies.jobs.createBuyerDiscoveryJob(tx, { ...input, businessKey })
    const request = await this.dependencies.requests.create(tx, {
      id: input.discoveryRequestId,
      tenantId: input.tenantId,
      backgroundJobId: job.id,
      requestedById: input.actorId,
      payload,
    })
    return { created: true as const, request, job }
  }

  private async admit(
    tx: Prisma.TransactionClient,
    input: CreateDiscoveryJobInput,
    payload: BuyerDiscoveryRequestPayload,
  ): Promise<void> {
    const context = {
      tenantId: input.tenantId,
      actorId: input.actorId,
      requestId: input.requestId,
    }
    let featureEnabled: boolean
    try {
      featureEnabled = await this.dependencies.featureFlags.isEnabled(tx, {
        tenantId: input.tenantId,
        key: LIVE_BUYER_DISCOVERY_FEATURE_KEY,
      })
    } catch {
      throw new DiscoveryJobStoreError('DISCOVERY_ADMISSION_UNAVAILABLE')
    }
    if (!featureEnabled) throw new DiscoveryJobStoreError('DISCOVERY_FEATURE_DISABLED')

    let monthPeriodKey: string
    let hourPeriodKey: string
    try {
      const now = (this.dependencies.now ?? (() => new Date()))()
      monthPeriodKey = buyerDiscoveryMonthPeriodKey(now)
      hourPeriodKey = buyerDiscoveryHourPeriodKey(now)
    } catch {
      throw new DiscoveryJobStoreError('DISCOVERY_ADMISSION_UNAVAILABLE')
    }

    const monthlyOperationKeys = jobQuotaOperationKeys(input.jobId, 0)
    try {
      await this.dependencies.quota.reserve(tx, context, {
        entitlementKey: BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY,
        periodKey: monthPeriodKey,
        amount: BUYER_DISCOVERY_RUN_QUOTA_AMOUNT,
        operationKey: monthlyOperationKeys.reserve,
      })
    } catch (error) {
      throw quotaFailure('MONTHLY', error)
    }

    const hourlyOperationKeys = buyerDiscoveryRateLimitOperationKeys(input.jobId)
    try {
      await this.dependencies.quota.reserve(tx, context, {
        entitlementKey: BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
        periodKey: hourPeriodKey,
        amount: BigInt(payload.providerRequests.length),
        operationKey: hourlyOperationKeys.reserve,
      })
      await this.dependencies.quota.commit(tx, context, {
        operationKey: hourlyOperationKeys.commit,
        reserveOperationKey: hourlyOperationKeys.reserve,
      })
    } catch (error) {
      throw quotaFailure('HOURLY', error)
    }
  }
}

function quotaFailure(phase: 'MONTHLY' | 'HOURLY', error: unknown): DiscoveryJobStoreError {
  if (!(error instanceof QuotaError)) return new DiscoveryJobStoreError('DISCOVERY_ADMISSION_UNAVAILABLE')
  if (error.code === 'QUOTA_BUCKET_NOT_FOUND') {
    return new DiscoveryJobStoreError(
      phase === 'MONTHLY' ? 'DISCOVERY_QUOTA_NOT_CONFIGURED' : 'DISCOVERY_RATE_LIMIT_NOT_CONFIGURED',
    )
  }
  if (error.code === 'QUOTA_EXCEEDED') {
    return new DiscoveryJobStoreError(
      phase === 'MONTHLY' ? 'DISCOVERY_QUOTA_EXCEEDED' : 'DISCOVERY_RATE_LIMITED',
    )
  }
  return new DiscoveryJobStoreError('DISCOVERY_ADMISSION_UNAVAILABLE')
}
