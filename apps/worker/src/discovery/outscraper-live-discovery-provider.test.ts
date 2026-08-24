import type { ProviderExecutionCheckpoint } from '@aivoya/database'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LiveDiscoveryProviderExecutionStatePort } from './live-discovery-provider-execution-state.js'
import { LiveDiscoveryProviderError } from './live-discovery-provider-error.js'
import type { LiveDiscoveryTimerScheduler } from './live-discovery-provider-timing.js'
import {
  OutscraperLiveDiscoveryProvider,
  type OutscraperLiveDiscoveryProviderDependencies,
} from './outscraper-live-discovery-provider.js'

const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const DISCOVERY_REQUEST_ID = '33333333-3333-4333-8333-333333333333'
const PROVIDER_REQUEST_ID = 'os-request-1'
const REQUEST_FINGERPRINT = 'a'.repeat(64)
const API_KEY = 'test-outscraper-key'
const NOW_ISO = '2026-08-11T02:00:00.000Z'
const OUTSCRAPER_FIELDS = [
  'place_id', 'name', 'full_address', 'city', 'state', 'country',
  'site', 'phone', 'type', 'rating', 'reviews',
]

afterEach(() => {
  vi.useRealTimers()
})

describe('OutscraperLiveDiscoveryProvider durable submission', () => {
  it('declares pollable execution', () => {
    const { provider } = providerFor()

    expect(provider.executionMode).toBe('POLLABLE')
  })

  it.each([undefined, '', 'not-a-uuid'])(
    'rejects the missing or invalid durable request id before state or HTTP: %j',
    async (discoveryRequestId) => {
      const harness = stateHarness()
      const fetch = vi.fn()
      const { provider } = providerFor({ executionState: harness.port, fetch })

      await expect(provider.execute(executionInput(
        { query: 'bearing distributors' },
        undefined,
        { discoveryRequestId },
      ))).rejects.toMatchObject({
        code: 'PROVIDER_POLL_STATE_INVALID', providerId: 'outscraper', retryable: false,
      })
      expect(harness.reserveSubmission).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    },
  )


  it('reserves before one exact async submission and records a successful remote id', async () => {
    const harness = stateHarness()
    const payload = { id: 'remote-1', status: 'Success', data: [{ place_id: 'place-1' }] }
    const fetch = jsonFetch(payload)
    const { provider } = providerFor({
      executionState: harness.port,
      endpoint: 'https://outscraper.test/google-maps-search?licensed=true&async=false',
      fetch,
      now: () => new Date(NOW_ISO),
    })

    await expect(provider.execute(executionInput({
      query: 'industrial bearing distributors in United States',
      region: 'US',
      limit: 15,
      fields: ['place_id', 'name', 'site'],
    }))).resolves.toEqual({
      state: 'COMPLETED',
      tenantId: TENANT_ID,
      payload,
      retrievedAt: NOW_ISO,
      sourceUri: expect.stringContaining('https://outscraper.test/google-maps-search'),
      license: 'Outscraper Google Maps API response; retain only normalized fields permitted by provider agreement.',
    })

    expect(harness.reserveSubmission).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(harness.reserveSubmission.mock.invocationCallOrder[0])
      .toBeLessThan(fetch.mock.invocationCallOrder[0]!)
    const [requestUrl, init] = fetch.mock.calls[0]!
    const url = new URL(String(requestUrl))
    expect(url.searchParams.get('licensed')).toBe('true')
    expect(url.searchParams.get('query')).toBe('industrial bearing distributors in United States')
    expect(url.searchParams.get('region')).toBe('US')
    expect(url.searchParams.get('limit')).toBe('15')
    expect(url.searchParams.get('fields')).toBe('place_id,name,site')
    expect(url.searchParams.getAll('async')).toEqual(['true'])
    expect(init).toMatchObject({
      headers: { 'X-API-KEY': API_KEY }, redirect: 'manual', signal: expect.any(AbortSignal),
    })
    expect(String(requestUrl)).not.toContain(API_KEY)
    expect(harness.recordReady).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: TENANT_ID,
      discoveryRequestId: DISCOVERY_REQUEST_ID,
      providerId: 'outscraper',
      providerRequestId: PROVIDER_REQUEST_ID,
      requestFingerprint: REQUEST_FINGERPRINT,
      expectedResourceVersion: 0,
      leaseToken: '44444444-4444-4444-8444-444444444444',
      remoteRequestId: 'remote-1',
      now: new Date(NOW_ISO),
      submittedAt: new Date(NOW_ISO),
    }))
  })

  it('defaults the submission endpoint, fields, limit, and 15-second reservation lease', async () => {
    const harness = stateHarness()
    const fetch = jsonFetch({ id: 'remote-1', status: 'Success', data: [] })
    const { provider } = providerFor({ executionState: harness.port, endpoint: undefined, fetch })

    await provider.execute(executionInput({ query: 'bearing distributors' }))

    const url = new URL(String(fetch.mock.calls[0]![0]))
    expect(url.origin + url.pathname).toBe('https://api.outscraper.cloud/google-maps-search')
    expect(url.searchParams.get('limit')).toBe('25')
    expect(url.searchParams.get('fields')).toBe(OUTSCRAPER_FIELDS.join(','))
    expect(url.searchParams.get('async')).toBe('true')
    expect(harness.reserveSubmission).toHaveBeenCalledWith(expect.objectContaining({ leaseDurationMs: 15_000 }))
  })

  it('builds resumed polling from the default requests base', async () => {
    const harness = stateHarness(makeCheckpoint('READY', {
      remoteRequestId: 'remote-1',
      submittedAt: new Date(NOW_ISO),
      deadlineAt: new Date('2026-08-11T02:04:00.000Z'),
    }))
    const fetch = jsonFetch({ status: 'Success', data: [] })
    const provider = new OutscraperLiveDiscoveryProvider({
      apiKey: API_KEY,
      executionState: harness.port,
      fetch: fetch as typeof globalThis.fetch,
      now: () => new Date(NOW_ISO),
    })

    await provider.execute(executionInput({ query: 'bearing distributors' }))

    expect(String(fetch.mock.calls[0]![0])).toBe('https://api.outscraper.cloud/requests/remote-1')
  })

  it('records a valid 202 submission and returns pending before a poll that cannot fit the call budget', async () => {
    const harness = stateHarness()
    const fetch = jsonFetch({
      id: 'remote-1',
      status: 'Pending',
      results_location: 'https://poll.test/requests/remote-1',
    }, 202)
    const { provider } = providerFor({
      executionState: harness.port,
      pollingBase: 'https://poll.test/requests',
      executionBudgetMs: 8_000,
      fetch,
    })

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).resolves.toEqual({
      state: 'PENDING', tenantId: TENANT_ID,
    })

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(harness.recordSubmitted).toHaveBeenCalledWith(expect.objectContaining({
      expectedResourceVersion: 0,
      leaseToken: '44444444-4444-4444-8444-444444444444',
      remoteRequestId: 'remote-1',
      submittedAt: new Date(NOW_ISO),
      nextPollAt: new Date('2026-08-11T02:00:01.000Z'),
      deadlineAt: new Date('2026-08-11T02:04:00.000Z'),
    }))
    expect(JSON.stringify(harness.recordSubmitted.mock.calls)).not.toContain('results_location')
    expect(JSON.stringify(harness.recordSubmitted.mock.calls)).not.toContain('poll.test')
  })

  it('returns pending for an active submission lease without state reload or HTTP', async () => {
    const checkpoint = makeCheckpoint('SUBMITTING', {
      submissionLeaseExpiresAt: new Date('2026-08-11T02:00:15.000Z'),
    })
    const harness = stateHarness(checkpoint, 'ACTIVE_LEASE')
    const fetch = vi.fn()
    const { provider } = providerFor({ executionState: harness.port, fetch })

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).resolves.toEqual({
      state: 'PENDING', tenantId: TENANT_ID,
    })

    expect(harness.reserveSubmission).toHaveBeenCalledTimes(1)
    expect(harness.load).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(['POLLING', 'READY'] as const)(
    're-fetches an existing %s checkpoint by locally constructed remote id without resubmitting',
    async (state) => {
      const harness = stateHarness(makeCheckpoint(state, {
        remoteRequestId: 'remote-id-1',
        submittedAt: new Date(NOW_ISO),
        nextPollAt: new Date(NOW_ISO),
        deadlineAt: new Date('2026-08-11T02:04:00.000Z'),
      }))
      const payload = { status: 'Success', data: [{ place_id: 'place-1' }] }
      const fetch = jsonFetch(payload)
      const { provider } = providerFor({
        executionState: harness.port,
        endpoint: 'https://submit.test/google-maps-search',
        pollingBase: 'https://poll.test/requests',
        fetch,
      })

      await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).resolves.toMatchObject({
        state: 'COMPLETED', payload,
      })

      expect(fetch).toHaveBeenCalledTimes(1)
      expect(String(fetch.mock.calls[0]![0])).toBe('https://poll.test/requests/remote-id-1')
      expect(String(fetch.mock.calls[0]![0])).not.toContain('submit.test')
      expect(fetch.mock.calls[0]![1]).toMatchObject({
        headers: { 'X-API-KEY': API_KEY, Accept: 'application/json' },
        redirect: 'manual',
      })
      expect(harness.recordReady).toHaveBeenCalledTimes(state === 'POLLING' ? 1 : 0)
    },
  )

  it.each([
    ['SUBMISSION_UNKNOWN', 'PROVIDER_SUBMISSION_UNKNOWN'],
    ['FAILED', 'PROVIDER_REMOTE_FAILED'],
    ['TIMED_OUT', 'PROVIDER_POLL_DEADLINE_EXCEEDED'],
  ] as const)('never resubmits a terminal %s checkpoint', async (state, code) => {
    const harness = stateHarness(makeCheckpoint(state, { failureCode: code }))
    const fetch = vi.fn()
    const { provider } = providerFor({ executionState: harness.port, fetch })

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
      code, providerId: 'outscraper', retryable: false,
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    '',
    '../secret',
    '..',
    'remote/id',
    'remote%252fid',
    `remote-${API_KEY}`,
    'x'.repeat(257),
  ])('rejects an unsafe submission id and records a fixed terminal failure: %j', async (id) => {
    const harness = stateHarness()
    const fetch = jsonFetch({ id, status: 'Pending' }, 202)
    const { provider } = providerFor({ executionState: harness.port, fetch, executionBudgetMs: 8_000 })

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
      code: 'PROVIDER_RESPONSE_INVALID', providerId: 'outscraper', retryable: false,
    })
    expect(harness.recordTerminal).toHaveBeenCalledWith(expect.objectContaining({
      state: 'FAILED', failureCode: 'PROVIDER_RESPONSE_INVALID', leaseToken: expect.any(String),
    }))
    expect(harness.recordSubmitted).not.toHaveBeenCalled()
  })

  it.each([
    [{ status: 'Success', data: [] }, 'missing id'],
    [{ id: 'remote-1', status: 'Success' }, 'missing data'],
    [{ id: 'remote-1', status: 'Pending', data: [] }, 'not success'],
  ])('rejects a 200 response with %s', async (payload) => {
    const harness = stateHarness()
    const { provider } = providerFor({ executionState: harness.port, fetch: jsonFetch(payload) })

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
      code: 'PROVIDER_RESPONSE_INVALID', retryable: false,
    })
    expect(harness.recordTerminal).toHaveBeenCalledWith(expect.objectContaining({
      state: 'FAILED', failureCode: 'PROVIDER_RESPONSE_INVALID',
    }))
  })

  it.each([
    'https://evil.test/requests/remote-1',
    'https://poll.test/other/remote-1',
    'https://poll.test/requests/remote-2',
    'https://poll.test/requests/remote%252d1',
    'https://poll.test/requests/../remote-1',
    'https://poll.test/requests/remote-1?token=secret',
    `https://poll.test/requests/${API_KEY}`,
  ])('rejects an untrusted results location without following or persisting it: %s', async (resultsLocation) => {
    const harness = stateHarness()
    const fetch = jsonFetch({ id: 'remote-1', status: 'Pending', results_location: resultsLocation }, 202)
    const { provider } = providerFor({
      executionState: harness.port,
      pollingBase: 'https://poll.test/requests',
      executionBudgetMs: 8_000,
      fetch,
    })

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
      code: 'PROVIDER_RESPONSE_INVALID', retryable: false,
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(harness.recordSubmitted).not.toHaveBeenCalled()
    expect(JSON.stringify(harness.recordTerminal.mock.calls)).not.toContain(resultsLocation)
  })
})

describe('OutscraperLiveDiscoveryProvider durable polling and deadlines', () => {
  it('polls pending to success using durable 1-second then 2-second checkpoints', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW_ISO))
    const harness = stateHarness(makeCheckpoint('POLLING', {
      remoteRequestId: 'remote-1',
      submittedAt: new Date(NOW_ISO),
      nextPollAt: new Date('2026-08-11T02:00:01.000Z'),
      deadlineAt: new Date('2026-08-11T02:04:00.000Z'),
    }))
    const fetch = jsonFetchSequence(
      { status: 'Pending' },
      { status: 'Success', data: [{ place_id: 'place-1' }] },
    )
    const { provider } = providerFor({
      executionState: harness.port,
      pollingBase: 'https://poll.test/requests',
      fetch,
      now: () => new Date(Date.now()),
    })

    const promise = provider.execute(executionInput({ query: 'bearing distributors' }))
    expect(fetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(999)
    expect(fetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(harness.recordPollPending).toHaveBeenCalledWith(expect.objectContaining({
      expectedResourceVersion: 0,
      polledAt: new Date('2026-08-11T02:00:01.000Z'),
      nextPollAt: new Date('2026-08-11T02:00:03.000Z'),
    }))
    await vi.advanceTimersByTimeAsync(2_000)

    await expect(promise).resolves.toMatchObject({
      state: 'COMPLETED', payload: { status: 'Success', data: [{ place_id: 'place-1' }] },
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(harness.recordReady).toHaveBeenCalledWith(expect.objectContaining({
      expectedResourceVersion: 1, remoteRequestId: 'remote-1', now: new Date('2026-08-11T02:00:03.000Z'),
    }))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('records a provider-reported failure without retaining upstream prose', async () => {
    const harness = stateHarness(pollingCheckpoint())
    const fetch = jsonFetch({ status: 'Failure', error: 'provider internals for customer query' })
    const { provider } = providerFor({ executionState: harness.port, fetch })

    const promise = provider.execute(executionInput({ query: 'bearing distributors' }))
    await expect(promise).rejects.toSatisfy((error: unknown) => error instanceof LiveDiscoveryProviderError
      && error.code === 'PROVIDER_REMOTE_FAILED'
      && error.retryable === false
      && !String(error).includes('provider internals')
      && !JSON.stringify(error).includes('customer query'))
    expect(harness.recordTerminal).toHaveBeenCalledWith(expect.objectContaining({
      state: 'FAILED', failureCode: 'PROVIDER_REMOTE_FAILED', polledAt: new Date(NOW_ISO),
    }))
    expect(JSON.stringify(harness.recordTerminal.mock.calls)).not.toContain('provider internals')
  })

  it.each([
    [0, 1_000],
    [1, 2_000],
    [2, 4_000],
    [3, 8_000],
    [9, 8_000],
  ])('derives the next wait from durable poll count %i as %ims', async (pollCount, delayMs) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW_ISO))
    const checkpoint = pollingCheckpoint({
      pollCount,
      nextPollAt: new Date(Date.parse(NOW_ISO) + delayMs),
    })
    const harness = stateHarness(checkpoint)
    const fetch = jsonFetch({ status: 'Pending' })
    const { provider } = providerFor({
      executionState: harness.port,
      fetch,
      now: () => new Date(Date.now()),
      executionBudgetMs: delayMs + 8_000,
    })

    const promise = provider.execute(executionInput({ query: 'bearing distributors' }))
    await vi.advanceTimersByTimeAsync(delayMs - 1)
    expect(fetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await expect(promise).resolves.toEqual({ state: 'PENDING', tenantId: TENANT_ID })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(harness.recordPollPending).toHaveBeenCalledWith(expect.objectContaining({
      nextPollAt: new Date(Date.parse(NOW_ISO) + delayMs + Math.min(delayMs * 2, 8_000)),
    }))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('returns pending before a delay plus request that cannot fit the current 20-second budget', async () => {
    const harness = stateHarness(pollingCheckpoint({
      pollCount: 3,
      nextPollAt: new Date('2026-08-11T02:00:13.000Z'),
    }))
    const fetch = vi.fn()
    const scheduler = schedulerSpy()
    const { provider } = providerFor({ executionState: harness.port, fetch, scheduler })

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).resolves.toEqual({
      state: 'PENDING', tenantId: TENANT_ID,
    })
    expect(fetch).not.toHaveBeenCalled()
    expect(scheduler.setTimeout).not.toHaveBeenCalled()
  })

  it('keeps polling resumable when one local 8-second poll deadline expires', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW_ISO))
    const checkpoint = pollingCheckpoint()
    const harness = stateHarness(checkpoint)
    let forwardedSignal: AbortSignal | undefined
    const fetch = vi.fn((_url: URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      forwardedSignal = init?.signal ?? undefined
      forwardedSignal?.addEventListener('abort', () => {
        reject(new DOMException(`poll aborted with ${API_KEY}`, 'AbortError'))
      }, { once: true })
    }))
    const { provider } = providerFor({
      executionState: harness.port,
      fetch,
      now: () => new Date(Date.now()),
    })

    const promise = provider.execute(executionInput({ query: 'bearing distributors' }))
    const expectation = expect(promise).rejects.toMatchObject({
      code: 'PROVIDER_REQUEST_TIMEOUT', providerId: 'outscraper', retryable: true,
    })
    await vi.advanceTimersByTimeAsync(8_000)

    await expectation
    expect(forwardedSignal?.aborted).toBe(true)
    expect(harness.current()).toBe(checkpoint)
    expect(harness.recordPollPending).not.toHaveBeenCalled()
    expect(harness.recordReady).not.toHaveBeenCalled()
    expect(harness.recordTerminal).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps polling resumable when the response body stalls past the local deadline', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW_ISO))
    const checkpoint = pollingCheckpoint()
    const harness = stateHarness(checkpoint)
    const stalled = stalledBodyFetch(200)
    const { provider } = providerFor({
      executionState: harness.port,
      fetch: stalled.fetch,
      requestTimeoutMs: 1_000,
      now: () => new Date(Date.now()),
    })
    let received: unknown
    const settled = provider.execute(executionInput({ query: 'bearing distributors' }))
      .catch((error: unknown) => { received = error })

    await stalled.bodyStarted
    await vi.advanceTimersByTimeAsync(1_000)

    expect(received).toMatchObject({
      code: 'PROVIDER_REQUEST_TIMEOUT', providerId: 'outscraper', retryable: true,
    })
    await settled
    expect(harness.current()).toBe(checkpoint)
    expect(harness.recordPollPending).not.toHaveBeenCalled()
    expect(harness.recordReady).not.toHaveBeenCalled()
    expect(harness.recordTerminal).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels a stalled polling response body without changing durable state', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW_ISO))
    const checkpoint = pollingCheckpoint()
    const harness = stateHarness(checkpoint)
    const stalled = stalledBodyFetch(200)
    const controller = new AbortController()
    const { provider } = providerFor({
      executionState: harness.port,
      fetch: stalled.fetch,
      now: () => new Date(Date.now()),
    })
    let received: unknown
    const settled = provider.execute(executionInput(
      { query: 'bearing distributors' },
      controller.signal,
    )).catch((error: unknown) => { received = error })

    await stalled.bodyStarted
    controller.abort(`poll body cancellation ${API_KEY}`)
    await vi.advanceTimersByTimeAsync(0)

    expect(received).toSatisfy((error: unknown) => error instanceof DOMException
      && error.name === 'AbortError'
      && error.message === 'The operation was aborted.'
      && !String(error).includes(API_KEY))
    await settled
    expect(harness.current()).toBe(checkpoint)
    expect(harness.recordTerminal).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('marks the durable four-minute deadline terminal before polling', async () => {
    const harness = stateHarness(pollingCheckpoint({ deadlineAt: new Date(NOW_ISO) }))
    const fetch = vi.fn()
    const { provider } = providerFor({ executionState: harness.port, fetch })

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
      code: 'PROVIDER_POLL_DEADLINE_EXCEEDED', providerId: 'outscraper', retryable: false,
    })
    expect(fetch).not.toHaveBeenCalled()
    expect(harness.recordTerminal).toHaveBeenCalledWith(expect.objectContaining({
      state: 'TIMED_OUT', failureCode: 'PROVIDER_POLL_DEADLINE_EXCEEDED', now: new Date(NOW_ISO),
    }))
  })

  it('makes the durable deadline terminal when it expires during a poll request', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW_ISO))
    const harness = stateHarness(pollingCheckpoint({
      deadlineAt: new Date('2026-08-11T02:00:05.000Z'),
    }))
    const fetch = hangingFetch()
    const { provider } = providerFor({
      executionState: harness.port,
      fetch,
      now: () => new Date(Date.now()),
    })

    const promise = provider.execute(executionInput({ query: 'bearing distributors' }))
    const expectation = expect(promise).rejects.toMatchObject({
      code: 'PROVIDER_POLL_DEADLINE_EXCEEDED', providerId: 'outscraper', retryable: false,
    })
    await vi.advanceTimersByTimeAsync(5_000)

    await expectation
    expect(harness.recordTerminal).toHaveBeenCalledWith(expect.objectContaining({
      state: 'TIMED_OUT',
      failureCode: 'PROVIDER_POLL_DEADLINE_EXCEEDED',
      now: new Date('2026-08-11T02:00:05.000Z'),
    }))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('makes a durable deadline reached immediately before fetch terminal', async () => {
    const deadline = new Date('2026-08-11T02:00:05.000Z')
    const beforeDeadline = new Date('2026-08-11T02:00:04.999Z')
    const now = vi.fn()
      .mockReturnValueOnce(new Date(NOW_ISO))
      .mockReturnValueOnce(new Date(NOW_ISO))
      .mockReturnValueOnce(beforeDeadline)
      .mockReturnValueOnce(beforeDeadline)
      .mockReturnValue(deadline)
    const harness = stateHarness(pollingCheckpoint({ deadlineAt: deadline }))
    const fetch = vi.fn()
    const { provider } = providerFor({ executionState: harness.port, fetch, now })

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
      code: 'PROVIDER_POLL_DEADLINE_EXCEEDED', providerId: 'outscraper', retryable: false,
    })

    expect(fetch).not.toHaveBeenCalled()
    expect(harness.recordTerminal).toHaveBeenCalledWith(expect.objectContaining({
      state: 'TIMED_OUT',
      failureCode: 'PROVIDER_POLL_DEADLINE_EXCEEDED',
      now: deadline,
    }))
  })

  it('caps an overlong scheduled poll wait at the durable deadline', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW_ISO))
    const harness = stateHarness(pollingCheckpoint({
      pollCount: 3,
      nextPollAt: new Date('2026-08-11T02:00:08.000Z'),
      deadlineAt: new Date('2026-08-11T02:00:05.000Z'),
    }))
    const fetch = vi.fn()
    const { provider } = providerFor({
      executionState: harness.port,
      fetch,
      now: () => new Date(Date.now()),
    })

    const promise = provider.execute(executionInput({ query: 'bearing distributors' }))
    const expectation = expect(promise).rejects.toMatchObject({
      code: 'PROVIDER_POLL_DEADLINE_EXCEEDED', providerId: 'outscraper', retryable: false,
    })
    await vi.advanceTimersByTimeAsync(5_000)
    const transitionCountAtDeadline = harness.recordTerminal.mock.calls.length
    await vi.advanceTimersByTimeAsync(3_000)

    await expectation
    expect(transitionCountAtDeadline).toBe(1)
    expect(harness.recordTerminal).toHaveBeenCalledWith(expect.objectContaining({
      state: 'TIMED_OUT',
      failureCode: 'PROVIDER_POLL_DEADLINE_EXCEEDED',
      now: new Date('2026-08-11T02:00:05.000Z'),
    }))
    expect(fetch).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels an abort-aware poll wait and clears its timer without changing state', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW_ISO))
    const checkpoint = pollingCheckpoint({ nextPollAt: new Date('2026-08-11T02:00:01.000Z') })
    const harness = stateHarness(checkpoint)
    const fetch = vi.fn()
    const controller = new AbortController()
    const { provider } = providerFor({
      executionState: harness.port,
      fetch,
      now: () => new Date(Date.now()),
    })

    const promise = provider.execute(executionInput({ query: 'bearing distributors' }, controller.signal))
    controller.abort(`caller reason with ${API_KEY}`)

    await expect(promise).rejects.toSatisfy((error: unknown) => error instanceof DOMException
      && error.name === 'AbortError'
      && error.message === 'The operation was aborted.'
      && !String(error).includes(API_KEY))
    expect(fetch).not.toHaveBeenCalled()
    expect(harness.current()).toBe(checkpoint)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('OutscraperLiveDiscoveryProvider failure and security boundaries', () => {
  it('makes a submission timeout or transport ambiguity terminal and never leaks the cause', async () => {
    const cases = [
      vi.fn().mockRejectedValue(new Error(`network failed with ${API_KEY}`)),
      hangingFetch(),
    ]

    for (const [index, fetch] of cases.entries()) {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(NOW_ISO))
      const harness = stateHarness()
      const { provider } = providerFor({
        executionState: harness.port,
        fetch,
        requestTimeoutMs: 1_000,
        now: () => new Date(Date.now()),
      })
      const promise = provider.execute(executionInput({ query: 'bearing distributors' }))
      const expectation = expect(promise).rejects.toSatisfy((error: unknown) => error instanceof LiveDiscoveryProviderError
        && error.code === 'PROVIDER_SUBMISSION_UNKNOWN'
        && error.retryable === false
        && !String(error).includes(API_KEY)
        && !JSON.stringify(error).includes('network failed'))
      if (index === 1) await vi.advanceTimersByTimeAsync(1_000)

      await expectation
      expect(harness.recordTerminal).toHaveBeenCalledWith(expect.objectContaining({
        expectedResourceVersion: 0,
        leaseToken: '44444444-4444-4444-8444-444444444444',
        state: 'SUBMISSION_UNKNOWN',
        failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
      }))
      expect(harness.current()?.state).toBe('SUBMISSION_UNKNOWN')
      expect(vi.getTimerCount()).toBe(0)
      vi.useRealTimers()
    }
  })

  it('makes a stalled submission response body terminal unknown at the local deadline', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW_ISO))
    const harness = stateHarness()
    const stalled = stalledBodyFetch(202)
    const { provider } = providerFor({
      executionState: harness.port,
      fetch: stalled.fetch,
      requestTimeoutMs: 1_000,
      now: () => new Date(Date.now()),
    })
    let received: unknown
    const settled = provider.execute(executionInput({ query: 'bearing distributors' }))
      .catch((error: unknown) => { received = error })

    await stalled.bodyStarted
    await vi.advanceTimersByTimeAsync(1_000)

    expect(received).toMatchObject({
      code: 'PROVIDER_SUBMISSION_UNKNOWN', providerId: 'outscraper', retryable: false,
    })
    await settled
    expect(harness.recordTerminal).toHaveBeenCalledWith(expect.objectContaining({
      expectedResourceVersion: 0,
      leaseToken: '44444444-4444-4444-8444-444444444444',
      state: 'SUBMISSION_UNKNOWN',
      failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
      now: new Date('2026-08-11T02:00:01.000Z'),
    }))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels a stalled submission response body without recording terminal state', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW_ISO))
    const harness = stateHarness()
    const stalled = stalledBodyFetch(202)
    const controller = new AbortController()
    const { provider } = providerFor({
      executionState: harness.port,
      fetch: stalled.fetch,
      now: () => new Date(Date.now()),
    })
    let received: unknown
    const settled = provider.execute(executionInput(
      { query: 'bearing distributors' },
      controller.signal,
    )).catch((error: unknown) => { received = error })

    await stalled.bodyStarted
    controller.abort(`submission body cancellation ${API_KEY}`)
    await vi.advanceTimersByTimeAsync(0)

    expect(received).toSatisfy((error: unknown) => error instanceof DOMException
      && error.name === 'AbortError'
      && error.message === 'The operation was aborted.'
      && !String(error).includes(API_KEY))
    await settled
    expect(harness.recordTerminal).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('preserves caller cancellation during submission and clears its timer', async () => {
    vi.useFakeTimers()
    const harness = stateHarness()
    const controller = new AbortController()
    const fetch = hangingFetch()
    const { provider } = providerFor({ executionState: harness.port, fetch })

    const promise = provider.execute(executionInput({ query: 'bearing distributors' }, controller.signal))
    controller.abort(`cancelled with ${API_KEY}`)

    await expect(promise).rejects.toMatchObject({ name: 'AbortError', message: 'The operation was aborted.' })
    expect(harness.recordTerminal).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    ['review-secret/key', 'review-secret/key'],
    ['review secret/key', 'review+secret%2Fkey'],
    ['review-secret/key', 'review-secret%2fkey'],
    ['review-secret/key', 'review-secret%2fkey&malformed=%'],
    ['review-secret/key', 'review-secret%252fkey'],
  ])('rejects raw, form, percent, malformed-neighbor, and double-encoded credential echoes: %j', async (apiKey, echo) => {
    for (const payload of [
      { id: 'remote-1', status: 'Success', data: [{ echo }] },
      { id: 'remote-1', status: 'Pending', data: [{ echo }] },
    ]) {
      const harness = stateHarness()
      const { provider } = providerFor({ executionState: harness.port, apiKey, fetch: jsonFetch(payload) })

      await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
        code: 'PROVIDER_RESPONSE_INVALID', providerId: 'outscraper', retryable: false,
      })
      expect(JSON.stringify(harness.recordTerminal.mock.calls)).not.toContain(echo)
    }
  })

  it('rejects malformed JSON and a manual redirect as fixed terminal submission failures', async () => {
    for (const response of [
      new Response('{', { status: 202 }),
      new Response('', { status: 302, headers: { location: `https://evil.test/${API_KEY}` } }),
    ]) {
      const harness = stateHarness()
      const fetch = vi.fn().mockResolvedValue(response)
      const { provider } = providerFor({ executionState: harness.port, fetch })

      await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toSatisfy((error: unknown) =>
        error instanceof LiveDiscoveryProviderError && !String(error).includes(API_KEY))
      expect(fetch.mock.calls[0]![1]).toMatchObject({ redirect: 'manual' })
      expect(harness.recordTerminal).toHaveBeenCalledWith(expect.objectContaining({ state: 'FAILED' }))
    }
  })

  it.each([
    '../secret',
    'remote/id',
    'remote%252fid',
    `remote-${API_KEY}`,
    'x'.repeat(257),
  ])('rejects an unsafe durable remote id before poll HTTP: %j', async (remoteRequestId) => {
    const harness = stateHarness(pollingCheckpoint({ remoteRequestId }))
    const fetch = vi.fn()
    const { provider } = providerFor({ executionState: harness.port, fetch })

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
      code: 'PROVIDER_POLL_STATE_INVALID', providerId: 'outscraper', retryable: false,
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('maps state-port conflicts to a fixed error without retaining credentials or causes', async () => {
    const harness = stateHarness()
    harness.reserveSubmission.mockRejectedValueOnce(new Error(`wrong tenant ${API_KEY}`))
    const fetch = vi.fn()
    const { provider } = providerFor({ executionState: harness.port, fetch })

    const promise = provider.execute(executionInput({ query: 'bearing distributors' }))
    await expect(promise).rejects.toSatisfy((error: unknown) => error instanceof LiveDiscoveryProviderError
      && error.code === 'PROVIDER_POLL_STATE_INVALID'
      && error.retryable === false
      && !('cause' in error)
      && !String(error).includes(API_KEY)
      && !JSON.stringify(error).includes(API_KEY))
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    { apiKey: '   ' },
    { endpoint: 'http://outscraper.test/google-maps-search' },
    { endpoint: 'https://outscraper.test/google-maps-search?api_token=value' },
    { pollingBase: 'http://poll.test/requests' },
    { pollingBase: `https://poll.test/requests?token=${API_KEY}` },
  ])('rejects unsafe configuration before durable state or HTTP: %j', async (overrides) => {
    const harness = stateHarness()
    const fetch = vi.fn()
    const { provider } = providerFor({ executionState: harness.port, fetch, ...overrides })

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID', providerId: 'outscraper', retryable: false,
    })
    expect(harness.reserveSubmission).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    [{ query: 'bearing distributors', unexpected: true }],
    [{ query: 'bearing distributors', async: true }],
    [{ query: '   ' }],
    [{ query: 'bearing distributors', limit: 0 }],
    [{ query: 'bearing distributors', fields: ['name', 'name'] }],
    [{ query: 'bearing distributors', fields: ['name', 'category'] }],
  ])('rejects unsafe request input before reserving paid work: %j', async (request) => {
    const harness = stateHarness()
    const fetch = vi.fn()
    const { provider } = providerFor({ executionState: harness.port, fetch })

    await expect(provider.execute(executionInput(request))).rejects.toMatchObject({
      code: 'PROVIDER_REQUEST_INVALID', providerId: 'outscraper', retryable: false,
    })
    expect(harness.reserveSubmission).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })
})

type ProviderOverrides = Partial<Omit<OutscraperLiveDiscoveryProviderDependencies, 'fetch' | 'executionState'>> & {
  fetch?: ReturnType<typeof vi.fn>
  executionState?: LiveDiscoveryProviderExecutionStatePort
}

function providerFor(overrides: ProviderOverrides = {}) {
  const harness = overrides.executionState ? undefined : stateHarness()
  const fetch = overrides.fetch ?? jsonFetch({ id: 'remote-1', status: 'Success', data: [] })
  const provider = new OutscraperLiveDiscoveryProvider({
    apiKey: API_KEY,
    endpoint: 'https://outscraper.test/google-maps-search',
    pollingBase: 'https://outscraper.test/requests',
    fetch: fetch as typeof globalThis.fetch,
    executionState: overrides.executionState ?? harness!.port,
    now: () => new Date(NOW_ISO),
    ...overrides,
  })
  return { provider, fetch, harness }
}

function executionInput(
  request: unknown,
  signal: AbortSignal | undefined = new AbortController().signal,
  overrides: { discoveryRequestId?: string } = {},
) {
  return {
    tenantId: TENANT_ID,
    discoveryRequestId: DISCOVERY_REQUEST_ID,
    providerRequestId: PROVIDER_REQUEST_ID,
    requestFingerprint: REQUEST_FINGERPRINT,
    requestedAt: '2026-08-11T01:00:00.000Z',
    request,
    ...(signal ? { signal } : {}),
    ...overrides,
  }
}

function makeCheckpoint(
  state: ProviderExecutionCheckpoint['state'],
  overrides: Partial<ProviderExecutionCheckpoint> = {},
): ProviderExecutionCheckpoint {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    tenantId: TENANT_ID,
    discoveryRequestId: DISCOVERY_REQUEST_ID,
    providerId: 'outscraper',
    providerRequestId: PROVIDER_REQUEST_ID,
    requestFingerprint: REQUEST_FINGERPRINT,
    state,
    pollCount: 0,
    resourceVersion: 0,
    ...overrides,
  }
}

function pollingCheckpoint(overrides: Partial<ProviderExecutionCheckpoint> = {}) {
  return makeCheckpoint('POLLING', {
    remoteRequestId: 'remote-1',
    submittedAt: new Date(NOW_ISO),
    nextPollAt: new Date(NOW_ISO),
    deadlineAt: new Date('2026-08-11T02:04:00.000Z'),
    ...overrides,
  })
}

function stateHarness(
  initial: ProviderExecutionCheckpoint | null = null,
  forcedDisposition?: 'ACTIVE_LEASE' | 'EXISTING',
) {
  let current = initial
  const reserveSubmission = vi.fn(async () => {
    if (current) {
      return {
        disposition: forcedDisposition ?? (current.state === 'SUBMITTING' ? 'ACTIVE_LEASE' : 'EXISTING'),
        checkpoint: current,
      } as const
    }
    current = makeCheckpoint('SUBMITTING')
    return {
      disposition: 'ACQUIRED',
      checkpoint: current,
      leaseToken: '44444444-4444-4444-8444-444444444444',
    } as const
  })
  const load = vi.fn(async () => current)
  const recordSubmitted = vi.fn(async (
    input: Parameters<LiveDiscoveryProviderExecutionStatePort['recordSubmitted']>[0],
  ) => {
    current = makeCheckpoint('POLLING', {
      remoteRequestId: input.remoteRequestId,
      submittedAt: input.submittedAt,
      nextPollAt: input.nextPollAt,
      deadlineAt: input.deadlineAt,
      pollCount: current?.pollCount ?? 0,
      resourceVersion: input.expectedResourceVersion + 1,
    })
    return current
  })
  const recordPollPending = vi.fn(async (
    input: Parameters<LiveDiscoveryProviderExecutionStatePort['recordPollPending']>[0],
  ) => {
    current = makeCheckpoint('POLLING', {
      remoteRequestId: current?.remoteRequestId,
      submittedAt: current?.submittedAt,
      nextPollAt: input.nextPollAt,
      deadlineAt: current?.deadlineAt,
      lastPolledAt: input.polledAt,
      pollCount: (current?.pollCount ?? 0) + 1,
      resourceVersion: input.expectedResourceVersion + 1,
    })
    return current
  })
  const recordReady = vi.fn(async (
    input: Parameters<LiveDiscoveryProviderExecutionStatePort['recordReady']>[0],
  ) => {
    current = makeCheckpoint('READY', {
      remoteRequestId: input.remoteRequestId,
      submittedAt: current?.submittedAt ?? input.submittedAt ?? input.now,
      deadlineAt: current?.deadlineAt,
      pollCount: current?.state === 'POLLING' ? current.pollCount + 1 : current?.pollCount ?? 0,
      resourceVersion: input.expectedResourceVersion + 1,
    })
    return current
  })
  const recordTerminal = vi.fn(async (
    input: Parameters<LiveDiscoveryProviderExecutionStatePort['recordTerminal']>[0],
  ) => {
    current = makeCheckpoint(input.state, {
      remoteRequestId: current?.remoteRequestId,
      submittedAt: current?.submittedAt,
      deadlineAt: current?.deadlineAt,
      pollCount: current?.pollCount ?? 0,
      failureCode: input.failureCode,
      resourceVersion: input.expectedResourceVersion + 1,
    })
    return current
  })
  const port: LiveDiscoveryProviderExecutionStatePort = {
    reserveSubmission,
    load,
    recordSubmitted,
    recordPollPending,
    recordReady,
    recordTerminal,
  }
  return {
    port,
    reserveSubmission,
    load,
    recordSubmitted,
    recordPollPending,
    recordReady,
    recordTerminal,
    current: () => current,
  }
}

function jsonFetch(payload: unknown, status = 200) {
  return vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  }))
}

function jsonFetchSequence(...payloads: unknown[]) {
  const fetch = vi.fn()
  for (const payload of payloads) {
    fetch.mockResolvedValueOnce(new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
  }
  return fetch
}

function hangingFetch() {
  return vi.fn((_url: URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      reject(new DOMException(`aborted with ${API_KEY}`, 'AbortError'))
    }, { once: true })
  }))
}

function stalledBodyFetch(status: number) {
  let markBodyStarted!: () => void
  const bodyStarted = new Promise<void>((resolve) => { markBodyStarted = resolve })
  const response = new Response(new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(new TextEncoder().encode('{"status":"Pending"')),
  }), {
    status,
    headers: { 'content-type': 'application/json' },
  })
  const readJson = response.json.bind(response)
  vi.spyOn(response, 'json').mockImplementation(() => {
    markBodyStarted()
    return readJson()
  })
  return {
    bodyStarted,
    fetch: vi.fn().mockResolvedValue(response),
  }
}

function schedulerSpy(): LiveDiscoveryTimerScheduler & {
  setTimeout: ReturnType<typeof vi.fn>
  clearTimeout: ReturnType<typeof vi.fn>
} {
  return {
    setTimeout: vi.fn((callback: () => void, delayMs: number) => setTimeout(callback, delayMs)),
    clearTimeout: vi.fn((handle: ReturnType<typeof setTimeout>) => clearTimeout(handle)),
  }
}
