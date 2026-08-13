import { describe, expect, it } from 'vitest'

import {
  createDiscoveryRunDefinition,
  createRawDiscoveryEvidence,
} from '@aivoya/buyer-qualification'

import {
  adaptOutscraperCanonicalCandidates,
  finalizeOutscraperCanonicalCandidates,
  prepareOutscraperCanonicalCandidates,
} from './outscraper-canonical-candidate-adapter.js'

const RETRIEVED_AT = '2026-08-10T08:00:00.000Z'
const DISCOVERED_AT = '2026-08-10T08:01:00.000Z'

describe('Outscraper canonical candidate adapter', () => {
  it('prepares evidence without a discovery run and preserves the compatibility wrapper result', () => {
    const row = completePlace()
    const prepared = prepareOutscraperCanonicalCandidates({
      tenantId: 'tenant-a',
      payload: { data: [row] },
      retrievedAt: RETRIEVED_AT,
      discoveredAt: DISCOVERED_AT,
      sourceConfidence: 0.82,
    })
    const discoveryRun = runForEvidence(prepared.rawEvidence)
    const candidates = finalizeOutscraperCanonicalCandidates({ discoveryRun, prepared })
    const wrapped = adaptOutscraperCanonicalCandidates({
      tenantId: 'tenant-a',
      discoveryRun,
      payload: { data: [row] },
      retrievedAt: RETRIEVED_AT,
      discoveredAt: DISCOVERED_AT,
      sourceConfidence: 0.82,
    })

    expect(prepared.rawEvidence).toHaveLength(1)
    expect(prepared.candidateDrafts).toHaveLength(1)
    expect(wrapped).toEqual({ rawEvidence: prepared.rawEvidence, candidates, warnings: prepared.warnings })
  })

  it('maps only explicit Google Maps fields and preserves each provider row as raw evidence', () => {
    const row = completePlace()
    const result = adaptOutscraperCanonicalCandidates({
      tenantId: 'tenant-a',
      discoveryRun: runFor([row]),
      payload: { data: [row] },
      retrievedAt: RETRIEVED_AT,
      discoveredAt: DISCOVERED_AT,
      sourceConfidence: 0.82,
    })

    expect(result.rawEvidence).toHaveLength(1)
    expect(result.rawEvidence[0]?.payload).toMatchObject({ provider_only: { retained: true } })
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]).toMatchObject({
      tenantId: 'tenant-a',
      discoveredAt: DISCOVERED_AT,
      providerIdentities: [{ providerId: 'outscraper', providerListingId: 'ChIJ-place-1', state: 'OBSERVED', confidence: 0.82 }],
    })
    expect(result.candidates[0]?.facts).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'name', value: 'Acme HVAC Supply', state: 'OBSERVED' }),
      expect.objectContaining({ key: 'website', value: 'https://www.acme.example/', state: 'OBSERVED' }),
      expect.objectContaining({ key: 'domain', value: 'acme.example', state: 'OBSERVED' }),
      expect.objectContaining({ key: 'phone', value: '+1 555 0100', state: 'OBSERVED' }),
      expect.objectContaining({ key: 'address', value: '1 Main St', state: 'OBSERVED' }),
      expect.objectContaining({ key: 'category', value: 'HVAC contractor', state: 'OBSERVED' }),
      expect.objectContaining({ key: 'country', value: 'United States', state: 'OBSERVED' }),
      expect.objectContaining({ key: 'state', value: 'Illinois', state: 'OBSERVED' }),
      expect.objectContaining({ key: 'city', value: 'Chicago', state: 'OBSERVED' }),
      expect.objectContaining({ key: 'isOperating', value: true, state: 'OBSERVED' }),
    ]))
    expect(result.warnings).toEqual([])
  })

  it('uses an explicit supported fallback identity when a place ID is absent', () => {
    const row = completePlace()
    delete row.place_id
    row.cid = '1234567890'
    const result = adaptOutscraperCanonicalCandidates({
      tenantId: 'tenant-a', discoveryRun: runFor([row]), payload: [row], retrievedAt: RETRIEVED_AT,
      discoveredAt: DISCOVERED_AT, sourceConfidence: 0.82,
    })

    expect(result.candidates[0]?.providerIdentities).toEqual([expect.objectContaining({ providerListingId: '1234567890' })])
    expect(result.warnings).toEqual([expect.objectContaining({ code: 'FALLBACK_PROVIDER_ID', providerRecordId: '1234567890' })])
  })

  it('retains unidentified or contradictory rows as raw evidence without inventing candidate facts', () => {
    const unidentified = { id: 'outscraper-row-without-listing-identity', name: 'No identifier', category: 'Retail', permanently_closed: false }
    const contradictory = completePlace()
    delete contradictory.phone
    contradictory.permanently_closed = true
    contradictory.business_status = 'OPERATIONAL'
    const result = adaptOutscraperCanonicalCandidates({
      tenantId: 'tenant-a', discoveryRun: runFor([unidentified, contradictory]), payload: { results: [unidentified, contradictory] },
      retrievedAt: RETRIEVED_AT, discoveredAt: DISCOVERED_AT, sourceConfidence: 0.82,
    })

    expect(result.rawEvidence).toHaveLength(2)
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]?.facts.find((fact) => fact.key === 'isOperating')).toBeUndefined()
    expect(result.candidates[0]?.facts.find((fact) => fact.key === 'phone')).toBeUndefined()
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'INSUFFICIENT_IDENTITY', providerRecordId: 'outscraper-row-without-listing-identity' }),
      expect.objectContaining({ code: 'CONTRADICTORY_OPERATING_STATUS', providerRecordId: 'ChIJ-place-1' }),
    ]))
  })

  it('is deterministic across response ordering and rejects invalid scope or confidence', () => {
    const first = completePlace()
    const second = { ...completePlace(), place_id: 'ChIJ-place-2', name: 'Beta Supply' }
    const input = { tenantId: 'tenant-a', discoveryRun: runFor([first, second]), payload: [first, second], retrievedAt: RETRIEVED_AT, discoveredAt: DISCOVERED_AT, sourceConfidence: 0.82 }
    const left = adaptOutscraperCanonicalCandidates({ ...input, payload: [second, first, first] })
    const right = adaptOutscraperCanonicalCandidates({ ...input, payload: [first, second] })
    const preparedLeft = prepareOutscraperCanonicalCandidates({ ...input, payload: [second, first, first] })
    const preparedRight = prepareOutscraperCanonicalCandidates({ ...input, payload: [first, second] })

    expect(left).toEqual(right)
    expect(preparedLeft).toEqual(preparedRight)
    expect(() => adaptOutscraperCanonicalCandidates({ ...input, tenantId: ' ' })).toThrow()
    expect(() => adaptOutscraperCanonicalCandidates({ ...input, sourceConfidence: 2 })).toThrow()
  })

  it('uses canonical object content rather than property insertion order for derived raw identity', () => {
    const common = {
      tenantId: 'tenant-a', retrievedAt: RETRIEVED_AT, discoveredAt: DISCOVERED_AT, sourceConfidence: 0.82,
    }
    const left = prepareOutscraperCanonicalCandidates({ ...common, payload: [{ name: 'No listing ID', category: 'HVAC' }] })
    const right = prepareOutscraperCanonicalCandidates({ ...common, payload: [{ category: 'HVAC', name: 'No listing ID' }] })

    expect(left.rawEvidence).toEqual(right.rawEvidence)
  })
})

function completePlace(): Record<string, unknown> {
  return {
    place_id: 'ChIJ-place-1', name: 'Acme HVAC Supply', site: 'https://www.acme.example/', phone: '+1 555 0100',
    full_address: '1 Main St', category: 'HVAC contractor', country: 'United States', state: 'Illinois', city: 'Chicago',
    business_status: 'OPERATIONAL', provider_only: { retained: true },
  }
}

function runFor(rows: Record<string, unknown>[]) {
  const evidence = rows.map((row) => createRawDiscoveryEvidence({
    tenantId: 'tenant-a', providerId: 'outscraper', providerRecordId: recordId(row), payload: JSON.parse(JSON.stringify(row)), retrievedAt: RETRIEVED_AT,
    evidence: { tenantId: 'tenant-a', referenceKind: 'canonical', sourceType: 'public_business', sourceId: 'outscraper', claim: 'Outscraper Google Maps listing', capturedAt: RETRIEVED_AT, confidence: 0.82 },
  }))
  return runForEvidence(evidence)
}

function runForEvidence(evidence: ReturnType<typeof createRawDiscoveryEvidence>[]) {
  return createDiscoveryRunDefinition({
    draft: {
      tenantId: 'tenant-a', productQualificationProfileVersion: 'profile/v1', productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'search/v1', searchStrategyFingerprint: 'b'.repeat(64), startedAt: DISCOVERED_AT,
      providerRequests: [{ tenantId: 'tenant-a', providerId: 'outscraper', providerRequestId: 'request-1', requestFingerprint: 'c'.repeat(64), requestedAt: DISCOVERED_AT, rawEvidenceRefs: evidence.map((item) => ({ tenantId: 'tenant-a', rawEvidenceId: item.id })) }],
      warnings: [],
    }, evidence,
  })
}

function recordId(row: Record<string, unknown>): string {
  if (typeof row.place_id === 'string' && row.place_id) return row.place_id
  if (typeof row.cid === 'string' && row.cid) return row.cid
  if (typeof row.id === 'string' && row.id) return row.id
  return 'unidentified-' + JSON.stringify(row).length
}
