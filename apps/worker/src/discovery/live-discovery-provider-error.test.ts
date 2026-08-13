import { describe, expect, it } from 'vitest'

import {
  classifyLiveProviderStatus,
  LiveDiscoveryProviderError,
} from './live-discovery-provider-error.js'

describe('LiveDiscoveryProviderError', () => {
  it.each([
    ['PROVIDER_REQUEST_TIMEOUT', true],
    ['PROVIDER_POLL_DEADLINE_EXCEEDED', false],
    ['PROVIDER_POLL_STATE_INVALID', false],
    ['PROVIDER_SUBMISSION_UNKNOWN', false],
    ['PROVIDER_REMOTE_FAILED', false],
  ] as const)('keeps %s fixed and safe', (code, retryable) => {
    const error = new LiveDiscoveryProviderError({
      code,
      providerId: 'outscraper',
      retryable,
    })

    expect(error).toMatchObject({ message: code, code, retryable })
    expect(JSON.stringify(error)).not.toContain('secret-or-remote-id')
  })

  it('exposes only fixed safe metadata', () => {
    const error = new LiveDiscoveryProviderError({
      code: 'PROVIDER_RATE_LIMITED',
      providerId: 'outscraper',
      retryable: true,
      statusCode: 429,
    })
    expect(error).toMatchObject({
      name: 'LiveDiscoveryProviderError',
      message: 'PROVIDER_RATE_LIMITED',
      code: 'PROVIDER_RATE_LIMITED',
      providerId: 'outscraper',
      retryable: true,
      statusCode: 429,
    })
    expect(JSON.stringify(error)).not.toContain('api-key-value')
  })

  it.each([
    [401, 'PROVIDER_AUTHENTICATION_FAILED', false],
    [403, 'PROVIDER_AUTHORIZATION_FAILED', false],
    [402, 'PROVIDER_CREDIT_EXHAUSTED', false],
    [429, 'PROVIDER_RATE_LIMITED', true],
    [408, 'PROVIDER_UPSTREAM_FAILED', true],
    [425, 'PROVIDER_UPSTREAM_FAILED', true],
    [503, 'PROVIDER_UPSTREAM_FAILED', true],
    [422, 'PROVIDER_REQUEST_INVALID', false],
    [302, 'PROVIDER_UPSTREAM_FAILED', false],
  ] as const)('classifies HTTP %i', (status, code, retryable) => {
    expect(classifyLiveProviderStatus(status)).toEqual({ code, retryable })
  })
})
