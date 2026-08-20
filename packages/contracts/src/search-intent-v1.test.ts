import { describe, expect, it } from 'vitest'

import {
  providerSearchPlanSchema,
  searchIntentV1Schema,
  tradeActivitySnapshotSchema,
} from './search-intent-v1.js'

describe('search intent v1 contracts', () => {
  it('rejects raw-only intent and accepts a validated all-provider intent', () => {
    expect(() => searchIntentV1Schema.parse({ rawQuery: 'chicago tires' })).toThrow()

    expect(searchIntentV1Schema.parse({
      version: 'v1', rawQuery: 'chicago tires', productTerms: ['tires'],
      businessTypes: ['tire_shop'], location: { city: 'Chicago', region: 'Illinois', country: 'US' },
      buyerTypes: [], contactRoles: [], requestedDisplayLimit: 20,
      sourcePolicy: 'all_enabled_required',
    }).productTerms).toEqual(['tires'])
  })

  it('rejects unknown intent keys and representative invalid intent bounds', () => {
    const validIntent = {
      version: 'v1', rawQuery: 'chicago tires', productTerms: ['tires'], businessTypes: [],
      buyerTypes: [], contactRoles: [], requestedDisplayLimit: 20, sourcePolicy: 'all_enabled_required',
    }

    expect(() => searchIntentV1Schema.parse({ ...validIntent, unrecognized: true })).toThrow()
    expect(() => searchIntentV1Schema.parse({ ...validIntent, productTerms: [''] })).toThrow()
    expect(() => searchIntentV1Schema.parse({ ...validIntent, requestedDisplayLimit: 101 })).toThrow()
    expect(() => searchIntentV1Schema.parse({ ...validIntent, radiusMiles: 251 })).toThrow()
  })

  it('allows one credential-free request per provider with a fingerprint', () => {
    const fingerprint = 'a'.repeat(64)

    expect(providerSearchPlanSchema.parse({
      intent: {
        version: 'v1', rawQuery: 'chicago tires', productTerms: ['tires'], businessTypes: [],
        buyerTypes: [], contactRoles: [], requestedDisplayLimit: 20, sourcePolicy: 'all_enabled_required',
      },
      requests: [{ providerId: 'maps', requestFingerprint: fingerprint }],
    }).requests).toHaveLength(1)

    expect(() => providerSearchPlanSchema.parse({
      intent: {
        version: 'v1', rawQuery: 'chicago tires', productTerms: ['tires'], businessTypes: [],
        buyerTypes: [], contactRoles: [], requestedDisplayLimit: 20, sourcePolicy: 'all_enabled_required',
      },
      requests: [
        { providerId: 'maps', requestFingerprint: fingerprint },
        { providerId: 'maps', requestFingerprint: fingerprint },
      ],
    })).toThrow()
  })

  it('rejects credential-like fields and invalid fingerprints in provider plans', () => {
    const intent = {
      version: 'v1', rawQuery: 'chicago tires', productTerms: ['tires'], businessTypes: [],
      buyerTypes: [], contactRoles: [], requestedDisplayLimit: 20, sourcePolicy: 'all_enabled_required',
    }
    const request = { providerId: 'maps', requestFingerprint: 'a'.repeat(64) }

    expect(() => providerSearchPlanSchema.parse({ intent, requests: [request], apiKey: 'secret' })).toThrow()
    expect(() => providerSearchPlanSchema.parse({
      intent, requests: [{ ...request, apiKey: 'secret' }],
    })).toThrow()
    expect(() => providerSearchPlanSchema.parse({
      intent, requests: [{ ...request, requestFingerprint: 'not-a-sha256-fingerprint' }],
    })).toThrow()
  })

  it('preserves unknown buying intent instead of accepting false', () => {
    const snapshot = {
      companyId: '123e4567-e89b-12d3-a456-426614174000', evaluatedAt: '2026-08-20T00:00:00.000Z',
      trend: 'unknown', activeBuyingIntent: 'UNKNOWN', confidence: 0,
      evidenceRefs: ['trade-evidence/1'], gaps: ['No shipment history'],
    }

    expect(tradeActivitySnapshotSchema.parse(snapshot).activeBuyingIntent).toBe('UNKNOWN')
    expect(() => tradeActivitySnapshotSchema.parse({ ...snapshot, activeBuyingIntent: false })).toThrow()
  })
})
