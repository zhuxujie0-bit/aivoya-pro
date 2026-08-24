import {
  DesktopLoginRequestSchema,
  MeResponseSchema,
  type DesktopLoginRequest,
  type MeResponse,
} from '@aivoya/contracts'
import { ApiError } from '@aivoya/api-client'

export interface WebSessionLoginResult {
  readonly sessionToken: string
  readonly principal: MeResponse
}

export interface WebSessionAuthClient {
  login(input: DesktopLoginRequest): Promise<WebSessionLoginResult>
  restore(sessionToken: string): Promise<MeResponse>
  logout(sessionToken: string): Promise<void>
}

export function createWebSessionAuthClient(input: {
  readonly baseUrl: string
  readonly fetchImpl?: typeof fetch
}): WebSessionAuthClient {
  const baseUrl = input.baseUrl.replace(/\/+$/u, '')
  const fetchImpl = input.fetchImpl ?? fetch

  const restore = async (sessionToken: string): Promise<MeResponse> => {
    const response = await fetchImpl(`${baseUrl}/me`, {
      method: 'GET',
      headers: authHeaders(sessionToken),
    })
    if (!response.ok) throw await apiError(response)
    const parsed = MeResponseSchema.safeParse(await response.json())
    if (!parsed.success) throw new ApiError(502, 'AUTH_WEB_SESSION_INVALID', 'Invalid session response')
    return parsed.data
  }

  return {
    login: async (value) => {
      const login = DesktopLoginRequestSchema.parse(value)
      const response = await fetchImpl(`${baseUrl}/dev/login`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(login),
      })
      if (!response.ok) throw await apiError(response)
      const sessionToken = readSessionToken(response.headers)
      const principal = await restore(sessionToken)
      return { sessionToken, principal }
    },
    restore,
    logout: async (sessionToken) => {
      const response = await fetchImpl(`${baseUrl}/auth/logout`, {
        method: 'POST',
        headers: authHeaders(sessionToken),
      })
      if (!response.ok) throw await apiError(response)
    },
  }
}

function authHeaders(sessionToken: string): Record<string, string> {
  return {
    Accept: 'application/json',
    Cookie: `__Host-aivoya_session=${sessionToken}`,
  }
}

function readSessionToken(headers: Headers): string {
  const withSetCookie = headers as Headers & { getSetCookie?: () => string[] }
  const values = typeof withSetCookie.getSetCookie === 'function'
    ? withSetCookie.getSetCookie()
    : [headers.get('set-cookie')].filter((value): value is string => value !== null)

  for (const value of values) {
    const segments = value.split(';').map((segment) => segment.trim())
    const [pair = '', ...attributes] = segments
    const separator = pair.indexOf('=')
    if (separator < 1) continue
    const name = pair.slice(0, separator)
    const sessionToken = pair.slice(separator + 1)
    const normalized = attributes.map((attribute) => attribute.toLowerCase())
    const secure = normalized.includes('secure')
    const httpOnly = normalized.includes('httponly')
    const path = normalized.find((attribute) => attribute.startsWith('path='))?.slice(5)
    const tokenValid = sessionToken.length >= 1
      && sessionToken.length <= 256
      && /^[\x21-\x3A\x3C-\x7E]+$/u.test(sessionToken)
    if (name === '__Host-aivoya_session' && tokenValid && secure && httpOnly && path === '/') {
      return sessionToken
    }
  }

  throw new ApiError(502, 'AUTH_WEB_SESSION_INVALID', 'Invalid session cookie')
}

async function apiError(response: Response): Promise<ApiError> {
  const body = await response.json().catch(() => undefined) as {
    readonly code?: unknown
    readonly message?: unknown
  } | undefined
  return new ApiError(
    response.status,
    typeof body?.code === 'string' ? body.code : 'HTTP_ERROR',
    typeof body?.message === 'string' ? body.message : `HTTP ${response.status}`,
  )
}
