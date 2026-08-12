import { describe, expect, it, vi } from 'vitest'

import { canonicalValueHash } from '../idempotency/canonical-request.js'
import { QuotaError } from '../quota/quota.service.js'
import { DiscoveryJobStore } from './discovery-job-store.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '44444444-4444-4444-8444-444444444444'
const JOB_ID = '22222222-2222-4222-8222-222222222222'
const DISCOVERY_REQUEST_ID = '33333333-3333-4333-8333-333333333333'
const REQUEST_ID = '55555555-5555-4555-8555-555555555555'
const CLOCK = new Date('2026-08-12T13:45:00.000Z')

describe('DiscoveryJobStore', () => {
  it('admits a new request before durably creating its job and request', async () => {
    const fake = createFake()
    const store = new DiscoveryJobStore(fake.dependencies)

    const result = await store.createDiscoveryJob(fake.transaction, input({ providerCount: 2 }), fake.beforeCreate)

    expect(fake.order).toEqual([
      'lock', 'find-request', 'feature',
      'monthly-reserve', 'hourly-reserve', 'hourly-commit',
      'before-create', 'create-job', 'create-request',
    ])
    expect(fake.quota.reserve).toHaveBeenNthCalledWith(1, fake.transaction, context(), {
      entitlementKey: 'buyer.discovery.runs',
      periodKey: '2026-08',
      amount: 1n,
      operationKey: `job:${JOB_ID}:g0:reserve`,
    })
    expect(fake.quota.reserve).toHaveBeenNthCalledWith(2, fake.transaction, context(), {
      entitlementKey: 'buyer.discovery.provider_requests',
      periodKey: '2026-08-12T13',
      amount: 2n,
      operationKey: `job:${JOB_ID}:g0:discovery-rate:reserve`,
    })
    expect(fake.quota.commit).toHaveBeenCalledWith(fake.transaction, context(), {
      operationKey: `job:${JOB_ID}:g0:discovery-rate:commit`,
      reserveOperationKey: `job:${JOB_ID}:g0:discovery-rate:reserve`,
    })
    expect(fake.feature.isLiveBuyerDiscoveryEnabled).toHaveBeenCalledOnce()
    expect(fake.feature.isLiveBuyerDiscoveryEnabled).toHaveBeenCalledWith(fake.transaction)
    expect(fake.now).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ created: true, job: { id: JOB_ID }, request: { id: DISCOVERY_REQUEST_ID } })
  })

  it('returns an exact replay without admission calls', async () => {
    const fake = createFake()
    const replayInput = input()
    fake.requests.findById.mockImplementation(async () => {
      fake.order.push('find-request')
      return {
        id: DISCOVERY_REQUEST_ID,
        backgroundJobId: JOB_ID,
        requestedById: ACTOR_ID,
        requestFingerprint: canonicalValueHash(replayInput.payload),
      }
    })
    fake.transaction.backgroundJob.findUnique.mockResolvedValue({ id: JOB_ID })
    const store = new DiscoveryJobStore(fake.dependencies)

    const result = await store.createDiscoveryJob(fake.transaction, replayInput, fake.beforeCreate)

    expect(result).toMatchObject({ created: false, job: { id: JOB_ID }, request: { id: DISCOVERY_REQUEST_ID } })
    expect(fake.order).toEqual(['lock', 'find-request'])
    expect(fake.feature.isLiveBuyerDiscoveryEnabled).not.toHaveBeenCalled()
    expect(fake.now).not.toHaveBeenCalled()
    expect(fake.quota.reserve).not.toHaveBeenCalled()
    expect(fake.quota.commit).not.toHaveBeenCalled()
  })

  it('preserves request conflict behavior before admission', async () => {
    const fake = createFake()
    fake.requests.findById.mockImplementation(async () => {
      fake.order.push('find-request')
      return {
        id: DISCOVERY_REQUEST_ID,
        backgroundJobId: JOB_ID,
        requestedById: '66666666-6666-4666-8666-666666666666',
        requestFingerprint: 'different',
      }
    })
    const store = new DiscoveryJobStore(fake.dependencies)

    await expect(store.createDiscoveryJob(fake.transaction, input(), fake.beforeCreate))
      .rejects.toMatchObject({ code: 'DISCOVERY_REQUEST_CONFLICT' })

    expect(fake.order).toEqual(['lock', 'find-request'])
    expect(fake.feature.isLiveBuyerDiscoveryEnabled).not.toHaveBeenCalled()
    expect(fake.now).not.toHaveBeenCalled()
    expect(fake.quota.reserve).not.toHaveBeenCalled()
  })

  it('rejects a disabled feature before clock, quota, or persistence', async () => {
    const fake = createFake({ featureEnabled: false })
    const store = new DiscoveryJobStore(fake.dependencies)

    await expect(store.createDiscoveryJob(fake.transaction, input(), fake.beforeCreate))
      .rejects.toMatchObject({ code: 'DISCOVERY_FEATURE_DISABLED' })

    expect(fake.order).toEqual(['lock', 'find-request', 'feature'])
    expectNoPersistence(fake)
    expect(fake.now).not.toHaveBeenCalled()
    expect(fake.quota.reserve).not.toHaveBeenCalled()
  })

  it('sanitizes feature lookup failures without retaining hostile values', async () => {
    const hostile = hostileError()
    const fake = createFake({ featureFailure: hostile.value })
    const store = new DiscoveryJobStore(fake.dependencies)

    await expect(store.createDiscoveryJob(fake.transaction, input(), fake.beforeCreate))
      .rejects.toMatchObject({ code: 'DISCOVERY_ADMISSION_UNAVAILABLE' })

    expect(fake.order).toEqual(['lock', 'find-request', 'feature'])
    expect(hostile.counts()).toEqual({ code: 0, message: 0, cause: 0 })
    expectNoPersistence(fake)
    expect(fake.now).not.toHaveBeenCalled()
    expect(fake.quota.reserve).not.toHaveBeenCalled()
  })

  it('sanitizes an invalid clock before quota or persistence', async () => {
    const fake = createFake({ now: new Date('invalid') })
    const store = new DiscoveryJobStore(fake.dependencies)

    await expect(store.createDiscoveryJob(fake.transaction, input(), fake.beforeCreate))
      .rejects.toMatchObject({ code: 'DISCOVERY_ADMISSION_UNAVAILABLE' })

    expect(fake.order).toEqual(['lock', 'find-request', 'feature'])
    expect(fake.now).toHaveBeenCalledTimes(1)
    expect(fake.quota.reserve).not.toHaveBeenCalled()
    expectNoPersistence(fake)
  })

  it.each([
    ['monthly bucket missing', 1, new QuotaError('QUOTA_BUCKET_NOT_FOUND'), 'DISCOVERY_QUOTA_NOT_CONFIGURED'],
    ['monthly quota exceeded', 1, new QuotaError('QUOTA_EXCEEDED'), 'DISCOVERY_QUOTA_EXCEEDED'],
    ['hourly bucket missing', 2, new QuotaError('QUOTA_BUCKET_NOT_FOUND'), 'DISCOVERY_RATE_LIMIT_NOT_CONFIGURED'],
    ['hourly quota exceeded', 2, new QuotaError('QUOTA_EXCEEDED'), 'DISCOVERY_RATE_LIMITED'],
    ['other quota failure', 1, new QuotaError('QUOTA_OPERATION_CONFLICT'), 'DISCOVERY_ADMISSION_UNAVAILABLE'],
  ])('maps %s to a stable admission failure', async (_name, failingReserve, failure, expectedCode) => {
    const fake = createFake({ quotaFailure: { call: failingReserve, value: failure } })
    const store = new DiscoveryJobStore(fake.dependencies)

    await expect(store.createDiscoveryJob(fake.transaction, input(), fake.beforeCreate))
      .rejects.toMatchObject({ code: expectedCode })

    expectNoPersistence(fake)
    expect(fake.quota.commit).not.toHaveBeenCalled()
  })

  it('sanitizes arbitrary hostile quota failures without reading their getters', async () => {
    const hostile = hostileError()
    const fake = createFake({ quotaFailure: { call: 1, value: hostile.value } })
    const store = new DiscoveryJobStore(fake.dependencies)

    await expect(store.createDiscoveryJob(fake.transaction, input(), fake.beforeCreate))
      .rejects.toMatchObject({ code: 'DISCOVERY_ADMISSION_UNAVAILABLE' })

    expect(hostile.counts()).toEqual({ code: 0, message: 0, cause: 0 })
    expectNoPersistence(fake)
  })
})

function createFake(options: Readonly<{
  featureEnabled?: boolean
  featureFailure?: unknown
  now?: Date
  quotaFailure?: Readonly<{ call: number; value: unknown }>
}> = {}) {
  const order: string[] = []
  const job = { id: JOB_ID }
  const now = vi.fn(() => options.now ?? CLOCK)
  const quota = {
    reserve: vi.fn(async () => {
      const call = quota.reserve.mock.calls.length
      order.push(call === 1 ? 'monthly-reserve' : 'hourly-reserve')
      if (options.quotaFailure?.call === call) throw options.quotaFailure.value
      return { bucketId: 'bucket', limit: 10n, used: 0n, reserved: 1n }
    }),
    commit: vi.fn(async () => {
      order.push('hourly-commit')
      return { bucketId: 'bucket', limit: 10n, used: 1n, reserved: 0n }
    }),
  }
  const feature = {
    isLiveBuyerDiscoveryEnabled: vi.fn(async () => {
      order.push('feature')
      if (options.featureFailure) throw options.featureFailure
      return options.featureEnabled ?? true
    }),
  }
  const requests = {
    findById: vi.fn(async () => {
      order.push('find-request')
      return null
    }),
    create: vi.fn(async () => {
      order.push('create-request')
      return { id: DISCOVERY_REQUEST_ID, backgroundJobId: JOB_ID }
    }),
  }
  const durableJobs = {
    createBuyerDiscoveryJob: vi.fn(async () => {
      order.push('create-job')
      return job
    }),
  }
  const transaction = {
    $executeRaw: vi.fn(async () => {
      order.push('lock')
      return 0
    }),
    backgroundJob: { findUnique: vi.fn(async () => null) },
  }
  const beforeCreate = vi.fn(async () => { order.push('before-create') })

  return {
    order, now, quota, feature, requests, durableJobs, transaction, beforeCreate,
    dependencies: { jobs: durableJobs, requests, featureFlags: feature, quota, now },
  }
}

function context() {
  return { tenantId: TENANT_ID, actorId: ACTOR_ID, requestId: REQUEST_ID }
}

function input(options: Readonly<{ providerCount?: number }> = {}) {
  return {
    ...context(),
    correlationId: '77777777-7777-4777-8777-777777777777',
    jobId: JOB_ID,
    discoveryRequestId: DISCOVERY_REQUEST_ID,
    maxAttempts: 5,
    payload: {
      schemaVersion: 'buyer-discovery/request-v1' as const,
      tenantId: TENANT_ID,
      requestedAt: '2026-08-11T01:00:00.000Z',
      productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
      searchStrategy: { version: 'strategy/1', fingerprint: 'b'.repeat(64) },
      providerRequests: Array.from({ length: options.providerCount ?? 1 }, (_, index) => ({
        providerId: 'outscraper',
        providerRequestId: `request-${index + 1}`,
        requestFingerprint: String.fromCharCode(99 + index).repeat(64),
        requestedAt: '2026-08-11T01:00:00.000Z',
        sourceConfidence: 0.8,
        request: { query: 'bearing distributors' },
      })),
    },
  }
}

function expectNoPersistence(fake: ReturnType<typeof createFake>) {
  expect(fake.beforeCreate).not.toHaveBeenCalled()
  expect(fake.durableJobs.createBuyerDiscoveryJob).not.toHaveBeenCalled()
  expect(fake.requests.create).not.toHaveBeenCalled()
}

function hostileError() {
  const accessed = { code: 0, message: 0, cause: 0 }
  const value = Object.create(null, {
    code: { get: () => { accessed.code += 1; throw new Error('code getter read') } },
    message: { get: () => { accessed.message += 1; throw new Error('message getter read') } },
    cause: { get: () => { accessed.cause += 1; throw new Error('cause getter read') } },
  })
  return { value, counts: () => accessed }
}
