import { ApiError } from '@aivoya/api-client'
import type { DesktopSessionResponse, MeResponse } from '@aivoya/contracts'
import { describe, expect, it, vi } from 'vitest'
import { DesktopSession, type AuthCredentialRepository } from './desktop-session.js'
import type { StoredAuthCredential } from './credential-store.js'

const now = new Date('2026-08-12T10:00:00.000Z')
const principal: MeResponse = {
  user: { id: '10000000-0000-4000-8000-000000000001', email: 'admin@aivoya.local', displayName: 'Admin', locale: 'zh-CN' },
  tenant: { id: '10000000-0000-4000-8000-000000000002', slug: 'aivoya', name: 'Aivoya', timezone: 'Asia/Shanghai', locale: 'zh-CN', accountManagerName: null, accountManagerEmail: null },
  membership: { id: '10000000-0000-4000-8000-000000000003', roles: ['owner'] },
  permissions: [],
  subscription: null,
  entitlements: [],
  sessionExpiresAt: '2026-09-01T00:00:00.000Z',
}

function response(suffix: string): DesktopSessionResponse {
  return {
    accessToken: `access-${suffix}`.padEnd(40, 'a'),
    accessExpiresAt: '2026-08-12T10:15:00.000Z',
    refreshToken: `refresh-${suffix}`.padEnd(40, 'r'),
    refreshExpiresAt: '2026-09-01T00:00:00.000Z',
    principal,
  }
}

function repository(initial: StoredAuthCredential | null = null): AuthCredentialRepository {
  let value = initial
  return {
    secureStorageUnavailable: false,
    load: vi.fn(async () => value),
    save: vi.fn(async (next) => { value = next }),
    clear: vi.fn(async () => { value = null }),
  }
}

function clients() {
  return {
    desktop: { login: vi.fn(), refresh: vi.fn(), logout: vi.fn() },
    web: { login: vi.fn(), restore: vi.fn(), logout: vi.fn() },
  }
}

describe('DesktopSession', () => {
  it('uses formal desktop login without calling the web fallback', async () => {
    const auth = clients()
    auth.desktop.login.mockResolvedValue(response('login'))
    const credentials = repository()
    const session = new DesktopSession(auth.desktop, auth.web, credentials, () => now)

    await session.login({ email: 'admin@aivoya.local', password: 'a-secure-password', remember: true })

    expect(auth.web.login).not.toHaveBeenCalled()
    expect(credentials.save).toHaveBeenCalledWith({
      mode: 'desktop_token',
      refreshToken: response('login').refreshToken,
      expiresAt: response('login').refreshExpiresAt,
    }, true)
    expect(session.currentAccessToken()).toBe(response('login').accessToken)
    expect(session.currentCookieHeader()).toBeUndefined()
  })

  it('falls back only when the formal online desktop route is missing', async () => {
    const auth = clients()
    auth.desktop.login.mockRejectedValue(new ApiError(
      404,
      'HTTP_ERROR',
      'Cannot POST /api/v1/auth/desktop/login',
    ))
    auth.web.login.mockResolvedValue({ sessionToken: 'w'.repeat(64), principal })
    const credentials = repository()
    const session = new DesktopSession(auth.desktop, auth.web, credentials, () => now)

    const state = await session.login({
      email: 'admin@aivoya.local',
      password: 'a-secure-password',
      remember: false,
    })

    expect(credentials.save).toHaveBeenCalledWith({
      mode: 'web_session',
      sessionToken: 'w'.repeat(64),
      expiresAt: principal.sessionExpiresAt,
    }, false)
    expect(session.currentAccessToken()).toBeUndefined()
    expect(session.currentCookieHeader()).toBe(`__Host-aivoya_session=${'w'.repeat(64)}`)
    expect(state).toMatchObject({ signedIn: true, principal, accessExpiresAt: principal.sessionExpiresAt })
    expect(JSON.stringify(state)).not.toContain('w'.repeat(32))
  })

  it.each([
    ['credentials', new ApiError(401, 'AUTH_INVALID_CREDENTIALS', 'HTTP 401')],
    ['permission', new ApiError(403, 'AUTH_FORBIDDEN', 'HTTP 403')],
    ['tenant', new ApiError(409, 'AUTH_TENANT_REQUIRED', 'HTTP 409')],
    ['rate limit', new ApiError(429, 'RATE_LIMITED', 'HTTP 429')],
    ['server', new ApiError(500, 'HTTP_ERROR', 'HTTP 500')],
    ['generic 404', new ApiError(404, 'HTTP_ERROR', 'Not found')],
    ['network', new TypeError('fetch failed')],
  ])('does not fall back for %s failures', async (_name, error) => {
    const auth = clients()
    auth.desktop.login.mockRejectedValue(error)
    const session = new DesktopSession(auth.desktop, auth.web, repository(), () => now)

    await expect(session.login({
      email: 'admin@aivoya.local',
      password: 'a-secure-password',
      remember: true,
    })).rejects.toBe(error)
    expect(auth.web.login).not.toHaveBeenCalled()
  })

  it('coalesces concurrent desktop refreshes and exposes no credentials in state', async () => {
    const auth = clients()
    auth.desktop.refresh.mockResolvedValue(response('rotated'))
    const credentials = repository({
      mode: 'desktop_token',
      refreshToken: 'stored-refresh'.padEnd(40, 'r'),
      expiresAt: '2026-09-01T00:00:00.000Z',
    })
    const session = new DesktopSession(auth.desktop, auth.web, credentials, () => now)

    await Promise.all([session.ensureAuthenticated(), session.ensureAuthenticated()])

    expect(auth.desktop.refresh).toHaveBeenCalledTimes(1)
    expect(session.currentAccessToken()).toBe(response('rotated').accessToken)
    expect(JSON.stringify(session.state())).not.toMatch(/access-|refresh-/u)
  })

  it('restores a stored web session and clears it after an unauthorized response', async () => {
    const auth = clients()
    auth.web.restore.mockResolvedValue(principal)
    const credentials = repository({
      mode: 'web_session',
      sessionToken: 's'.repeat(64),
      expiresAt: principal.sessionExpiresAt,
    })
    const session = new DesktopSession(auth.desktop, auth.web, credentials, () => now)

    await session.restore()
    expect(auth.web.restore).toHaveBeenCalledWith('s'.repeat(64))
    await expect(session.handleUnauthorized()).resolves.toBe(false)
    expect(credentials.clear).toHaveBeenCalled()
    expect(session.state()).toMatchObject({ signedIn: false })
  })

  it('refreshes a desktop session once after an unauthorized response', async () => {
    const auth = clients()
    auth.desktop.refresh.mockResolvedValueOnce(response('initial')).mockResolvedValueOnce(response('retry'))
    const session = new DesktopSession(auth.desktop, auth.web, repository({
      mode: 'desktop_token',
      refreshToken: 'stored-refresh'.padEnd(40, 'r'),
      expiresAt: '2026-09-01T00:00:00.000Z',
    }), () => now)

    await session.restore()
    await expect(session.handleUnauthorized()).resolves.toBe(true)
    expect(auth.desktop.refresh).toHaveBeenCalledTimes(2)
    expect(session.currentAccessToken()).toBe(response('retry').accessToken)
  })

  it.each(['desktop_token', 'web_session'] as const)('logs out the %s mode and always clears locally', async (mode) => {
    const auth = clients()
    auth.desktop.logout.mockRejectedValue(new Error('offline'))
    auth.web.logout.mockRejectedValue(new Error('offline'))
    const credential: StoredAuthCredential = mode === 'desktop_token'
      ? { mode, refreshToken: 'r'.repeat(64), expiresAt: '2026-09-01T00:00:00.000Z' }
      : { mode, sessionToken: 'w'.repeat(64), expiresAt: '2026-09-01T00:00:00.000Z' }
    const credentials = repository(credential)
    const session = new DesktopSession(auth.desktop, auth.web, credentials, () => now)

    await expect(session.logout()).rejects.toThrow('offline')
    expect(credentials.clear).toHaveBeenCalled()
    if (mode === 'desktop_token') expect(auth.desktop.logout).toHaveBeenCalledWith('r'.repeat(64))
    else expect(auth.web.logout).toHaveBeenCalledWith('w'.repeat(64))
  })
})
