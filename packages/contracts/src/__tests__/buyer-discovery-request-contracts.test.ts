import { describe, expect, it } from 'vitest'

import {
  buyerDiscoveryJobInputSchema,
  buyerDiscoveryRequestPayloadSchema,
} from '../index.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const REQUEST_ID = '22222222-2222-4222-8222-222222222222'
const NOW = '2026-08-11T01:00:00.000Z'

const VALID_REQUEST = {
  schemaVersion: 'buyer-discovery/request-v1',
  tenantId: TENANT_ID,
  requestedAt: NOW,
  productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
  searchStrategy: { version: 'buyer-search/1', fingerprint: 'b'.repeat(64) },
  providerRequests: [{
    providerId: 'importyeti',
    providerRequestId: 'iy-request-1',
    requestFingerprint: 'c'.repeat(64),
    requestedAt: NOW,
    sourceConfidence: 0.9,
    request: { product_description: 'industrial bearing', supplier_country: 'China' },
  }],
} as const

describe('buyer discovery request contracts', () => {
  it('accepts a bounded provider plan without credentials', () => {
    expect(buyerDiscoveryRequestPayloadSchema.parse(VALID_REQUEST)).toEqual(VALID_REQUEST)
  })

  it('rejects duplicate provider request identities', () => {
    expect(() => buyerDiscoveryRequestPayloadSchema.parse({
      ...VALID_REQUEST,
      providerRequests: [VALID_REQUEST.providerRequests[0], VALID_REQUEST.providerRequests[0]],
    })).toThrow()
  })

  it.each([
    { nested: { apiKey: 'secret' } },
    { access_token: 'secret' },
    { headers: { Authorization: 'Bearer secret' } },
    { cookie: 'session=value' },
    { private_key: 'secret' },
  ])('rejects credential-bearing provider payloads: %j', (request) => {
    expect(() => buyerDiscoveryRequestPayloadSchema.parse({
      ...VALID_REQUEST,
      providerRequests: [{ ...VALID_REQUEST.providerRequests[0], request }],
    })).toThrow()
  })

  it('does not reject ordinary values merely containing security-related words', () => {
    const request = {
      ...VALID_REQUEST,
      providerRequests: [{
        ...VALID_REQUEST.providerRequests[0],
        request: { query: 'security token manufacturers', category: 'cookie packaging' },
      }],
    }

    expect(buyerDiscoveryRequestPayloadSchema.parse(request)).toEqual(request)
  })

  it.each([
    { productProfile: { version: 'profile/1', fingerprint: 'A'.repeat(64) } },
    { requestedAt: 'not-a-timestamp' },
    { providerRequests: [{ ...VALID_REQUEST.providerRequests[0], sourceConfidence: 1.1 }] },
    { providerRequests: [{ ...VALID_REQUEST.providerRequests[0], providerId: 'unknown' }] },
    { extra: true },
  ])('rejects malformed or unrecognized request fields: %j', (change) => {
    expect(() => buyerDiscoveryRequestPayloadSchema.parse({ ...VALID_REQUEST, ...change })).toThrow()
  })

  it('accepts an optional bounded trade timeline policy', () => {
    const request = {
      ...VALID_REQUEST,
      tradeTimeline: { additionWindowDays: 90, inactivityThresholdDays: 180 },
    }

    expect(buyerDiscoveryRequestPayloadSchema.parse(request)).toEqual(request)
    expect(() => buyerDiscoveryRequestPayloadSchema.parse({
      ...request,
      tradeTimeline: { additionWindowDays: 0, inactivityThresholdDays: 180 },
    })).toThrow()
  })

  it('uses only the durable request UUID as buyer-discovery job input', () => {
    expect(buyerDiscoveryJobInputSchema.parse({ discoveryRequestId: REQUEST_ID }))
      .toEqual({ discoveryRequestId: REQUEST_ID })
    expect(() => buyerDiscoveryJobInputSchema.parse({
      discoveryRunId: `discovery-run:${'d'.repeat(64)}`,
    })).toThrow()
    expect(() => buyerDiscoveryJobInputSchema.parse({
      discoveryRequestId: REQUEST_ID,
      providerApiKey: 'secret',
    })).toThrow()
  })
})
