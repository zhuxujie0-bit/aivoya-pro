import { describe, expect, it } from 'vitest'

import {
  discoverBuyerCandidates,
  type LieyingDiscoverBuyersInput,
  type LieyingDiscoveryProviderResponse,
} from './lieying-discovery-core.js'

/**
 * Everything here came out of a cross-family review that broke the first version of this Skill.
 * Each case is one of its attacks, kept so the same hole cannot be reopened.
 */

const TENANT = 'tenant-a'
const RETRIEVED_AT = '2026-08-16T10:00:00.000Z'

function placeRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const row: Record<string, unknown> = {
    place_id: 'p1',
    name: 'Acme HVAC Supply',
    site: 'https://acme.example/',
    country: 'United States',
    business_status: 'OPERATIONAL',
    ...overrides,
  }
  for (const [key, value] of Object.entries(row)) if (value === undefined) delete row[key]
  return row
}

function tradeRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'iy-1', company_name: 'Acme HVAC Supply', country: 'United States', ...overrides }
}

function response(
  familyId: string,
  providerId: string,
  rows: Record<string, unknown>[],
  overrides: Partial<LieyingDiscoveryProviderResponse> = {},
): LieyingDiscoveryProviderResponse {
  return { familyId, providerId, payload: { data: rows }, retrievedAt: RETRIEVED_AT, sourceConfidence: 0.8, ...overrides }
}

function input(overrides: Partial<LieyingDiscoverBuyersInput> = {}): LieyingDiscoverBuyersInput {
  return {
    tenantId: TENANT,
    discoveredAt: '2026-08-17T00:00:00.000Z',
    startedAt: RETRIEVED_AT,
    binding: {
      productQualificationProfileVersion: 'profile/1',
      productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'strategy/1',
      searchStrategyFingerprint: 'b'.repeat(64),
    },
    budget: { maxProviderCalls: 6, maxCandidates: 100 },
    queryFamilies: [
      { familyId: 'customs', providerId: 'importyeti', terms: ['8415'], geographyCodes: ['US'] },
      { familyId: 'directory', providerId: 'outscraper', terms: ['HVAC'], geographyCodes: ['US'] },
    ],
    exclusions: { excludedGeographyCodes: [], intermediaryNamePatterns: [] },
    responses: [response('customs', 'importyeti', [tradeRow()])],
    ...overrides,
  }
}

function produced(overrides: Partial<LieyingDiscoverBuyersInput> = {}) {
  const decision = discoverBuyerCandidates(input(overrides))
  if (decision.status === 'STOPPED') expect.unreachable(`stopped: ${decision.reasonCode}`)
  return decision
}

describe('a page on a platform is not a company identity', () => {
  it('does not merge two companies that both listed a social page as their website', () => {
    // The review's decisive attack: a German tool maker and a US retailer became one business
    // because each had put a Facebook page in the website field, using the strongest basis there is.
    const decision = produced({
      responses: [response('directory', 'outscraper', [
        placeRow({ place_id: 'p1', name: 'Globex Tools', country: 'Germany', site: 'https://facebook.com/globextools' }),
        placeRow({ place_id: 'p2', name: 'Acme Retail', country: 'United States', site: 'https://facebook.com/acmeretail' }),
      ])],
    })
    expect(decision.duplicateGroups).toEqual([])
    expect(decision.possibleDuplicateGroups).toEqual([])
  })

  it('links a platform page to a tab within it, without asserting they are one business', () => {
    // This used to be asserted as sameness, on the strength of a shared first path segment. A
    // second review round showed that segment is a structural prefix on most platforms, so the
    // whole path is the identity now — which makes a page and a tab within it two keys. The link
    // survives at the strength a guess deserves rather than being lost or overstated.
    const decision = produced({
      responses: [response('directory', 'outscraper', [
        placeRow({ place_id: 'p1', name: 'Acme Retail', site: 'https://facebook.com/acmeretail' }),
        placeRow({ place_id: 'p2', name: 'Acme Retail Ltd', site: 'https://www.facebook.com/acmeretail/about' }),
      ])],
    })
    expect(decision.duplicateGroups).toEqual([])
    expect(decision.possibleDuplicateGroups.map((group) => group.dedupKey))
      .toContain('page-owner:facebook.com/acmeretail')
  })

  it('refuses to identify a company by a bare platform host with no page on it', () => {
    const decision = produced({
      responses: [response('directory', 'outscraper', [
        placeRow({ place_id: 'p1', name: 'Globex Tools', country: 'Germany', site: 'https://facebook.com' }),
        placeRow({ place_id: 'p2', name: 'Acme Retail', country: 'United States', site: 'https://facebook.com/' }),
      ])],
    })
    expect(decision.duplicateGroups).toEqual([])
  })

  it('keeps grouping companies that share an ordinary company website', () => {
    const decision = produced({
      responses: [response('directory', 'outscraper', [
        placeRow({ place_id: 'p1', name: 'Acme HVAC Supply', site: 'https://www.acme.example/' }),
        placeRow({ place_id: 'p2', name: 'Acme Heating', site: 'https://acme.example/branch' }),
      ])],
    })
    expect(decision.duplicateGroups).toHaveLength(1)
  })
})

describe('a structural path prefix is not a company either', () => {
  // Round two of the same review. Keying on the first path segment read correctly against
  // facebook.com/acmeretail and completely wrongly against every platform that puts a fixed
  // prefix first — which is most of them.
  const prefixed: [string, string, string][] = [
    ['LinkedIn', 'https://linkedin.com/company/acme-retail', 'https://linkedin.com/company/globex-tools'],
    ['Google Sites', 'https://sites.google.com/view/acme-retail', 'https://sites.google.com/view/globex-tools'],
    ['YouTube', 'https://youtube.com/channel/UCaaaa', 'https://youtube.com/channel/UCbbbb'],
    ['a language prefix', 'https://facebook.com/en/acmeretail', 'https://facebook.com/en/globextools'],
  ]

  for (const [platform, first, second] of prefixed) {
    it(`tells two companies apart behind ${platform}`, () => {
      const decision = produced({
        responses: [response('directory', 'outscraper', [
          placeRow({ place_id: 'p1', name: 'Acme Retail', country: 'United States', site: first }),
          placeRow({ place_id: 'p2', name: 'Globex Tools', country: 'Germany', site: second }),
        ])],
      })
      expect(decision.duplicateGroups).toEqual([])
    })
  }

  it('still links two records pointing at the same platform page', () => {
    const decision = produced({
      responses: [response('directory', 'outscraper', [
        placeRow({ place_id: 'p1', name: 'Acme Retail', site: 'https://linkedin.com/company/acme-retail' }),
        placeRow({ place_id: 'p2', name: 'Acme Retail Ltd', site: 'https://www.linkedin.com/company/acme-retail/' }),
      ])],
    })
    expect(decision.duplicateGroups).toHaveLength(1)
  })
})

describe('a website shared by unrelated names is a shared host, not a shared company', () => {
  // The platform list can never be complete. The review merged two companies through a link
  // shortener that was not on it, so the backstop asks what the records say rather than chasing
  // hosts.
  it('does not assert sameness for companies with nothing in common but a host', () => {
    const decision = produced({
      responses: [response('directory', 'outscraper', [
        placeRow({ place_id: 'p1', name: 'Acme Retail', country: 'United States', site: 'https://bit.ly/acme' }),
        placeRow({ place_id: 'p2', name: 'Globex Tools', country: 'Germany', site: 'https://bit.ly/globex' }),
      ])],
    })
    expect(decision.duplicateGroups).toEqual([])
    expect(decision.possibleDuplicateGroups.map((group) => group.dedupKey)).toContain('domain:bit.ly')
  })

  it('keeps asserting sameness for one company under two trading names', () => {
    // The whole point of a website key. Demoting this too would leave it doing nothing the name
    // key does not already do.
    const decision = produced({
      responses: [response('directory', 'outscraper', [
        placeRow({ place_id: 'p1', name: 'Acme Retail', site: 'https://acme-retail.example/' }),
        placeRow({ place_id: 'p2', name: 'Acme Retail Ltd', site: 'https://acme-retail.example/contact' }),
      ])],
    })
    expect(decision.duplicateGroups).toHaveLength(1)
  })
})

describe('sharing a name and a country is not proof of being the same company', () => {
  it('reports two same-named companies as possibly the same, not as the same', () => {
    const decision = produced({
      responses: [response('customs', 'importyeti', [
        tradeRow({ id: 'iy-delta-1', company_name: 'Delta Imports' }),
        tradeRow({ id: 'iy-delta-2', company_name: 'Delta Imports' }),
      ])],
    })
    expect(decision.duplicateGroups).toEqual([])
    expect(decision.possibleDuplicateGroups).toHaveLength(1)
    expect(decision.possibleDuplicateGroups[0]!.candidateIds).toHaveLength(2)
  })

  it('never chains a weak link into a group asserted as the same business', () => {
    // The review bridged a US company with no website to a German company through a third record
    // that shared a name with one and a domain with the other. The two ends had nothing in common.
    const decision = produced({
      responses: [
        response('customs', 'importyeti', [tradeRow({ id: 'iy-pacific', company_name: 'Pacific Sourcing' })]),
        response('directory', 'outscraper', [
          placeRow({ place_id: 'bridge', name: 'Pacific Sourcing', site: 'https://acme-retail.example/' }),
          placeRow({ place_id: 'p-de', name: 'Acme Retail GmbH', country: 'Germany', site: 'https://acme-retail.example/de' }),
        ]),
      ],
    })
    for (const group of decision.duplicateGroups) {
      const names = group.candidateIds.length
      expect(names).toBeLessThanOrEqual(2)
    }
    const asserted = decision.duplicateGroups.flatMap((group) => group.candidateIds)
    // The US customs record must not be asserted as the German company.
    const customsCandidate = decision.discovered.find((entry) => entry.providerId === 'importyeti')!
    expect(asserted).not.toContain(customsCandidate.candidate.id)
  })
})

describe('screening out middlemen survives the way names are actually written', () => {
  it('is not evaded by full-width letters', () => {
    const decision = discoverBuyerCandidates(input({
      exclusions: { excludedGeographyCodes: [], intermediaryNamePatterns: ['trading'] },
      responses: [response('customs', 'importyeti', [tradeRow({ company_name: 'Ｔｒａｄｉｎｇ ＨＫ Ｌｔｄ' })])],
    }))
    if (decision.status === 'STOPPED') expect.unreachable('expected a decision')
    expect(decision.excluded.map((entry) => entry.reasonCode)).toEqual(['LIKELY_INTERMEDIARY'])
  })

  it('is not evaded by an invisible hyphen inside the word', () => {
    const decision = discoverBuyerCandidates(input({
      exclusions: { excludedGeographyCodes: [], intermediaryNamePatterns: ['trading'] },
      responses: [response('customs', 'importyeti', [tradeRow({ company_name: 'Trad­ing Company HK' })])],
    }))
    if (decision.status === 'STOPPED') expect.unreachable('expected a decision')
    expect(decision.excluded.map((entry) => entry.reasonCode)).toEqual(['LIKELY_INTERMEDIARY'])
  })

  it('does not fire on a word that merely contains the pattern', () => {
    const decision = produced({
      exclusions: { excludedGeographyCodes: [], intermediaryNamePatterns: ['trade'] },
      responses: [response('customs', 'importyeti', [tradeRow({ company_name: 'Fairtrade Coffee Roasters' })])],
    })
    expect(decision.excluded).toEqual([])
    expect(decision.discovered).toHaveLength(1)
  })
})

describe('an exclusion that excludes nothing has to say so', () => {
  it('matches a country whether the caller wrote the code or the name', () => {
    for (const written of ['CN', 'China', 'cn']) {
      const decision = discoverBuyerCandidates(input({
        exclusions: { excludedGeographyCodes: [written], intermediaryNamePatterns: [] },
        responses: [response('customs', 'importyeti', [tradeRow({ company_name: 'Shenzhen Gadgets', country: 'China' })])],
      }))
      if (decision.status === 'STOPPED') expect.unreachable('expected a decision')
      expect(decision.excluded.map((entry) => entry.reasonCode), `written as ${written}`).toEqual(['EXCLUDED_GEOGRAPHY'])
    }
  })

  it('says which exclusions matched nothing, without making that a reason to stop', () => {
    // The review's complaint was silence, not the fact of a miss. Excluding a country that simply
    // did not come up is ordinary, and forcing review on it would put a person in front of almost
    // every run. Reporting it is enough to make it visible.
    const decision = produced({
      exclusions: { excludedGeographyCodes: ['Antarctica'], intermediaryNamePatterns: [] },
    })
    expect(decision.unmatchedExclusions).toEqual(['Antarctica'])
    expect(decision.status).toBe('COMPLETED')
  })

  it('reports nothing unmatched when every exclusion did its job', () => {
    const decision = discoverBuyerCandidates(input({
      exclusions: { excludedGeographyCodes: ['US'], intermediaryNamePatterns: [] },
    }))
    if (decision.status === 'STOPPED') expect.unreachable('expected a decision')
    expect(decision.unmatchedExclusions).toEqual([])
    expect(decision.excluded.map((entry) => entry.reasonCode)).toEqual(['EXCLUDED_GEOGRAPHY'])
  })
})

describe('two answers claiming the same question', () => {
  it('stops rather than crash when the same query family answers twice', () => {
    const decision = discoverBuyerCandidates(input({
      responses: [
        response('customs', 'importyeti', [tradeRow({ id: 'iy-1' })]),
        response('customs', 'importyeti', [tradeRow({ id: 'iy-2' })], { retrievedAt: '2026-08-16T11:00:00.000Z' }),
      ],
    }))
    expect(decision).toMatchObject({ status: 'STOPPED', reasonCode: 'DUPLICATE_RESPONSE' })
  })

  it('stops on a repeat even when the two answers are identical', () => {
    const decision = discoverBuyerCandidates(input({
      responses: [
        response('customs', 'importyeti', [tradeRow()]),
        response('customs', 'importyeti', [tradeRow()]),
      ],
    }))
    expect(decision).toMatchObject({ status: 'STOPPED', reasonCode: 'DUPLICATE_RESPONSE' })
  })
})

describe('the core holds its own promises, not only the boundary', () => {
  it('refuses to call a run complete when it derived nobody', () => {
    // Rows arrived and produced evidence, but no candidate could be derived from any of them.
    const decision = discoverBuyerCandidates(input({
      responses: [response('directory', 'outscraper', [{ place_id: 'p-empty' }])],
    }))
    expect(decision.status).not.toBe('COMPLETED')
  })
})
