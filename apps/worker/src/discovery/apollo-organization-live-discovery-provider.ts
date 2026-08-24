import type { BuyerDiscoveryProviderPort, BuyerDiscoveryProviderResult } from './buyer-discovery-shadow-orchestrator.js'
import { classifyLiveProviderStatus, LiveDiscoveryProviderError, type LiveDiscoveryProviderErrorCode } from './live-discovery-provider-error.js'
import { containsEncodedSecret, isCredentialLikeParameter, urlContainsSecret } from './live-discovery-provider-security.js'

const ENDPOINT = 'https://api.apollo.io/api/v1/mixed_companies/search'
const LICENSE = 'Apollo Organization Search response; use according to provider terms.'
const REQUEST_KEYS = new Set(['q_organization_keyword_tags', 'organization_locations', 'page', 'per_page'])

export interface ApolloOrganizationLiveDiscoveryProviderDependencies { apiKey: string; endpoint?: string; fetch: typeof globalThis.fetch; now?: () => string }

export class ApolloOrganizationLiveDiscoveryProvider implements BuyerDiscoveryProviderPort {
  readonly providerId = 'apollo_organizations' as const
  constructor(private readonly dependencies: ApolloOrganizationLiveDiscoveryProviderDependencies) {}

  async execute(input: Parameters<BuyerDiscoveryProviderPort['execute']>[0]): Promise<BuyerDiscoveryProviderResult> {
    const apiKey = this.dependencies.apiKey?.trim()
    if (!apiKey) throw error('PROVIDER_CONFIGURATION_INVALID', false)
    const request = parseRequest(input.request)
    let url: URL
    try { url = new URL(this.dependencies.endpoint ?? ENDPOINT) } catch { throw error('PROVIDER_CONFIGURATION_INVALID', false) }
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || Array.from(url.searchParams.keys()).some(isCredentialLikeParameter) || urlContainsSecret(url, apiKey)) throw error('PROVIDER_CONFIGURATION_INVALID', false)
    if (input.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError')
    let response: Response
    try { response = await this.dependencies.fetch(url, { method: 'POST', redirect: 'manual', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Api-Key': apiKey }, body: JSON.stringify(request), ...(input.signal ? { signal: input.signal } : {}) }) } catch { throw error('PROVIDER_UPSTREAM_FAILED', true) }
    if (!response.ok) { const status = classifyLiveProviderStatus(response.status); throw new LiveDiscoveryProviderError({ ...status, providerId: this.providerId, statusCode: response.status }) }
    const payload = await response.json().catch(() => { throw error('PROVIDER_RESPONSE_INVALID', false) })
    if (containsEncodedSecret(payload, apiKey)) throw error('PROVIDER_RESPONSE_INVALID', false)
    return { state: 'COMPLETED', tenantId: input.tenantId, payload: normalizeOrganizations(payload), retrievedAt: (this.dependencies.now ?? (() => new Date().toISOString()))(), sourceUri: url.toString(), license: LICENSE }
  }
}

function parseRequest(value: unknown): Record<string, unknown> {
  if (!plain(value) || Object.keys(value).some((key) => !REQUEST_KEYS.has(key))) throw error('PROVIDER_REQUEST_INVALID', false)
  if (!Array.isArray(value.q_organization_keyword_tags) || value.q_organization_keyword_tags.length === 0 || value.q_organization_keyword_tags.some((item) => typeof item !== 'string' || !item.trim())) throw error('PROVIDER_REQUEST_INVALID', false)
  if (value.organization_locations !== undefined && (!Array.isArray(value.organization_locations) || value.organization_locations.some((item) => typeof item !== 'string' || !item.trim()))) throw error('PROVIDER_REQUEST_INVALID', false)
  const page = value.page
  const perPage = value.per_page
  if (page !== undefined && (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > 1000)) throw error('PROVIDER_REQUEST_INVALID', false)
  if (perPage !== undefined && (typeof perPage !== 'number' || !Number.isInteger(perPage) || perPage < 1 || perPage > 100)) throw error('PROVIDER_REQUEST_INVALID', false)
  if (hasCredentialKey(value)) throw error('PROVIDER_REQUEST_INVALID', false)
  return value
}

function hasCredentialKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasCredentialKey)
  if (!plain(value)) return false
  return Object.entries(value).some(([key, item]) => isCredentialLikeParameter(key) || hasCredentialKey(item))
}
function normalizeOrganizations(value: unknown): { organizations: Array<Record<string, unknown>>; credits?: number } {
  if (!plain(value) || !Array.isArray(value.organizations)) throw error('PROVIDER_RESPONSE_INVALID', false)
  return {
    organizations: value.organizations.filter(plain).map((item) => Object.fromEntries(
      Object.entries({
        id: item.id,
        name: item.name,
        website_url: item.website_url,
        primary_domain: item.primary_domain,
        city: item.city,
        state: item.state,
        country: item.country,
      }).filter(([, field]) => field !== undefined),
    )),
    ...(typeof value.credits === 'number' ? { credits: value.credits } : {}),
  }
}
function error(code: LiveDiscoveryProviderErrorCode, retryable: boolean) { return new LiveDiscoveryProviderError({ code, providerId: 'apollo_organizations', retryable }) }
function plain(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) }
