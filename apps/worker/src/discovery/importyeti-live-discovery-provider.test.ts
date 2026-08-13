import { afterEach, describe, expect, it, vi } from 'vitest'

import { LiveDiscoveryProviderError } from './live-discovery-provider-error.js'
import { ImportYetiLiveDiscoveryProvider } from './importyeti-live-discovery-provider.js'
import type { LiveDiscoveryTimerScheduler } from './live-discovery-provider-timing.js'

const TENANT_ID = 'tenant-a'
const API_KEY = 'test-importyeti-key'
const ESCAPED_API_KEY = 'key"with\\escapes'
const OBFUSCATED_API_KEY = 'review-secret/key'
const OBFUSCATED_API_KEY_ECHOES = [
  'review-secret%2fkey',
  'review-secret%2fkey&malformed=%',
  'review-secret%252fkey',
] as const
const ENDPOINT = 'https://importyeti.test/v1.0/powerquery/us-import/companies?licensed=true'

afterEach(() => {
  vi.useRealTimers()
})

describe('ImportYetiLiveDiscoveryProvider', () => {
  it('executes a completed request with the exact safe query and header contract', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ data: [{ id: 'buyer-1' }] }))
    const provider = providerFor({ fetch })

    await expect(provider.execute(executionInput({
      product_description: 'industrial bearings', supplier_country: 'China', page_size: 20, offset: 5,
    }))).resolves.toMatchObject({
      state: 'COMPLETED', tenantId: TENANT_ID, payload: { data: [{ id: 'buyer-1' }] },
      retrievedAt: '2026-08-11T02:00:00.000Z', sourceUri: expect.stringContaining('https://importyeti.test/'),
    })

    const [url, init] = fetch.mock.calls[0]!
    expect(String(url)).toContain('licensed=true')
    expect(String(url)).toContain('product_description=industrial+bearings')
    expect(init).toMatchObject({
      method: 'GET', redirect: 'manual',
      headers: { Accept: 'application/json', IYApiKey: API_KEY }, signal: expect.any(AbortSignal),
    })
    expect(String(url)).not.toContain(API_KEY)
  })

  it('adds China, page size 25, and offset 0 only when the endpoint lacks them', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ data: [] }))
    const provider = providerFor({
      fetch,
      endpoint: 'https://importyeti.test/v1.0/powerquery/us-import/companies?licensed=true',
    })

    await provider.execute(executionInput({ product_description: 'industrial bearings' }))

    const url = new URL(String(fetch.mock.calls[0]![0]))
    expect(url.searchParams.get('licensed')).toBe('true')
    expect(url.searchParams.get('supplier_country')).toBe('China')
    expect(url.searchParams.get('page_size')).toBe('25')
    expect(url.searchParams.get('offset')).toBe('0')
  })

  it('preserves configured allowed query parameters instead of applying defaults over them', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ data: [] }))
    const provider = providerFor({
      fetch,
      endpoint: `${ENDPOINT}&supplier_country=Mexico&page_size=50&offset=12`,
    })

    await provider.execute(executionInput({ product_description: 'industrial bearings' }))

    const url = new URL(String(fetch.mock.calls[0]![0]))
    expect(url.searchParams.get('supplier_country')).toBe('Mexico')
    expect(url.searchParams.get('page_size')).toBe('50')
    expect(url.searchParams.get('offset')).toBe('12')
  })

  it('accepts the maximum page size of 100', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ data: [] }))

    await providerFor({ fetch }).execute(executionInput({
      product_description: 'industrial bearings', page_size: 100,
    }))

    expect(new URL(String(fetch.mock.calls[0]![0])).searchParams.get('page_size')).toBe('100')
  })

  it.each([
    { product_description: 'industrial bearings', unauthorized: true },
    { product_description: 'industrial bearings', endpoint: 'https://attacker.test' },
    { product_description: 'industrial bearings', headers: { IYApiKey: 'attacker-key' } },
    { product_description: '   ' },
    { product_description: 'industrial bearings', page_size: 0 },
    { product_description: 'industrial bearings', page_size: 101 },
    [],
  ])('rejects invalid request input before fetch: %j', async (request) => {
    const fetch = vi.fn()

    await expect(providerFor({ fetch }).execute(executionInput(request))).rejects.toMatchObject({
      code: 'PROVIDER_REQUEST_INVALID', providerId: 'importyeti', retryable: false,
    } satisfies Partial<LiveDiscoveryProviderError>)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    { apiKey: '', endpoint: ENDPOINT },
    { apiKey: '   ', endpoint: ENDPOINT },
    { apiKey: API_KEY, endpoint: 'http://importyeti.test/v1.0/powerquery/us-import/companies' },
    { apiKey: API_KEY, endpoint: `https://user:password@importyeti.test/v1.0/powerquery/us-import/companies` },
    { apiKey: API_KEY, endpoint: `${ENDPOINT}&credential=${API_KEY}` },
    { apiKey: ESCAPED_API_KEY, endpoint: `${ENDPOINT}&credential=${encodeURIComponent(ESCAPED_API_KEY)}` },
    { apiKey: API_KEY, endpoint: `${ENDPOINT}&api_token=value` },
    { apiKey: API_KEY, endpoint: `${ENDPOINT}&session_token=value` },
    { apiKey: API_KEY, endpoint: `${ENDPOINT}&api_secret=value` },
    { apiKey: API_KEY, endpoint: `${ENDPOINT}#fragment` },
  ])('rejects invalid configuration before fetch', async ({ apiKey, endpoint }) => {
    const fetch = vi.fn()

    await expect(providerFor({ apiKey, endpoint, fetch }).execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toMatchObject({ code: 'PROVIDER_CONFIGURATION_INVALID', providerId: 'importyeti', retryable: false })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'rejects an invalid request timeout before fetch: %s',
    async (requestTimeoutMs) => {
      const fetch = vi.fn()

      await expect(providerFor({ fetch, requestTimeoutMs }).execute(executionInput({ product_description: 'industrial bearings' })))
        .rejects.toMatchObject({ code: 'PROVIDER_CONFIGURATION_INVALID', providerId: 'importyeti', retryable: false })
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it('reports a non-string runtime API key as invalid configuration', async () => {
    const fetch = vi.fn()
    const provider = new ImportYetiLiveDiscoveryProvider({
      apiKey: 12345 as unknown as string,
      endpoint: ENDPOINT,
      fetch,
    })

    await expect(provider.execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toMatchObject({ code: 'PROVIDER_CONFIGURATION_INVALID', providerId: 'importyeti' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(['monkey', 'donkey', 'hockey'])('accepts the safe endpoint parameter %s', async (parameter) => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ data: [] }))

    await providerFor({ endpoint: `${ENDPOINT}&${parameter}=safe`, fetch })
      .execute(executionInput({ product_description: 'industrial bearings' }))

    expect(new URL(String(fetch.mock.calls[0]![0])).searchParams.get(parameter)).toBe('safe')
  })

  it.each(['product_description', 'supplier_country'] as const)(
    'rejects when %s introduces the API key into the built URL',
    async (field) => {
      const apiKey = 'key/with reserved+chars'
      const fetch = vi.fn()
      const request = {
        product_description: 'industrial bearings',
        supplier_country: 'China',
        [field]: apiKey,
      }

      await expect(providerFor({ apiKey, fetch }).execute(executionInput(request)))
        .rejects.toMatchObject({ code: 'PROVIDER_REQUEST_INVALID', providerId: 'importyeti' })
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it.each([
    [202, { data: [] }],
    [200, { status: 'pending' }],
    [200, { status: 'processing' }],
    [200, { status: 'in_progress' }],
  ])('rejects HTTP %i or a recognized payload pending status without scheduling paid retries', async (status, payload) => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse(payload, status))

    await expect(providerFor({ fetch }).execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', providerId: 'importyeti', retryable: false })
  })

  it('rejects malformed JSON safely', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('{', { status: 200, headers: { 'content-type': 'application/json' } }))

    await expect(providerFor({ fetch }).execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', providerId: 'importyeti', retryable: false })
  })

  it.each([API_KEY, ESCAPED_API_KEY])('rejects a response that echoes the configured API key', async (apiKey) => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ diagnostics: { credential: apiKey } }))

    await expect(providerFor({ apiKey, fetch }).execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', providerId: 'importyeti', retryable: false })
  })

  it('rejects a response that echoes a numeric API key as a JSON number', async () => {
    const apiKey = '12345'
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ diagnostics: { credential: 12345 } }))

    await expect(providerFor({ apiKey, fetch }).execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', providerId: 'importyeti', retryable: false })
  })

  it.each([
    ['key/with reserved+chars', 'key%2Fwith%20reserved%2Bchars'],
    ['key with spaces', 'key+with+spaces'],
  ])('rejects a pending response containing a reversibly encoded API key', async (apiKey, echo) => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ status: 'pending', nested: { echo } }))

    await expect(providerFor({ apiKey, fetch }).execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', providerId: 'importyeti' })
  })

  it.each(OBFUSCATED_API_KEY_ECHOES.flatMap((echo) => [
    ['completed', { data: [{ echo }] }],
    ['pending', { status: 'pending', data: [{ echo }] }],
  ] as const))('rejects an obfuscated API key in a %s response: %j', async (_state, payload) => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse(payload))

    await expect(providerFor({ apiKey: OBFUSCATED_API_KEY, fetch })
      .execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID', providerId: 'importyeti' })
  })

  it.each([
    [401, 'PROVIDER_AUTHENTICATION_FAILED', false],
    [429, 'PROVIDER_RATE_LIMITED', true],
    [503, 'PROVIDER_UPSTREAM_FAILED', true],
  ] as const)('classifies HTTP %i through the shared error contract', async (status, code, retryable) => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({}, status))

    await expect(providerFor({ fetch }).execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toMatchObject({ code, providerId: 'importyeti', retryable, statusCode: status })
  })

  it('sanitizes a key-bearing pre-abort reason before fetch', async () => {
    const controller = new AbortController()
    controller.abort(new Error(`cancelled with ${API_KEY}`))
    const fetch = vi.fn()

    await expect(providerFor({ fetch }).execute(executionInput({ product_description: 'industrial bearings' }, controller.signal)))
      .rejects.toSatisfy((error: unknown) => error instanceof DOMException
        && error.name === 'AbortError'
        && error.message === 'The operation was aborted.'
        && !String(error).includes(API_KEY))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('forwards a local abort signal to fetch', async () => {
    const controller = new AbortController()
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ data: [] }))

    await providerFor({ fetch }).execute(executionInput({ product_description: 'industrial bearings' }, controller.signal))

    expect(fetch.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal)
    expect(fetch.mock.calls[0]![1]?.signal).not.toBe(controller.signal)
  })

  it('turns an expired local request deadline into a retryable safe timeout', async () => {
    vi.useFakeTimers()

    let forwardedSignal: AbortSignal | undefined
    const fetch = vi.fn((_url: URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      forwardedSignal = init?.signal ?? undefined
      forwardedSignal?.addEventListener('abort', () => {
        reject(new DOMException(`upstream abort ${API_KEY} ${ENDPOINT} industrial bearings`, 'AbortError'))
      }, { once: true })
    }))
    const provider = providerFor({ fetch, requestTimeoutMs: 1_000 })
    const promise = provider.execute(executionInput({ product_description: 'industrial bearings' }))

    const expectation = expect(promise).rejects.toSatisfy((error: unknown) => error instanceof LiveDiscoveryProviderError
      && error.code === 'PROVIDER_REQUEST_TIMEOUT'
      && error.providerId === 'importyeti'
      && error.retryable === true
      && !JSON.stringify(error).includes(API_KEY)
      && !String(error).includes(ENDPOINT)
      && !String(error).includes('industrial bearings')
      && !String(error).includes('upstream abort'))

    await vi.advanceTimersByTimeAsync(1_000)

    await expectation
    expect(forwardedSignal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('turns a stalled successful response body into a retryable safe timeout', async () => {
    vi.useFakeTimers()

    const stalled = stalledBodyFetch()
    const provider = providerFor({ fetch: stalled.fetch, requestTimeoutMs: 1_000 })
    const promise = provider.execute(executionInput({ product_description: 'industrial bearings' }))
    const expectation = expect(promise).rejects.toMatchObject({
      code: 'PROVIDER_REQUEST_TIMEOUT', providerId: 'importyeti', retryable: true,
    })

    await stalled.bodyStarted
    await vi.advanceTimersByTimeAsync(1_000)

    await expectation
    expect(vi.getTimerCount()).toBe(0)
  })

  it('sanitizes caller cancellation after a successful response header while its body stalls', async () => {
    vi.useFakeTimers()

    const stalled = stalledBodyFetch()
    const controller = new AbortController()
    const promise = providerFor({ fetch: stalled.fetch })
      .execute(executionInput({ product_description: 'industrial bearings' }, controller.signal))
    const expectation = expect(promise).rejects.toSatisfy((error: unknown) => error instanceof DOMException
      && error.name === 'AbortError'
      && error.message === 'The operation was aborted.'
      && !JSON.stringify(error).includes(API_KEY)
      && !String(error).includes(ENDPOINT)
      && !String(error).includes('caller cancellation'))

    await stalled.bodyStarted
    controller.abort(`caller cancellation ${API_KEY} ${ENDPOINT}`)
    await vi.advanceTimersByTimeAsync(0)

    await expectation
    expect(vi.getTimerCount()).toBe(0)
  })

  it('sanitizes caller cancellation after a deadline fires before request settlement', async () => {
    let deadline: (() => void) | undefined
    const scheduler: LiveDiscoveryTimerScheduler = {
      setTimeout: (callback, delayMs) => {
        deadline = callback
        return globalThis.setTimeout(() => undefined, delayMs)
      },
      clearTimeout: (handle) => globalThis.clearTimeout(handle),
    }
    const controller = new AbortController()
    const fetch = vi.fn((_url: URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const forwardedSignal = init?.signal
      forwardedSignal?.addEventListener('abort', () => {
        reject(new DOMException(`fetch abort ${API_KEY} ${ENDPOINT}`, 'AbortError'))
      }, { once: true })
    }))
    const promise = providerFor({ fetch, requestTimeoutMs: 1_000, scheduler })
      .execute(executionInput({ product_description: 'industrial bearings' }, controller.signal))

    deadline?.()
    controller.abort(`caller cancellation ${API_KEY} ${ENDPOINT}`)

    await expect(promise).rejects.toSatisfy((error: unknown) => error instanceof DOMException
      && error.name === 'AbortError'
      && error.message === 'The operation was aborted.'
      && !JSON.stringify(error).includes(API_KEY)
      && !String(error).includes(ENDPOINT)
      && !String(error).includes('caller cancellation'))
  })

  it('clears a local deadline after a successful fetch', async () => {
    vi.useFakeTimers()

    const fetch = vi.fn().mockResolvedValue(jsonResponse({ data: [] }))

    await expect(providerFor({ fetch, requestTimeoutMs: 1_000 })
      .execute(executionInput({ product_description: 'industrial bearings' }))).resolves.toMatchObject({ state: 'COMPLETED' })

    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears a local deadline after a rejected fetch', async () => {
    vi.useFakeTimers()

    const fetch = vi.fn().mockRejectedValue(new Error('network failure'))

    await expect(providerFor({ fetch, requestTimeoutMs: 1_000 })
      .execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toMatchObject({ code: 'PROVIDER_UPSTREAM_FAILED', providerId: 'importyeti', retryable: true })

    expect(vi.getTimerCount()).toBe(0)
  })

  it('sanitizes an abort-shaped fetch error without changing cancellation semantics', async () => {
    const fetch = vi.fn().mockRejectedValue(Object.assign(new Error(`aborted with ${API_KEY}`), { name: 'AbortError' }))

    await expect(providerFor({ fetch }).execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toSatisfy((error: unknown) => error instanceof DOMException
        && error.name === 'AbortError'
        && error.message === 'The operation was aborted.'
        && !String(error).includes(API_KEY))
  })

  it('turns a non-abort network failure into a retryable safe error', async () => {
    const networkFailure = new Error(`network failure with ${API_KEY}`)
    const fetch = vi.fn().mockRejectedValue(networkFailure)

    await expect(providerFor({ fetch }).execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toMatchObject({ code: 'PROVIDER_UPSTREAM_FAILED', providerId: 'importyeti', retryable: true })
  })

  it('never exposes its API key through errors, source URIs, or JSON output', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error(`network failure with ${API_KEY}`))

    await expect(providerFor({ fetch }).execute(executionInput({ product_description: 'industrial bearings' })))
      .rejects.toSatisfy((error: unknown) => !JSON.stringify(error).includes(API_KEY) && !String(error).includes(API_KEY))

    const completedFetch = vi.fn().mockResolvedValue(jsonResponse({ data: [] }))
    const result = await providerFor({ fetch: completedFetch }).execute(executionInput({ product_description: 'industrial bearings' }))
    expect(result.state === 'COMPLETED' ? result.sourceUri : '').not.toContain(API_KEY)
    expect(JSON.stringify(result)).not.toContain(API_KEY)
  })
})

function executionInput(request: unknown, signal = new AbortController().signal) {
  return {
    tenantId: TENANT_ID,
    providerRequestId: 'iy-request-1',
    requestFingerprint: 'a'.repeat(64),
    requestedAt: '2026-08-11T01:00:00.000Z',
    request,
    signal,
  }
}

function providerFor(overrides: Partial<ConstructorParameters<typeof ImportYetiLiveDiscoveryProvider>[0]>) {
  return new ImportYetiLiveDiscoveryProvider({
    apiKey: API_KEY,
    endpoint: ENDPOINT,
    fetch: globalThis.fetch,
    now: () => '2026-08-11T02:00:00.000Z',
    ...overrides,
  })
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function stalledBodyFetch() {
  let markBodyStarted!: () => void
  const bodyStarted = new Promise<void>((resolve) => { markBodyStarted = resolve })
  const response = new Response(new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(new TextEncoder().encode('{"data":[')),
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
  const readJson = response.json.bind(response)
  vi.spyOn(response, 'json').mockImplementation(() => {
    markBodyStarted()
    return readJson()
  })
  return { bodyStarted, fetch: vi.fn().mockResolvedValue(response) }
}
