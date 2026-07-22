import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createDatabaseClient,
  type PrismaClient,
  withTenantTransaction,
  type TenantTransactionContext,
} from '../index.js'
import { getPostgres16Fixture, type Postgres16Fixture } from '../testing/index.js'
import { OutboxStore, type OutboxStoreConfig } from './outbox-store.js'

const defaultConfig: OutboxStoreConfig = {
  batchSize: 100,
  leaseMs: 30_000,
  maxAttempts: 20,
  maxAgeMs: 86_400_000,
  maxDelayMs: 300_000,
}

describe('OutboxStore', () => {
  let fixture: Postgres16Fixture
  let admin: PrismaClient

  beforeAll(() => {
    fixture = getPostgres16Fixture()
    admin = createDatabaseClient(fixture.urls.admin)
  })

  afterAll(async () => {
    await admin?.$disconnect()
  })

  it('leases each available row to only one concurrent dispatcher', async () => {
    const seeded = await seedTenant()
    await seedOutbox(seeded, 150)
    const store = new OutboxStore(defaultConfig)
    const now = new Date()
    let notifyFirstClaimed!: () => void
    let releaseFirst!: () => void
    const firstClaimed = new Promise<void>((resolve) => {
      notifyFirstClaimed = resolve
    })
    const holdFirstTransaction = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    const firstPromise = withTenantTransaction(seeded.context, async (tx) => {
      const claimed = await store.claimBatch(tx, {
        owner: 'dispatcher-a',
        now,
      })
      notifyFirstClaimed()
      await holdFirstTransaction
      return claimed
    })
    await firstClaimed
    let second: Awaited<ReturnType<OutboxStore['claimBatch']>>
    try {
      second = await withTenantTransaction(seeded.context, (tx) => store.claimBatch(tx, {
        owner: 'dispatcher-b',
        now,
      }))
    } finally {
      releaseFirst()
    }
    const first = await firstPromise

    expect(first).toHaveLength(100)
    expect(second).toHaveLength(50)
    expect(new Set([...first, ...second].map((row) => row.id)).size).toBe(150)
    await expect(admin.outboxEvent.count({
      where: { tenantId: seeded.context.tenantId, status: 'CLAIMED' },
    })).resolves.toBe(150)
  })

  it('reclaims expired leases and marks attempt or age exhaustion as DEAD', async () => {
    const seeded = await seedTenant()
    const now = new Date()
    const [expiredJob, exhaustedJob, agedJob] = await Promise.all([
      createJob(seeded, 'expired'),
      createJob(seeded, 'exhausted'),
      createJob(seeded, 'aged'),
    ])
    const [expired, exhausted, aged] = await Promise.all([
      admin.outboxEvent.create({
        data: eventData(seeded, expiredJob.id, 'expired', {
          status: 'CLAIMED',
          attempts: 1,
          leaseOwner: 'dispatcher-old',
          leaseUntil: new Date(now.getTime() - 1),
          availableAt: new Date(now.getTime() - 1_000),
        }),
      }),
      admin.outboxEvent.create({
        data: eventData(seeded, exhaustedJob.id, 'exhausted', {
          status: 'CLAIMED',
          attempts: defaultConfig.maxAttempts,
          leaseOwner: 'dispatcher-next',
          leaseUntil: new Date(now.getTime() + defaultConfig.leaseMs),
          availableAt: new Date(now.getTime() - 1_000),
        }),
      }),
      admin.outboxEvent.create({
        data: eventData(seeded, agedJob.id, 'aged', {
          status: 'CLAIMED',
          attempts: 1,
          leaseOwner: 'dispatcher-next',
          leaseUntil: new Date(now.getTime() + defaultConfig.leaseMs),
          availableAt: new Date(now.getTime() - defaultConfig.maxAgeMs),
          createdAt: new Date(now.getTime() - defaultConfig.maxAgeMs),
        }),
      }),
    ])
    const store = new OutboxStore(defaultConfig)

    const reclaimed = await withTenantTransaction(seeded.context, (tx) => store.claimBatch(tx, {
      owner: 'dispatcher-next',
      now,
    }))
    expect(reclaimed.map((row) => row.id)).toContain(expired.id)
    await expect(withTenantTransaction(seeded.context, (tx) => store.recordFailure(tx, {
      id: exhausted.id,
      owner: 'dispatcher-next',
      error: new Error('redis down'),
      now,
    }))).resolves.toBe('DEAD')
    await expect(withTenantTransaction(seeded.context, (tx) => store.recordFailure(tx, {
      id: aged.id,
      owner: 'dispatcher-next',
      error: new Error('redis down'),
      now,
    }))).resolves.toBe('DEAD')

    await expect(admin.outboxEvent.findMany({
      where: { id: { in: [exhausted.id, aged.id] } },
      orderBy: { dedupeKey: 'asc' },
      select: { status: true, leaseOwner: true, leaseUntil: true, lastError: true },
    })).resolves.toEqual([
      { status: 'DEAD', leaseOwner: null, leaseUntil: null, lastError: 'Error: redis down' },
      { status: 'DEAD', leaseOwner: null, leaseUntil: null, lastError: 'Error: redis down' },
    ])
    await expect(admin.backgroundJob.findMany({
      where: { id: { in: [exhaustedJob.id, agedJob.id] } },
      select: { status: true, errorCode: true },
    })).resolves.toEqual(expect.arrayContaining([
      { status: 'BLOCKED', errorCode: 'OUTBOX_DELIVERY_EXHAUSTED' },
      { status: 'BLOCKED', errorCode: 'OUTBOX_DELIVERY_EXHAUSTED' },
    ]))
  })

  it('uses configured batch, lease, terminal thresholds, and backoff cap', async () => {
    const seeded = await seedTenant()
    const now = new Date('2030-07-22T00:00:00.000Z')
    await seedOutbox(seeded, 2, new Date(now.getTime() - 1_000))
    const store = new OutboxStore({
      batchSize: 1,
      leaseMs: 25,
      maxAttempts: 2,
      maxAgeMs: 60_000,
      maxDelayMs: 80,
    })

    const firstClaim = await withTenantTransaction(seeded.context, (tx) => store.claimBatch(tx, {
      owner: 'override',
      now,
    }))
    expect(firstClaim).toHaveLength(1)
    await expect(admin.outboxEvent.findUniqueOrThrow({
      where: { id: firstClaim[0]!.id },
      select: { leaseUntil: true, attempts: true },
    })).resolves.toEqual({ leaseUntil: new Date(now.getTime() + 25), attempts: 1 })

    await expect(withTenantTransaction(seeded.context, (tx) => store.recordFailure(tx, {
      id: firstClaim[0]!.id,
      owner: 'override',
      error: new Error('redis down'),
      now,
    }))).resolves.toBe('PENDING')
    await expect(admin.outboxEvent.findUniqueOrThrow({
      where: { id: firstClaim[0]!.id },
      select: { status: true, availableAt: true },
    })).resolves.toEqual({ status: 'PENDING', availableAt: new Date(now.getTime() + 80) })

    await admin.outboxEvent.updateMany({
      where: {
        tenantId: seeded.context.tenantId,
        id: { not: firstClaim[0]!.id },
        status: 'PENDING',
      },
      data: { availableAt: new Date(now.getTime() + 60_000) },
    })

    const retryAt = new Date(now.getTime() + 80)
    await expect(withTenantTransaction(seeded.context, (tx) => store.claimBatch(tx, {
      owner: 'override',
      now: retryAt,
    }))).resolves.toHaveLength(1)
    await expect(withTenantTransaction(seeded.context, (tx) => store.recordFailure(tx, {
      id: firstClaim[0]!.id,
      owner: 'override',
      error: new Error('still down'),
      now: retryAt,
    }))).resolves.toBe('DEAD')
  })

  it('only lets the current lease owner acknowledge or fail a claim', async () => {
    const seeded = await seedTenant()
    await seedOutbox(seeded, 2)
    const store = new OutboxStore({ ...defaultConfig, batchSize: 2 })
    const now = new Date()
    const claimed = await withTenantTransaction(seeded.context, (tx) => store.claimBatch(tx, {
      owner: 'dispatcher-owner',
      now,
    }))

    await expect(withTenantTransaction(seeded.context, (tx) => store.markDispatched(
      tx,
      claimed[0]!.id,
      'dispatcher-intruder',
      now,
    ))).rejects.toThrow('Outbox lease was lost before acknowledgement')
    await expect(withTenantTransaction(seeded.context, (tx) => store.recordFailure(tx, {
      id: claimed[1]!.id,
      owner: 'dispatcher-intruder',
      error: new Error('not mine'),
      now,
    }))).rejects.toThrow()
    await expect(admin.outboxEvent.findMany({
      where: { id: { in: claimed.map((row) => row.id) } },
      select: { status: true, leaseOwner: true },
    })).resolves.toEqual(expect.arrayContaining([
      { status: 'CLAIMED', leaseOwner: 'dispatcher-owner' },
      { status: 'CLAIMED', leaseOwner: 'dispatcher-owner' },
    ]))

    await expect(withTenantTransaction(seeded.context, (tx) => store.markDispatched(
      tx,
      claimed[0]!.id,
      'dispatcher-owner',
      now,
    ))).resolves.toBeUndefined()
    await expect(admin.outboxEvent.findUniqueOrThrow({
      where: { id: claimed[0]!.id },
      select: { status: true, dispatchedAt: true, leaseOwner: true, leaseUntil: true },
    })).resolves.toEqual({
      status: 'DISPATCHED',
      dispatchedAt: now,
      leaseOwner: null,
      leaseUntil: null,
    })
  })

  it('rejects acknowledgement and failure at lease expiry and allows immediate reclaim', async () => {
    const seeded = await seedTenant()
    const now = new Date()
    const [ackJob, failureJob] = await Promise.all([
      createJob(seeded, 'expired-ack'),
      createJob(seeded, 'expired-failure'),
    ])
    const [ackEvent, failureEvent] = await Promise.all([
      admin.outboxEvent.create({
        data: eventData(seeded, ackJob.id, 'expired-ack', {
          status: 'CLAIMED',
          attempts: 1,
          leaseOwner: 'dispatcher-expired',
          leaseUntil: now,
          availableAt: new Date(now.getTime() - 1_000),
        }),
      }),
      admin.outboxEvent.create({
        data: eventData(seeded, failureJob.id, 'expired-failure', {
          status: 'CLAIMED',
          attempts: 1,
          leaseOwner: 'dispatcher-expired',
          leaseUntil: now,
          availableAt: new Date(now.getTime() - 1_000),
        }),
      }),
    ])
    const store = new OutboxStore(defaultConfig)

    const expiredOutcomes = await Promise.allSettled([
      withTenantTransaction(seeded.context, (tx) => store.markDispatched(
        tx,
        ackEvent.id,
        'dispatcher-expired',
        now,
      )),
      withTenantTransaction(seeded.context, (tx) => store.recordFailure(tx, {
        id: failureEvent.id,
        owner: 'dispatcher-expired',
        error: new Error('expired owner'),
        now,
      })),
    ])
    expect(expiredOutcomes.map((outcome) => outcome.status)).toEqual([
      'rejected',
      'rejected',
    ])
    expect(expiredOutcomes[0]).toMatchObject({
      reason: { message: 'Outbox lease was lost before acknowledgement' },
    })
    expect(expiredOutcomes[1]).toMatchObject({
      reason: { message: 'Outbox lease was lost before failure recording' },
    })

    const reclaimed = await withTenantTransaction(seeded.context, (tx) => store.claimBatch(tx, {
      owner: 'dispatcher-next',
      now,
    }))
    expect(reclaimed.map((row) => row.id)).toEqual(expect.arrayContaining([
      ackEvent.id,
      failureEvent.id,
    ]))
  })

  it('does not let a stale failure overwrite a dispatcher takeover', async () => {
    const seeded = await seedTenant()
    const now = new Date()
    const job = await createJob(seeded, 'takeover-race')
    const event = await admin.outboxEvent.create({
      data: eventData(seeded, job.id, 'takeover-race', {
        status: 'CLAIMED',
        attempts: 1,
        leaseOwner: 'dispatcher-old',
        leaseUntil: new Date(now.getTime() + 30_000),
        availableAt: new Date(now.getTime() - 1_000),
      }),
    })
    const store = new OutboxStore(defaultConfig)
    let notifyRowLocked!: () => void
    let allowTakeover!: () => void
    const rowLocked = new Promise<void>((resolve) => {
      notifyRowLocked = resolve
    })
    const takeoverAllowed = new Promise<void>((resolve) => {
      allowTakeover = resolve
    })

    const takeover = admin.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(
        'SELECT id FROM outbox_events WHERE id = $1::uuid FOR UPDATE',
        event.id,
      )
      notifyRowLocked()
      await takeoverAllowed
      await tx.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: 'CLAIMED',
          attempts: { increment: 1 },
          leaseOwner: 'dispatcher-new',
          leaseUntil: new Date(now.getTime() + 120_000),
        },
      })
    })
    await rowLocked

    const staleFailure = withTenantTransaction(seeded.context, (tx) => store.recordFailure(tx, {
      id: event.id,
      owner: 'dispatcher-old',
      error: new Error('stale failure'),
      now,
    })).then(
      (value) => ({ outcome: 'fulfilled' as const, value }),
      (error: unknown) => ({ outcome: 'rejected' as const, error }),
    )

    try {
      await waitForRuntimeOutboxUpdateLock()
    } finally {
      allowTakeover()
    }
    await takeover
    const staleOutcome = await staleFailure

    expect(staleOutcome.outcome).toBe('rejected')
    if (staleOutcome.outcome === 'rejected') {
      expect(staleOutcome.error).toMatchObject({
        message: 'Outbox lease was lost before failure recording',
      })
    }
    await expect(admin.outboxEvent.findUniqueOrThrow({
      where: { id: event.id },
      select: { status: true, attempts: true, leaseOwner: true, leaseUntil: true },
    })).resolves.toEqual({
      status: 'CLAIMED',
      attempts: 2,
      leaseOwner: 'dispatcher-new',
      leaseUntil: new Date(now.getTime() + 120_000),
    })
  })

  it('enqueues and claims only rows belonging to the active tenant', async () => {
    const first = await seedTenant()
    const second = await seedTenant()
    const firstJob = await createJob(first, 'enqueue-first')
    const secondJob = await createJob(second, 'enqueue-second')
    const store = new OutboxStore(defaultConfig)

    const firstEvent = await withTenantTransaction(first.context, (tx) => store.enqueue(tx, {
      tenantId: first.context.tenantId,
      backgroundJobId: firstJob.id,
      eventType: 'system.test.echo.v1',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: firstJob.id,
      dedupeKey: `enqueue:${firstJob.id}`,
      internalPayload: { secret: 'internal' },
      publicPayload: { status: 'accepted' },
    }))
    await withTenantTransaction(second.context, (tx) => store.enqueue(tx, {
      tenantId: second.context.tenantId,
      backgroundJobId: secondJob.id,
      eventType: 'system.test.echo.v1',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: secondJob.id,
      dedupeKey: `enqueue:${secondJob.id}`,
      internalPayload: {},
      publicPayload: {},
    }))

    await expect(withTenantTransaction(second.context, (tx) => tx.outboxEvent.findUnique({
      where: { id: firstEvent.id },
    }))).resolves.toBeNull()
    const secondClaims = await withTenantTransaction(second.context, (tx) => store.claimBatch(tx, {
      owner: 'tenant-b-dispatcher',
      now: new Date(),
    }))
    expect(secondClaims).toHaveLength(1)
    expect(secondClaims[0]!.tenantId).toBe(second.context.tenantId)

    await expect(withTenantTransaction(second.context, (tx) => store.enqueue(tx, {
      tenantId: first.context.tenantId,
      backgroundJobId: firstJob.id,
      eventType: 'system.test.echo.v1',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: firstJob.id,
      dedupeKey: `cross-tenant:${firstJob.id}`,
      internalPayload: {},
      publicPayload: {},
    }))).rejects.toThrow()
  })

  async function seedTenant(): Promise<SeededTenant> {
    const suffix = randomUUID()
    const actor = await admin.user.create({
      data: {
        emailNormalized: `outbox-${suffix}@aivoya.local`,
        displayName: 'Outbox actor',
      },
    })
    const tenant = await admin.tenant.create({
      data: {
        slug: `outbox-${suffix}`,
        name: 'Outbox tenant',
        createdById: actor.id,
      },
    })
    const context = {
      tenantId: tenant.id,
      actorId: actor.id,
      requestId: randomUUID(),
    } satisfies TenantTransactionContext
    return { context }
  }

  async function createJob(seeded: SeededTenant, key = randomUUID()) {
    return admin.backgroundJob.create({
      data: {
        tenantId: seeded.context.tenantId,
        type: 'system.test.echo.v1',
        businessKey: `echo:${key}:${randomUUID()}`,
        input: { text: key },
        requestedById: seeded.context.actorId,
        requestId: seeded.context.requestId,
      },
    })
  }

  async function seedOutbox(seeded: SeededTenant, count: number, time = new Date()) {
    const job = await createJob(seeded, 'batch')
    await admin.outboxEvent.createMany({
      data: Array.from({ length: count }, (_, index) => eventData(
        seeded,
        job.id,
        `batch-${index}`,
        { availableAt: time, createdAt: time },
      )),
    })
  }

  function eventData(
    seeded: SeededTenant,
    backgroundJobId: string,
    suffix: string,
    overrides: Partial<{
      status: 'PENDING' | 'CLAIMED' | 'DISPATCHED' | 'DEAD'
      attempts: number
      leaseOwner: string | null
      leaseUntil: Date | null
      availableAt: Date
      createdAt: Date
    }> = {},
  ) {
    return {
      tenantId: seeded.context.tenantId,
      backgroundJobId,
      destination: 'QUEUE' as const,
      eventType: 'system.test.echo.v1',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: backgroundJobId,
      dedupeKey: `${suffix}:${randomUUID()}`,
      internalPayload: {},
      publicPayload: {},
      ...overrides,
    }
  }

  async function waitForRuntimeOutboxUpdateLock(): Promise<void> {
    const deadline = Date.now() + 5_000
    while (Date.now() < deadline) {
      const [result] = await admin.$queryRawUnsafe<Array<{ waiting: boolean }>>(`
        SELECT EXISTS (
          SELECT 1
          FROM pg_stat_activity
          WHERE usename = 'aivoya_app'
            AND state = 'active'
            AND wait_event_type = 'Lock'
            AND query ILIKE '%UPDATE%outbox_events%'
        ) AS waiting
      `)
      if (result?.waiting) return
      await delay(10)
    }
    throw new Error('Timed out waiting for stale outbox UPDATE to block')
  }
})

type SeededTenant = Readonly<{
  context: TenantTransactionContext
}>
