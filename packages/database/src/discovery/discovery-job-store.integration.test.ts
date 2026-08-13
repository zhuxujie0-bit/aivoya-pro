import { randomUUID } from 'node:crypto'

import type { BuyerDiscoveryRequestPayload } from '@aivoya/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import { EventStore } from '../events/event-store.js'
import {
  BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
  BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY,
  buyerDiscoveryHourPeriodKey,
  buyerDiscoveryMonthPeriodKey,
  buyerDiscoveryRateLimitOperationKeys,
  jobQuotaOperationKeys,
} from '../jobs/job-quota.js'
import { JobStore } from '../jobs/job-store.js'
import { OutboxStore } from '../outbox/outbox-store.js'
import { QuotaService } from '../quota/quota.service.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { DiscoveryJobStore } from './discovery-job-store.js'
import { DiscoveryRequestStore } from './discovery-request-store.js'
import {
  LIVE_BUYER_DISCOVERY_FEATURE_KEY,
  TenantFeatureFlagStore,
} from './tenant-feature-flag-store.js'

const CLOCK = new Date('2026-08-12T13:45:00.000Z')
const outboxConfig = { batchSize: 100, leaseMs: 30_000, maxAttempts: 20, maxAgeMs: 86_400_000, maxDelayMs: 300_000 }

describe('DiscoveryJobStore PostgreSQL quota admission', () => {
  let admin: DatabaseClient
  const requests = new DiscoveryRequestStore()
  const jobs = new DiscoveryJobStore({
    jobs: new JobStore(new OutboxStore(outboxConfig), new EventStore()),
    requests,
    featureFlags: new TenantFeatureFlagStore(),
    quota: new QuotaService(),
    now: () => CLOCK,
  })

  beforeAll(async () => {
    admin = getPostgres16Fixture().createAdminClient()
    await admin.entitlementDefinition.createMany({
      data: [
        { key: BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY, kind: 'QUOTA', description: 'Buyer discovery runs', unit: 'run' },
        { key: BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY, kind: 'QUOTA', description: 'Buyer discovery provider admissions', unit: 'provider request' },
      ],
      skipDuplicates: true,
    })
  })

  afterAll(async () => admin.$disconnect())

  it('atomically admits one two-provider request with exact durable quota state', async () => {
    const seeded = await seedTenant()
    const jobId = randomUUID()

    await expect(admit(seeded, { jobId, providerCount: 2 })).resolves.toMatchObject({ created: true })

    await expect(artifactCounts(seeded.context.tenantId)).resolves.toEqual([1, 1, 1, 1])
    await expect(bucketBalance(seeded, 'monthly')).resolves.toEqual({ used: 0n, reserved: 1n })
    await expect(bucketBalance(seeded, 'hourly')).resolves.toEqual({ used: 2n, reserved: 0n })
    await expect(admissionLedger(seeded.context.tenantId, jobId)).resolves.toEqual([
      { action: 'RESERVE', amount: 1n, operationKey: jobQuotaOperationKeys(jobId, 0).reserve, reserveOperationKey: null },
      { action: 'RESERVE', amount: 2n, operationKey: buyerDiscoveryRateLimitOperationKeys(jobId).reserve, reserveOperationKey: null },
      { action: 'COMMIT', amount: 2n, operationKey: buyerDiscoveryRateLimitOperationKeys(jobId).commit, reserveOperationKey: buyerDiscoveryRateLimitOperationKeys(jobId).reserve },
    ])
  })

  it('serializes eight identical requests into one job and one admission', async () => {
    const seeded = await seedTenant()
    const discoveryRequestId = randomUUID()
    const results = await Promise.all(Array.from({ length: 8 }, () => admit(seeded, {
      jobId: randomUUID(),
      discoveryRequestId,
      providerCount: 2,
      requestId: randomUUID(),
    })))
    const created = results.filter((result) => result.created)
    const jobId = created[0]!.job.id

    expect(created).toHaveLength(1)
    expect(new Set(results.map((result) => result.request.id))).toEqual(new Set([discoveryRequestId]))
    expect(new Set(results.map((result) => result.job.id))).toEqual(new Set([jobId]))
    await expect(artifactCounts(seeded.context.tenantId)).resolves.toEqual([1, 1, 1, 1])
    await expect(bucketBalance(seeded, 'monthly')).resolves.toEqual({ used: 0n, reserved: 1n })
    await expect(bucketBalance(seeded, 'hourly')).resolves.toEqual({ used: 2n, reserved: 0n })
    await expect(admissionLedger(seeded.context.tenantId, jobId)).resolves.toHaveLength(3)
  })

  it('rejects a different request beyond the monthly limit without new durable effects', async () => {
    const seeded = await seedTenant({ monthlyLimit: 1n })
    const firstJobId = randomUUID()
    await admit(seeded, { jobId: firstJobId, providerCount: 1 })
    const before = await durableState(seeded)

    await expect(admit(seeded, { jobId: randomUUID(), discoveryRequestId: randomUUID(), providerCount: 1 }))
      .rejects.toMatchObject({ code: 'DISCOVERY_QUOTA_EXCEEDED' })

    await expect(durableState(seeded)).resolves.toEqual(before)
  })

  it('rejects a request beyond hourly capacity and rolls back its monthly reservation', async () => {
    const seeded = await seedTenant({ monthlyLimit: 5n, hourlyLimit: 1n })

    await expect(admit(seeded, { jobId: randomUUID(), providerCount: 2 }))
      .rejects.toMatchObject({ code: 'DISCOVERY_RATE_LIMITED' })

    await expect(artifactCounts(seeded.context.tenantId)).resolves.toEqual([0, 0, 0, 0])
    await expect(bucketBalance(seeded, 'monthly')).resolves.toEqual({ used: 0n, reserved: 0n })
    await expect(bucketBalance(seeded, 'hourly')).resolves.toEqual({ used: 0n, reserved: 0n })
    await expect(admin.usageLedger.count({ where: { tenantId: seeded.context.tenantId } })).resolves.toBe(0)
  })

  it('rejects a different later request after committed hourly usage exhausts capacity', async () => {
    const seeded = await seedTenant({ monthlyLimit: 5n, hourlyLimit: 2n })
    const firstJobId = randomUUID()
    await admit(seeded, { jobId: firstJobId, providerCount: 2 })
    const before = await durableState(seeded)

    await expect(admit(seeded, {
      jobId: randomUUID(), discoveryRequestId: randomUUID(), providerCount: 1,
    })).rejects.toMatchObject({ code: 'DISCOVERY_RATE_LIMITED' })

    await expect(durableState(seeded)).resolves.toEqual(before)
    await expect(admissionLedger(seeded.context.tenantId, firstJobId)).resolves.toHaveLength(3)
  })

  it.each([
    ['monthly', { monthlyBucket: false }, 'DISCOVERY_QUOTA_NOT_CONFIGURED'],
    ['hourly', { hourlyBucket: false }, 'DISCOVERY_RATE_LIMIT_NOT_CONFIGURED'],
  ] as const)('maps a missing %s bucket and rolls back all admission state', async (_phase, options, code) => {
    const seeded = await seedTenant(options)

    await expect(admit(seeded, { jobId: randomUUID(), providerCount: 2 })).rejects.toMatchObject({ code })

    await expect(artifactCounts(seeded.context.tenantId)).resolves.toEqual([0, 0, 0, 0])
    await expect(admin.usageLedger.count({ where: { tenantId: seeded.context.tenantId } })).resolves.toBe(0)
    if (options.monthlyBucket !== false) {
      await expect(bucketBalance(seeded, 'monthly')).resolves.toEqual({ used: 0n, reserved: 0n })
    }
    if (options.hourlyBucket !== false) {
      await expect(bucketBalance(seeded, 'hourly')).resolves.toEqual({ used: 0n, reserved: 0n })
    }
  })

  it.each([
    ['false', { flag: false }],
    ['missing', { flag: 'missing' }],
    ['inactive tenant', { tenantStatus: 'SUSPENDED' }],
  ] as const)('does not admit with a %s feature flag', async (_name, options) => {
    const seeded = await seedTenant(options)

    await expect(admit(seeded, { jobId: randomUUID(), providerCount: 1 }))
      .rejects.toMatchObject({ code: 'DISCOVERY_FEATURE_DISABLED' })

    await expect(durableState(seeded)).resolves.toEqual({
      artifacts: [0, 0, 0, 0],
      monthly: { used: 0n, reserved: 0n },
      hourly: { used: 0n, reserved: 0n },
      ledgerCount: 0,
    })
  })

  it('cannot use another tenant transaction to see an enabled flag or quota buckets', async () => {
    const owner = await seedTenant()
    const noFlagOutsider = await seedTenant({ flag: 'missing' })
    const enabledOutsider = await seedTenant()

    await expect(admit(owner, {
      jobId: randomUUID(),
      providerCount: 1,
      transactionContext: { ...noFlagOutsider.context, requestId: randomUUID() },
    }))
      .rejects.toMatchObject({ code: 'DISCOVERY_FEATURE_DISABLED' })
    await expect(admit(owner, {
      jobId: randomUUID(),
      providerCount: 1,
      transactionContext: { ...enabledOutsider.context, requestId: randomUUID() },
    }))
      .rejects.toMatchObject({ code: 'DISCOVERY_QUOTA_NOT_CONFIGURED' })

    await expect(durableState(owner)).resolves.toEqual({
      artifacts: [0, 0, 0, 0],
      monthly: { used: 0n, reserved: 0n },
      hourly: { used: 0n, reserved: 0n },
      ledgerCount: 0,
    })
    await expect(durableState(noFlagOutsider)).resolves.toEqual({
      artifacts: [0, 0, 0, 0],
      monthly: { used: 0n, reserved: 0n },
      hourly: { used: 0n, reserved: 0n },
      ledgerCount: 0,
    })
    await expect(durableState(enabledOutsider)).resolves.toEqual({
      artifacts: [0, 0, 0, 0],
      monthly: { used: 0n, reserved: 0n },
      hourly: { used: 0n, reserved: 0n },
      ledgerCount: 0,
    })
  })

  it('charges twenty provider requests to the hourly bucket but one monthly run', async () => {
    const seeded = await seedTenant({ monthlyLimit: 1n, hourlyLimit: 20n })
    const jobId = randomUUID()

    await admit(seeded, { jobId, providerCount: 20 })

    await expect(bucketBalance(seeded, 'monthly')).resolves.toEqual({ used: 0n, reserved: 1n })
    await expect(bucketBalance(seeded, 'hourly')).resolves.toEqual({ used: 20n, reserved: 0n })
    await expect(admissionLedger(seeded.context.tenantId, jobId)).resolves.toEqual([
      expect.objectContaining({ action: 'RESERVE', amount: 1n, operationKey: jobQuotaOperationKeys(jobId, 0).reserve }),
      expect.objectContaining({ action: 'RESERVE', amount: 20n, operationKey: buyerDiscoveryRateLimitOperationKeys(jobId).reserve }),
      expect.objectContaining({ action: 'COMMIT', amount: 20n, operationKey: buyerDiscoveryRateLimitOperationKeys(jobId).commit }),
    ])
  })

  it('rolls back both admissions and every artifact when beforeCreate fails', async () => {
    const seeded = await seedTenant()
    const failure = new Error('test beforeCreate failure')

    await expect(admit(seeded, {
      jobId: randomUUID(),
      providerCount: 2,
      beforeCreate: async () => { throw failure },
    })).rejects.toBe(failure)

    await expect(durableState(seeded)).resolves.toEqual({
      artifacts: [0, 0, 0, 0],
      monthly: { used: 0n, reserved: 0n },
      hourly: { used: 0n, reserved: 0n },
      ledgerCount: 0,
    })
  })

  it('rejects payload tenant mismatch before writing quota or durable artifacts', async () => {
    const seeded = await seedTenant()
    const before = await durableState(seeded)

    await expect(withTenantTransaction(seeded.context, (tx) => jobs.createDiscoveryJob(tx, {
      ...seeded.context,
      jobId: randomUUID(),
      discoveryRequestId: randomUUID(),
      payload: requestPayload(randomUUID(), 1),
      correlationId: randomUUID(),
      maxAttempts: 5,
    }))).rejects.toMatchObject({ code: 'DISCOVERY_REQUEST_SCOPE_MISMATCH' })

    await expect(durableState(seeded)).resolves.toEqual(before)
  })

  it('loads only the tenant request owned by the executing background job', async () => {
    const seeded = await seedTenant()
    const discoveryRequestId = randomUUID()
    const accepted = await admit(seeded, { jobId: randomUUID(), discoveryRequestId, providerCount: 1 })

    await expect(withTenantTransaction(seeded.context, (tx) => requests.getForExecution(tx, {
      tenantId: seeded.context.tenantId,
      discoveryRequestId,
      backgroundJobId: accepted.job.id,
    }))).resolves.toMatchObject({ id: discoveryRequestId, backgroundJobId: accepted.job.id })
    await expect(withTenantTransaction(seeded.context, (tx) => requests.getForExecution(tx, {
      tenantId: seeded.context.tenantId,
      discoveryRequestId,
      backgroundJobId: randomUUID(),
    }))).rejects.toMatchObject({ code: 'DISCOVERY_REQUEST_JOB_MISMATCH' })

    const outsider = await seedTenant()
    await expect(withTenantTransaction(outsider.context, (tx) => requests.getForExecution(tx, {
      tenantId: outsider.context.tenantId,
      discoveryRequestId,
      backgroundJobId: accepted.job.id,
    }))).rejects.toMatchObject({ code: 'DISCOVERY_REQUEST_NOT_FOUND' })
  })

  it('preserves append-only requests and least-privilege runtime grants', async () => {
    const seeded = await seedTenant()
    const discoveryRequestId = randomUUID()
    await admit(seeded, { jobId: randomUUID(), discoveryRequestId, providerCount: 1 })

    await expect(admin.buyerDiscoveryRequest.update({
      where: { id: discoveryRequestId }, data: { schemaVersion: 'mutated' },
    })).rejects.toThrow('buyer_discovery_requests is append-only')

    const fixture = getPostgres16Fixture()
    const app = createDatabaseClient(fixture.urls.app)
    const worker = createDatabaseClient(fixture.urls.worker)
    try {
      const privileges = await Promise.all([app, worker].map((client) => client.$queryRaw<Array<{
        canSelect: boolean
        canInsert: boolean
        canUpdate: boolean
        canDelete: boolean
      }>>`
        SELECT
          has_table_privilege(current_user, 'buyer_discovery_requests', 'SELECT') AS "canSelect",
          has_table_privilege(current_user, 'buyer_discovery_requests', 'INSERT') AS "canInsert",
          has_table_privilege(current_user, 'buyer_discovery_requests', 'UPDATE') AS "canUpdate",
          has_table_privilege(current_user, 'buyer_discovery_requests', 'DELETE') AS "canDelete"
      `))
      expect(privileges).toEqual([
        [{ canSelect: true, canInsert: true, canUpdate: false, canDelete: false }],
        [{ canSelect: true, canInsert: false, canUpdate: false, canDelete: false }],
      ])
    } finally {
      await Promise.all([app.$disconnect(), worker.$disconnect()])
    }
  })

  async function seedTenant(options: SeedTenantOptions = {}): Promise<SeededTenant> {
    const suffix = randomUUID()
    const actor = await admin.user.create({ data: {
      emailNormalized: `discovery-job-${suffix}@aivoya.local`, displayName: 'Discovery job author',
    } })
    const tenant = await admin.tenant.create({ data: {
      slug: `discovery-job-${suffix}`,
      name: 'Discovery jobs',
      createdById: actor.id,
      status: options.tenantStatus ?? 'ACTIVE',
    } })
    const monthlyLimit = options.monthlyLimit ?? 10n
    const hourlyLimit = options.hourlyLimit ?? 40n
    const plan = await admin.plan.create({ data: {
      key: `discovery-plan-${suffix}`, version: 1, name: 'Discovery integration plan',
    } })
    await admin.planEntitlement.createMany({ data: [
      { planId: plan.id, planVersion: plan.version, entitlementKey: BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY, limitValue: monthlyLimit },
      { planId: plan.id, planVersion: plan.version, entitlementKey: BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY, limitValue: hourlyLimit },
    ] })
    await admin.plan.update({ where: { id: plan.id }, data: { publishedAt: CLOCK } })
    const subscription = await admin.tenantSubscription.create({ data: {
      tenantId: tenant.id,
      planId: plan.id,
      planVersion: plan.version,
      status: 'ACTIVE',
      startsAt: new Date('2026-08-01T00:00:00.000Z'),
      endsAt: new Date('2026-09-01T00:00:00.000Z'),
    } })
    const buckets = []
    if (options.monthlyBucket !== false) buckets.push({
      tenantId: tenant.id,
      subscriptionId: subscription.id,
      entitlementKey: BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY,
      periodKey: buyerDiscoveryMonthPeriodKey(CLOCK),
      limitValue: monthlyLimit,
    })
    if (options.hourlyBucket !== false) buckets.push({
      tenantId: tenant.id,
      subscriptionId: subscription.id,
      entitlementKey: BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
      periodKey: buyerDiscoveryHourPeriodKey(CLOCK),
      limitValue: hourlyLimit,
    })
    if (buckets.length > 0) await admin.quotaBucket.createMany({ data: buckets })
    if (options.flag !== 'missing') {
      await admin.tenantFeatureFlag.create({ data: {
        tenantId: tenant.id,
        key: LIVE_BUYER_DISCOVERY_FEATURE_KEY,
        enabled: options.flag ?? true,
      } })
    }
    return {
      context: { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() },
      subscriptionId: subscription.id,
    }
  }

  function admit(seeded: SeededTenant, options: AdmitOptions) {
    const context = { ...seeded.context, requestId: options.requestId ?? seeded.context.requestId }
    return withTenantTransaction(options.transactionContext ?? context, (tx) => jobs.createDiscoveryJob(tx, {
      ...context,
      jobId: options.jobId,
      discoveryRequestId: options.discoveryRequestId ?? randomUUID(),
      payload: requestPayload(seeded.context.tenantId, options.providerCount),
      correlationId: randomUUID(),
      maxAttempts: options.maxAttempts ?? 5,
    }, options.beforeCreate))
  }

  async function artifactCounts(tenantId: string): Promise<number[]> {
    return Promise.all([
      admin.buyerDiscoveryRequest.count({ where: { tenantId } }),
      admin.backgroundJob.count({ where: { tenantId, type: 'buyer.discovery.v1' } }),
      admin.outboxEvent.count({ where: { tenantId } }),
      admin.systemEvent.count({ where: { tenantId } }),
    ])
  }

  async function bucketBalance(seeded: SeededTenant, phase: 'monthly' | 'hourly') {
    const entitlementKey = phase === 'monthly'
      ? BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY
      : BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY
    const periodKey = phase === 'monthly'
      ? buyerDiscoveryMonthPeriodKey(CLOCK)
      : buyerDiscoveryHourPeriodKey(CLOCK)
    const bucket = await admin.quotaBucket.findUniqueOrThrow({
      where: { tenantId_entitlementKey_periodKey: { tenantId: seeded.context.tenantId, entitlementKey, periodKey } },
      select: { usedValue: true, reservedValue: true },
    })
    return { used: bucket.usedValue, reserved: bucket.reservedValue }
  }

  async function admissionLedger(tenantId: string, jobId: string) {
    const monthly = jobQuotaOperationKeys(jobId, 0)
    const hourly = buyerDiscoveryRateLimitOperationKeys(jobId)
    return Promise.all([monthly.reserve, hourly.reserve, hourly.commit].map((operationKey) => admin.usageLedger.findUniqueOrThrow({
      where: { tenantId_operationKey: { tenantId, operationKey } },
      select: { action: true, amount: true, operationKey: true, reserveOperationKey: true },
    })))
  }

  async function durableState(seeded: SeededTenant) {
    const [artifacts, monthly, hourly, ledgerCount] = await Promise.all([
      artifactCounts(seeded.context.tenantId),
      bucketBalance(seeded, 'monthly'),
      bucketBalance(seeded, 'hourly'),
      admin.usageLedger.count({ where: { tenantId: seeded.context.tenantId } }),
    ])
    return { artifacts, monthly, hourly, ledgerCount }
  }
})

type SeedTenantOptions = Readonly<{
  monthlyLimit?: bigint
  hourlyLimit?: bigint
  monthlyBucket?: boolean
  hourlyBucket?: boolean
  flag?: boolean | 'missing'
  tenantStatus?: 'ACTIVE' | 'SUSPENDED'
}>

type SeededTenant = Readonly<{
  context: TenantTransactionContext
  subscriptionId: string
}>

type AdmitOptions = Readonly<{
  jobId: string
  discoveryRequestId?: string
  providerCount: number
  requestId?: string
  maxAttempts?: number
  transactionContext?: TenantTransactionContext
  beforeCreate?: () => Promise<void>
}>

function requestPayload(tenantId: string, providerCount: number): BuyerDiscoveryRequestPayload {
  return {
    schemaVersion: 'buyer-discovery/request-v1',
    tenantId,
    requestedAt: '2026-08-12T13:30:00.000Z',
    productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
    searchStrategy: { version: 'buyer-search/1', fingerprint: 'b'.repeat(64) },
    providerRequests: Array.from({ length: providerCount }, (_, index) => ({
      providerId: 'outscraper',
      providerRequestId: `maps-request-${index + 1}`,
      requestFingerprint: (index + 3).toString(16).padStart(2, '0').repeat(32),
      requestedAt: '2026-08-12T13:30:00.000Z',
      sourceConfidence: 0.8,
      request: { query: `industrial bearing distributors page ${index + 1}` },
    })),
  }
}
