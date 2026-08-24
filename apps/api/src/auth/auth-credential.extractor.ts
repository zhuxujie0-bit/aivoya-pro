import type { Request } from 'express'
import { extractSessionToken } from './session-cookie.extractor.js'

export type ExtractedAuthCredential =
  | Readonly<{ kind: 'cookie_session'; token: string }>
  | Readonly<{ kind: 'desktop_access'; token: string }>

export function extractAuthCredential(request: Request): ExtractedAuthCredential | null {
  const authorization = request.headers.authorization
  if (authorization !== undefined) {
    if (Array.isArray(authorization)) return null
    const match = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(authorization)
    return match?.[1] ? { kind: 'desktop_access', token: match[1] } : null
  }
  const token = extractSessionToken(request)
  return token ? { kind: 'cookie_session', token } : null
}
