import { randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import {
  DiscoveryScheduleStore,
  DiscoveryScheduleStoreError,
  type DiscoveryScheduleRecord,
} from './discovery-schedule-store.js'
import { discoveryScheduleOccurrenceIdentities } from './discovery-schedule-time.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const REQUEST_ID = '33333333-3333-4333-8333-333333333333'
const CLOCK = new Date('2026-08-12T00:00:00.000Z')

describe('DiscoveryScheduleStore create', () => {
  it('rejects mismatched tenant and actor context, inactive requesters, and past one-time schedules', async () => {
    const store = new DiscoveryScheduleStore()

    await expect(store.create(memoryTransaction() as never, {
      tenantId: randomUUID(), actorId: ACTOR_ID, requestId: REQUEST_ID,
    }, createInput(), CLOCK)).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_SCOPE_MISMATCH' })
    await expect(store.create(memoryTransaction() as never, {
      tenantId: TENANT_ID, actorId: randomUUID(), requestId: REQUEST_ID,
    }, createInput(), CLOCK)).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_SCOPE_MISMATCH' })
    await expect(store.create(memoryTransaction({ requesterActive: false }) as never, context(), createInput(), CLOCK))
      .rejects.toMatchObject({ code: 'REQUESTER_INACTIVE' })
    await expect(store.create(memoryTransaction() as never, context(), createInput({
      definition: { kind: 'ONCE', runAt: '2026-08-11T23:59:59.999Z' },
    }), CLOCK)).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_PAST_ONCE' })
  })

  it('replays the same canonical schedule and conflicts when content changes under the same id', async () => {
    const tx = memoryTransaction()
    const store = new DiscoveryScheduleStore()
    const input = createInput()

    const created = await store.create(tx as never, context(), input, CLOCK)
    const replayed = await store.create(tx as never, context(), structuredClone(input), CLOCK)

    expect(created.created).toBe(true)
    expect(replayed).toMatchObject({ created: false, schedule: { id: input.id } })
    await expect(store.create(tx as never, context(), {
      ...input,
      definition: { kind: 'DAILY', timeZone: 'Asia/Shanghai', localTime: '10:30' },
    }, CLOCK)).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_CONFLICT' })
  })

  it('replays identical content and conflicts changed content after a one-time runAt', async () => {
    const tx = memoryTransaction()
    const store = new DiscoveryScheduleStore()
    const input = createInput({ definition: { kind: 'ONCE', runAt: '2026-08-20T01:00:00.000Z' } })

    await store.create(tx as never, context(), input, CLOCK)

    await expect(store.create(tx as never, context(), structuredClone(input), new Date('2026-08-21T00:00:00.000Z')))
      .resolves.toMatchObject({ created: false, schedule: { id: input.id } })
    await expect(store.create(tx as never, context(), {
      ...input,
      requestTemplate: {
        ...input.requestTemplate,
        searchStrategy: { version: 'search/2', fingerprint: 'f'.repeat(64) },
      },
    }, new Date('2026-08-21T00:00:00.000Z')))
      .rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_CONFLICT' })
  })

  it('uses only the injected clock to accept a genuinely new one-time schedule', async () => {
    const wallClock = vi.spyOn(Date, 'now').mockReturnValue(new Date('2030-01-01T00:00:00.000Z').getTime())
    try {
      await expect(new DiscoveryScheduleStore().create(
        memoryTransaction() as never,
        context(),
        createInput({ definition: { kind: 'ONCE', runAt: '2026-08-20T01:00:00.000Z' } }),
        CLOCK,
      )).resolves.toMatchObject({
        created: true,
        schedule: { nextOccurrenceAt: new Date('2026-08-20T01:00:00.000Z') },
      })
    } finally {
      wallClock.mockRestore()
    }
  })

  it('does not disclose replay or conflict content after requester authorization becomes inactive', async () => {
    const tx = memoryTransaction()
    const store = new DiscoveryScheduleStore()
    const input = createInput()
    await store.create(tx as never, context(), input, CLOCK)
    tx.requesterActive = false

    await expect(store.create(tx as never, context(), structuredClone(input), CLOCK))
      .rejects.toMatchObject({ code: 'REQUESTER_INACTIVE' })
    await expect(store.create(tx as never, context(), {
      ...input,
      requestTemplate: {
        ...input.requestTemplate,
        searchStrategy: { version: 'search/changed', fingerprint: 'f'.repeat(64) },
      },
    }, CLOCK)).rejects.toMatchObject({ code: 'REQUESTER_INACTIVE' })
  })

  it('creates a fall-back schedule after its first overlapping slot without choosing the second copy', async () => {
    const result = await new DiscoveryScheduleStore().create(
      memoryTransaction() as never,
      context(),
      createInput({ definition: { kind: 'DAILY', timeZone: 'America/New_York', localTime: '01:30' } }),
      new Date('2026-11-01T06:00:00.000Z'),
    )

    expect(result.schedule.nextOccurrenceAt).toEqual(new Date('2026-11-02T06:30:00.000Z'))
  })

  it('rejects a one-time schedule with sub-millisecond precision', async () => {
    await expect(new DiscoveryScheduleStore().create(
      memoryTransaction() as never,
      context(),
      createInput({ definition: { kind: 'ONCE', runAt: '2036-08-20T01:00:00.0001Z' } }),
      CLOCK,
    )).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_INVALID_INPUT' })
  })
})

describe('DiscoveryScheduleStore claiming and lifecycle', () => {
  it.each([
    ['zero limit', { limit: 0, leaseMs: 1_000, now: CLOCK }],
    ['oversized limit', { limit: 101, leaseMs: 1_000, now: CLOCK }],
    ['zero lease', { limit: 1, leaseMs: 0, now: CLOCK }],
    ['non-finite lease', { limit: 1, leaseMs: Number.POSITIVE_INFINITY, now: CLOCK }],
    ['invalid clock', { limit: 1, leaseMs: 1_000, now: new Date('invalid') }],
  ])('rejects %s before querying', async (_name, invalid) => {
    const tx = memoryTransaction()

    await expect(new DiscoveryScheduleStore().claimDue(tx as never, {
      tenantId: TENANT_ID,
      owner: 'scheduler-a',
      ...invalid,
    })).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_INVALID_INPUT' })
    expect(tx.rawQueryCount).toBe(0)
  })

  it('rejects terminal resume, requires the original active requester, and recomputes a recurring occurrence', async () => {
    const store = new DiscoveryScheduleStore()
    const completed = memoryTransaction({ schedule: scheduleRecord({ status: 'COMPLETED' }) })
    const disabled = memoryTransaction({ schedule: scheduleRecord({ status: 'DISABLED' }) })
    const inactive = memoryTransaction({
      requesterActive: false,
      schedule: scheduleRecord({ status: 'PAUSED', pauseCode: 'REQUESTER_INACTIVE' }),
    })
    const recurring = memoryTransaction({
      schedule: scheduleRecord({ status: 'PAUSED', nextOccurrenceAt: null, pauseCode: 'FEATURE_DISABLED' }),
    })

    await expect(store.resume(completed as never, identity(), CLOCK))
      .rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_NOT_RESUMABLE' })
    await expect(store.resume(disabled as never, identity(), CLOCK))
      .rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_NOT_RESUMABLE' })
    await expect(store.resume(inactive as never, identity(), CLOCK))
      .rejects.toMatchObject({ code: 'REQUESTER_INACTIVE' })

    const resumed = await store.resume(recurring as never, identity(), CLOCK)
    expect(resumed).toMatchObject({
      status: 'ACTIVE',
      pauseCode: null,
      nextOccurrenceAt: new Date('2026-08-12T01:30:00.000Z'),
    })
  })

  it('resumes after a fall-back first slot without choosing the overlapping second copy', async () => {
    const tx = memoryTransaction({ schedule: scheduleRecord({
      status: 'PAUSED', nextOccurrenceAt: null,
      definition: { kind: 'DAILY', timeZone: 'America/New_York', localTime: '01:30' },
    }) })

    const resumed = await new DiscoveryScheduleStore().resume(
      tx as never, identity(), new Date('2026-11-01T06:00:00.000Z'),
    )

    expect(resumed.nextOccurrenceAt).toEqual(new Date('2026-11-02T06:30:00.000Z'))
  })

  it('advances after a fall-back first slot without choosing the overlapping second copy', async () => {
    const tx = memoryTransaction({ schedule: claimedSchedule({
      definition: { kind: 'DAILY', timeZone: 'America/New_York', localTime: '01:30' },
      nextOccurrenceAt: new Date('2026-11-01T05:30:00.000Z'),
      leaseUntil: new Date('2026-11-01T07:00:00.000Z'),
    }) })

    await new DiscoveryScheduleStore().settlePolicyFailure(
      tx as never, claimFrom(tx.state.schedule!), 'DISCOVERY_QUOTA_EXCEEDED',
      new Date('2026-11-01T06:00:00.000Z'),
    )

    expect(tx.state.schedule?.nextOccurrenceAt).toEqual(new Date('2026-11-02T06:30:00.000Z'))
  })

  it.each(['revision', 'scheduledFor', 'leaseOwner', 'leaseToken', 'exactExpiry', 'expiredTime'] as const)(
    'fences an admitted settlement when %s does not match a live lease',
    async (variant) => {
      const tx = memoryTransaction({ schedule: claimedSchedule() })
      const claim = claimFrom(tx.state.schedule!)
      mutateLeaseCase(variant, tx.state.schedule!, claim)
      if (variant === 'expiredTime') tx.databaseNow = new Date('2026-08-12T00:02:00.000Z')
      const identities = discoveryScheduleOccurrenceIdentities({
        tenantId: claim.tenantId, scheduleId: claim.scheduleId,
        revision: claim.revision, scheduledFor: claim.scheduledFor,
      })

      await expect(new DiscoveryScheduleStore().recordAdmitted(
        tx as never, claim, identities, variant === 'expiredTime'
          ? new Date('2026-08-12T00:02:00.000Z') : CLOCK,
      )).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_LEASE_LOST' })
      expect(tx.state.occurrences).toEqual([])
    },
  )

  it.each(['revision', 'scheduledFor', 'leaseOwner', 'leaseToken', 'exactExpiry', 'expiredTime'] as const)(
    'fences a policy settlement when %s does not match a live lease',
    async (variant) => {
      const tx = memoryTransaction({ schedule: claimedSchedule() })
      const claim = claimFrom(tx.state.schedule!)
      mutateLeaseCase(variant, tx.state.schedule!, claim)
      if (variant === 'expiredTime') tx.databaseNow = new Date('2026-08-12T00:02:00.000Z')

      await expect(new DiscoveryScheduleStore().settlePolicyFailure(
        tx as never, claim, 'DISCOVERY_FEATURE_DISABLED', variant === 'expiredTime'
          ? new Date('2026-08-12T00:02:00.000Z') : CLOCK,
      )).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_LEASE_LOST' })
      expect(tx.state.occurrences).toEqual([])
    },
  )

  it('clears every lease field on pause and clears the next occurrence on disable', async () => {
    const store = new DiscoveryScheduleStore()
    const pausing = memoryTransaction({ schedule: claimedSchedule() })
    const disabling = memoryTransaction({ schedule: claimedSchedule() })

    const paused = await store.pause(pausing as never, identity())
    const disabled = await store.disable(disabling as never, identity())

    expect(paused).toMatchObject({ status: 'PAUSED', leaseOwner: null, leaseToken: null, leaseUntil: null })
    expect(disabled).toMatchObject({
      status: 'DISABLED', nextOccurrenceAt: null, leaseOwner: null, leaseToken: null, leaseUntil: null,
    })
  })

  it.each([
    ['DISCOVERY_QUOTA_EXCEEDED', 'SKIPPED', 'SKIPPED_CAPACITY', null],
    ['DISCOVERY_RATE_LIMITED', 'SKIPPED', 'SKIPPED_RATE_LIMIT', null],
    ['DISCOVERY_FEATURE_DISABLED', 'PAUSED', null, 'FEATURE_DISABLED'],
    ['DISCOVERY_QUOTA_NOT_CONFIGURED', 'PAUSED', null, 'ADMISSION_NOT_CONFIGURED'],
    ['DISCOVERY_RATE_LIMIT_NOT_CONFIGURED', 'PAUSED', null, 'ADMISSION_NOT_CONFIGURED'],
    ['REQUESTER_INACTIVE', 'PAUSED', null, 'REQUESTER_INACTIVE'],
  ] as const)('maps %s to its exact durable settlement', async (code, result, outcome, pauseCode) => {
    const tx = memoryTransaction({ schedule: claimedSchedule() })
    const claim = claimFrom(tx.state.schedule!)

    await expect(new DiscoveryScheduleStore().settlePolicyFailure(tx as never, claim, code, CLOCK))
      .resolves.toBe(result)
    expect(tx.state.occurrences.at(-1)?.outcome ?? null).toBe(outcome)
    expect(tx.state.schedule?.pauseCode ?? null).toBe(pauseCode)
  })

  it('rejects infrastructure uncertainty without changing the schedule', async () => {
    const tx = memoryTransaction({ schedule: claimedSchedule() })
    const before = structuredClone(tx.state)

    await expect(new DiscoveryScheduleStore().settlePolicyFailure(
      tx as never,
      claimFrom(tx.state.schedule!),
      'DISCOVERY_ADMISSION_UNAVAILABLE' as never,
      CLOCK,
    )).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_UNSUPPORTED_POLICY_FAILURE' })
    expect(tx.state).toEqual(before)
  })

  it.each(['occurrenceId', 'discoveryRequestId', 'jobId'] as const)(
    'rejects a caller-supplied %s that does not match the claimed occurrence',
    async (field) => {
      const tx = memoryTransaction({ schedule: claimedSchedule() })
      const claim = claimFrom(tx.state.schedule!)
      const identities = discoveryScheduleOccurrenceIdentities({
        tenantId: claim.tenantId,
        scheduleId: claim.scheduleId,
        revision: claim.revision,
        scheduledFor: claim.scheduledFor,
      })
      const before = structuredClone(tx.state)

      await expect(new DiscoveryScheduleStore().recordAdmitted(tx as never, claim, {
        ...identities,
        [field]: randomUUID(),
      }, CLOCK)).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_INVALID_INPUT' })
      expect(tx.state).toEqual(before)
    },
  )
})

describe('DiscoveryScheduleStore errors', () => {
  it('exposes only a stable code and never retains or inspects a database cause', async () => {
    const accessed = { code: 0, message: 0, cause: 0 }
    const hostile = Object.create(null, {
      code: { get: () => { accessed.code += 1; throw new Error('code getter read') } },
      message: { get: () => { accessed.message += 1; throw new Error('message getter read') } },
      cause: { get: () => { accessed.cause += 1; throw new Error('cause getter read') } },
    })
    const tx = memoryTransaction({ requesterFailure: hostile })

    let thrown: unknown
    try {
      await new DiscoveryScheduleStore().create(tx as never, context(), createInput(), CLOCK)
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(DiscoveryScheduleStoreError)
    expect(thrown).toMatchObject({ code: 'DISCOVERY_SCHEDULE_UNAVAILABLE' })
    expect(Object.prototype.hasOwnProperty.call(thrown, 'cause')).toBe(false)
    expect(Object.keys(thrown as object).sort()).toEqual(['code', 'name'])
    expect(accessed).toEqual({ code: 0, message: 0, cause: 0 })
  })
})

function context() {
  return { tenantId: TENANT_ID, actorId: ACTOR_ID, requestId: REQUEST_ID }
}

function identity() {
  return { tenantId: TENANT_ID, scheduleId: '44444444-4444-4444-8444-444444444444' }
}

function createInput(overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    tenantId: TENANT_ID,
    createdById: ACTOR_ID,
    definition: { kind: 'DAILY' as const, timeZone: 'Asia/Shanghai', localTime: '09:30' },
    requestTemplate: {
      schemaVersion: 'buyer-discovery/request-v1' as const,
      tenantId: TENANT_ID,
      productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
      searchStrategy: { version: 'search/1', fingerprint: 'b'.repeat(64) },
      providerRequests: [{
        providerId: 'outscraper', providerRequestId: 'template-1', requestFingerprint: 'c'.repeat(64),
        sourceConfidence: 0.8, request: { query: 'bearing distributors' },
      }],
    },
    maxAttempts: 5,
    ...overrides,
  }
}

function scheduleRecord(overrides: Partial<DiscoveryScheduleRecord> = {}): DiscoveryScheduleRecord {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    tenantId: TENANT_ID,
    createdById: ACTOR_ID,
    status: 'ACTIVE',
    scheduleKind: 'DAILY',
    definition: { kind: 'DAILY', timeZone: 'Asia/Shanghai', localTime: '09:30' },
    definitionFingerprint: 'd'.repeat(64),
    requestTemplate: createInput().requestTemplate,
    requestTemplateFingerprint: 'e'.repeat(64),
    maxAttempts: 5,
    nextOccurrenceAt: new Date('2026-08-12T01:30:00.000Z'),
    lastOccurrenceAt: null,
    revision: 0,
    pauseCode: null,
    leaseOwner: null,
    leaseToken: null,
    leaseUntil: null,
    createdAt: CLOCK,
    updatedAt: CLOCK,
    ...overrides,
  }
}

function claimedSchedule(overrides: Partial<DiscoveryScheduleRecord> = {}): DiscoveryScheduleRecord {
  return scheduleRecord({
    leaseOwner: 'scheduler-a',
    leaseToken: '55555555-5555-4555-8555-555555555555',
    leaseUntil: new Date('2026-08-12T00:01:00.000Z'),
    ...overrides,
  })
}

function claimFrom(schedule: DiscoveryScheduleRecord) {
  return {
    scheduleId: schedule.id,
    tenantId: schedule.tenantId,
    createdById: schedule.createdById,
    revision: schedule.revision,
    scheduledFor: schedule.nextOccurrenceAt!,
    leaseOwner: schedule.leaseOwner!,
    leaseToken: schedule.leaseToken!,
    leaseUntil: schedule.leaseUntil!,
    scheduleKind: schedule.scheduleKind,
    definition: schedule.definition,
    definitionFingerprint: schedule.definitionFingerprint,
    requestTemplate: schedule.requestTemplate,
    requestTemplateFingerprint: schedule.requestTemplateFingerprint,
    maxAttempts: schedule.maxAttempts,
  }
}

function mutateLeaseCase(
  variant: 'revision' | 'scheduledFor' | 'leaseOwner' | 'leaseToken' | 'exactExpiry' | 'expiredTime',
  schedule: DiscoveryScheduleRecord,
  claim: ReturnType<typeof claimFrom>,
): void {
  if (variant === 'revision') claim.revision += 1
  if (variant === 'scheduledFor') claim.scheduledFor = new Date(claim.scheduledFor.getTime() + 1)
  if (variant === 'leaseOwner') claim.leaseOwner = 'different-owner'
  if (variant === 'leaseToken') claim.leaseToken = randomUUID()
  if (variant === 'exactExpiry') {
    Object.assign(schedule, { leaseUntil: CLOCK })
    claim.leaseUntil = CLOCK
  }
}

function memoryTransaction(options: Readonly<{
  requesterActive?: boolean
  requesterFailure?: unknown
  schedule?: DiscoveryScheduleRecord
}> = {}) {
  /* eslint-disable @typescript-eslint/no-explicit-any -- this deliberately mirrors the narrow Prisma transaction surface */
  const state: { schedule: DiscoveryScheduleRecord | null; occurrences: any[] } = {
    schedule: options.schedule ? structuredClone(options.schedule) : null,
    occurrences: [],
  }
  const transaction = {
    state,
    requesterActive: options.requesterActive ?? true,
    rawQueryCount: 0,
    databaseNow: CLOCK,
    async $executeRaw() { return 0 },
    async $queryRaw(query: any) {
      transaction.rawQueryCount += 1
      if (query?.strings?.join('').includes('clock_timestamp')) {
        const [leaseUntil] = query.values
        return [{ active: leaseUntil.getTime() > transaction.databaseNow.getTime() }]
      }
      const row = state.schedule
      const [tenantId, scheduleId, revision, scheduledFor, leaseOwner, leaseToken, leaseUntil] = query.values
      if (!row || row.tenantId !== tenantId || row.id !== scheduleId || row.status !== 'ACTIVE'
        || row.revision !== revision || row.nextOccurrenceAt?.getTime() !== scheduledFor.getTime()
        || row.leaseOwner !== leaseOwner || row.leaseToken !== leaseToken
        || row.leaseUntil?.getTime() !== leaseUntil.getTime()) return []
      return [{ id: row.id }]
    },
    membership: {
      async findFirst() {
        if (options.requesterFailure !== undefined) throw options.requesterFailure
        return transaction.requesterActive ? { id: randomUUID() } : null
      },
    },
    buyerDiscoverySchedule: {
      async findFirst({ where }: any) {
        if (!state.schedule || state.schedule.id !== where.id || state.schedule.tenantId !== where.tenantId) return null
        return structuredClone(state.schedule)
      },
      async create({ data }: any) {
        state.schedule = scheduleRecord({ ...data, createdAt: CLOCK, updatedAt: CLOCK })
        return structuredClone(state.schedule)
      },
      async updateMany({ where, data }: any) {
        const row = state.schedule
        if (!row || row.id !== where.id || row.tenantId !== where.tenantId) return { count: 0 }
        if (where.status && typeof where.status === 'object' && Array.isArray(where.status.in)
          && !where.status.in.includes(row.status)) return { count: 0 }
        if (where.status && typeof where.status === 'object' && where.status.not !== undefined
          && row.status === where.status.not) return { count: 0 }
        if (typeof where.status === 'string' && row.status !== where.status) return { count: 0 }
        if (where.revision !== undefined && row.revision !== where.revision) return { count: 0 }
        if (where.leaseOwner !== undefined && row.leaseOwner !== where.leaseOwner) return { count: 0 }
        if (where.leaseToken !== undefined && row.leaseToken !== where.leaseToken) return { count: 0 }
        if (where.nextOccurrenceAt?.equals !== undefined
          && row.nextOccurrenceAt?.getTime() !== where.nextOccurrenceAt.equals.getTime()) return { count: 0 }
        if (where.leaseUntil?.gt !== undefined
          && (!row.leaseUntil || row.leaseUntil.getTime() <= where.leaseUntil.gt.getTime())) return { count: 0 }
        state.schedule = scheduleRecord({ ...row, ...data, updatedAt: CLOCK })
        return { count: 1 }
      },
    },
    buyerDiscoveryScheduleOccurrence: {
      async create({ data }: any) { state.occurrences.push(structuredClone(data)); return data },
    },
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return transaction
}
