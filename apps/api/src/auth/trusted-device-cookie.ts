import type { CookieOptions, Request } from 'express'

export function trustedDeviceCookieName(secure: boolean): string {
  return secure ? '__Host-aivoya_trusted_device' : 'aivoya_trusted_device'
}

export function trustedDeviceCookieOptions(secure: boolean): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1_000,
  }
}

export function extractTrustedDeviceToken(request: Request): string | undefined {
  const secure = request.cookies?.['__Host-aivoya_trusted_device']
  const development = request.cookies?.aivoya_trusted_device
  const token = typeof secure === 'string' ? secure : development
  return typeof token === 'string' && token.length <= 256 ? token : undefined
}
