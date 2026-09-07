import type { MeResponse } from '@aivoya/contracts'
import { ApiError } from '@aivoya/api-client'
import { describe, expect, it } from 'vitest'
import { createWebSessionAuthClient } from './web-session-auth.js'

const baseUrl = 'https://aivoya.szyqai.com/api/v1'
const sessionToken = 'w'.repeat(64)
const principal: MeResponse = {
  user: {
    id: '10000000-0000-4000-8000-000000000001',
    email: 'admin@aivoya.local',
    displayName: 'Aivoya Admin',
    locale: 'zh-CN',
  },
  tenant: {
    id: '10000000-0000-4000-8000-000000000002',
    slug: 'aivoya',
    name: 'Aivoya',
    timezone: 'Asia/Shanghai',
    locale: 'zh-CN',
    accountManagerName: null,
    accountManagerEmail: null,
  },
  membership: {
    id: '10000000-0000-4000-8000-000000000003',
    roles: ['owner'],
  },
  permissions: [],
  subscription: null,
  entitlements: [],
  sessionExpiresAt: '2026-09-12T10:00:00.000Z',
}

function cookie(value = sessionToken): string {
  return `__Host-aivoya_session=${value}; Path=/; HttpOnly; Secure; SameSite=Lax`
}

describe('WebSessionAuthClient', () => {
  it('exchanges valid credentials for a validated online principal and session token', async () => {
    const requests: Array<{ url: string; init: RequestInit | undefined }> = []
    const client = createWebSessionAuthClient({
      baseUrl,
      fetchImpl: async (url, init) => {
        requests.push({ url: String(url), init })
        if (String(url).endsWith('/dev/login')) {
          return new Response(null, { status: 204, headers: { 'Set-Cookie': cookie() } })
        }
        return Response.json(principal)
      },
    })

    await expect(client.login({
      email: 'admin@aivoya.local',
      password: 'a-secure-admin-password',
      remember: true,
    })).resolves.toEqual({ sessionToken, principal })

    expect(requests).toEqual([
      {
        url: `${baseUrl}/dev/login`,
        init: {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'admin@aivoya.local',
            password: 'a-secure-admin-password',
            remember: true,
          }),
        },
      },
      {
        url: `${baseUrl}/me`,
        init: {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Cookie: `__Host-aivoya_session=${sessionToken}`,
          },
        },
      },
    ])
  })

  it('maps online credential rejection to an ApiError', async () => {
    const client = createWebSessionAuthClient({
      baseUrl,
      fetchImpl: async () => Response.json(
        { code: 'AUTH_INVALID_CREDENTIALS' },
        { status: 401 },
      ),
    })

    await expect(client.login({
      email: 'admin@aivoya.local',
      password: 'an-invalid-password',
      remember: false,
    })).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS',
    } satisfies Partial<ApiError>)
  })

  it.each([
    ['missing Secure', `__Host-aivoya_session=${sessionToken}; Path=/; HttpOnly`],
    ['missing HttpOnly', `__Host-aivoya_session=${sessionToken}; Path=/; Secure`],
    ['wrong Path', `__Host-aivoya_session=${sessionToken}; Path=/system; HttpOnly; Secure`],
    ['wrong name', `aivoya_session=${sessionToken}; Path=/; HttpOnly; Secure`],
    ['overlong token', cookie('x'.repeat(257))],
  ])('rejects a %s session cookie', async (_name, setCookie) => {
    const client = createWebSessionAuthClient({
      baseUrl,
      fetchImpl: async () => new Response(null, {
        status: 204,
        headers: { 'Set-Cookie': setCookie },
      }),
    })

    await expect(client.login({
      email: 'admin@aivoya.local',
      password: 'a-secure-admin-password',
      remember: false,
    })).rejects.toMatchObject({
      status: 502,
      code: 'AUTH_WEB_SESSION_INVALID',
    } satisfies Partial<ApiError>)
  })

  it('restores and logs out with the fixed secure cookie pair', async () => {
    const requests: Array<{ url: string; init: RequestInit | undefined }> = []
    const client = createWebSessionAuthClient({
      baseUrl,
      fetchImpl: async (url, init) => {
        requests.push({ url: String(url), init })
        return String(url).endsWith('/me')
          ? Response.json(principal)
          : new Response(null, { status: 204 })
      },
    })

    await expect(client.restore(sessionToken)).resolves.toEqual(principal)
    await expect(client.logout(sessionToken)).resolves.toBeUndefined()

    expect(requests).toEqual([
      {
        url: `${baseUrl}/me`,
        init: {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Cookie: `__Host-aivoya_session=${sessionToken}`,
          },
        },
      },
      {
        url: `${baseUrl}/auth/logout`,
        init: {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            Cookie: `__Host-aivoya_session=${sessionToken}`,
          },
        },
      },
    ])
  })
})
