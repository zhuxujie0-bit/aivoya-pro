import { describe, expect, it } from 'vitest'
import {
  createOpaqueSessionToken,
  digestSessionToken,
} from './session-token.js'
import { sessionCookieName, sessionCookieOptions } from './session-cookie.js'

describe('opaque session credentials', () => {
  it('creates 256 random bits and stores only a deterministic SHA-256 digest', () => {
    const first = createOpaqueSessionToken()
    const second = createOpaqueSessionToken()
    expect(Buffer.from(first, 'base64url')).toHaveLength(32)
    expect(first).not.toBe(second)
    expect(digestSessionToken(first)).toHaveLength(32)
    expect(digestSessionToken(first)).toEqual(digestSessionToken(first))
  })
  it('uses host-only secure cookie rules on HTTPS', () => {
    expect(sessionCookieName(false)).toBe('aivoya_session')
    expect(sessionCookieName(true)).toBe('__Host-aivoya_session')
    expect(sessionCookieOptions(true, true)).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 2_592_000_000,
    })
    expect(sessionCookieOptions(true, true)).not.toHaveProperty('domain')
    expect(sessionCookieOptions(false, false)).not.toHaveProperty('maxAge')
  })
})
