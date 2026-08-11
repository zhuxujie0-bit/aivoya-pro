import type { BuyerDiscoveryProviderId } from './buyer-discovery-shadow-orchestrator.js'

export type LiveDiscoveryProviderErrorCode =
  | 'PROVIDER_CONFIGURATION_INVALID'
  | 'PROVIDER_REQUEST_INVALID'
  | 'PROVIDER_AUTHENTICATION_FAILED'
  | 'PROVIDER_AUTHORIZATION_FAILED'
  | 'PROVIDER_CREDIT_EXHAUSTED'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_RESPONSE_INVALID'
  | 'PROVIDER_UPSTREAM_FAILED'
  | 'PROVIDER_REQUEST_TIMEOUT'
  | 'PROVIDER_POLL_DEADLINE_EXCEEDED'
  | 'PROVIDER_POLL_STATE_INVALID'
  | 'PROVIDER_SUBMISSION_UNKNOWN'
  | 'PROVIDER_REMOTE_FAILED'

export class LiveDiscoveryProviderError extends Error {
  readonly code: LiveDiscoveryProviderErrorCode
  readonly providerId: BuyerDiscoveryProviderId
  readonly retryable: boolean
  readonly statusCode: number | undefined

  constructor(input: Readonly<{
    code: LiveDiscoveryProviderErrorCode
    providerId: BuyerDiscoveryProviderId
    retryable: boolean
    statusCode?: number
  }>) {
    super(input.code)
    this.name = 'LiveDiscoveryProviderError'
    this.code = input.code
    this.providerId = input.providerId
    this.retryable = input.retryable
    this.statusCode = input.statusCode
  }
}

export function classifyLiveProviderStatus(status: number): {
  code: LiveDiscoveryProviderErrorCode
  retryable: boolean
} {
  if (status === 401) return { code: 'PROVIDER_AUTHENTICATION_FAILED', retryable: false }
  if (status === 403) return { code: 'PROVIDER_AUTHORIZATION_FAILED', retryable: false }
  if (status === 402) return { code: 'PROVIDER_CREDIT_EXHAUSTED', retryable: false }
  if (status === 429) return { code: 'PROVIDER_RATE_LIMITED', retryable: true }
  if (status === 408 || status === 425 || status >= 500 && status < 600) {
    return { code: 'PROVIDER_UPSTREAM_FAILED', retryable: true }
  }
  if (status >= 400 && status < 500) return { code: 'PROVIDER_REQUEST_INVALID', retryable: false }
  return { code: 'PROVIDER_UPSTREAM_FAILED', retryable: false }
}
