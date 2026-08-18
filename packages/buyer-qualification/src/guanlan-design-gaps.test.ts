import { describe, expect, it } from 'vitest'

import { createProductQualificationProfile, createMarketBrief, prepareGuanlanSkill } from './index.js'
import type { MarketBriefDraft } from './market-search-strategy.js'
import type { ProductQualificationProfile } from './product-qualification-profile.js'

const AS_OF = '2026-08-10T00:00:00+00:00'

type ProfileDraft = Parameters<typeof createProductQualificationProfile>[0]

const baseProfileDraft: ProfileDraft = {
  tenantId: 'tenant-1', productId: 'product-1', profileVersion: 'seller-profile/rev-A',
  identity: {
    canonicalName: { state: 'OBSERVED', value: 'Industrial Filter', evidenceRefs: ['ev-profile'], reason: 'catalog' },
    aliases: { state: 'OBSERVED', value: ['filter'], evidenceRefs: ['ev-profile'], reason: 'catalog' },
    productFamilies: { state: 'OBSERVED', value: ['Process Filtration'], evidenceRefs: ['ev-profile'], reason: 'catalog' },
    hsCodes: { state: 'OBSERVED', value: ['842199'], evidenceRefs: ['ev-profile'], reason: 'catalog' },
    applications: { state: 'OBSERVED', value: ['Water Treatment'], evidenceRefs: ['ev-profile'], reason: 'catalog' },
    industries: { state: 'OBSERVED', value: ['Industrial'], evidenceRefs: ['ev-profile'], reason: 'catalog' },
  },
  capabilities: {
    certifications: { state: 'OBSERVED', value: ['ISO 9001'], evidenceRefs: ['ev-profile'], reason: 'catalog' },
    materials: { state: 'OBSERVED', value: ['Steel'], evidenceRefs: ['ev-profile'], reason: 'catalog' },
    specifications: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
    oem: { state: 'OBSERVED', value: true, evidenceRefs: ['ev-profile'], reason: 'catalog' },
    odm: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
    privateLabel: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
    customization: { state: 'OBSERVED', value: true, evidenceRefs: ['ev-profile'], reason: 'catalog' },
  },
  commercial: {
    minimumOrderQuantity: { state: 'OBSERVED', value: 100, evidenceRefs: ['ev-profile'], reason: 'catalog' },
    viableOrderSize: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
    annualCapacity: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
    leadTimeDays: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
  },
  markets: {
    targetCountries: { state: 'OBSERVED', value: ['DE', 'NL'], evidenceRefs: ['ev-profile'], reason: 'catalog' },
    excludedCountries: { state: 'OBSERVED', value: ['IR'], evidenceRefs: ['ev-profile'], reason: 'policy' },
    targetRegions: { state: 'OBSERVED', value: ['EU'], evidenceRefs: ['ev-profile'], reason: 'policy' },
  },
  buyerTargeting: {
    preferredArchetypes: { state: 'OBSERVED', value: ['DISTRIBUTOR'], evidenceRefs: ['ev-profile'], reason: 'policy' },
    acceptableArchetypes: { state: 'OBSERVED', value: ['OEM'], evidenceRefs: ['ev-profile'], reason: 'policy' },
    excludedArchetypes: { state: 'OBSERVED', value: ['RETAILER'], evidenceRefs: ['ev-profile'], reason: 'policy' },
  },
  disqualifiers: {
    mandatoryCertifications: { state: 'OBSERVED', value: ['ISO 9001'], evidenceRefs: ['ev-profile'], reason: 'policy' },
    unsupportedMarkets: { state: 'OBSERVED', value: ['IR'], evidenceRefs: ['ev-profile'], reason: 'policy' },
    incompatibleBuyerTypes: { state: 'OBSERVED', value: ['RETAILER'], evidenceRefs: ['ev-profile'], reason: 'policy' },
    other: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
  },
  evidenceRefs: ['ev-profile'], unstructuredEvidenceRefs: [],
}

function makeProfile(overrides: Partial<ProfileDraft> = {}): ProductQualificationProfile {
  return createProductQualificationProfile({ ...baseProfileDraft, ...overrides })
}

const briefEvidence = [
  { id: 'ev-profile', tenantId: 'tenant-1', referenceKind: 'KNOWLEDGE_EVIDENCE' as const, evidenceType: 'PRODUCT_PROFILE', capturedAt: '2026-08-09T00:00:00+00:00' },
  { id: 'ev-market', tenantId: 'tenant-1', referenceKind: 'CANONICAL_EXTERNAL' as const, evidenceType: 'PUBLIC_MARKET', capturedAt: '2026-08-09T00:00:00+00:00' },
]

const agentEvidence = [
  { id: 'ev-profile', tenantId: 'tenant-1', referenceKind: 'knowledge_evidence' as const, sourceType: 'tenant_document' as const, sourceId: 'profile', claim: 'Product profile evidence', capturedAt: '2026-08-09T00:00:00+00:00', confidence: 0.95 },
  { id: 'ev-market', tenantId: 'tenant-1', referenceKind: 'canonical_external' as const, sourceType: 'public_web' as const, sourceId: 'market-report', claim: 'Public market evidence', capturedAt: '2026-08-09T00:00:00+00:00', confidence: 0.8 },
]

const baseBriefDraft: MarketBriefDraft = {
  targetGeographies: ['DE'], excludedGeographies: ['IR'],
  buyerArchetypes: ['DISTRIBUTOR'], applications: ['Water Treatment'], demandPatterns: [],
  vocabulary: {
    exactTerms: ['industrial filter'], synonyms: ['process filter'],
    localLanguageTerms: [{ language: 'de', terms: ['Industriefilter'] }],
    hsCodes: ['842199'],
  },
  negativeTerms: ['consumer grade'], disqualifiers: [],
  timingHypotheses: [], constraints: [], assumptions: [],
  inclusionRules: ['buyer matches the supplied product profile'], exclusionRules: ['retail-only companies'],
}

function makeBrief(profile: ProductQualificationProfile, overrides: Partial<MarketBriefDraft> = {}) {
  return createMarketBrief({
    profile, evidence: briefEvidence, asOf: AS_OF,
    version: 'market-brief/gaps-1',
    freshness: { capturedAt: '2026-08-09T00:00:00+00:00', maxAgeDays: 180 },
    draft: { ...baseBriefDraft, ...overrides },
  })
}

function designWith(profile: ProductQualificationProfile, brief: ReturnType<typeof makeBrief>, policyOverrides: Record<string, unknown> = {}) {
  return prepareGuanlanSkill({
    tenantId: profile.tenantId, productId: profile.productId, asOf: AS_OF, profile,
    profileVersion: profile.profileVersion, profileFingerprint: profile.profileFingerprint,
    skillId: 'guanlan/design-buyer-search', marketBrief: brief,
    marketEvidence: [{ id: 'ev-profile', evidenceType: 'PRODUCT_PROFILE' }, { id: 'ev-market', evidenceType: 'PUBLIC_MARKET' }],
    evidenceRefs: agentEvidence,
    policy: { maxResults: 100, maxProviderCalls: 2, maxCredits: 0, freshnessWindowDays: 180, ...policyOverrides },
    targetBuyerSearchStrategyVersion: 'buyer-search-strategy/gaps-1',
  } as never)
}

function strategyOf(result: ReturnType<typeof designWith>) {
  if (result.data.kind !== 'strategy') throw new Error(`expected a completed strategy, got ${result.status}/${result.data.kind}`)
  return result.data.strategy
}

describe('design-buyer-search plan gaps', () => {
  it('carries brief HS codes and local-language terms into the search plan', () => {
    const profile = makeProfile()
    const result = designWith(profile, makeBrief(profile))
    expect(result.status).toBe('completed')
    const families = strategyOf(result).queryFamilies
    expect(families).toContainEqual(expect.objectContaining({ type: 'HS_CODE', terms: ['842199'] }))
    expect(families).toContainEqual(expect.objectContaining({ language: 'de', terms: ['Industriefilter'] }))
  })

  it('derives negative terms from the brief negative list and inapplicable markets', () => {
    const profile = makeProfile()
    const result = designWith(profile, makeBrief(profile))
    expect(result.status).toBe('completed')
    const rules = strategyOf(result).exclusionRules
    expect(rules).toContain('not:consumer grade')
    expect(rules).toContain('not:IR')
  })

  it('excludes obvious intermediaries unless the profile explicitly targets them', () => {
    const profile = makeProfile()
    const result = designWith(profile, makeBrief(profile))
    expect(result.status).toBe('completed')
    const rules = strategyOf(result).exclusionRules
    for (const rule of ['exclude-buyer-type:RETAILER', 'exclude-buyer-type:TRADER', 'exclude-buyer-type:PLATFORM', 'exclude-buyer-type:LOGISTICS']) {
      expect(rules).toContain(rule)
    }
    // DISTRIBUTOR is explicitly preferred by the profile and must not be excluded.
    expect(rules).not.toContain('exclude-buyer-type:DISTRIBUTOR')
  })

  it('stops when no intermediary exclusion can be derived for the plan', () => {
    const profile = makeProfile({
      buyerTargeting: {
        preferredArchetypes: { state: 'OBSERVED', value: ['DISTRIBUTOR', 'TRADER', 'PLATFORM', 'LOGISTICS'], evidenceRefs: ['ev-profile'], reason: 'policy' },
        acceptableArchetypes: { state: 'OBSERVED', value: ['OEM'], evidenceRefs: ['ev-profile'], reason: 'policy' },
        excludedArchetypes: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
      },
      disqualifiers: {
        mandatoryCertifications: { state: 'OBSERVED', value: ['ISO 9001'], evidenceRefs: ['ev-profile'], reason: 'policy' },
        unsupportedMarkets: { state: 'OBSERVED', value: ['IR'], evidenceRefs: ['ev-profile'], reason: 'policy' },
        incompatibleBuyerTypes: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
        other: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
      },
    })
    const result = designWith(profile, makeBrief(profile))
    expect(result.status).toBe('stopped')
    expect(result.data.kind === 'stopped' && result.data.reasonCode).toBe('INTERMEDIARY_EXCLUSION_MISSING')
  })

  it('stops when the plan target geographies exceed the product profile scope', () => {
    const profile = makeProfile()
    const result = designWith(profile, makeBrief(profile, { targetGeographies: ['DE', 'IR'] }))
    expect(result.status).toBe('stopped')
    expect(result.data.kind === 'stopped' && result.data.reasonCode).toBe('SEARCH_SCOPE_EXCEEDS_PROFILE')
  })

  it('makes deduplication keys selectable and adds a domainless fallback', () => {
    const profile = makeProfile()
    const fallback = designWith(profile, makeBrief(profile))
    expect(fallback.status).toBe('completed')
    expect(strategyOf(fallback).deduplicationKeys).toEqual(['DOMAIN', 'NORMALIZED_NAME_COUNTRY'])
    const selected = designWith(profile, makeBrief(profile), { deduplicationKeys: ['CANONICAL_COMPANY_ID'] })
    expect(selected.status).toBe('completed')
    expect(strategyOf(selected).deduplicationKeys).toEqual(['CANONICAL_COMPANY_ID'])
  })

  it('splits trade-record and public-registry discovery into labeled query groups', () => {
    const profile = makeProfile()
    const result = designWith(profile, makeBrief(profile))
    expect(result.status).toBe('completed')
    const families = strategyOf(result).queryFamilies
    const trade = families.filter((family) => family.discoverySource === 'TRADE_RECORD')
    const registry = families.filter((family) => family.discoverySource === 'PUBLIC_REGISTRY')
    expect(trade.length).toBeGreaterThan(0)
    expect(registry.length).toBeGreaterThan(0)
    expect(trade.every((family) => family.type === 'HS_CODE')).toBe(true)
    expect(registry.some((family) => family.terms.includes('industrial filter'))).toBe(true)
  })

  it('declares the downstream capabilities required to honor the strategy', () => {
    const profile = makeProfile()
    const strategy = strategyOf(designWith(profile, makeBrief(profile)))
    expect(strategy.requiredCapabilities).toEqual([
      'SELECTABLE_DEDUPLICATION',
      'SOURCE_SEPARATED_QUERIES',
      'STRUCTURED_EXCLUSIONS',
    ])
  })

  it('escalates to review when no HS code is available for the trade-record group', () => {
    const profile = makeProfile({
      identity: {
        ...baseProfileDraft.identity,
        hsCodes: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
      },
    })
    const brief = makeBrief(profile, { vocabulary: { ...baseBriefDraft.vocabulary, hsCodes: [] } })
    const result = designWith(profile, brief)
    expect(result.status).toBe('needs_review')
    expect(result.data.kind).toBe('strategy_review')
  })

  it.each([
    ['code versus English name', ['IR'], ['Iran']],
    ['case-insensitive code', ['IR'], ['ir']],
    ['simplified versus traditional Chinese name', ['中国'], ['中國']],
  ])('stops excluded geography represented as %s', (_label, excluded, target) => {
    const profile = makeProfile({
      markets: {
        ...baseProfileDraft.markets,
        excludedCountries: { state: 'OBSERVED', value: excluded, evidenceRefs: ['ev-profile'], reason: 'policy' },
      },
      disqualifiers: {
        ...baseProfileDraft.disqualifiers,
        unsupportedMarkets: { state: 'OBSERVED', value: excluded, evidenceRefs: ['ev-profile'], reason: 'policy' },
      },
    })
    const result = designWith(profile, makeBrief(profile, { targetGeographies: target }))
    expect(result).toMatchObject({ status: 'stopped', data: { kind: 'stopped', reasonCode: 'SEARCH_SCOPE_EXCEEDS_PROFILE' } })
  })

  it('treats targeted intermediary types case-insensitively when applying the stop condition', () => {
    const profile = makeProfile({
      buyerTargeting: {
        preferredArchetypes: { state: 'OBSERVED', value: ['distributor', 'trader', 'platform', 'logistics'], evidenceRefs: ['ev-profile'], reason: 'policy' },
        acceptableArchetypes: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
        excludedArchetypes: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
      },
      disqualifiers: {
        ...baseProfileDraft.disqualifiers,
        incompatibleBuyerTypes: { state: 'UNKNOWN', evidenceRefs: [], reason: 'not assessed' },
      },
    })
    const result = designWith(profile, makeBrief(profile))
    expect(result).toMatchObject({ status: 'stopped', data: { kind: 'stopped', reasonCode: 'INTERMEDIARY_EXCLUSION_MISSING' } })
  })

  it('stops a self-contradictory target and excluded geography overlap', () => {
    const profile = makeProfile()
    const result = designWith(profile, makeBrief(profile, { targetGeographies: ['DE'], excludedGeographies: ['de'] }))
    expect(result).toMatchObject({ status: 'stopped', data: { kind: 'stopped', reasonCode: 'SEARCH_SCOPE_CONTRADICTORY' } })
  })

  it('keeps the brief fingerprint stable when a search term is repeated with different case', () => {
    const profile = makeProfile()
    const baseline = makeBrief(profile, {
      vocabulary: { ...baseBriefDraft.vocabulary, exactTerms: ['filter', 'pump'] },
    })
    const withCaseDuplicate = makeBrief(profile, {
      vocabulary: { ...baseBriefDraft.vocabulary, exactTerms: ['pump', 'Filter', 'filter'] },
    })
    expect(withCaseDuplicate.fingerprint).toBe(baseline.fingerprint)
  })
})
