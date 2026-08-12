import { randomUUID } from 'node:crypto'

import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import type { BuyerDiscoveryRequestPayload } from '@aivoya/contracts'
import {
  BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
  BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY,
  DiscoveryJobStore,
  DiscoveryRequestStore,
  EventStore,
  JobStore,
  LIVE_BUYER_DISCOVERY_FEATURE_KEY,
  OutboxStore,
  QuotaService,
  TenantFeatureFlagStore,
  buyerDiscoveryHourPeriodKey,
  buyerDiscoveryMonthPeriodKey,
  buyerDiscoveryRateLimitOperationKeys,
  createDatabaseClient,
  jobQuotaOperationKeys,
  type DatabaseClient,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { inject, afterAll, beforeAll, describe, expect, it } from 'vitest'

import { JobExecutionError } from '../processors/job-errors.js'
import type { JobProcessor } from '../processors/job-processor.js'
import { JobRunner } from '../processors/job-runner.js'

const CLOCK = new Date('2026-08-12T13:45:00.000Z')
const outboxConfig = { batchSize: 100, leaseMs: 30_000, maxAttempts: 20, maxAgeMs: 86_400_000, maxDelayMs: 300_000 }

describe('buyer discovery quota settlement', () => {
  let admin: DatabaseClient
  let app: DatabaseClient
  let reliability: NodeConfig['reliability']

  beforeAll(async () => {
    const postgres = getPostgres16Fixture()
    admin = postgres.createAdminClient()
    app = createDatabaseClient(postgres.urls.app)
    reliability = loadNodeConfig({
      APP_ENV: 'test',
      NODE_ENV: 'test',
      DATABASE_URL: postgres.urls.worker,
      REDIS_URL: inject('aivoyaRedisUrl'),
      WEB_ORIGIN: 'http://127.0.0.1:3344',
    }, 'worker').reliability
    await admin.entitlementDefinition.createMany({ data: [
      { key: BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY, kind: 'QUOTA', description: 'Buyer discovery runs', unit: 'run' },
      { key: BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY, kind: 'QUOTA', description: 'Buyer discovery provider admissions', unit: 'provider request' },
    ], skipDuplicates: true })
  })

  afterAll(async () => Promise.all([admin.$disconnect(), app.$disconnect()]))

  it('commits the monthly run on success and ignores duplicate delivery without another hourly entry', async () => {
    const seeded = await seedAdmittedDiscoveryJob({ providerCount: 2 })
    const runner = createRunner(completedProcessor())
    const delivery = bullJob(seeded)

    await runner.run(delivery as never)
    await runner.run(delivery as never)

    await expect(readBucket(seeded, 'monthly')).resolves.toMatchObject({ usedValue: 1n, reservedValue: 0n })
    await expect(readBucket(seeded, 'hourly')).resolves.toMatchObject({ usedValue: 2n, reservedValue: 0n })
    await expect(admin.usageLedger.findMany({
      where: { tenantId: seeded.tenantId },
      orderBy: { createdAt: 'asc' },
      select: { action: true, operationKey: true, reserveOperationKey: true },
    })).resolves.toEqual([
      { action: 'RESERVE', operationKey: jobQuotaOperationKeys(seeded.jobId, 0).reserve, reserveOperationKey: null },
      { action: 'RESERVE', operationKey: buyerDiscoveryRateLimitOperationKeys(seeded.jobId).reserve, reserveOperationKey: null },
      { action: 'COMMIT', operationKey: buyerDiscoveryRateLimitOperationKeys(seeded.jobId).commit, reserveOperationKey: buyerDiscoveryRateLimitOperationKeys(seeded.jobId).reserve },
      { action: 'COMMIT', operationKey: jobQuotaOperationKeys(seeded.jobId, 0).commit, reserveOperationKey: jobQuotaOperationKeys(seeded.jobId, 0).reserve },
    ])
    await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: seeded.jobId } }))
      .resolves.toMatchObject({ status: 'SUCCEEDED', attemptCount: 1 })
  })

  it('retains the monthly reservation after a retryable nonterminal failure', async () => {
    const seeded = await seedAdmittedDiscoveryJob({ providerCount: 3, maxAttempts: 5 })
    const runner = createRunner({ execute: async () => { throw Object.assign(new Error('provider unavailable'), { status: 503 }) } })

    await expect(runner.run(bullJob(seeded) as never)).rejects.toThrow(/PROVIDER_TRANSIENT/)

    await expect(readBucket(seeded, 'monthly')).resolves.toMatchObject({ usedValue: 0n, reservedValue: 1n })
    await expect(readBucket(seeded, 'hourly')).resolves.toMatchObject({ usedValue: 3n, reservedValue: 0n })
    await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: seeded.jobId } }))
      .resolves.toMatchObject({ status: 'QUEUED', attemptCount: 1 })
  })

  it('releases the monthly reservation after a terminal failure without changing hourly usage', async () => {
    const seeded = await seedAdmittedDiscoveryJob({ providerCount: 4, maxAttempts: 5 })
    const runner = createRunner({ execute: async () => {
      throw new JobExecutionError('DISCOVERY_TERMINAL', 'DISCOVERY_TERMINAL', false)
    } })

    await expect(runner.run(bullJob(seeded) as never)).rejects.toThrow(/DISCOVERY_TERMINAL/)

    await expect(readBucket(seeded, 'monthly')).resolves.toMatchObject({ usedValue: 0n, reservedValue: 0n })
    await expect(readBucket(seeded, 'hourly')).resolves.toMatchObject({ usedValue: 4n, reservedValue: 0n })
    await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: seeded.jobId } }))
      .resolves.toMatchObject({ status: 'DEAD', attemptCount: 1 })
    await expect(admin.deadLetterEntry.count({ where: { backgroundJobId: seeded.jobId } })).resolves.toBe(1)
  })

  function createRunner(processor: JobProcessor): JobRunner {
    return new JobRunner(new Map([['buyer.discovery.v1', processor]]), reliability, new QuotaService())
  }

  async function seedAdmittedDiscoveryJob(options: { providerCount: number; maxAttempts?: number }): Promise<SeededJob> {
    const suffix = randomUUID()
    const actor = await admin.user.create({ data: {
      emailNormalized: `discovery-settlement-${suffix}@aivoya.local`, displayName: 'Discovery settlement actor',
    } })
    const tenant = await admin.tenant.create({ data: {
      slug: `discovery-settlement-${suffix}`, name: 'Discovery settlement', createdById: actor.id,
    } })
    const plan = await admin.plan.create({ data: {
      key: `discovery-settlement-${suffix}`, version: 1, name: 'Discovery settlement plan',
    } })
    await admin.planEntitlement.createMany({ data: [
      { planId: plan.id, planVersion: plan.version, entitlementKey: BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY, limitValue: 10n },
      { planId: plan.id, planVersion: plan.version, entitlementKey: BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY, limitValue: 20n },
    ] })
    await admin.plan.update({ where: { id: plan.id }, data: { publishedAt: CLOCK } })
    const subscription = await admin.tenantSubscription.create({ data: {
      tenantId: tenant.id, planId: plan.id, planVersion: plan.version, startsAt: new Date('2026-08-01T00:00:00.000Z'),
    } })
    await admin.quotaBucket.createMany({ data: [
      {
        tenantId: tenant.id, subscriptionId: subscription.id,
        entitlementKey: BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY,
        periodKey: buyerDiscoveryMonthPeriodKey(CLOCK), limitValue: 10n,
      },
      {
        tenantId: tenant.id, subscriptionId: subscription.id,
        entitlementKey: BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
        periodKey: buyerDiscoveryHourPeriodKey(CLOCK), limitValue: 20n,
      },
    ] })
    await admin.tenantFeatureFlag.create({ data: {
      tenantId: tenant.id, key: LIVE_BUYER_DISCOVERY_FEATURE_KEY, enabled: true,
    } })

    const jobId = randomUUID()
    const discoveryRequestId = randomUUID()
    const context = { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() }
    const requests = new DiscoveryRequestStore()
    const store = new DiscoveryJobStore({
      jobs: new JobStore(new OutboxStore(outboxConfig), new EventStore()),
      requests,
      featureFlags: new TenantFeatureFlagStore(),
      quota: new QuotaService(),
      now: () => CLOCK,
    })
    await app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${actor.id}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
      await store.createDiscoveryJob(tx, {
        ...context,
        jobId,
        discoveryRequestId,
        correlationId: randomUUID(),
        maxAttempts: options.maxAttempts ?? 5,
        payload: requestPayload(tenant.id, options.providerCount),
      })
    })
    return { jobId, tenantId: tenant.id, providerCount: options.providerCount }
  }

  function readBucket(seeded: SeededJob, phase: 'monthly' | 'hourly') {
    return admin.quotaBucket.findUniqueOrThrow({ where: {
      tenantId_entitlementKey_periodKey: {
        tenantId: seeded.tenantId,
        entitlementKey: phase === 'monthly' ? BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY : BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
        periodKey: phase === 'monthly' ? buyerDiscoveryMonthPeriodKey(CLOCK) : buyerDiscoveryHourPeriodKey(CLOCK),
      },
    } })
  }
})

type SeededJob = Readonly<{ jobId: string; tenantId: string; providerCount: number }>

function bullJob(seeded: SeededJob) {
  return {
    data: { jobId: seeded.jobId, tenantId: seeded.tenantId, generation: 0, type: 'buyer.discovery.v1' as const, schemaVersion: 1 as const },
    attemptsMade: 0,
  }
}

function completedProcessor(): JobProcessor {
  return {
    execute: async () => ({
      type: 'buyer.discovery.v1' as const,
      payload: { discoveryRunId: `discovery-run:${'a'.repeat(64)}`, candidateCount: 2 },
    }),
  }
}

function requestPayload(tenantId: string, providerCount: number): BuyerDiscoveryRequestPayload {
  return {
    schemaVersion: 'buyer-discovery/request-v1',
    tenantId,
    requestedAt: '2026-08-12T13:30:00.000Z',
    productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
    searchStrategy: { version: 'buyer-search/1', fingerprint: 'b'.repeat(64) },
    providerRequests: Array.from({ length: providerCount }, (_, index) => ({
      providerId: 'outscraper',
      providerRequestId: `settlement-request-${index + 1}`,
      requestFingerprint: (index + 3).toString(16).padStart(2, '0').repeat(32),
      requestedAt: '2026-08-12T13:30:00.000Z',
      sourceConfidence: 0.8,
      request: { query: `bearing distributors page ${index + 1}` },
    })),
  }
}
