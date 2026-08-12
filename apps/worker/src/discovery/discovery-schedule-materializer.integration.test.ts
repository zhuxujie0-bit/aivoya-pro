import { randomUUID } from 'node:crypto'

import {
  BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
  BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY,
  DiscoveryJobStore,
  DiscoveryRequestStore,
  DiscoveryScheduleStore,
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
  discoveryScheduleOccurrenceIdentities,
  jobQuotaOperationKeys,
  type DatabaseClient,
  type DiscoveryScheduleClaim,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { DiscoveryScheduleMaterializer as Materializer } from './discovery-schedule-materializer.js'

const CREATE_CLOCK = new Date('2035-08-12T00:00:00.000Z')
const DUE_CLOCK = new Date('2035-08-12T02:00:00.000Z')
const SETTLE_CLOCK = new Date('2035-08-12T02:00:00.001Z')
const LEASE_MS = 60_000
const outboxConfig = {
  batchSize: 100,
  leaseMs: 30_000,
  maxAttempts: 20,
  maxAgeMs: 86_400_000,
  maxDelayMs: 300_000,
}

describe('DiscoveryScheduleMaterializer PostgreSQL 16 admission', () => {
  let admin: DatabaseClient
  let app: DatabaseClient
  const schedules = new DiscoveryScheduleStore()

  beforeAll(async () => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    app = createDatabaseClient(fixture.urls.app)
    await admin.entitlementDefinition.createMany({
      data: [
        {
          key: BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY,
          kind: 'QUOTA',
          description: 'Buyer discovery runs',
          unit: 'run',
        },
        {
          key: BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
          kind: 'QUOTA',
          description: 'Buyer discovery provider admissions',
          unit: 'provider request',
        },
      ],
      skipDuplicates: true,
    })
  })

  afterAll(async () => Promise.all([admin.$disconnect(), app.$disconnect()]))

  it('admits one due schedule atomically with deterministic artifacts, quota, and advancement', async () => {
    const seeded = await seedTenant()
    const schedule = await createSchedule(seeded)
    const claim = await claimOne(seeded, schedule.id)

    await expect(materializer().materialize(claim)).resolves.toBe('ADMITTED')

    const identities = discoveryScheduleOccurrenceIdentities({
      tenantId: claim.tenantId,
      scheduleId: claim.scheduleId,
      revision: claim.revision,
      scheduledFor: claim.scheduledFor,
    })
    await expect(durableState(seeded)).resolves.toMatchObject({
      artifacts: [1, 1, 1, 1, 1],
      monthly: { used: 0n, reserved: 1n },
      hourly: { used: 2n, reserved: 0n },
      ledgerCount: 3,
      schedule: {
        status: 'ACTIVE',
        lastOccurrenceAt: claim.scheduledFor,
        nextOccurrenceAt: new Date('2035-08-13T01:30:00.000Z'),
        leaseOwner: null,
        leaseToken: null,
        leaseUntil: null,
      },
    })
    await expect(admin.buyerDiscoveryScheduleOccurrence.findUniqueOrThrow({
      where: { id: identities.occurrenceId },
    })).resolves.toMatchObject({
      outcome: 'ADMITTED',
      admittedDiscoveryRequestId: identities.discoveryRequestId,
      admittedBackgroundJobId: identities.jobId,
      scheduledFor: claim.scheduledFor,
    })
    await expect(admin.buyerDiscoveryRequest.findUniqueOrThrow({
      where: { id: identities.discoveryRequestId },
    })).resolves.toMatchObject({
      backgroundJobId: identities.jobId,
      requestedAt: claim.scheduledFor,
      requestedById: seeded.context.actorId,
    })
    await expect(admin.backgroundJob.findUniqueOrThrow({
      where: { id: identities.jobId },
      select: {
        id: true,
        tenantId: true,
        type: true,
        businessKey: true,
        status: true,
        generation: true,
        resourceVersion: true,
        requestedById: true,
        requestId: true,
        correlationId: true,
        input: true,
        attemptCount: true,
        maxAttempts: true,
        progress: true,
      },
    })).resolves.toEqual({
      id: identities.jobId,
      tenantId: seeded.context.tenantId,
      type: 'buyer.discovery.v1',
      businessKey: `buyer-discovery-request:${identities.discoveryRequestId}`,
      status: 'ACCEPTED',
      generation: 0,
      resourceVersion: 0,
      requestedById: seeded.context.actorId,
      requestId: identities.occurrenceId,
      correlationId: identities.occurrenceId,
      input: { discoveryRequestId: identities.discoveryRequestId },
      attemptCount: 0,
      maxAttempts: 5,
      progress: 0,
    })
    await expect(admin.outboxEvent.findMany({
      where: { tenantId: seeded.context.tenantId },
      select: {
        tenantId: true,
        backgroundJobId: true,
        destination: true,
        eventType: true,
        schemaVersion: true,
        aggregateType: true,
        aggregateId: true,
        dedupeKey: true,
        internalPayload: true,
        publicPayload: true,
        status: true,
      },
    })).resolves.toEqual([{
      tenantId: seeded.context.tenantId,
      backgroundJobId: identities.jobId,
      destination: 'QUEUE',
      eventType: 'buyer.discovery.v1',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: identities.jobId,
      dedupeKey: `job:${identities.jobId}:0`,
      internalPayload: {
        jobId: identities.jobId,
        tenantId: seeded.context.tenantId,
        generation: 0,
        type: 'buyer.discovery.v1',
        schemaVersion: 1,
      },
      publicPayload: {},
      status: 'PENDING',
    }])
    await expect(admin.systemEvent.findMany({
      where: { tenantId: seeded.context.tenantId },
      select: {
        tenantId: true,
        visibility: true,
        targetActorId: true,
        name: true,
        schemaVersion: true,
        aggregateType: true,
        aggregateId: true,
        resourceVersion: true,
        publicPayload: true,
        requestId: true,
        correlationId: true,
        causationId: true,
        actorId: true,
      },
    })).resolves.toEqual([{
      tenantId: seeded.context.tenantId,
      visibility: 'TENANT',
      targetActorId: null,
      name: 'job.accepted',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: identities.jobId,
      resourceVersion: 0,
      publicPayload: { jobId: identities.jobId, type: 'buyer.discovery.v1', status: 'ACCEPTED' },
      requestId: identities.occurrenceId,
      correlationId: identities.occurrenceId,
      causationId: null,
      actorId: seeded.context.actorId,
    }])
    const monthly = jobQuotaOperationKeys(identities.jobId, 0)
    const hourly = buyerDiscoveryRateLimitOperationKeys(identities.jobId)
    await expect(admissionLedger(seeded.context.tenantId, [
      monthly.reserve,
      hourly.reserve,
      hourly.commit,
    ])).resolves.toEqual([
      {
        action: 'RESERVE',
        operationKey: monthly.reserve,
        reserveOperationKey: null,
        amount: 1n,
        balanceAfterUsed: 0n,
        balanceAfterReserved: 1n,
        actorId: seeded.context.actorId,
        requestId: identities.occurrenceId,
      },
      {
        action: 'RESERVE',
        operationKey: hourly.reserve,
        reserveOperationKey: null,
        amount: 2n,
        balanceAfterUsed: 0n,
        balanceAfterReserved: 2n,
        actorId: seeded.context.actorId,
        requestId: identities.occurrenceId,
      },
      {
        action: 'COMMIT',
        operationKey: hourly.commit,
        reserveOperationKey: hourly.reserve,
        amount: 2n,
        balanceAfterUsed: 2n,
        balanceAfterReserved: 0n,
        actorId: seeded.context.actorId,
        requestId: identities.occurrenceId,
      },
    ])
  })

  it('lets eight concurrent claim/materialize loops produce one occurrence and one admission effect', async () => {
    const seeded = await seedTenant()
    const schedule = await createSchedule(seeded)

    const results = await Promise.all(Array.from({ length: 8 }, async (_, index) => {
      const claims = await claimDue(seeded.context, `concurrent-${index}`)
      return claims[0] ? materializer().materialize(claims[0]) : 'NO_CLAIM'
    }))

    expect(results.filter((result) => result === 'ADMITTED')).toHaveLength(1)
    expect(results.filter((result) => result === 'NO_CLAIM')).toHaveLength(7)
    await expect(durableState(seeded)).resolves.toMatchObject({
      artifacts: [1, 1, 1, 1, 1],
      monthly: { used: 0n, reserved: 1n },
      hourly: { used: 2n, reserved: 0n },
      ledgerCount: 3,
      schedule: { id: schedule.id, status: 'ACTIVE' },
    })
  })

  it('replays the deterministic occurrence without a second quota or durable artifact effect', async () => {
    const seeded = await seedTenant()
    const schedule = await createSchedule(seeded)
    const claim = await claimOne(seeded, schedule.id)
    const runner = materializer()

    await expect(runner.materialize(claim)).resolves.toBe('ADMITTED')
    const before = await durableState(seeded)
    await expect(runner.materialize(claim)).resolves.toBe('ADMITTED')

    await expect(durableState(seeded)).resolves.toEqual(before)
  })

  it('recovers an expired lease once and fences the stale owner from settling', async () => {
    const seeded = await seedTenant()
    await createSchedule(seeded)
    const [stale] = await claimDue(seeded.context, 'stale-owner', DUE_CLOCK, 1_000)
    const recoveryClock = new Date('2035-08-12T02:00:01.001Z')
    const [recovered] = await claimDue(seeded.context, 'recovery-owner', recoveryClock)

    await expect(materializer(() => recoveryClock).materialize(stale!)).resolves.toBe('RETRY')
    await expect(runTransaction(seeded.context, (tx) => schedules.settlePolicyFailure(
      tx,
      stale!,
      'DISCOVERY_QUOTA_EXCEEDED',
      new Date('2035-08-12T02:00:01.002Z'),
    ))).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_LEASE_LOST' })
    await expect(materializer(() => new Date('2035-08-12T02:00:01.002Z')).materialize(recovered!))
      .resolves.toBe('ADMITTED')

    await expect(durableState(seeded)).resolves.toMatchObject({
      artifacts: [1, 1, 1, 1, 1],
      monthly: { used: 0n, reserved: 1n },
      hourly: { used: 2n, reserved: 0n },
      ledgerCount: 3,
    })
  })

  it.each([
    ['monthly exhaustion', { monthlyLimit: 0n }, 'SKIPPED', 'SKIPPED_CAPACITY'],
    ['hourly exhaustion', { hourlyLimit: 1n }, 'SKIPPED', 'SKIPPED_RATE_LIMIT'],
  ] as const)('settles %s exactly without partial quota or admission artifacts', async (
    _name,
    options,
    result,
    outcome,
  ) => {
    const seeded = await seedTenant(options)
    await createSchedule(seeded)
    const claim = (await claimDue(seeded.context, `capacity-${outcome}`))[0]!

    await expect(materializer().materialize(claim)).resolves.toBe(result)

    await expect(durableState(seeded)).resolves.toMatchObject({
      artifacts: [0, 0, 0, 0, 1],
      monthly: { used: 0n, reserved: 0n },
      hourly: { used: 0n, reserved: 0n },
      ledgerCount: 0,
      schedule: {
        status: 'ACTIVE',
        lastOccurrenceAt: claim.scheduledFor,
        nextOccurrenceAt: new Date('2035-08-13T01:30:00.000Z'),
      },
    })
    await expect(admin.buyerDiscoveryScheduleOccurrence.findFirstOrThrow({
      where: { tenantId: seeded.context.tenantId },
    })).resolves.toMatchObject({ outcome })
  })

  it.each([
    ['disabled feature', { flag: false }, 'FEATURE_DISABLED'],
    ['missing monthly bucket', { monthlyBucket: false }, 'ADMISSION_NOT_CONFIGURED'],
    ['missing hourly bucket', { hourlyBucket: false }, 'ADMISSION_NOT_CONFIGURED'],
  ] as const)('pauses for %s with the exact code and no occurrence or admission effect', async (
    _name,
    options,
    pauseCode,
  ) => {
    const seeded = await seedTenant(options)
    await createSchedule(seeded)
    const claim = (await claimDue(seeded.context, `pause-${pauseCode}`))[0]!

    await expect(materializer().materialize(claim)).resolves.toBe('PAUSED')

    await expect(durableState(seeded)).resolves.toMatchObject({
      artifacts: [0, 0, 0, 0, 0],
      monthly: 'monthlyBucket' in options && options.monthlyBucket === false
        ? null
        : { used: 0n, reserved: 0n },
      hourly: 'hourlyBucket' in options && options.hourlyBucket === false
        ? null
        : { used: 0n, reserved: 0n },
      ledgerCount: 0,
      schedule: {
        status: 'PAUSED',
        pauseCode,
        lastOccurrenceAt: null,
        leaseOwner: null,
        leaseToken: null,
        leaseUntil: null,
      },
    })
  })

  it('pauses when the original requester is suspended after schedule creation', async () => {
    const seeded = await seedTenant()
    await createSchedule(seeded)
    const claim = (await claimDue(seeded.context, 'requester-suspension'))[0]!
    await admin.membership.update({
      where: { tenantId_userId: {
        tenantId: seeded.context.tenantId,
        userId: seeded.context.actorId,
      } },
      data: { status: 'SUSPENDED' },
    })

    await expect(materializer().materialize(claim)).resolves.toBe('PAUSED')
    await expect(durableState(seeded)).resolves.toMatchObject({
      artifacts: [0, 0, 0, 0, 0],
      monthly: { used: 0n, reserved: 0n },
      hourly: { used: 0n, reserved: 0n },
      ledgerCount: 0,
      schedule: { status: 'PAUSED', pauseCode: 'REQUESTER_INACTIVE' },
    })
  })

  it('skips downtime slots without backfill and completes one-time admission and skip', async () => {
    const recurringTenant = await seedTenant()
    const recurring = await createSchedule(recurringTenant, {
      createClock: new Date('2035-08-10T00:00:00.000Z'),
    })
    const [missedClaim] = await claimDue(recurringTenant.context, 'downtime')
    expect(missedClaim?.scheduledFor).toEqual(new Date('2035-08-10T01:30:00.000Z'))
    await expect(materializer().materialize(missedClaim!)).resolves.toBe('ADMITTED')
    const occurrences = await admin.buyerDiscoveryScheduleOccurrence.findMany({
      where: { tenantId: recurringTenant.context.tenantId, scheduleId: recurring.id },
    })
    expect(occurrences).toHaveLength(1)
    await expect(readSchedule(recurringTenant, recurring.id)).resolves.toMatchObject({
      lastOccurrenceAt: missedClaim!.scheduledFor,
      nextOccurrenceAt: new Date('2035-08-13T01:30:00.000Z'),
    })

    const admittedTenant = await seedTenant()
    const admittedOnce = await createSchedule(admittedTenant, {
      definition: { kind: 'ONCE', runAt: DUE_CLOCK.toISOString() },
    })
    const admittedClaim = (await claimDue(admittedTenant.context, 'once-admitted'))[0]!
    await expect(materializer().materialize(admittedClaim)).resolves.toBe('ADMITTED')
    await expect(readSchedule(admittedTenant, admittedOnce.id)).resolves.toMatchObject({
      status: 'COMPLETED',
      nextOccurrenceAt: null,
      lastOccurrenceAt: DUE_CLOCK,
    })

    const skippedTenant = await seedTenant({ monthlyLimit: 0n })
    const skippedOnce = await createSchedule(skippedTenant, {
      definition: { kind: 'ONCE', runAt: DUE_CLOCK.toISOString() },
    })
    const skippedClaim = (await claimDue(skippedTenant.context, 'once-skipped'))[0]!
    await expect(materializer().materialize(skippedClaim)).resolves.toBe('SKIPPED')
    await expect(readSchedule(skippedTenant, skippedOnce.id)).resolves.toMatchObject({
      status: 'COMPLETED',
      nextOccurrenceAt: null,
      lastOccurrenceAt: DUE_CLOCK,
    })
  })

  it('keeps tenant B unable to see, claim, or materialize tenant A schedules', async () => {
    const owner = await seedTenant()
    const outsider = await seedTenant()
    const schedule = await createSchedule(owner)

    await expect(runTransaction(outsider.context, (tx) => schedules.findById(tx, {
      tenantId: owner.context.tenantId,
      scheduleId: schedule.id,
    }))).resolves.toBeNull()
    await expect(runTransaction(outsider.context, (tx) => schedules.claimDue(tx, {
      tenantId: owner.context.tenantId,
      owner: 'outsider',
      now: DUE_CLOCK,
      leaseMs: LEASE_MS,
      limit: 10,
    }))).resolves.toEqual([])
    const ownerClaim = await claimOne(owner, schedule.id)
    const before = await durableState(owner)
    const outsiderBefore = await durableState(outsider)
    const outsiderPinnedTransaction: TransactionRunner = (_ignoredContext, work) => (
      runTransaction(outsider.context, work)
    )
    await expect(materializer(() => SETTLE_CLOCK, outsiderPinnedTransaction).materialize(ownerClaim))
      .resolves.toBe('RETRY')

    await expect(durableState(owner)).resolves.toEqual(before)
    await expect(durableState(outsider)).resolves.toEqual(outsiderBefore)
  })

  function materializer(
    now: () => Date = () => SETTLE_CLOCK,
    transactionRunner: TransactionRunner = runTransaction,
  ): Materializer {
    const discoveryJobs = new DiscoveryJobStore({
      jobs: new JobStore(new OutboxStore(outboxConfig), new EventStore()),
      requests: new DiscoveryRequestStore(),
      featureFlags: new TenantFeatureFlagStore(),
      quota: new QuotaService(),
      now,
    })
    return new Materializer({
      schedules,
      discoveryJobs,
      transactionRunner,
      now,
    })
  }

  async function seedTenant(options: SeedOptions = {}): Promise<SeededTenant> {
    const suffix = randomUUID()
    const actor = await admin.user.create({ data: {
      emailNormalized: `schedule-materializer-${suffix}@aivoya.local`,
      displayName: 'Schedule materializer actor',
    } })
    const tenant = await admin.tenant.create({ data: {
      slug: `schedule-materializer-${suffix}`,
      name: 'Schedule materializer tenant',
      createdById: actor.id,
    } })
    await admin.membership.create({ data: { tenantId: tenant.id, userId: actor.id } })
    const monthlyLimit = options.monthlyLimit ?? 10n
    const hourlyLimit = options.hourlyLimit ?? 40n
    const plan = await admin.plan.create({ data: {
      key: `schedule-materializer-${suffix}`,
      version: 1,
      name: 'Schedule materializer plan',
    } })
    await admin.planEntitlement.createMany({ data: [
      {
        planId: plan.id,
        planVersion: plan.version,
        entitlementKey: BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY,
        limitValue: monthlyLimit,
      },
      {
        planId: plan.id,
        planVersion: plan.version,
        entitlementKey: BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
        limitValue: hourlyLimit,
      },
    ] })
    await admin.plan.update({ where: { id: plan.id }, data: { publishedAt: CREATE_CLOCK } })
    const subscription = await admin.tenantSubscription.create({ data: {
      tenantId: tenant.id,
      planId: plan.id,
      planVersion: plan.version,
      startsAt: new Date('2035-08-01T00:00:00.000Z'),
      endsAt: new Date('2035-09-01T00:00:00.000Z'),
    } })
    const buckets = []
    if (options.monthlyBucket !== false) buckets.push({
      tenantId: tenant.id,
      subscriptionId: subscription.id,
      entitlementKey: BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY,
      periodKey: buyerDiscoveryMonthPeriodKey(SETTLE_CLOCK),
      limitValue: monthlyLimit,
    })
    if (options.hourlyBucket !== false) buckets.push({
      tenantId: tenant.id,
      subscriptionId: subscription.id,
      entitlementKey: BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
      periodKey: buyerDiscoveryHourPeriodKey(SETTLE_CLOCK),
      limitValue: hourlyLimit,
    })
    if (buckets.length > 0) await admin.quotaBucket.createMany({ data: buckets })
    await admin.tenantFeatureFlag.create({ data: {
      tenantId: tenant.id,
      key: LIVE_BUYER_DISCOVERY_FEATURE_KEY,
      enabled: options.flag ?? true,
    } })
    return {
      context: { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() },
      subscriptionId: subscription.id,
    }
  }

  async function createSchedule(
    seeded: SeededTenant,
    options: CreateScheduleOptions = {},
  ) {
    const input = {
      id: randomUUID(),
      tenantId: seeded.context.tenantId,
      createdById: seeded.context.actorId,
      definition: options.definition ?? {
        kind: 'DAILY' as const,
        timeZone: 'Asia/Shanghai',
        localTime: '09:30',
      },
      requestTemplate: {
        schemaVersion: 'buyer-discovery/request-v1' as const,
        tenantId: seeded.context.tenantId,
        productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
        searchStrategy: { version: 'search/1', fingerprint: 'b'.repeat(64) },
        providerRequests: Array.from({ length: options.providerCount ?? 2 }, (_, index) => ({
          providerId: 'outscraper',
          providerRequestId: `schedule-template-${index + 1}`,
          requestFingerprint: (index + 3).toString(16).padStart(2, '0').repeat(32),
          sourceConfidence: 0.8,
          request: { query: `bearing distributors page ${index + 1}` },
        })),
      },
      maxAttempts: 5,
    }
    const result = await runTransaction(seeded.context, (tx) => schedules.create(
      tx,
      seeded.context,
      input,
      options.createClock ?? CREATE_CLOCK,
    ))
    return result.schedule
  }

  async function claimOne(seeded: SeededTenant, scheduleId: string): Promise<DiscoveryScheduleClaim> {
    const claims = await claimDue(seeded.context, `claim-${scheduleId}`)
    expect(claims).toHaveLength(1)
    expect(claims[0]?.scheduleId).toBe(scheduleId)
    return claims[0]!
  }

  function claimDue(
    context: TenantTransactionContext,
    owner: string,
    now = DUE_CLOCK,
    leaseMs = LEASE_MS,
  ): Promise<DiscoveryScheduleClaim[]> {
    return runTransaction(context, (tx) => schedules.claimDue(tx, {
      tenantId: context.tenantId,
      owner,
      now,
      leaseMs,
      limit: 10,
    }))
  }

  function readSchedule(seeded: SeededTenant, scheduleId: string) {
    return admin.buyerDiscoverySchedule.findUniqueOrThrow({ where: { id: scheduleId } })
  }

  async function durableState(seeded: SeededTenant) {
    const tenantId = seeded.context.tenantId
    const [artifacts, monthly, hourly, ledgerCount, schedule] = await Promise.all([
      Promise.all([
        admin.buyerDiscoveryRequest.count({ where: { tenantId } }),
        admin.backgroundJob.count({ where: { tenantId, type: 'buyer.discovery.v1' } }),
        admin.outboxEvent.count({ where: { tenantId } }),
        admin.systemEvent.count({ where: { tenantId } }),
        admin.buyerDiscoveryScheduleOccurrence.count({ where: { tenantId } }),
      ]),
      bucketBalance(seeded, 'monthly'),
      bucketBalance(seeded, 'hourly'),
      admin.usageLedger.count({ where: { tenantId } }),
      admin.buyerDiscoverySchedule.findFirst({ where: { tenantId } }),
    ])
    return { artifacts, monthly, hourly, ledgerCount, schedule }
  }

  async function bucketBalance(seeded: SeededTenant, phase: 'monthly' | 'hourly') {
    const entitlementKey = phase === 'monthly'
      ? BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY
      : BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY
    const periodKey = phase === 'monthly'
      ? buyerDiscoveryMonthPeriodKey(SETTLE_CLOCK)
      : buyerDiscoveryHourPeriodKey(SETTLE_CLOCK)
    const bucket = await admin.quotaBucket.findUnique({ where: {
      tenantId_entitlementKey_periodKey: {
        tenantId: seeded.context.tenantId,
        entitlementKey,
        periodKey,
      },
    } })
    return bucket ? { used: bucket.usedValue, reserved: bucket.reservedValue } : null
  }

  function admissionLedger(tenantId: string, operationKeys: readonly string[]) {
    return Promise.all(operationKeys.map((operationKey) => admin.usageLedger.findUniqueOrThrow({
      where: { tenantId_operationKey: { tenantId, operationKey } },
      select: {
        action: true,
        operationKey: true,
        reserveOperationKey: true,
        amount: true,
        balanceAfterUsed: true,
        balanceAfterReserved: true,
        actorId: true,
        requestId: true,
      },
    })))
  }

  function runTransaction<T>(
    context: TenantTransactionContext,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
      return work(tx)
    })
  }
})

type SeedOptions = Readonly<{
  monthlyLimit?: bigint
  hourlyLimit?: bigint
  monthlyBucket?: boolean
  hourlyBucket?: boolean
  flag?: boolean
}>

type SeededTenant = Readonly<{
  context: TenantTransactionContext
  subscriptionId: string
}>

type CreateScheduleOptions = Readonly<{
  createClock?: Date
  definition?:
    | Readonly<{ kind: 'ONCE'; runAt: string }>
    | Readonly<{ kind: 'DAILY'; timeZone: string; localTime: string }>
  providerCount?: number
}>

type TransactionRunner = <T>(
  context: TenantTransactionContext,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>
