import type { DesktopSessionResponse, MeResponse } from '@aivoya/contracts'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDesktopApiRuntime } from './desktop-api.js'
import type { SafeStorageAdapter } from './credential-store.js'

const baseUrl = 'https://aivoya.szyqai.com/api/v1'
const principal: MeResponse = {
  user: { id: '10000000-0000-4000-8000-000000000001', email: 'admin@aivoya.local', displayName: 'Admin', locale: 'zh-CN' },
  tenant: { id: '10000000-0000-4000-8000-000000000002', slug: 'aivoya', name: 'Aivoya', timezone: 'Asia/Shanghai', locale: 'zh-CN', accountManagerName: null, accountManagerEmail: null },
  membership: { id: '10000000-0000-4000-8000-000000000003', roles: ['owner'] },
  permissions: [],
  subscription: null,
  entitlements: [],
  sessionExpiresAt: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
}
const tokenSession: DesktopSessionResponse = {
  accessToken: 'a'.repeat(64),
  accessExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
  refreshToken: 'r'.repeat(64),
  refreshExpiresAt: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
  principal,
}

function safeStorage(): SafeStorageAdapter {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(`encrypted:${value}`),
    decryptString: (value) => value.toString().replace(/^encrypted:/u, ''),
  }
}

async function runtime(fetchImpl: typeof fetch) {
  const directory = await mkdtemp(join(tmpdir(), 'aivoya-desktop-api-'))
  return createDesktopApiRuntime({
    baseUrl,
    credentialPath: join(directory, 'credential.json'),
    safeStorage: safeStorage(),
    fetchImpl,
  })
}

describe('createDesktopApiRuntime', () => {
  it('sends only a bearer token for business requests after formal desktop login', async () => {
    const protectedHeaders: Headers[] = []
    const api = await runtime(async (url, init) => {
      if (String(url).endsWith('/auth/desktop/login')) return Response.json(tokenSession)
      protectedHeaders.push(new Headers(init?.headers))
      return Response.json({ items: [], nextCursor: null })
    })

    await api.session.login({ email: 'admin@aivoya.local', password: 'a-secure-password', remember: false })
    await api.authenticated(() => api.leads.listLeads({ limit: 1 }))

    expect(protectedHeaders[0]?.get('authorization')).toBe(`Bearer ${tokenSession.accessToken}`)
    expect(protectedHeaders[0]?.has('cookie')).toBe(false)
  })

  it('sends only the web cookie for business requests after the exact online fallback', async () => {
    const sessionToken = 'w'.repeat(64)
    const protectedHeaders: Headers[] = []
    const api = await runtime(async (url, init) => {
      const path = new URL(String(url)).pathname
      if (path.endsWith('/auth/desktop/login')) {
        return Response.json({
          message: 'Cannot POST /api/v1/auth/desktop/login',
          error: 'Not Found',
          statusCode: 404,
        }, { status: 404 })
      }
      if (path.endsWith('/dev/login')) {
        return new Response(null, {
          status: 204,
          headers: {
            'Set-Cookie': `__Host-aivoya_session=${sessionToken}; Path=/; HttpOnly; Secure; SameSite=Lax`,
          },
        })
      }
      if (path.endsWith('/me')) return Response.json(principal)
      protectedHeaders.push(new Headers(init?.headers))
      return Response.json({ items: [], nextCursor: null })
    })

    await api.session.login({ email: 'admin@aivoya.local', password: 'a-secure-password', remember: false })
    await api.authenticated(() => api.leads.listLeads({ limit: 1 }))

    expect(protectedHeaders[0]?.get('cookie')).toBe(`__Host-aivoya_session=${sessionToken}`)
    expect(protectedHeaders[0]?.has('authorization')).toBe(false)
  })

  it('does not retry a web-session business request after a 401', async () => {
    const sessionToken = 'w'.repeat(64)
    let leadRequests = 0
    const api = await runtime(async (url) => {
      const path = new URL(String(url)).pathname
      if (path.endsWith('/auth/desktop/login')) {
        return Response.json({ message: 'Cannot POST /api/v1/auth/desktop/login' }, { status: 404 })
      }
      if (path.endsWith('/dev/login')) {
        return new Response(null, {
          status: 204,
          headers: { 'Set-Cookie': `__Host-aivoya_session=${sessionToken}; Path=/; HttpOnly; Secure` },
        })
      }
      if (path.endsWith('/me')) return Response.json(principal)
      leadRequests += 1
      return Response.json({ code: 'AUTH_REQUIRED' }, { status: 401 })
    })

    await api.session.login({ email: 'admin@aivoya.local', password: 'a-secure-password', remember: false })
    await expect(api.authenticated(() => api.leads.listLeads({ limit: 1 }))).rejects.toMatchObject({ status: 401 })

    expect(leadRequests).toBe(1)
    expect(api.session.state()).toMatchObject({ signedIn: false })
  })
})
