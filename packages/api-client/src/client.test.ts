import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ApiError } from './api-error.js'
import { createApiClient } from './client.js'

describe('createApiClient', () => {
  it('reads the current main-process cookie header for each request', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'one' }))
    let cookieHeader: string | undefined = '__Host-aivoya_session=web-session-token'
    const client = createApiClient({
      baseUrl: 'https://aivoya.szyqai.com/api/v1',
      fetchImpl,
      getCookieHeader: () => cookieHeader,
    })

    await client.get('/me', z.object({ id: z.string() }))
    cookieHeader = undefined
    await client.get('/me', z.object({ id: z.string() }))

    expect(fetchImpl.mock.calls[0]?.[1]?.headers).toMatchObject({
      Cookie: '__Host-aivoya_session=web-session-token',
    })
    expect(fetchImpl.mock.calls[1]?.[1]?.headers).not.toHaveProperty('Cookie')
  })

  it('injects the current desktop bearer token while preserving cookie credentials', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'one' }))
    let accessToken: string | undefined = 'desktop-access-token'
    const client = createApiClient({
      baseUrl: 'http://127.0.0.1:3355/api/v1',
      fetchImpl,
      getAccessToken: () => accessToken,
    })

    await client.get('/me', z.object({ id: z.string() }))
    accessToken = undefined
    await client.get('/me', z.object({ id: z.string() }))

    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      credentials: 'include',
      headers: { Accept: 'application/json', Authorization: 'Bearer desktop-access-token' },
    })
    expect(fetchImpl.mock.calls[1]?.[1]).toMatchObject({
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
  })

  it('normalizes URL, includes credentials, and sends JSON headers and an idempotency key', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'one' }))
    const client = createApiClient({ baseUrl: 'http://127.0.0.1:3355/api/v1/', fetchImpl })

    await expect(client.post('/items', z.object({ id: z.string() }), {
      body: { name: 'A' },
      idempotencyKey: 'create-item-one',
    })).resolves.toEqual({ id: 'one' })

    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:3355/api/v1/items', {
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'create-item-one',
      },
      body: JSON.stringify({ name: 'A' }),
    })
  })

  it('omits optional request headers and body when they are not supplied', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'one' }))
    const client = createApiClient({ baseUrl: 'http://127.0.0.1:3355/api/v1', fetchImpl })

    await client.get('me', z.object({ id: z.string() }))

    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:3355/api/v1/me', {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
  })

  it('validates JSON responses with the supplied Zod schema', async () => {
    const client = createApiClient({
      baseUrl: 'http://127.0.0.1:3355/api/v1',
      fetchImpl: async () => Response.json({ wrong: true }),
    })

    await expect(client.get('/me', z.object({ id: z.string() }))).rejects.toThrow(/response schema/)
  })

  it('validates text responses with the supplied Zod schema', async () => {
    const client = createApiClient({
      baseUrl: 'http://127.0.0.1:3355/api/v1',
      fetchImpl: async () => new Response('ready', { headers: { 'content-type': 'text/plain' } }),
    })

    await expect(client.get('/health', z.literal('ready'))).resolves.toBe('ready')
  })

  it('passes an empty 204 response to the supplied Zod schema as undefined', async () => {
    const client = createApiClient({
      baseUrl: 'http://127.0.0.1:3355/api/v1',
      fetchImpl: async () => new Response(null, { status: 204 }),
    })

    await expect(client.post('/logout', z.undefined())).resolves.toBeUndefined()
  })

  it.each([
    ['patch', 'PATCH'],
    ['put', 'PUT'],
    ['delete', 'DELETE'],
  ] as const)('sends a JSON body with %s requests', async (method, expectedMethod) => {
    const fetchImpl = vi.fn(async () => Response.json({ version: 2 }))
    const client = createApiClient({ baseUrl: 'http://127.0.0.1:3355/api/v1', fetchImpl })

    await client[method]('/items/one', z.object({ version: z.number() }), {
      body: { version: 1 },
      idempotencyKey: `${method}-item-one`,
    })

    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:3355/api/v1/items/one', {
      method: expectedMethod,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': `${method}-item-one`,
      },
      body: JSON.stringify({ version: 1 }),
    })
  })

  it('supports an empty DELETE response', async () => {
    const client = createApiClient({
      baseUrl: 'http://127.0.0.1:3355/api/v1',
      fetchImpl: async () => new Response(null, { status: 204 }),
    })

    await expect(client.delete('/uploads/one', z.undefined(), {
      idempotencyKey: 'abort-upload-one',
    })).resolves.toBeUndefined()
  })

  it('maps a JSON non-success response to ApiError', async () => {
    const client = createApiClient({
      baseUrl: 'http://127.0.0.1:3355/api/v1',
      fetchImpl: async () => Response.json({ code: 'NO_SESSION', message: 'Sign in' }, { status: 401 }),
    })

    let thrown: unknown
    try {
      await client.get('/me', z.unknown())
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(ApiError)
    expect(thrown).toMatchObject({
      name: 'ApiError',
      status: 401,
      code: 'NO_SESSION',
      message: 'Sign in',
    } satisfies ApiError)
  })

  it('maps a text non-success response to ApiError with a fallback code', async () => {
    const client = createApiClient({
      baseUrl: 'http://127.0.0.1:3355/api/v1',
      fetchImpl: async () => new Response('Service unavailable', { status: 503 }),
    })

    await expect(client.get('/status', z.unknown())).rejects.toMatchObject({
      status: 503,
      code: 'HTTP_ERROR',
      message: 'Service unavailable',
    } satisfies ApiError)
  })

  it('forwards an external abort signal to fetch', async () => {
    const controller = new AbortController()
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBe(controller.signal)
      return Response.json({ id: 'one' })
    })
    const client = createApiClient({ baseUrl: 'http://127.0.0.1:3355/api/v1', fetchImpl })

    await client.get('/me', z.object({ id: z.string() }), { signal: controller.signal })
  })

  it('aborts the fetch signal when a timeout elapses', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
      }))
      const client = createApiClient({ baseUrl: 'http://127.0.0.1:3355/api/v1', fetchImpl })
      const request = client.get('/me', z.object({ id: z.string() }), { timeoutMs: 25 })
      const rejection = expect(request).rejects.toBeDefined()

      await vi.advanceTimersByTimeAsync(25)

      await rejection
      expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})
