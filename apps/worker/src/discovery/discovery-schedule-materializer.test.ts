import { describe, expect, it, vi } from 'vitest'

import {
  DiscoveryJobStoreError,
  DiscoveryScheduleStoreError,
  discoveryScheduleOccurrenceIdentities,
  type CreateDiscoveryJobInput,
  type DiscoveryScheduleClaim,
  type DiscoveryScheduleOccurrenceIdentities,
  type DiscoverySchedulePolicyFailureCode,
} from '@aivoya/database'

import { DiscoveryScheduleMaterializer } from './discovery-schedule-materializer.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const SCHEDULE_ID = '33333333-3333-4333-8333-333333333333'
const CLOCK = new Date('2026-08-12T01:30:01.000Z')

describe('DiscoveryScheduleMaterializer', () => {
  it('admits once with deterministic identities and exact occurrence timestamps in one transaction', async () => {
    const transactions: object[] = []
    const admitted: Array<{ tx: object; input: Record<string, unknown> }> = []
    const recorded: Array<{ tx: object; identities: Record<string, string>; now: Date }> = []
    const materializer = createMaterializer({
      transactions,
      createDiscoveryJob: async (tx, input) => {
        admitted.push({ tx, input })
        return { created: true }
      },
      recordAdmitted: async (tx, _claim, identities, now) => {
        recorded.push({ tx, identities, now })
      },
    })
    const claimed = claim()
    const identities = discoveryScheduleOccurrenceIdentities({
      tenantId: claimed.tenantId,
      scheduleId: claimed.scheduleId,
      revision: claimed.revision,
      scheduledFor: claimed.scheduledFor,
    })

    await expect(materializer.materialize(claimed)).resolves.toBe('ADMITTED')

    expect(transactions).toHaveLength(1)
    expect(admitted).toHaveLength(1)
    expect(recorded).toHaveLength(1)
    expect(recorded[0]?.tx).toBe(admitted[0]?.tx)
    expect(recorded[0]).toMatchObject({ identities, now: CLOCK })
    expect(admitted[0]?.input).toMatchObject({
      jobId: identities.jobId,
      discoveryRequestId: identities.discoveryRequestId,
      tenantId: TENANT_ID,
      actorId: ACTOR_ID,
      requestId: identities.occurrenceId,
      correlationId: identities.occurrenceId,
      maxAttempts: 4,
      payload: {
        tenantId: TENANT_ID,
        requestedAt: claimed.scheduledFor.toISOString(),
        providerRequests: [{ requestedAt: claimed.scheduledFor.toISOString() }],
      },
    })
  })

  it('treats a deterministic discovery-job replay as admitted without invoking occurrence admission again', async () => {
    const recordAdmitted = vi.fn()
    const createDiscoveryJob = vi.fn().mockResolvedValue({ created: false })
    const materializer = createMaterializer({ createDiscoveryJob, recordAdmitted })

    await expect(materializer.materialize(claim())).resolves.toBe('ADMITTED')

    expect(createDiscoveryJob).toHaveBeenCalledOnce()
    expect(recordAdmitted).not.toHaveBeenCalled()
  })

  it('settles an inactive requester in a second transaction without invoking admission', async () => {
    const createDiscoveryJob = vi.fn()
    const settlePolicyFailure = vi.fn().mockResolvedValue('PAUSED')
    const transactions: object[] = []
    const materializer = createMaterializer({
      transactions,
      createDiscoveryJob,
      assertActiveRequester: vi.fn().mockRejectedValue(new DiscoveryScheduleStoreError('REQUESTER_INACTIVE')),
      settlePolicyFailure,
    })

    await expect(materializer.materialize(claim())).resolves.toBe('PAUSED')

    expect(transactions).toHaveLength(2)
    expect(createDiscoveryJob).not.toHaveBeenCalled()
    expect(settlePolicyFailure).toHaveBeenCalledWith(
      transactions[1], claim(), 'REQUESTER_INACTIVE', CLOCK,
    )
  })

  it.each([
    ['DISCOVERY_QUOTA_EXCEEDED', 'SKIPPED'],
    ['DISCOVERY_RATE_LIMITED', 'SKIPPED'],
    ['DISCOVERY_FEATURE_DISABLED', 'PAUSED'],
    ['DISCOVERY_QUOTA_NOT_CONFIGURED', 'PAUSED'],
    ['DISCOVERY_RATE_LIMIT_NOT_CONFIGURED', 'PAUSED'],
  ] as const)('settles stable admission code %s as %s', async (code, expected) => {
    const settlePolicyFailure = vi.fn().mockResolvedValue(expected)
    const materializer = createMaterializer({
      createDiscoveryJob: vi.fn().mockRejectedValue(new DiscoveryJobStoreError(code)),
      settlePolicyFailure,
    })

    await expect(materializer.materialize(claim())).resolves.toBe(expected)
    expect(settlePolicyFailure).toHaveBeenCalledWith(expect.anything(), claim(), code, CLOCK)
  })

  it.each([
    ['admission unavailable', new DiscoveryJobStoreError('DISCOVERY_ADMISSION_UNAVAILABLE')],
    ['request conflict', new DiscoveryJobStoreError('DISCOVERY_REQUEST_CONFLICT')],
    ['lease loss', new DiscoveryScheduleStoreError('DISCOVERY_SCHEDULE_LEASE_LOST')],
    ['unknown failure', new Error('secret database prose')],
  ])('returns only RETRY for %s and never attempts policy settlement', async (_name, error) => {
    const settlePolicyFailure = vi.fn()
    const materializer = createMaterializer({
      createDiscoveryJob: async () => {
        if (error instanceof DiscoveryScheduleStoreError) return { created: true }
        throw error
      },
      recordAdmitted: vi.fn().mockRejectedValue(error),
      settlePolicyFailure,
    })

    const result = await materializer.materialize(claim())

    expect(result).toBe('RETRY')
    expect(typeof result).toBe('string')
    expect(settlePolicyFailure).not.toHaveBeenCalled()
  })

  it('returns RETRY without opening a transaction when the materializer clock is invalid', async () => {
    const transactionRunner = vi.fn()
    const materializer = createMaterializer({ transactionRunner, now: () => new Date('invalid') })

    await expect(materializer.materialize(claim())).resolves.toBe('RETRY')
    expect(transactionRunner).not.toHaveBeenCalled()
  })

  it('returns RETRY when either admission or policy settlement transaction cannot commit', async () => {
    const admissionFailure = createMaterializer({
      transactionRunner: vi.fn().mockRejectedValue(new Error('transaction unavailable')),
    })
    const runner = vi.fn()
      .mockRejectedValueOnce(new DiscoveryJobStoreError('DISCOVERY_QUOTA_EXCEEDED'))
      .mockRejectedValueOnce(new Error('settlement unavailable'))
    const settlementFailure = createMaterializer({ transactionRunner: runner })

    await expect(admissionFailure.materialize(claim())).resolves.toBe('RETRY')
    await expect(settlementFailure.materialize(claim())).resolves.toBe('RETRY')
  })

  it('rolls back a slow admission instead of recording after the lease expires', async () => {
    const clock = vi.fn()
      .mockReturnValueOnce(CLOCK)
      .mockReturnValueOnce(new Date('2026-08-12T01:31:00.001Z'))
    const recordAdmitted = vi.fn()
    const settlePolicyFailure = vi.fn()
    let admissionCommitted = false
    const transactionRunner = vi.fn(async (_context: unknown, work: (tx: TestTransaction) => Promise<unknown>) => {
      const result = await work({})
      admissionCommitted = true
      return result
    })
    const materializer = createMaterializer({
      now: clock,
      transactionRunner,
      createDiscoveryJob: vi.fn().mockResolvedValue({ created: true }),
      recordAdmitted,
      settlePolicyFailure,
    })

    await expect(materializer.materialize(claim())).resolves.toBe('RETRY')

    expect(clock).toHaveBeenCalledTimes(2)
    expect(transactionRunner).toHaveBeenCalledOnce()
    expect(admissionCommitted).toBe(false)
    expect(recordAdmitted).not.toHaveBeenCalled()
    expect(settlePolicyFailure).not.toHaveBeenCalled()
  })

  it('does not invoke policy settlement when its in-transaction clock is beyond the lease', async () => {
    const clock = vi.fn()
      .mockReturnValueOnce(CLOCK)
      .mockReturnValueOnce(new Date('2026-08-12T01:31:00.001Z'))
    const settlePolicyFailure = vi.fn()
    const transactionRunner = vi.fn(async (_context: unknown, work: (tx: TestTransaction) => Promise<unknown>) => (
      work({})
    ))
    const materializer = createMaterializer({
      now: clock,
      transactionRunner,
      createDiscoveryJob: vi.fn().mockRejectedValue(new DiscoveryJobStoreError('DISCOVERY_QUOTA_EXCEEDED')),
      settlePolicyFailure,
    })

    await expect(materializer.materialize(claim())).resolves.toBe('RETRY')

    expect(clock).toHaveBeenCalledTimes(2)
    expect(transactionRunner).toHaveBeenCalledTimes(2)
    expect(settlePolicyFailure).not.toHaveBeenCalled()
  })

  it('rechecks the lease after second-transaction setup and commits no stale policy settlement', async () => {
    let secondTransactionSetup = false
    let transactionCount = 0
    let settlementCommitted = false
    const clock = vi.fn(() => secondTransactionSetup
      ? new Date('2026-08-12T01:31:00.001Z')
      : CLOCK)
    const settlePolicyFailure = vi.fn().mockResolvedValue('SKIPPED')
    const transactionRunner = vi.fn(async (_context: unknown, work: (tx: TestTransaction) => Promise<unknown>) => {
      transactionCount += 1
      if (transactionCount === 2) secondTransactionSetup = true
      const result = await work({})
      if (transactionCount === 2 && settlePolicyFailure.mock.calls.length > 0) settlementCommitted = true
      return result
    })
    const materializer = createMaterializer({
      now: clock,
      transactionRunner,
      createDiscoveryJob: vi.fn().mockRejectedValue(new DiscoveryJobStoreError('DISCOVERY_QUOTA_EXCEEDED')),
      settlePolicyFailure,
    })

    await expect(materializer.materialize(claim())).resolves.toBe('RETRY')

    expect(transactionRunner).toHaveBeenCalledTimes(2)
    expect(settlePolicyFailure).not.toHaveBeenCalled()
    expect(settlementCommitted).toBe(false)
  })

  it('stops before clock or transaction work when already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const now = vi.fn(() => CLOCK)
    const transactionRunner = vi.fn()
    const materializer = createMaterializer({ now, transactionRunner })

    await expect(materializer.materialize(claim(), controller.signal)).resolves.toBe('RETRY')
    expect(now).not.toHaveBeenCalled()
    expect(transactionRunner).not.toHaveBeenCalled()
  })
})

type FakeOptions = Readonly<{
  transactions?: object[]
  now?: () => Date
  transactionRunner?: (context: unknown, work: (tx: TestTransaction) => Promise<unknown>) => Promise<unknown>
  assertActiveRequester?: (tx: TestTransaction, claim: DiscoveryScheduleClaim) => Promise<void>
  recordAdmitted?: (
    tx: TestTransaction,
    claim: DiscoveryScheduleClaim,
    identities: DiscoveryScheduleOccurrenceIdentities,
    now: Date,
  ) => Promise<void>
  settlePolicyFailure?: (
    tx: TestTransaction,
    claim: DiscoveryScheduleClaim,
    code: DiscoverySchedulePolicyFailureCode,
    now: Date,
  ) => Promise<'SKIPPED' | 'PAUSED'>
  createDiscoveryJob?: (
    tx: TestTransaction,
    input: CreateDiscoveryJobInput,
  ) => Promise<unknown>
}>

type TestTransaction = Record<string, unknown>

function createMaterializer(options: FakeOptions = {}): DiscoveryScheduleMaterializer {
  let transactionNumber = 0
  const transactionRunner = options.transactionRunner ?? (async (_context: unknown, work: (tx: object) => Promise<unknown>) => {
    const tx = { transactionNumber: transactionNumber += 1 }
    options.transactions?.push(tx)
    return work(tx)
  })
  return new DiscoveryScheduleMaterializer({
    schedules: {
      assertActiveRequester: options.assertActiveRequester ?? vi.fn().mockResolvedValue(undefined),
      recordAdmitted: options.recordAdmitted ?? vi.fn().mockResolvedValue(undefined),
      settlePolicyFailure: options.settlePolicyFailure ?? vi.fn().mockResolvedValue('SKIPPED'),
    },
    discoveryJobs: {
      createDiscoveryJob: options.createDiscoveryJob ?? (async () => ({ created: true })),
    },
    transactionRunner,
    now: options.now ?? (() => CLOCK),
  } as never)
}

function claim(): DiscoveryScheduleClaim {
  const scheduledFor = new Date('2026-08-12T01:30:00.000Z')
  return {
    scheduleId: SCHEDULE_ID,
    tenantId: TENANT_ID,
    createdById: ACTOR_ID,
    revision: 2,
    scheduledFor,
    leaseOwner: 'scheduler-test',
    leaseToken: '44444444-4444-4444-8444-444444444444',
    leaseUntil: new Date('2026-08-12T01:31:00.000Z'),
    scheduleKind: 'DAILY',
    definition: { kind: 'DAILY', timeZone: 'Asia/Shanghai', localTime: '09:30' },
    definitionFingerprint: 'd'.repeat(64),
    requestTemplate: {
      schemaVersion: 'buyer-discovery/request-v1',
      tenantId: TENANT_ID,
      productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
      searchStrategy: { version: 'search/1', fingerprint: 'b'.repeat(64) },
      providerRequests: [{
        providerId: 'importyeti',
        providerRequestId: 'importyeti-template-1',
        requestFingerprint: 'c'.repeat(64),
        sourceConfidence: 0.9,
        request: { product_description: 'industrial bearing' },
      }],
    },
    requestTemplateFingerprint: 'e'.repeat(64),
    maxAttempts: 4,
  }
}
