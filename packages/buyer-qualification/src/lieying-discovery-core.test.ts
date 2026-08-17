import { describe, expect, it } from 'vitest'

import {
  discoverBuyerCandidates,
  type LieyingDiscoverBuyersInput,
  type LieyingDiscoveryProviderResponse,
} from './lieying-discovery-core.js'

const TENANT = 'tenant-a'
const RETRIEVED_AT = '2026-08-16T10:00:00.000Z'
const DISCOVERED_AT = '2026-08-17T00:00:00.000Z'

/** A raw ImportYeti row, exactly the shape their API returns. */
function tradeRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'iy-company-1',
    company_name: 'Great Lakes HVAC Supply',
    country: 'United States',
    total_shipments: 38,
    ...overrides,
  }
}

/**
 * A raw Outscraper row, exactly the shape their API returns. An override of `undefined` drops the
 * key, because a provider that has no website for a business omits the field rather than sending
 * back a JavaScript undefined.
 */
function placeRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const row: Record<string, unknown> = {
    place_id: 'ChIJ-place-1',
    name: 'Acme HVAC Supply',
    site: 'https://www.acme.example/',
    phone: '+1 555 0100',
    full_address: '1 Main St',
    category: 'HVAC contractor',
    country: 'United States',
    state: 'Illinois',
    city: 'Chicago',
    business_status: 'OPERATIONAL',
    ...overrides,
  }
  for (const [key, value] of Object.entries(row)) {
    if (value === undefined) delete row[key]
  }
  return row
}

function tradeResponse(rows: Record<string, unknown>[]): LieyingDiscoveryProviderResponse {
  return {
    familyId: 'trade-records',
    providerId: 'importyeti',
    payload: { data: rows },
    retrievedAt: RETRIEVED_AT,
    sourceConfidence: 0.82,
  }
}

function placeResponse(rows: Record<string, unknown>[]): LieyingDiscoveryProviderResponse {
  return {
    familyId: 'public-business',
    providerId: 'outscraper',
    payload: { data: rows },
    retrievedAt: RETRIEVED_AT,
    sourceConfidence: 0.82,
  }
}

function input(overrides: Partial<LieyingDiscoverBuyersInput> = {}): LieyingDiscoverBuyersInput {
  return {
    tenantId: TENANT,
    discoveredAt: DISCOVERED_AT,
    startedAt: RETRIEVED_AT,
    binding: {
      productQualificationProfileVersion: 'profile/1',
      productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'strategy/1',
      searchStrategyFingerprint: 'b'.repeat(64),
    },
    budget: { maxProviderCalls: 4, maxCandidates: 50 },
    queryFamilies: [
      { familyId: 'trade-records', providerId: 'importyeti', terms: ['8415'], geographyCodes: ['US'] },
      { familyId: 'public-business', providerId: 'outscraper', terms: ['HVAC supply'], geographyCodes: ['US'] },
    ],
    exclusions: { excludedGeographyCodes: [], intermediaryNamePatterns: [] },
    responses: [tradeResponse([tradeRow()])],
    ...overrides,
  }
}

describe('it derives candidates rather than receiving them', () => {
  it('produces candidate companies from raw provider rows', () => {
    const decision = discoverBuyerCandidates(input())
    expect(decision.status).toBe('COMPLETED')
    if (decision.status === 'STOPPED') expect.unreachable('expected candidates')
    expect(decision.discovered).toHaveLength(1)
    expect(decision.discovered[0]!.candidate.tenantId).toBe(TENANT)
    expect(decision.discovered[0]!.candidate.facts.length).toBeGreaterThan(0)
  })

  it('has no input field that could carry a finished candidate list', () => {
    // A request shape with nowhere to put the answer is the cheapest defence against a skill that
    // merely re-signs what the caller handed it.
    const shape = Object.keys(input()).sort()
    expect(shape).toEqual([
      'binding', 'budget', 'discoveredAt', 'exclusions', 'queryFamilies',
      'responses', 'startedAt', 'tenantId',
    ])
    for (const forbidden of ['candidates', 'companies', 'results', 'discovered']) {
      expect(shape).not.toContain(forbidden)
    }
  })

  it('changes what it produces when the provider rows change', () => {
    const a = discoverBuyerCandidates(input())
    const b = discoverBuyerCandidates(input({
      responses: [tradeResponse([tradeRow({ company_name: 'Superior Air Systems' })])],
    }))
    if (a.status === 'STOPPED' || b.status === 'STOPPED') expect.unreachable('expected candidates')
    expect(b.discovered[0]!.dedupKey).not.toBe(a.discovered[0]!.dedupKey)
  })

  it('reports which provider families were actually used', () => {
    const decision = discoverBuyerCandidates(input({
      responses: [tradeResponse([tradeRow()]), placeResponse([placeRow()])],
    }))
    if (decision.status === 'STOPPED') expect.unreachable('expected candidates')
    expect(decision.providerUsage).toEqual([
      { providerId: 'importyeti', familyId: 'trade-records', calls: 1, rowsReturned: 1, candidatesDerived: 1 },
      { providerId: 'outscraper', familyId: 'public-business', calls: 1, rowsReturned: 1, candidatesDerived: 1 },
    ])
  })
})

describe('deduplicable, not deduplicated', () => {
  it('gives the same company from two providers the same dedup key', () => {
    // The two adapters name the company differently — one calls it a company name, the other a
    // name — so a naive key would miss every cross-provider duplicate.
    const decision = discoverBuyerCandidates(input({
      responses: [
        tradeResponse([tradeRow({ company_name: 'Acme HVAC Supply' })]),
        placeResponse([placeRow({ name: 'ACME  HVAC   Supply', site: undefined })]),
      ],
    }))
    if (decision.status === 'STOPPED') expect.unreachable('expected candidates')
    expect(decision.discovered).toHaveLength(2)
    expect(decision.discovered[1]!.dedupKey).toBe(decision.discovered[0]!.dedupKey)
  })

  it('keeps both candidates rather than merging them', () => {
    // Merging would mean fabricating an entity whose fingerprint describes nothing that was
    // actually returned. The contract asks for deduplicable candidates, not deduplicated ones.
    //
    // This originally asserted the pair as the same business. A cross-family review showed that
    // claim was too strong: one record has a website and the other has only a name and a country,
    // and a shared name and country is something two firms can have. So the pair is now reported
    // as possibly the same, which is what the evidence actually supports.
    const decision = discoverBuyerCandidates(input({
      responses: [
        tradeResponse([tradeRow({ company_name: 'Acme HVAC Supply' })]),
        placeResponse([placeRow({ name: 'Acme HVAC Supply' })]),
      ],
    }))
    if (decision.status === 'STOPPED') expect.unreachable('expected candidates')
    expect(decision.discovered).toHaveLength(2)
    expect(decision.duplicateGroups).toEqual([])
    expect(decision.possibleDuplicateGroups).toHaveLength(1)
    expect(decision.possibleDuplicateGroups[0]!.candidateIds).toHaveLength(2)
  })

  it('never merges two companies that only share a country', () => {
    const decision = discoverBuyerCandidates(input({
      responses: [tradeResponse([
        tradeRow({ id: 'iy-1', company_name: 'Alpha Cooling' }),
        tradeRow({ id: 'iy-2', company_name: 'Beta Cooling' }),
      ])],
    }))
    if (decision.status === 'STOPPED') expect.unreachable('expected candidates')
    expect(decision.duplicateGroups).toEqual([])
  })

  it('prefers the website domain as the key when one is available', () => {
    const decision = discoverBuyerCandidates(input({
      responses: [placeResponse([
        placeRow({ place_id: 'p1', name: 'Acme HVAC Supply', site: 'https://www.acme.example/', company_domain: 'acme.example' }),
        placeRow({ place_id: 'p2', name: 'Acme Heating and Cooling', site: 'https://acme.example/branch', company_domain: 'acme.example' }),
      ])],
    }))
    if (decision.status === 'STOPPED') expect.unreachable('expected candidates')
    // Different trading names, same company website — that is the same business.
    expect(decision.duplicateGroups).toHaveLength(1)
  })
})

describe('coarse exclusions only', () => {
  it('excludes a candidate in an excluded country and says why', () => {
    const decision = discoverBuyerCandidates(input({
      exclusions: { excludedGeographyCodes: ['United States'], intermediaryNamePatterns: [] },
    }))
    if (decision.status === 'STOPPED') expect.unreachable('expected a decision')
    expect(decision.discovered).toHaveLength(0)
    expect(decision.excluded).toHaveLength(1)
    expect(decision.excluded[0]!.reasonCode).toBe('EXCLUDED_GEOGRAPHY')
  })

  it('excludes an obvious intermediary and says why', () => {
    const decision = discoverBuyerCandidates(input({
      exclusions: { excludedGeographyCodes: [], intermediaryNamePatterns: ['trading', 'logistics'] },
      responses: [tradeResponse([tradeRow({ company_name: 'Pacific Trading Co' })])],
    }))
    if (decision.status === 'STOPPED') expect.unreachable('expected a decision')
    expect(decision.excluded[0]!.reasonCode).toBe('LIKELY_INTERMEDIARY')
  })

  it('never declares a surviving candidate qualified', () => {
    const decision = discoverBuyerCandidates(input())
    if (decision.status === 'STOPPED') expect.unreachable('expected candidates')
    const serialised = JSON.stringify(decision.discovered)
    for (const forbidden of ['QUALIFIED', 'qualified', 'VERIFIED', 'approved']) {
      expect(serialised).not.toContain(forbidden)
    }
  })

  it('asks for review when every candidate was excluded', () => {
    const decision = discoverBuyerCandidates(input({
      exclusions: { excludedGeographyCodes: ['United States'], intermediaryNamePatterns: [] },
    }))
    expect(decision.status).toBe('REVIEW_REQUIRED')
    if (decision.status === 'STOPPED') expect.unreachable('expected review')
    expect(decision.reasons).toContain('ALL_CANDIDATES_EXCLUDED')
  })
})

describe('fail closed', () => {
  it('stops when a response claims a query family that was never requested', () => {
    const decision = discoverBuyerCandidates(input({
      responses: [{ ...tradeResponse([tradeRow()]), familyId: 'not-requested' }],
    }))
    expect(decision).toMatchObject({ status: 'STOPPED', reasonCode: 'RESPONSE_OWNERSHIP_UNVERIFIABLE' })
  })

  it('stops when a response comes from a provider the family did not name', () => {
    const decision = discoverBuyerCandidates(input({
      responses: [{ ...tradeResponse([tradeRow()]), providerId: 'outscraper' }],
    }))
    expect(decision).toMatchObject({ status: 'STOPPED', reasonCode: 'RESPONSE_OWNERSHIP_UNVERIFIABLE' })
  })

  it('stops when the provider call budget is exhausted', () => {
    const decision = discoverBuyerCandidates(input({
      budget: { maxProviderCalls: 1, maxCandidates: 50 },
      responses: [tradeResponse([tradeRow()]), placeResponse([placeRow()])],
    }))
    expect(decision).toMatchObject({ status: 'STOPPED', reasonCode: 'PROVIDER_BUDGET_EXHAUSTED' })
  })

  it('stops when every provider came back with nothing', () => {
    // A discovery run is defined by the provider requests it is bound to. With no row anywhere
    // there is nothing to bind it to, and an unbound run would claim provenance it does not have.
    const decision = discoverBuyerCandidates(input({ responses: [tradeResponse([])] }))
    expect(decision).toMatchObject({ status: 'STOPPED', reasonCode: 'NO_PROVIDER_ROWS' })
  })

  it('stops when no query family was planned at all', () => {
    const decision = discoverBuyerCandidates(input({ queryFamilies: [], responses: [] }))
    expect(decision).toMatchObject({ status: 'STOPPED', reasonCode: 'NO_QUERY_FAMILY' })
  })

  it('asks for review rather than silently truncating past the candidate cap', () => {
    const decision = discoverBuyerCandidates(input({
      budget: { maxProviderCalls: 4, maxCandidates: 1 },
      responses: [tradeResponse([
        tradeRow({ id: 'iy-1', company_name: 'Alpha Cooling' }),
        tradeRow({ id: 'iy-2', company_name: 'Beta Cooling' }),
      ])],
    }))
    expect(decision.status).toBe('REVIEW_REQUIRED')
    if (decision.status === 'STOPPED') expect.unreachable('expected review')
    expect(decision.reasons).toContain('CANDIDATE_CAP_REACHED')
  })
})

describe('replay determinism', () => {
  it('produces identical output for identical input', () => {
    expect(discoverBuyerCandidates(input())).toEqual(discoverBuyerCandidates(input()))
  })

  it('does not depend on the order responses arrived in', () => {
    const forward = discoverBuyerCandidates(input({
      responses: [tradeResponse([tradeRow()]), placeResponse([placeRow()])],
    }))
    const reversed = discoverBuyerCandidates(input({
      responses: [placeResponse([placeRow()]), tradeResponse([tradeRow()])],
    }))
    if (forward.status === 'STOPPED' || reversed.status === 'STOPPED') expect.unreachable('expected candidates')
    expect(reversed.discovered.map((d) => d.dedupKey)).toEqual(forward.discovered.map((d) => d.dedupKey))
    expect(reversed.run.fingerprint).toBe(forward.run.fingerprint)
  })
})
