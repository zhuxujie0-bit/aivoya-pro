import { describe, expect, it, vi } from 'vitest'

import {
  OutscraperLiveDiscoveryProvider,
} from './outscraper-live-discovery-provider.js'

const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const API_KEY = 'test-outscraper-key'
const OBFUSCATED_API_KEY = 'review-secret/key'
const OBFUSCATED_API_KEY_ECHOES = [
  'review-secret%2fkey',
  'review-secret%2fkey&malformed=%',
  'review-secret%252fkey',
] as const
const OUTSCRAPER_FIELDS = [
  'place_id', 'name', 'full_address', 'city', 'state', 'country',
  'site', 'phone', 'type', 'rating', 'reviews',
]

describe('OutscraperLiveDiscoveryProvider', () => {
  it('executes a credential-free Google Maps request and preserves the provider payload', async () => {
    const fetch = responseFetch({ data: [{ place_id: 'place-1' }] })
    const provider = new OutscraperLiveDiscoveryProvider({
      apiKey: API_KEY,
      endpoint: 'https://outscraper.test/google-maps-search?licensed=true',
      fetch: fetch as typeof globalThis.fetch,
      now: () => '2026-08-11T02:00:00.000Z',
    })

    await expect(provider.execute(executionInput({
      query: 'industrial bearing distributors in United States',
      region: 'US',
      limit: 15,
      fields: ['place_id', 'name', 'site'],
    }))).resolves.toMatchObject({
      state: 'COMPLETED',
      tenantId: TENANT_ID,
      payload: { data: [{ place_id: 'place-1' }] },
      retrievedAt: '2026-08-11T02:00:00.000Z',
      sourceUri: expect.stringContaining('https://outscraper.test/'),
      license: 'Outscraper Google Maps API response; retain only normalized fields permitted by provider agreement.',
    })

    const [url, init] = fetch.mock.calls[0]!
    expect(String(url)).toContain('licensed=true')
    expect(String(url)).toContain('query=industrial+bearing+distributors+in+United+States')
    expect(String(url)).toContain('region=US')
    expect(String(url)).toContain('async=false')
    expect(String(url)).toContain('limit=15')
    expect(String(url)).toContain('fields=place_id%2Cname%2Csite')
    expect(init).toMatchObject({
      headers: { 'X-API-KEY': API_KEY }, redirect: 'manual', signal: expect.any(AbortSignal),
    })
    expect(String(url)).not.toContain(API_KEY)
  })

  it('uses the established Outscraper endpoint when no override is configured', async () => {
    const fetch = responseFetch({ data: [] })
    const provider = new OutscraperLiveDiscoveryProvider({
      apiKey: API_KEY,
      fetch: fetch as typeof globalThis.fetch,
    })

    await provider.execute(executionInput({ query: 'industrial bearing distributors', region: 'US' }))

    const url = new URL(String(fetch.mock.calls[0]![0]))
    expect(url.origin + url.pathname).toBe('https://api.outscraper.cloud/google-maps-search')
  })

  it('defaults the result limit and requested fields while forcing synchronous execution', async () => {
    const fetch = responseFetch({ data: [] })
    const provider = new OutscraperLiveDiscoveryProvider({
      apiKey: API_KEY,
      endpoint: 'https://outscraper.test/google-maps-search?licensed=true&async=true',
      fetch: fetch as typeof globalThis.fetch,
    })

    await provider.execute(executionInput({ query: 'industrial bearing distributors', region: 'US' }))

    const url = new URL(String(fetch.mock.calls[0]![0]))
    expect(url.searchParams.get('limit')).toBe('25')
    expect(url.searchParams.get('async')).toBe('false')
    expect(url.searchParams.get('fields')).toBe(OUTSCRAPER_FIELDS.join(','))
  })

  it.each([
    [{ query: 'industrial bearing distributors' }, null],
    [{ query: 'industrial bearing distributors', region: 'us' }, 'us'],
    [{ query: 'industrial bearing distributors', region: '  United States  ' }, 'United States'],
  ])('accepts an omitted or trimmed non-empty region: %j', async (request, expectedRegion) => {
    const fetch = responseFetch({ data: [] })
    const provider = providerFor(fetch)

    await provider.execute(executionInput(request))

    const url = new URL(String(fetch.mock.calls[0]![0]))
    expect(url.searchParams.get('region')).toBe(expectedRegion)
  })

  it.each([
    [{ query: 'bearing distributors', region: 'US', unexpected: true }],
    [{ query: 'bearing distributors', region: 'US', endpoint: 'https://attacker.test' }],
    [{ query: 'bearing distributors', region: 'US', headers: { 'X-API-KEY': 'attacker-key' } }],
    [{ query: 'bearing distributors', region: 'US', async: true }],
    [{ query: '   ', region: 'US' }],
    [{ query: 'bearing distributors', region: 'US', limit: 0 }],
    [{ query: 'bearing distributors', region: 'US', limit: 2.5 }],
    [{ query: 'bearing distributors', region: '   ' }],
    [{ query: 'bearing distributors', region: 123 }],
    [{ query: 'bearing distributors', region: 'US', fields: ['name', 'name'] }],
    [{ query: 'bearing distributors', region: 'US', fields: ['name', 'category'] }],
    ['bearing distributors'],
  ])('rejects unsafe or invalid requests before invoking fetch: %j', async (request) => {
    const fetch = responseFetch({ data: [] })
    const provider = providerFor(fetch)

    await expect(provider.execute(executionInput(request))).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_REQUEST_INVALID', providerId: 'outscraper', retryable: false,
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects request values that reproduce the configured API key in the final URL', async () => {
    const fetch = responseFetch({ data: [] })
    const provider = providerFor(fetch)

    const promise = provider.execute(executionInput({ query: `bearing distributors ${API_KEY}` }))
    await expect(promise).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_REQUEST_INVALID', providerId: 'outscraper', retryable: false,
    })
    await expect(promise).rejects.toSatisfy((error: unknown) => String(error).includes(API_KEY) === false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('detects a form-decoded API key hidden by plus signs in a request URL', async () => {
    const apiKey = 'key with space'
    const fetch = responseFetch({ data: [] })
    const provider = providerForApiKey(fetch, apiKey)

    const promise = provider.execute(executionInput({ query: `bearing distributors ${apiKey}` }))
    await expect(promise).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_REQUEST_INVALID', providerId: 'outscraper', retryable: false,
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not reinterpret a literal plus in a decoded request value as a space', async () => {
    const apiKey = 'key with space'
    const fetch = responseFetch({ data: [] })
    const provider = providerForApiKey(fetch, apiKey)

    const result = await provider.execute(executionInput({ query: 'bearing distributors key+with+space' }))

    expect(result).toMatchObject({ state: 'COMPLETED', tenantId: TENANT_ID, payload: { data: [] } })
    const url = new URL(String(fetch.mock.calls[0]![0]))
    expect(url.searchParams.get('query')).toBe('bearing distributors key+with+space')
    expect(String(fetch.mock.calls[0]![0])).toContain('key%2Bwith%2Bspace')
  })

  it('detects a form-decoded API key hidden by plus signs in an endpoint value', async () => {
    const apiKey = 'key with space'
    const fetch = responseFetch({ data: [] })
    const provider = new OutscraperLiveDiscoveryProvider({
      apiKey,
      endpoint: 'https://outscraper.test/google-maps-search?licensed=key+with+space',
      fetch: fetch as typeof globalThis.fetch,
    })

    const promise = provider.execute(executionInput({ query: 'bearing distributors' }))
    await expect(promise).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_CONFIGURATION_INVALID', providerId: 'outscraper', retryable: false,
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    `https://outscraper.test/google-maps-search?token=${API_KEY}`,
    'https://outscraper.test/google-maps-search?authorization=Bearer',
    'https://outscraper.test/google-maps-search?secret=value',
    'https://outscraper.test/google-maps-search?key=value',
    `https://outscraper.test/google-maps-search?licensed=${API_KEY}`,
    `https://outscraper.test/${API_KEY}/google-maps-search`,
    `https://outscraper.test/google-maps-search#${API_KEY}`,
  ])('rejects credential-bearing endpoint data before invoking fetch: %s', async (endpoint) => {
    const fetch = responseFetch({ data: [] })
    const provider = new OutscraperLiveDiscoveryProvider({
      apiKey: API_KEY,
      endpoint,
      fetch: fetch as typeof globalThis.fetch,
    })

    const promise = provider.execute(executionInput({ query: 'bearing distributors', region: 'US' }))
    await expect(promise).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_CONFIGURATION_INVALID', providerId: 'outscraper', retryable: false,
    })
    await expect(promise).rejects.toSatisfy((error: unknown) =>
      JSON.stringify(error).includes(API_KEY) === false && String(error).includes(API_KEY) === false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('preserves safe configured parameters whose names happen to end in key', async () => {
    const fetch = responseFetch({ data: [] })
    const provider = new OutscraperLiveDiscoveryProvider({
      apiKey: API_KEY,
      endpoint: 'https://outscraper.test/google-maps-search?monkey=banana&donkey=carrot&hockey=puck',
      fetch: fetch as typeof globalThis.fetch,
    })

    await provider.execute(executionInput({ query: 'bearing distributors' }))

    const url = new URL(String(fetch.mock.calls[0]![0]))
    expect(url.searchParams.get('monkey')).toBe('banana')
    expect(url.searchParams.get('donkey')).toBe('carrot')
    expect(url.searchParams.get('hockey')).toBe('puck')
  })

  it.each(['api_token', 'session_token', 'api_secret'])(
    'rejects the credential-like endpoint parameter %s',
    async (parameter) => {
      const fetch = responseFetch({ data: [] })
      const provider = new OutscraperLiveDiscoveryProvider({
        apiKey: API_KEY,
        endpoint: `https://outscraper.test/google-maps-search?${parameter}=value`,
        fetch: fetch as typeof globalThis.fetch,
      })

      await expect(provider.execute(executionInput({ query: 'bearing distributors' })))
        .rejects.toMatchObject({ code: 'PROVIDER_CONFIGURATION_INVALID', providerId: 'outscraper' })
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it.each([
    { apiKey: '   ' },
    { apiKey: API_KEY, endpoint: 'http://outscraper.test/google-maps-search' },
  ])('rejects invalid configuration before invoking fetch', async (dependencies) => {
    const fetch = responseFetch({ data: [] })
    const provider = new OutscraperLiveDiscoveryProvider({
      ...dependencies,
      fetch: fetch as typeof globalThis.fetch,
    })

    await expect(provider.execute(executionInput({ query: 'bearing distributors', region: 'US' }))).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_CONFIGURATION_INVALID', providerId: 'outscraper', retryable: false,
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    [202, { data: [] }],
    [200, { status: 'pending' }],
    [200, { status: 'PROCESSING' }],
    [200, { status: 'in_progress' }],
  ])('returns PENDING for an asynchronous provider response', async (status, payload) => {
    const fetch = responseFetch(payload, status)
    const provider = providerFor(fetch)

    await expect(provider.execute(executionInput({ query: 'bearing distributors', region: 'US' }))).resolves.toEqual({
      state: 'PENDING', tenantId: TENANT_ID,
    })
  })

  it('reports malformed JSON as a sanitized response error', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('not json', { status: 200 }))
    const provider = providerFor(fetch)

    await expect(provider.execute(executionInput({ query: 'bearing distributors', region: 'US' }))).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_RESPONSE_INVALID', providerId: 'outscraper', retryable: false,
    })
  })

  it.each([
    [401, 'PROVIDER_AUTHENTICATION_FAILED', false],
    [429, 'PROVIDER_RATE_LIMITED', true],
    [503, 'PROVIDER_UPSTREAM_FAILED', true],
  ] as const)('classifies HTTP %i with shared sanitized provider metadata', async (status, code, retryable) => {
    const fetch = vi.fn().mockResolvedValue(new Response('', { status }))
    const provider = providerFor(fetch)

    await expect(provider.execute(executionInput({ query: 'bearing distributors', region: 'US' }))).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code, providerId: 'outscraper', retryable, statusCode: status,
    })
  })

  it('sanitizes non-abort network failures', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error(`network failed for ${API_KEY}`))
    const provider = providerFor(fetch)

    await expect(provider.execute(executionInput({ query: 'bearing distributors', region: 'US' }))).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_UPSTREAM_FAILED', providerId: 'outscraper', retryable: true,
    })
  })

  it('rejects a pre-aborted signal with a fixed sanitized AbortError before invoking fetch', async () => {
    const fetch = responseFetch({ data: [] })
    const provider = providerFor(fetch)
    const controller = new AbortController()
    controller.abort(`cancelled for ${API_KEY}`)

    const promise = provider.execute(executionInput({ query: 'bearing distributors', region: 'US' }, controller.signal))
    await expect(promise).rejects.toMatchObject({ name: 'AbortError', message: 'The operation was aborted.' })
    await expect(promise).rejects.toSatisfy((error: unknown) => String(error).includes(API_KEY) === false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('forwards the caller signal and replaces upstream abort text with a fixed sanitized AbortError', async () => {
    const controller = new AbortController()
    const aborted = new DOMException(`The operation was aborted for ${API_KEY}`, 'AbortError')
    const fetch = vi.fn().mockRejectedValue(aborted)
    const provider = providerFor(fetch)

    const promise = provider.execute(executionInput({ query: 'bearing distributors', region: 'US' }, controller.signal))
    await expect(promise).rejects.toMatchObject({ name: 'AbortError', message: 'The operation was aborted.' })
    await expect(promise).rejects.toSatisfy((error: unknown) => String(error).includes(API_KEY) === false)
    expect(fetch.mock.calls[0]![1]).toMatchObject({ signal: controller.signal })
  })

  it('rejects a successful payload that echoes the configured API key', async () => {
    const fetch = responseFetch({ data: [], debug: `request used ${API_KEY}` })
    const provider = providerFor(fetch)

    const promise = provider.execute(executionInput({ query: 'bearing distributors', region: 'US' }))
    await expect(promise).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_RESPONSE_INVALID', providerId: 'outscraper', retryable: false,
    })
    await expect(promise).rejects.toSatisfy((error: unknown) =>
      JSON.stringify(error).includes(API_KEY) === false && String(error).includes(API_KEY) === false)
  })

  it.each([
    'part"two',
    'part\\two',
    'part\ntwo',
    'part\ttwo',
  ])('recursively detects a JSON-escaped API key echoed in a nested string: %j', async (apiKey) => {
    const fetch = responseFetch({ data: [{ debug: apiKey }] })
    const provider = providerForApiKey(fetch, apiKey)

    const promise = provider.execute(executionInput({ query: 'bearing distributors' }))
    await expect(promise).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_RESPONSE_INVALID', providerId: 'outscraper', retryable: false,
    })
    await expect(promise).rejects.toSatisfy((error: unknown) => String(error).includes(apiKey) === false)
  })

  it.each([
    ['key/with reserved+chars', 'key%2Fwith%20reserved%2Bchars'],
    ['key with spaces', 'key+with+spaces'],
  ])('rejects a pending payload containing a reversibly encoded API key', async (apiKey, echo) => {
    const fetch = responseFetch({ status: 'pending', data: [{ debug: echo }] })
    const provider = providerForApiKey(fetch, apiKey)

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
      code: 'PROVIDER_RESPONSE_INVALID', providerId: 'outscraper', retryable: false,
    })
  })

  it.each(OBFUSCATED_API_KEY_ECHOES.flatMap((echo) => [
    ['completed', { data: [{ echo }] }],
    ['pending', { status: 'pending', data: [{ echo }] }],
  ] as const))('rejects an obfuscated API key in a %s response: %j', async (_state, payload) => {
    const fetch = responseFetch(payload)
    const provider = providerForApiKey(fetch, OBFUSCATED_API_KEY)

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
      code: 'PROVIDER_RESPONSE_INVALID', providerId: 'outscraper', retryable: false,
    })
  })

  it.each([
    ['123456', 123456],
    ['true', true],
    ['null', null],
  ])('detects an API key echoed as the serialized JSON primitive %j', async (apiKey, payload) => {
    const fetch = responseFetch({ data: [{ debug: payload }] })
    const provider = providerForApiKey(fetch, apiKey)

    await expect(provider.execute(executionInput({ query: 'bearing distributors' }))).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_RESPONSE_INVALID', providerId: 'outscraper', retryable: false,
    })
  })

  it('does not expose API keys through URLs, successful results, or serialized errors', async () => {
    const successFetch = responseFetch({ data: [] })
    const successProvider = providerFor(successFetch)
    const result = await successProvider.execute(executionInput({ query: 'bearing distributors', region: 'US' }))

    expect(JSON.stringify(result)).not.toContain(API_KEY)
    expect(String(successFetch.mock.calls[0]![0])).not.toContain(API_KEY)

    const failedProvider = providerFor(vi.fn().mockRejectedValue(new Error(API_KEY)))
    await expect(failedProvider.execute(executionInput({ query: 'bearing distributors', region: 'US' }))).rejects.toSatisfy((error: unknown) =>
      JSON.stringify(error).includes(API_KEY) === false && String(error).includes(API_KEY) === false)
  })
})

function providerFor(fetch: ReturnType<typeof vi.fn>) {
  return providerForApiKey(fetch, API_KEY)
}

function providerForApiKey(fetch: ReturnType<typeof vi.fn>, apiKey: string) {
  return new OutscraperLiveDiscoveryProvider({
    apiKey,
    endpoint: 'https://outscraper.test/google-maps-search',
    fetch: fetch as typeof globalThis.fetch,
  })
}

function responseFetch(payload: unknown, status = 200) {
  return vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  }))
}

function executionInput(request: unknown, signal = new AbortController().signal) {
  return {
    tenantId: TENANT_ID,
    providerRequestId: 'os-request-1',
    requestFingerprint: 'a'.repeat(64),
    requestedAt: '2026-08-11T01:00:00.000Z',
    request,
    signal,
  }
}
