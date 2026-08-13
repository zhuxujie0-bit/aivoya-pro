import { describe, expect, it } from 'vitest'
import type { CanonicalCandidateCompany, RawDiscoveryEvidence } from '@aivoya/contracts'

import {
  createCanonicalCandidateCompany,
  createDiscoveryRunDefinition,
  createRawDiscoveryEvidence,
} from './canonical-candidate-company.js'
import {
  mapCandidateCompanyToQualificationV21Identity,
  CandidateCompanyIdentityMappingError,
} from './candidate-company-identity-mapper.js'

const TENANT = 'tenant-a'
const RETRIEVED_AT = '2026-08-13T00:00:00.000Z'

describe('strict CandidateCompany to V2.1 company identity mapping', () => {
  it('maps ImportYeti and Outscraper-shaped canonical facts without treating website URL as ownership', () => {
    const fixture = candidateFixture([
      ['companyName', 'ImportYeti Buyer'],
      ['domain', 'buyer.example'],
      ['phone', '+1-555-0100'],
      ['address', '1 Main Street'],
      ['country', 'US'],
      ['state', 'CA'],
      ['city', 'San Francisco'],
      ['isOperating', true],
      ['category', 'industrial importer'],
      ['website', 'https://buyer.example'],
      ['unknown_provider_score', 99],
    ])

    const mapped = mapCandidateCompanyToQualificationV21Identity({
      candidate: fixture.candidate,
      evidence: fixture.evidence,
      evaluatedAt: RETRIEVED_AT,
    })

    expect(mapped.signals.nameAgreement.value).toBe(1)
    expect(mapped.signals.domainAgreement.value).toBe(1)
    expect(mapped.signals.geographyAgreement.value).toBe(1)
    expect(mapped.signals.operatingStatus.value).toBe(1)
    expect(mapped.signals.websiteOwnership.state).toBe('UNKNOWN')
    expect(mapped.signals.businessClosed.state).toBe('UNKNOWN')
    expect(mapped.unmappedFacts.map(({ key }) => key)).toEqual(['unknown_provider_score', 'website'])
    expect(mapped.warnings).toEqual([
      'unmapped_candidate_fact:unknown_provider_score',
      'unmapped_candidate_fact:website',
    ])

    const outscraper = candidateFixture([
      ['name', 'Outscraper Listing'], ['domain', 'listing.example'], ['isOperating', true],
    ], { providerId: 'outscraper', providerListingId: 'place-1' })
    const outscraperMapped = mapCandidateCompanyToQualificationV21Identity(outscraper)
    expect(outscraperMapped.signals.nameAgreement.value).toBe(1)
    expect(outscraperMapped.signals.domainAgreement.value).toBe(1)
    expect(outscraperMapped.signals.providerIdentifiers.value).toBe(1)
  })

  it('does not promote isOperating=false to businessClosed=true', () => {
    const fixture = candidateFixture([['isOperating', false]])
    const mapped = mapCandidateCompanyToQualificationV21Identity({
      candidate: fixture.candidate,
      evidence: fixture.evidence,
      evaluatedAt: RETRIEVED_AT,
    })

    expect(mapped.signals.operatingStatus).toMatchObject({ state: 'OBSERVED', value: 0 })
    expect(mapped.signals.businessClosed).toMatchObject({ state: 'UNKNOWN' })
  })

  it('preserves evidence confidence instead of replacing it with provider identity confidence', () => {
    const fixture = candidateFixture([['companyName', 'Buyer']], { sourceConfidence: 0.42, providerConfidence: 0.99 })
    const mapped = mapCandidateCompanyToQualificationV21Identity({
      candidate: fixture.candidate,
      evidence: fixture.evidence,
      evaluatedAt: RETRIEVED_AT,
    })

    expect(mapped.evidence).toHaveLength(1)
    expect(mapped.evidence[0]?.confidence).toBe(0.42)
    expect(fixture.candidate.providerIdentities[0]?.confidence).toBe(0.99)
  })

  it('is stable when candidate facts and evidence records are reordered', () => {
    const fixture = candidateFixture([
      ['companyName', 'Buyer'], ['domain', 'buyer.example'], ['country', 'US'],
    ])
    const first = mapCandidateCompanyToQualificationV21Identity(fixture)
    const second = mapCandidateCompanyToQualificationV21Identity({
      candidate: fixture.candidate,
      evidence: [...fixture.evidence].reverse(),
      evaluatedAt: RETRIEVED_AT,
    })

    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
  })

  it('fails closed for cross-tenant, missing, duplicate-conflicting, and tampered evidence', () => {
    const fixture = candidateFixture([['companyName', 'Buyer']])
    expect(() => mapCandidateCompanyToQualificationV21Identity({
      candidate: fixture.candidate,
      evidence: fixture.evidence.map((record) => ({ ...record, tenantId: 'tenant-b' })),
      evaluatedAt: RETRIEVED_AT,
    })).toThrow(CandidateCompanyIdentityMappingError)

    expect(() => mapCandidateCompanyToQualificationV21Identity({
      candidate: fixture.candidate,
      evidence: [],
      evaluatedAt: RETRIEVED_AT,
    })).toThrow(CandidateCompanyIdentityMappingError)

    expect(() => mapCandidateCompanyToQualificationV21Identity({
      candidate: fixture.candidate,
      evidence: [...fixture.evidence, { ...fixture.evidence[0]!, providerRecordId: 'changed' }],
      evaluatedAt: RETRIEVED_AT,
    })).toThrow(CandidateCompanyIdentityMappingError)

    expect(() => mapCandidateCompanyToQualificationV21Identity({
      candidate: fixture.candidate,
      evidence: [{ ...fixture.evidence[0]!, payloadSha256: '0'.repeat(64) }],
      evaluatedAt: RETRIEVED_AT,
    })).toThrow(CandidateCompanyIdentityMappingError)
  })

  it('rejects a valid same-tenant evidence record that the candidate does not reference', () => {
    const fixture = candidateFixture([['companyName', 'Buyer']])
    const extra = createRawDiscoveryEvidence({
      tenantId: TENANT,
      providerId: 'importyeti',
      providerRecordId: 'unreferenced-company',
      payload: { company_name: 'Unreferenced Buyer' },
      retrievedAt: RETRIEVED_AT,
      evidence: {
        tenantId: TENANT,
        referenceKind: 'canonical',
        sourceType: 'public_business',
        sourceId: 'importyeti',
        claim: 'Valid but unreferenced provider record.',
        capturedAt: RETRIEVED_AT,
        confidence: 0.8,
        critical: false,
      },
    })

    expect(() => mapCandidateCompanyToQualificationV21Identity({
      candidate: fixture.candidate,
      evidence: [...fixture.evidence, extra],
      evaluatedAt: RETRIEVED_AT,
    })).toThrowError(new CandidateCompanyIdentityMappingError(
      'UNREFERENCED_EVIDENCE_RECORD',
      extra.id,
    ))
  })
})

function candidateFixture(
  factEntries: Array<[string, string | number | boolean]>,
  options: {
    sourceConfidence?: number
    providerConfidence?: number
    providerId?: 'importyeti' | 'outscraper'
    providerListingId?: string
  } = {},
): { candidate: CanonicalCandidateCompany; evidence: RawDiscoveryEvidence[]; evaluatedAt: string } {
  const providerId = options.providerId ?? 'importyeti'
  const rawEvidence = createRawDiscoveryEvidence({
    tenantId: TENANT,
    providerId,
    providerRecordId: 'company-1',
    payload: { company_name: 'Buyer', domain: 'buyer.example', website: 'https://buyer.example' },
    retrievedAt: RETRIEVED_AT,
    evidence: {
      tenantId: TENANT,
      referenceKind: 'canonical',
      sourceType: 'public_business',
      sourceId: providerId,
      claim: 'Provider company discovery record.',
      capturedAt: RETRIEVED_AT,
      confidence: options.sourceConfidence ?? 0.8,
      critical: false,
    },
  })
  const reference = { tenantId: TENANT, rawEvidenceId: rawEvidence.id }
  const run = createDiscoveryRunDefinition({
    draft: {
      tenantId: TENANT,
      productQualificationProfileVersion: 'profile/1',
      productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'strategy/1',
      searchStrategyFingerprint: 'b'.repeat(64),
      startedAt: RETRIEVED_AT,
      providerRequests: [{
        tenantId: TENANT,
        providerId: 'importyeti',
        providerRequestId: 'request-1',
        requestFingerprint: 'c'.repeat(64),
        requestedAt: RETRIEVED_AT,
        rawEvidenceRefs: [reference],
      }],
      warnings: [],
    },
    evidence: [rawEvidence],
  })
  const facts = factEntries.map(([key, value]) => ({
    key,
    state: 'OBSERVED' as const,
    value,
    evidenceRefs: [reference],
    explanation: `Explicit candidate ${key}.`,
  })).sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0)
  const candidate = createCanonicalCandidateCompany({
    discoveryRun: run,
    evidence: [rawEvidence],
    draft: {
      tenantId: TENANT,
      discoveredAt: RETRIEVED_AT,
      providerIdentities: [{
        tenantId: TENANT,
        providerId,
        ...(options.providerListingId ? { providerListingId: options.providerListingId } : { providerCompanyId: 'company-1' }),
        state: 'OBSERVED',
        confidence: options.providerConfidence ?? 0.99,
        evidenceRefs: [reference],
        provenance: { evidenceRefs: [reference] },
      }],
      facts,
      conflicts: [],
      provenance: { tenantId: TENANT, discoveryRunId: run.id, evidenceRefs: [reference] },
      warnings: [],
      discoveryRunId: run.id,
    },
  })
  return { candidate, evidence: [rawEvidence], evaluatedAt: RETRIEVED_AT }
}
