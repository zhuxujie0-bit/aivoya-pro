import type { Request } from 'express'

export function extractSessionToken(request: Request): string | null {
  const secure = request.cookies?.['__Host-aivoya_session']
  const development = request.cookies?.aivoya_session
  const token = typeof secure === 'string' ? secure : development
  return typeof token === 'string' && token.length <= 256 ? token : null
}
