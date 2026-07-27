import type { CookieOptions } from 'express'
export function sessionCookieName(secure: boolean): string {
  return secure ? '__Host-aivoya_session' : 'aivoya_session'
}
export function sessionCookieOptions(
  secure: boolean,
  remember: boolean,
): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    ...(remember ? { maxAge: 30 * 24 * 60 * 60 * 1000 } : {}),
  }
}
