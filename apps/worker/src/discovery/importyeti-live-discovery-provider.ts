import type {
  BuyerDiscoveryProviderPort,
  BuyerDiscoveryProviderResult,
} from './buyer-discovery-shadow-orchestrator.js'
import {
  classifyLiveProviderStatus,
  LiveDiscoveryProviderError,
  type LiveDiscoveryProviderErrorCode,
} from './live-discovery-provider-error.js'
import {
  containsEncodedSecret,
  isCredentialLikeParameter,
  urlContainsSecret,
} from './live-discovery-provider-security.js'
import {
  executeWithProviderTimeout,
  type LiveDiscoveryTimerScheduler,
} from './live-discovery-provider-timing.js'

const DEFAULT_IMPORTYETI_ENDPOINT = 'https://data.importyeti.com/v1.0/powerquery/us-import/companies'
const DEFAULT_IMPORTYETI_REQUEST_TIMEOUT_MS = 8_000
const IMPORTYETI_LICENSE = 'ImportYeti trade-data response; retain normalized buyer evidence according to provider agreement.'
const REQUEST_KEYS = new Set(['product_description', 'supplier_country', 'page_size', 'offset'])

export interface ImportYetiLiveDiscoveryProviderDependencies {
  apiKey: string
  endpoint?: string
  fetch: typeof globalThis.fetch
  now?: () => string
  requestTimeoutMs?: number
  scheduler?: LiveDiscoveryTimerScheduler
}

type ImportYetiConfiguration = {
  apiKey: string
  endpoint: URL
  fetch: typeof globalThis.fetch
  requestTimeoutMs: number
}
type ImportYetiRequest = {
  product_description: string
  supplier_country: string
  page_size: number
  offset: number
}

export class ImportYetiLiveDiscoveryProvider implements BuyerDiscoveryProviderPort {
  readonly providerId = 'importyeti' as const

  constructor(private readonly dependencies: ImportYetiLiveDiscoveryProviderDependencies) {}

  async execute(input: Parameters<BuyerDiscoveryProviderPort['execute']>[0]): Promise<BuyerDiscoveryProviderResult> {
    if (input.signal?.aborted) throw sanitizedAbortError()
    const configuration = validateImportYetiConfiguration(this.dependencies)
    const request = parseImportYetiRequest(input.request)
    const url = buildImportYetiUrl(configuration.endpoint, request)
    if (urlContainsSecret(url, configuration.apiKey)) {
      throw providerError('PROVIDER_REQUEST_INVALID', false)
    }
    const { response, payload } = await executeWithProviderTimeout<{ response: Response; payload: unknown }>({
      ...(input.signal ? { signal: input.signal } : {}),
      timeoutMs: configuration.requestTimeoutMs,
      ...(this.dependencies.scheduler ? { scheduler: this.dependencies.scheduler } : {}),
      timeoutError: () => providerError('PROVIDER_REQUEST_TIMEOUT', true),
      operation: async (signal) => {
        const response = await fetchImportYeti(configuration, url, signal)
        return {
          response,
          payload: await readImportYetiJson(response, configuration.apiKey),
        }
      },
    })
    if (!response.ok) {
      if (response.status === 403 && isCreditExhaustion(payload)) {
        throw providerError('PROVIDER_CREDIT_EXHAUSTED', false)
      }
      throw statusError('importyeti', response.status)
    }
    if (response.status === 202 || hasPendingStatus(payload)) {
      throw providerError('PROVIDER_RESPONSE_INVALID', false)
    }
    return {
      state: 'COMPLETED',
      tenantId: input.tenantId,
      payload,
      retrievedAt: (this.dependencies.now ?? (() => new Date().toISOString()))(),
      sourceUri: url.toString(),
      license: IMPORTYETI_LICENSE,
    }
  }
}

function validateImportYetiConfiguration(
  dependencies: ImportYetiLiveDiscoveryProviderDependencies,
): ImportYetiConfiguration {
  const apiKey = typeof dependencies.apiKey === 'string' ? dependencies.apiKey.trim() : ''
  if (!apiKey) throw providerError('PROVIDER_CONFIGURATION_INVALID', false)

  const requestTimeoutMs = dependencies.requestTimeoutMs ?? DEFAULT_IMPORTYETI_REQUEST_TIMEOUT_MS
  if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw providerError('PROVIDER_CONFIGURATION_INVALID', false)
  }

  let endpoint: URL
  try {
    endpoint = new URL(dependencies.endpoint ?? DEFAULT_IMPORTYETI_ENDPOINT)
  } catch {
    throw providerError('PROVIDER_CONFIGURATION_INVALID', false)
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash
    || Array.from(endpoint.searchParams.keys()).some(isCredentialLikeParameter)
    || urlContainsSecret(endpoint, apiKey)) {
    throw providerError('PROVIDER_CONFIGURATION_INVALID', false)
  }
  return {
    apiKey,
    endpoint,
    fetch: dependencies.fetch,
    requestTimeoutMs,
  }
}

function parseImportYetiRequest(value: unknown): ImportYetiRequest {
  if (!isPlainRecord(value) || Object.keys(value).some((key) => !REQUEST_KEYS.has(key))) {
    throw providerError('PROVIDER_REQUEST_INVALID', false)
  }
  const productDescription = value.product_description
  if (typeof productDescription !== 'string' || !productDescription.trim()) {
    throw providerError('PROVIDER_REQUEST_INVALID', false)
  }

  const supplierCountry = value.supplier_country ?? 'China'
  const pageSize = value.page_size ?? 25
  const offset = value.offset ?? 0
  if (typeof supplierCountry !== 'string' || !supplierCountry.trim()
    || !isValidPageSize(pageSize) || !isNonNegativeInteger(offset)) {
    throw providerError('PROVIDER_REQUEST_INVALID', false)
  }
  return {
    product_description: productDescription.trim(),
    supplier_country: supplierCountry.trim(),
    page_size: pageSize,
    offset,
  }
}

function buildImportYetiUrl(endpoint: URL, request: ImportYetiRequest): URL {
  const url = new URL(endpoint.toString())
  for (const [key, value] of Object.entries(request)) {
    if (!url.searchParams.has(key)) url.searchParams.set(key, String(value))
  }
  return url
}

async function fetchImportYeti(
  configuration: ImportYetiConfiguration,
  url: URL,
  signal: AbortSignal | undefined,
): Promise<Response> {
  try {
    return await configuration.fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json', IYApiKey: configuration.apiKey },
      ...(signal ? { signal } : {}),
    })
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw sanitizedAbortError()
    throw providerError('PROVIDER_UPSTREAM_FAILED', true)
  }
}

async function readImportYetiJson(response: Response, apiKey: string): Promise<unknown> {
  const payload = await response.json().catch(() => {
    throw providerError('PROVIDER_RESPONSE_INVALID', false)
  })
  if (containsEncodedSecret(payload, apiKey)) {
    throw providerError('PROVIDER_RESPONSE_INVALID', false)
  }
  return payload
}

function hasPendingStatus(payload: unknown): boolean {
  if (!isPlainRecord(payload) || typeof payload.status !== 'string') return false
  return ['pending', 'processing', 'in_progress'].includes(payload.status.toLowerCase())
}

function isCreditExhaustion(payload: unknown): boolean {
  if (!isPlainRecord(payload)) return false
  const text = Object.values(payload)
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase()
  return text.includes('not enough credits') || text.includes('insufficient credits')
}

function statusError(providerId: 'importyeti', statusCode: number): LiveDiscoveryProviderError {
  const { code, retryable } = classifyLiveProviderStatus(statusCode)
  return new LiveDiscoveryProviderError({ code, providerId, retryable, statusCode })
}

function providerError(code: LiveDiscoveryProviderErrorCode, retryable: boolean): LiveDiscoveryProviderError {
  return new LiveDiscoveryProviderError({ code, providerId: 'importyeti', retryable })
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isValidPageSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 100
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
}

function sanitizedAbortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError')
}
