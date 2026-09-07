import type { ZodType } from 'zod'
import { ApiError } from './api-error.js'

export interface ApiClientOptions {
  readonly baseUrl: string
  readonly fetchImpl?: typeof fetch
  readonly getAccessToken?: () => string | undefined
  readonly getCookieHeader?: () => string | undefined
}

export interface RequestOptions {
  readonly body?: unknown
  readonly idempotencyKey?: string
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  readonly cache?: RequestCache
}

export type RequestControlOptions = Pick<RequestOptions, 'signal' | 'timeoutMs' | 'cache'>
export type CommandOptions = RequestControlOptions & Readonly<{ idempotencyKey: string }>

export function appendQuery(path: string, query: object = {}): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.append(key, String(value))
  }
  const encoded = search.toString()
  return encoded.length === 0 ? path : `${path}?${encoded}`
}

export function requestWithBody(body: unknown, options: RequestControlOptions | CommandOptions = {}): RequestOptions {
  return { ...options, body }
}

export interface ApiClient {
  get<T>(path: string, schema: ZodType<T>, options?: RequestOptions): Promise<T>
  post<T>(path: string, schema: ZodType<T>, options?: RequestOptions): Promise<T>
  put<T>(path: string, schema: ZodType<T>, options?: RequestOptions): Promise<T>
  patch<T>(path: string, schema: ZodType<T>, options?: RequestOptions): Promise<T>
  delete<T>(path: string, schema: ZodType<T>, options?: RequestOptions): Promise<T>
}

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

async function readBody(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined

  const text = await response.text()
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!contentType.includes('json')) return text

  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function errorDetails(value: unknown, status: number): ApiError {
  if (typeof value === 'object' && value !== null) {
    const error = value as { code?: unknown; message?: unknown }
    return new ApiError(
      status,
      typeof error.code === 'string' ? error.code : 'HTTP_ERROR',
      typeof error.message === 'string' ? error.message : `HTTP ${status}`,
    )
  }

  return new ApiError(status, 'HTTP_ERROR', typeof value === 'string' && value ? value : `HTTP ${status}`)
}

function requestSignal(options: RequestOptions): {
  readonly signal: AbortSignal | undefined
  readonly dispose: () => void
} {
  if (options.timeoutMs === undefined) {
    return { signal: options.signal, dispose: () => {} }
  }

  const controller = new AbortController()
  const abortFromCaller = () => controller.abort(options.signal?.reason)
  if (options.signal?.aborted) abortFromCaller()
  else options.signal?.addEventListener('abort', abortFromCaller, { once: true })

  const timer = setTimeout(() => controller.abort(new Error('Request timed out')), options.timeoutMs)
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abortFromCaller)
    },
  }
}

export function createApiClient({
  baseUrl,
  fetchImpl = fetch,
  getAccessToken,
  getCookieHeader,
}: ApiClientOptions): ApiClient {
  async function request<T>(
    method: HttpMethod,
    path: string,
    schema: ZodType<T>,
    options: RequestOptions = {},
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' }
    const accessToken = getAccessToken?.()
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`
    const cookieHeader = getCookieHeader?.()
    if (cookieHeader) headers.Cookie = cookieHeader
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey

    const requestAbort = requestSignal(options)
    const init: RequestInit = {
      method,
      credentials: 'include',
      headers,
      ...(options.cache === undefined ? {} : { cache: options.cache }),
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      ...(requestAbort.signal === undefined ? {} : { signal: requestAbort.signal }),
    }

    try {
      const response = await fetchImpl(joinUrl(baseUrl, path), init)
      const value = await readBody(response)
      if (!response.ok) throw errorDetails(value, response.status)

      const parsed = schema.safeParse(value)
      if (!parsed.success) throw new Error(`API response schema mismatch: ${parsed.error.message}`)
      return parsed.data
    } finally {
      requestAbort.dispose()
    }
  }

  return {
    get: (path, schema, options) => request('GET', path, schema, options),
    post: (path, schema, options) => request('POST', path, schema, options),
    put: (path, schema, options) => request('PUT', path, schema, options),
    patch: (path, schema, options) => request('PATCH', path, schema, options),
    delete: (path, schema, options) => request('DELETE', path, schema, options),
  }
}
