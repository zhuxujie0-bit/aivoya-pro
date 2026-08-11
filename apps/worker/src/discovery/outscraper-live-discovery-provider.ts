import {
  type BuyerDiscoveryProviderPort,
  type BuyerDiscoveryProviderResult,
} from './buyer-discovery-shadow-orchestrator.js'
import {
  classifyLiveProviderStatus,
  LiveDiscoveryProviderError,
} from './live-discovery-provider-error.js'

const DEFAULT_OUTSCRAPER_ENDPOINT = 'https://api.outscraper.cloud/google-maps-search'
const DEFAULT_OUTSCRAPER_LIMIT = 25
const OUTSCRAPER_LICENSE = 'Outscraper Google Maps API response; retain only normalized fields permitted by provider agreement.'
const OUTSCRAPER_FIELDS = [
  'place_id', 'name', 'full_address', 'city', 'state', 'country',
  'site', 'phone', 'type', 'rating', 'reviews',
] as const
const CREDENTIAL_PARAMETER_NAMES = new Set([
  'key', 'apikey', 'xapikey', 'privatekey', 'secretkey', 'accesskey', 'accesskeyid',
  'token', 'accesstoken', 'refreshtoken', 'idtoken', 'authorization', 'auth',
  'secret', 'clientsecret', 'credential', 'credentials', 'password', 'passwd',
])

type OutscraperField = typeof OUTSCRAPER_FIELDS[number]

interface OutscraperRequest {
  query: string
  region?: string
  limit: number
  fields: readonly OutscraperField[]
}

interface OutscraperConfiguration {
  apiKey: string
  endpoint: URL
  fetch: typeof globalThis.fetch
}

export interface OutscraperLiveDiscoveryProviderDependencies {
  apiKey: string
  endpoint?: string
  fetch: typeof globalThis.fetch
  now?: () => string
}

export class OutscraperLiveDiscoveryProvider implements BuyerDiscoveryProviderPort {
  readonly providerId = 'outscraper' as const

  constructor(private readonly dependencies: OutscraperLiveDiscoveryProviderDependencies) {}

  async execute(
    input: Parameters<BuyerDiscoveryProviderPort['execute']>[0],
  ): Promise<BuyerDiscoveryProviderResult> {
    if (input.signal?.aborted) throw sanitizedAbortError()
    const configuration = validateOutscraperConfiguration(this.dependencies)
    const request = parseOutscraperRequest(input.request)
    const url = buildOutscraperUrl(configuration.endpoint, request)
    if (urlContainsSecret(url, configuration.apiKey)) throw requestError()
    const response = await fetchOutscraper(configuration, url, input.signal)
    if (!response.ok && response.status !== 202) throw statusError(response.status)
    const payload = await readOutscraperJson(response)
    if (payloadContainsSecret(payload, configuration.apiKey)) throw responseError()
    if (response.status === 202 || hasPendingStatus(payload)) return { state: 'PENDING', tenantId: input.tenantId }

    return {
      state: 'COMPLETED',
      tenantId: input.tenantId,
      payload,
      retrievedAt: (this.dependencies.now ?? (() => new Date().toISOString()))(),
      sourceUri: url.toString(),
      license: OUTSCRAPER_LICENSE,
    }
  }
}

function validateOutscraperConfiguration(
  dependencies: OutscraperLiveDiscoveryProviderDependencies,
): OutscraperConfiguration {
  const apiKey = typeof dependencies.apiKey === 'string' ? dependencies.apiKey.trim() : ''
  if (!apiKey) throw configurationError()

  let endpoint: URL
  try {
    endpoint = new URL(dependencies.endpoint ?? DEFAULT_OUTSCRAPER_ENDPOINT)
  } catch {
    throw configurationError()
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) {
    throw configurationError()
  }
  if (Array.from(endpoint.searchParams.keys()).some(isCredentialLikeParameter)) throw configurationError()
  if (urlContainsSecret(endpoint, apiKey)) throw configurationError()

  return { apiKey, endpoint, fetch: dependencies.fetch }
}

function parseOutscraperRequest(value: unknown): OutscraperRequest {
  if (!isPlainRecord(value)) throw requestError()
  const permitted = new Set(['query', 'region', 'limit', 'fields'])
  if (Object.keys(value).some((key) => !permitted.has(key))) throw requestError()

  const query = typeof value.query === 'string' ? value.query.trim() : ''
  if (!query) throw requestError()

  let region: string | undefined
  if (value.region !== undefined) {
    if (typeof value.region !== 'string' || !value.region.trim()) throw requestError()
    region = value.region.trim()
  }

  const limit = value.limit === undefined ? DEFAULT_OUTSCRAPER_LIMIT : value.limit
  if (!Number.isInteger(limit) || typeof limit !== 'number' || limit < 1 || limit > 100) throw requestError()

  const fields = value.fields === undefined ? [...OUTSCRAPER_FIELDS] : value.fields
  if (!Array.isArray(fields) || fields.length === 0 || !fields.every(isOutscraperField)) throw requestError()
  if (new Set(fields).size !== fields.length) throw requestError()

  return { query, limit, fields, ...(region ? { region } : {}) }
}

function buildOutscraperUrl(endpoint: URL, request: OutscraperRequest): URL {
  const url = new URL(endpoint.toString())
  url.searchParams.set('query', request.query)
  url.searchParams.delete('region')
  if (request.region) url.searchParams.set('region', request.region)
  url.searchParams.set('limit', String(request.limit))
  url.searchParams.set('fields', request.fields.join(','))
  url.searchParams.set('async', 'false')
  return url
}

async function fetchOutscraper(
  configuration: OutscraperConfiguration,
  url: URL,
  signal: AbortSignal | undefined,
): Promise<Response> {
  try {
    return await configuration.fetch(url, {
      headers: { 'X-API-KEY': configuration.apiKey },
      redirect: 'manual',
      ...(signal ? { signal } : {}),
    })
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw sanitizedAbortError()
    throw new LiveDiscoveryProviderError({
      code: 'PROVIDER_UPSTREAM_FAILED', providerId: 'outscraper', retryable: true,
    })
  }
}

async function readOutscraperJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    throw responseError()
  }
}

function hasPendingStatus(payload: unknown): boolean {
  if (!isPlainRecord(payload) || typeof payload.status !== 'string') return false
  return ['pending', 'processing', 'in_progress'].includes(payload.status.toLowerCase())
}

function statusError(status: number): LiveDiscoveryProviderError {
  return new LiveDiscoveryProviderError({
    providerId: 'outscraper', statusCode: status, ...classifyLiveProviderStatus(status),
  })
}

function configurationError(): LiveDiscoveryProviderError {
  return new LiveDiscoveryProviderError({
    code: 'PROVIDER_CONFIGURATION_INVALID', providerId: 'outscraper', retryable: false,
  })
}

function requestError(): LiveDiscoveryProviderError {
  return new LiveDiscoveryProviderError({
    code: 'PROVIDER_REQUEST_INVALID', providerId: 'outscraper', retryable: false,
  })
}

function responseError(): LiveDiscoveryProviderError {
  return new LiveDiscoveryProviderError({
    code: 'PROVIDER_RESPONSE_INVALID', providerId: 'outscraper', retryable: false,
  })
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isOutscraperField(value: unknown): value is OutscraperField {
  return typeof value === 'string' && (OUTSCRAPER_FIELDS as readonly string[]).includes(value)
}

function isCredentialLikeParameter(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '')
  return CREDENTIAL_PARAMETER_NAMES.has(normalized)
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
}

function sanitizedAbortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError')
}

function payloadContainsSecret(payload: unknown, secret: string): boolean {
  if (typeof payload === 'string') return payload.includes(secret)
  if (payload === null || typeof payload === 'number' || typeof payload === 'boolean') {
    return String(payload).includes(secret)
  }
  if (Array.isArray(payload)) return payload.some((item) => payloadContainsSecret(item, secret))
  if (!isPlainRecord(payload)) return false
  return Object.entries(payload).some(([key, value]) =>
    key.includes(secret) || payloadContainsSecret(value, secret))
}

function urlContainsSecret(url: URL, secret: string): boolean {
  if (url.toString().includes(secret)) return true
  if (decodedComponentContainsSecret(url.hostname, secret)) return true
  if (decodedComponentContainsSecret(url.pathname, secret)) return true
  if (decodedFormQueryContainsSecret(url.search, secret)) return true
  for (const [key, value] of url.searchParams) {
    if (decodedComponentContainsSecret(key, secret) || decodedComponentContainsSecret(value, secret)) return true
  }
  return false
}

function decodedComponentContainsSecret(value: string, secret: string): boolean {
  if (value.includes(secret)) return true
  try {
    return decodeURIComponent(value).includes(secret)
  } catch {
    return true
  }
}

function decodedFormQueryContainsSecret(query: string, secret: string): boolean {
  try {
    return decodeURIComponent(query.replaceAll('+', ' ')).includes(secret)
  } catch {
    return true
  }
}
