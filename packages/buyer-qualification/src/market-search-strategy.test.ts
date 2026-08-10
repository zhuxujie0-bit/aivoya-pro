import { describe, expect, it } from 'vitest'

import {
  createProductQualificationProfile,
  createMarketBrief,
  createBuyerSearchStrategy,
  createMarketSignalChangeProposal,
} from './index.js'

const HASH = 'a'.repeat(64)
const FRESHNESS = {
  capturedAt: '2026-08-09T00:00:00+00:00',
  observedFrom: '2026-01-01',
  observedTo: '2026-07-31',
  maxAgeDays: 180,
}

const evidence = [
  { id: 'ev-product', tenantId: 'tenant-1', referenceKind: 'KNOWLEDGE_EVIDENCE' as const, evidenceType: 'PRODUCT_PROFILE' },
  { id: 'ev-market', tenantId: 'tenant-1', referenceKind: 'CANONICAL_EXTERNAL' as const, evidenceType: 'TRADE_ACTIVITY' },
]

function fact<T>(value: T, refs = ['ev-product']) {
  return { state: 'OBSERVED' as const, value, evidenceRefs: refs, reason: 'Reviewed source.' }
}

function unknown(reason: string) {
  return { state: 'UNKNOWN' as const, evidenceRefs: [], reason }
}

function profile() {
  return createProductQualificationProfile({
    tenantId: 'tenant-1', productId: 'product-1', profileVersion: 'product-profile/1.0.0',
    identity: {
      canonicalName: fact('Industrial Filter'), aliases: fact(['filter', ' Industrial Filter ']),
      productFamilies: fact(['Process Filtration']), hsCodes: fact(['842199']),
      applications: fact(['Water Treatment']), industries: fact(['Industrial']),
    },
    capabilities: {
      certifications: fact(['ISO 9001']), materials: fact(['Steel']),
      specifications: fact([{ key: 'mesh', value: '100', unit: 'micron' }]),
      oem: fact(true), odm: unknown('Not assessed'), privateLabel: fact(false), customization: fact(true),
    },
    commercial: {
      minimumOrderQuantity: fact(100), viableOrderSize: fact({ minimum: 100 }),
      annualCapacity: fact(10000), leadTimeDays: fact({ minimum: 30, maximum: 45 }),
    },
    markets: { targetCountries: fact(['DE', 'NL']), excludedCountries: fact(['IR']), targetRegions: fact(['EU']) },
    buyerTargeting: {
      preferredArchetypes: fact(['DISTRIBUTOR']), acceptableArchetypes: fact(['OEM']), excludedArchetypes: fact(['RETAILER']),
    },
    disqualifiers: {
      mandatoryCertifications: fact(['ISO 9001']), unsupportedMarkets: fact(['IR']),
      incompatibleBuyerTypes: fact(['RETAILER']), other: fact(['Residential-only']),
    },
    evidenceRefs: ['ev-product'], unstructuredEvidenceRefs: [],
  })
}

const completeProfileEvidence = [
  ...evidence,
  { id: 'ev-contradiction', tenantId: 'tenant-1', referenceKind: 'KNOWLEDGE_EVIDENCE' as const, evidenceType: 'PRODUCT_PROFILE' },
  { id: 'ev-derivation', tenantId: 'tenant-1', referenceKind: 'KNOWLEDGE_EVIDENCE' as const, evidenceType: 'PRODUCT_PROFILE' },
  { id: 'ev-fact', tenantId: 'tenant-1', referenceKind: 'KNOWLEDGE_EVIDENCE' as const, evidenceType: 'PRODUCT_PROFILE' },
  { id: 'ev-shared', tenantId: 'tenant-1', referenceKind: 'KNOWLEDGE_EVIDENCE' as const, evidenceType: 'PRODUCT_PROFILE' },
  { id: 'ev-unstructured', tenantId: 'tenant-1', referenceKind: 'KNOWLEDGE_EVIDENCE' as const, evidenceType: 'PRODUCT_PROFILE' },
]

function profileWithCompleteEvidenceClosure() {
  const { profileFingerprint: _profileFingerprint, ...draft } = profile()
  void _profileFingerprint
  return createProductQualificationProfile({
    ...draft,
    identity: {
      ...draft.identity,
      canonicalName: {
        ...draft.identity.canonicalName,
        evidenceRefs: ['ev-product', 'ev-fact', 'ev-shared'],
        derivation: { ruleId: 'canonical-name', inputEvidenceRefs: ['ev-derivation', 'ev-shared'] },
        contradiction: { evidenceRefs: ['ev-contradiction', 'ev-shared'], reason: 'Conflicting catalog name.' },
      },
    },
    evidenceRefs: ['ev-product', 'ev-shared'],
    unstructuredEvidenceRefs: ['ev-unstructured', 'ev-shared'],
  })
}

const briefDraft = {
  targetGeographies: [' NL ', 'DE', 'DE'], excludedGeographies: ['IR'], buyerArchetypes: ['OEM', 'DISTRIBUTOR'],
  applications: [' water treatment '], demandPatterns: ['replacement cycle'],
  vocabulary: {
    exactTerms: [' industrial filter '], synonyms: ['process filter', 'process filter'],
    localLanguageTerms: [{ language: 'de', terms: ['Industriefilter', ' Industriefilter '] }], hsCodes: ['842199'],
  },
  negativeTerms: ['consumer filter'], disqualifiers: ['retail-only companies'],
  timingHypotheses: [unknown('No timing evidence')], constraints: [unknown('MOQ is known only from profile')],
  assumptions: [{ state: 'STALE' as const, statement: 'The regional demand report is stale.', reason: 'Older than policy window.', evidenceRefs: ['ev-market'] }],
  inclusionRules: ['importers of industrial filtration equipment'], exclusionRules: ['retail-only companies'],
}

function makeBrief(overrides: Record<string, unknown> = {}, asOf = '2026-08-10T00:00:00+00:00') {
  return createMarketBrief({ profile: profile(), evidence, asOf, version: 'market-brief/1.0.0', freshness: FRESHNESS, draft: { ...briefDraft, ...overrides } })
}

function executableDraft() {
  return {
    executionMode: 'EXECUTABLE' as const,
    queryFamilies: [{ type: 'EXACT' as const, terms: ['filter'], geographyCodes: ['DE'] }],
    inclusionRules: [],
    exclusionRules: [],
    evidenceRequirements: { requiredTypes: ['TRADE_ACTIVITY'], minimumEvidenceRefs: 1, freshnessWindowDays: 180 },
    assumptions: [{ ...unknown('Not assessed'), statement: 'Evidence scope is not assessed' }],
    evidenceRefs: ['ev-market'],
    budgets: { maxResults: 10, maxProviderCalls: 1, maxCredits: 0 },
    deduplicationKeys: ['DOMAIN' as const],
  }
}

describe('deterministic market/search builders', () => {
  it('canonicalizes set-like inputs but preserves opaque hypothesis order and UNKNOWN', () => {
    const first = makeBrief()
    const second = makeBrief({ targetGeographies: ['DE', 'NL'], buyerArchetypes: ['DISTRIBUTOR', 'OEM'] })
    expect(first).toEqual(second)
    expect(first.targetGeographies).toEqual(['DE', 'NL'])
    expect(first.assumptions[0]?.state).toBe('STALE')
    expect(first.timingHypotheses[0]?.state).toBe('UNKNOWN')
    expect(first.timingHypotheses[0]).not.toMatchObject({ value: false })
  })

  it('binds the brief to the exact product profile version and fingerprint', () => {
    const result = makeBrief()
    expect(result.productProfileVersion).toBe('product-profile/1.0.0')
    expect(result.productProfileFingerprint).toBe(profile().profileFingerprint)
    expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/)
  })

  it('propagates the deduplicated complete profile evidence closure into a new brief', () => {
    const result = createMarketBrief({
      profile: profileWithCompleteEvidenceClosure(), evidence: completeProfileEvidence,
      asOf: '2026-08-10T00:00:00+00:00', version: 'market-brief/1.0.0', freshness: FRESHNESS, draft: briefDraft,
    })
    expect(result.evidenceRefs).toEqual([
      'ev-contradiction', 'ev-derivation', 'ev-fact', 'ev-market', 'ev-product', 'ev-shared', 'ev-unstructured',
    ])
  })

  it('rejects a forged upstream profile fingerprint', () => {
    expect(() => createMarketBrief({ profile: { ...profile(), profileFingerprint: HASH }, evidence, asOf: '2026-08-10T00:00:00+00:00', version: 'market-brief/1.0.0', freshness: FRESHNESS, draft: briefDraft })).toThrow(/profile.*fingerprint/i)
  })

  it('rejects cross-tenant and unresolved evidence', () => {
    expect(() => makeBrief({ assumptions: [{ state: 'CONFIRMED', statement: 'Demand exists', reason: 'Review', evidenceRefs: ['ev-other'] }] })).toThrow(/unresolved/i)
    expect(() => createMarketBrief({ profile: profile(), evidence: evidence.map((item) => item.id === 'ev-market' ? { ...item, tenantId: 'tenant-2' } : item), asOf: '2026-08-10T00:00:00+00:00', version: 'market-brief/1.0.0', freshness: FRESHNESS, draft: { ...briefDraft, assumptions: [{ state: 'CONFIRMED', statement: 'Demand exists', reason: 'Review', evidenceRefs: ['ev-market'] }] } })).toThrow(/tenant/i)
  })

  it('rejects a profile fingerprint that does not match the supplied profile', () => {
    expect(() => createBuyerSearchStrategy({
      profile: profile(), marketBrief: { ...makeBrief(), productProfileFingerprint: HASH }, evidence, asOf: '2026-08-10T00:00:00+00:00',
      version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS, draft: {
        executionMode: 'DRAFT', queryFamilies: [{ type: 'EXACT', terms: ['filter'], geographyCodes: ['DE'] }],
        inclusionRules: [], exclusionRules: [], evidenceRequirements: { requiredTypes: [], minimumEvidenceRefs: 0, freshnessWindowDays: 180 },
        assumptions: [unknown('Not assessed')], evidenceRefs: [], budgets: { maxResults: 10, maxProviderCalls: 1, maxCredits: 0 },
        deduplicationKeys: ['DOMAIN'],
      },
    })).toThrow(/binding|fingerprint/i)
  })

  it('builds a strategy bound to the brief and preserves query-family order', () => {
    const marketBrief = makeBrief()
    const result = createBuyerSearchStrategy({
      profile: profile(), marketBrief, evidence, asOf: '2026-08-10T00:00:00+00:00', version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS,
      draft: {
        executionMode: 'EXECUTABLE', queryFamilies: [
          { type: 'EXACT', terms: ['industrial filter'], geographyCodes: ['DE', 'NL'] },
          { type: 'REGIONAL', terms: ['filter importer'], geographyCodes: ['EU'] },
        ], inclusionRules: ['industrial importers'], exclusionRules: ['retail-only'],
        evidenceRequirements: { requiredTypes: ['TRADE_ACTIVITY'], minimumEvidenceRefs: 1, freshnessWindowDays: 180 },
        assumptions: [{ ...unknown('HS specificity not assessed'), statement: 'HS code is sufficiently specific' }], evidenceRefs: ['ev-market'],
        budgets: { maxResults: 100, maxProviderCalls: 10, maxCredits: 500 }, deduplicationKeys: ['DOMAIN'],
      },
    })
    expect(result.marketBriefFingerprint).toBe(marketBrief.fingerprint)
    expect(result.queryFamilies.map((item) => item.type)).toEqual(['EXACT', 'REGIONAL'])
  })

  it('rejects executable strategies whose required evidence type is not supplied', () => {
    const marketBrief = makeBrief()
    expect(() => createBuyerSearchStrategy({
      profile: profile(), marketBrief, evidence, asOf: '2026-08-10T00:00:00+00:00', version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS,
      draft: {
        executionMode: 'EXECUTABLE', queryFamilies: [{ type: 'EXACT', terms: ['filter'], geographyCodes: ['DE'] }], inclusionRules: [], exclusionRules: [],
        evidenceRequirements: { requiredTypes: ['PUBLIC_BUSINESS_PROFILE'], minimumEvidenceRefs: 1, freshnessWindowDays: 180 },
        assumptions: [{ ...unknown('Not assessed'), statement: 'Business profile is not assessed' }], evidenceRefs: ['ev-market'],
        budgets: { maxResults: 10, maxProviderCalls: 1, maxCredits: 0 }, deduplicationKeys: ['DOMAIN'],
      },
    })).toThrow(/evidence.*type|required.*PUBLIC_BUSINESS_PROFILE/i)
  })

  it('enforces the minimum referenced evidence count for executable strategies', () => {
    const marketBrief = makeBrief()
    expect(() => createBuyerSearchStrategy({
      profile: profile(), marketBrief, evidence, asOf: '2026-08-10T00:00:00+00:00', version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS,
      draft: {
        executionMode: 'EXECUTABLE', queryFamilies: [{ type: 'EXACT', terms: ['filter'], geographyCodes: ['DE'] }], inclusionRules: [], exclusionRules: [],
        evidenceRequirements: { requiredTypes: ['TRADE_ACTIVITY'], minimumEvidenceRefs: 2, freshnessWindowDays: 180 },
        assumptions: [{ ...unknown('Not assessed'), statement: 'Evidence scope is not assessed' }], evidenceRefs: ['ev-market'],
        budgets: { maxResults: 10, maxProviderCalls: 1, maxCredits: 0 }, deduplicationKeys: ['DOMAIN'],
      },
    })).toThrow(/minimum.*evidence/i)
  })

  it('blocks executable strategies on expired or malformed required evidence', () => {
    const marketBrief = makeBrief()
    const executable = (suppliedEvidence: typeof evidence) => createBuyerSearchStrategy({
      profile: profile(), marketBrief, evidence: suppliedEvidence, asOf: '2026-08-10T00:00:00+00:00', version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS,
      draft: {
        executionMode: 'EXECUTABLE', queryFamilies: [{ type: 'EXACT', terms: ['filter'], geographyCodes: ['DE'] }], inclusionRules: [], exclusionRules: [],
        evidenceRequirements: { requiredTypes: ['TRADE_ACTIVITY'], minimumEvidenceRefs: 1, freshnessWindowDays: 180 },
        assumptions: [{ ...unknown('Not assessed'), statement: 'Evidence scope is not assessed' }], evidenceRefs: ['ev-market'],
        budgets: { maxResults: 10, maxProviderCalls: 1, maxCredits: 0 }, deduplicationKeys: ['DOMAIN'],
      },
    })
    expect(() => executable(evidence.map((item) => item.id === 'ev-market' ? { ...item, expiresAt: '2026-08-01T00:00:00+00:00' } : item))).toThrow(/stale/i)
    expect(() => executable(evidence.map((item) => item.id === 'ev-market' ? { ...item, capturedAt: 'not-a-timestamp' } : item))).toThrow(/timestamp/i)
  })

  it('rejects invalid calendar dates instead of accepting Date.parse normalization', () => {
    expect(() => makeBrief({}, '2026-08-10T00:00:00+00:00')).not.toThrow()
    expect(() => createMarketBrief({
      profile: profile(), evidence: evidence.map((item) => item.id === 'ev-market' ? { ...item, capturedAt: '2026-02-30T00:00:00+00:00' } : item),
      asOf: '2026-08-10T00:00:00+00:00', version: 'market-brief/1.0.0', freshness: FRESHNESS, draft: briefDraft,
    })).toThrow(/timestamp/i)
  })

  it('rejects calendar-normalized asOf timestamps in brief and strategy builders', () => {
    const invalidAsOf = '2026-02-30T00:00:00+00:00'
    const earlierFreshness = { ...FRESHNESS, capturedAt: '2026-02-01T00:00:00+00:00' }
    expect(() => createMarketBrief({
      profile: profile(), evidence, asOf: invalidAsOf, version: 'market-brief/1.0.0', freshness: earlierFreshness, draft: briefDraft,
    })).toThrow(/as.of/i)
    expect(() => createBuyerSearchStrategy({
      profile: profile(), marketBrief: makeBrief(), evidence, asOf: invalidAsOf,
      version: 'buyer-search-strategy/1.0.0', freshness: earlierFreshness,
      draft: { ...executableDraft(), executionMode: 'DRAFT', evidenceRequirements: { requiredTypes: [], minimumEvidenceRefs: 0, freshnessWindowDays: 180 }, evidenceRefs: [] },
    })).toThrow(/as.of/i)
  })

  it('blocks executable strategies when profile evidence in the effective closure is stale', () => {
    const staleProfileEvidence = evidence.map((item) => item.id === 'ev-product'
      ? { ...item, expiresAt: '2026-08-01T00:00:00+00:00' }
      : item)
    expect(() => createBuyerSearchStrategy({
      profile: profile(), marketBrief: makeBrief(), evidence: staleProfileEvidence,
      asOf: '2026-08-10T00:00:00+00:00', version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS,
      draft: executableDraft(),
    })).toThrow(/stale/i)
  })

  it('allows DRAFT but blocks EXECUTABLE when nested profile derivation evidence is expired', () => {
    const productProfile = profileWithCompleteEvidenceClosure()
    const expiredEvidence = completeProfileEvidence.map((item) => item.id === 'ev-derivation'
      ? { ...item, expiresAt: '2026-08-01T00:00:00+00:00' }
      : item)
    const marketBrief = createMarketBrief({
      profile: productProfile, evidence: expiredEvidence, asOf: '2026-08-10T00:00:00+00:00',
      version: 'market-brief/1.0.0', freshness: FRESHNESS, draft: briefDraft,
    })
    const input = {
      profile: productProfile, marketBrief, evidence: expiredEvidence, asOf: '2026-08-10T00:00:00+00:00',
      version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS, draft: executableDraft(),
    }
    expect(() => createBuyerSearchStrategy({ ...input, draft: { ...input.draft, executionMode: 'DRAFT' } })).not.toThrow()
    expect(() => createBuyerSearchStrategy(input)).toThrow(/stale/i)
  })

  it('allows DRAFT but blocks EXECUTABLE when nested profile contradiction evidence is future', () => {
    const productProfile = profileWithCompleteEvidenceClosure()
    const futureEvidence = completeProfileEvidence.map((item) => item.id === 'ev-contradiction'
      ? { ...item, observedAt: '2026-08-11T00:00:00+00:00' }
      : item)
    const marketBrief = createMarketBrief({
      profile: productProfile, evidence: futureEvidence, asOf: '2026-08-10T00:00:00+00:00',
      version: 'market-brief/1.0.0', freshness: FRESHNESS, draft: briefDraft,
    })
    const input = {
      profile: productProfile, marketBrief, evidence: futureEvidence, asOf: '2026-08-10T00:00:00+00:00',
      version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS, draft: executableDraft(),
    }
    expect(() => createBuyerSearchStrategy({ ...input, draft: { ...input.draft, executionMode: 'DRAFT' } })).not.toThrow()
    expect(() => createBuyerSearchStrategy(input)).toThrow(/future.*observation|future/i)
  })

  it('allows DRAFT but blocks EXECUTABLE when market-brief evidence is future', () => {
    const marketEvidence = [...evidence, {
      id: 'ev-brief', tenantId: 'tenant-1', referenceKind: 'CANONICAL_EXTERNAL' as const,
      evidenceType: 'MARKET_BRIEF', observedAt: '2026-08-11T00:00:00+00:00',
    }]
    const marketBrief = createMarketBrief({
      profile: profile(), evidence: marketEvidence, asOf: '2026-08-10T00:00:00+00:00',
      version: 'market-brief/1.0.0', freshness: FRESHNESS,
      draft: { ...briefDraft, assumptions: [{ state: 'CONFIRMED', statement: 'Demand is increasing.', reason: 'Market review.', evidenceRefs: ['ev-brief'] }] },
    })
    const input = {
      profile: profile(), marketBrief, evidence: marketEvidence, asOf: '2026-08-10T00:00:00+00:00',
      version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS, draft: executableDraft(),
    }
    expect(() => createBuyerSearchStrategy({ ...input, draft: { ...input.draft, executionMode: 'DRAFT' } })).not.toThrow()
    expect(() => createBuyerSearchStrategy(input)).toThrow(/future.*observation|future/i)
  })

  it('blocks executable strategies when assumption evidence in the effective closure is stale', () => {
    const assumptionEvidence = [...evidence, {
      id: 'ev-assumption', tenantId: 'tenant-1', referenceKind: 'CANONICAL_EXTERNAL' as const,
      evidenceType: 'MARKET_ASSUMPTION', expiresAt: '2026-08-01T00:00:00+00:00',
    }]
    expect(() => createBuyerSearchStrategy({
      profile: profile(), marketBrief: makeBrief(), evidence: assumptionEvidence,
      asOf: '2026-08-10T00:00:00+00:00', version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS,
      draft: {
        ...executableDraft(),
        assumptions: [{ state: 'CONFIRMED', statement: 'Demand is increasing.', reason: 'Market review.', evidenceRefs: ['ev-assumption'] }],
      },
    })).toThrow(/stale/i)
  })

  it('allows future observation periods only for explicit DRAFT behavior', () => {
    const marketBrief = makeBrief()
    const futureEvidence = evidence.map((item) => item.id === 'ev-market' ? {
      ...item, observedAt: '2026-08-11T00:00:00+00:00', observedFrom: '2026-08-11', observedTo: '2026-08-12',
    } : item)
    const draft = {
      executionMode: 'DRAFT' as const, queryFamilies: [{ type: 'EXACT' as const, terms: ['filter'], geographyCodes: ['DE'] }], inclusionRules: [], exclusionRules: [],
      evidenceRequirements: { requiredTypes: [], minimumEvidenceRefs: 0, freshnessWindowDays: 180 }, assumptions: [{ ...unknown('Not assessed'), statement: 'Future period needs review' }], evidenceRefs: ['ev-market'],
      budgets: { maxResults: 10, maxProviderCalls: 1, maxCredits: 0 }, deduplicationKeys: ['DOMAIN' as const],
    }
    expect(() => createBuyerSearchStrategy({ profile: profile(), marketBrief, evidence: futureEvidence, asOf: '2026-08-10T00:00:00+00:00', version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS, draft })).not.toThrow()
    expect(() => createBuyerSearchStrategy({ profile: profile(), marketBrief, evidence: futureEvidence, asOf: '2026-08-10T00:00:00+00:00', version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS, draft: { ...draft, executionMode: 'EXECUTABLE', evidenceRequirements: { requiredTypes: ['TRADE_ACTIVITY'], minimumEvidenceRefs: 1, freshnessWindowDays: 180 } } })).toThrow(/future.*observation|future/i)
  })

  it('merges duplicate local-language entries with locale-independent canonical output', () => {
    const result = makeBrief({ vocabulary: { ...briefDraft.vocabulary, localLanguageTerms: [
      { language: 'de', terms: ['Z-filter', 'a-filter'] },
      { language: 'de', terms: [' a-filter ', 'Ä-filter'] },
    ] } })
    expect(result.vocabulary.localLanguageTerms).toEqual([{ language: 'de', terms: ['Z-filter', 'a-filter', 'Ä-filter'] }])
    expect(result).toEqual(makeBrief({ vocabulary: { ...briefDraft.vocabulary, localLanguageTerms: [
      { language: 'de', terms: ['Ä-filter', 'a-filter'] },
      { language: 'de', terms: ['Z-filter', 'a-filter'] },
    ] } }))
  })

  it('evaluates stale evidence against caller-supplied asOf and replays identically', () => {
    const staleEvidence = evidence.map((item) => item.id === 'ev-market' ? { ...item, expiresAt: '2026-07-01T00:00:00+00:00' } : item)
    const draft = { ...briefDraft, assumptions: [{ state: 'CONFIRMED' as const, statement: 'Demand exists', reason: 'Reviewed source.', evidenceRefs: ['ev-market'] }] }
    const input = { profile: profile(), evidence: staleEvidence, asOf: '2026-08-10T00:00:00+00:00', version: 'market-brief/1.0.0', freshness: FRESHNESS, draft }
    const first = createMarketBrief(input)
    const second = createMarketBrief(input)
    expect(first).toEqual(second)
    expect(first.assumptions[0]?.state).toBe('STALE')
  })

  it('requires explicit asOf and remains replay-stable when evidence stays fresh', () => {
    const earlier = makeBrief({}, '2026-08-10T00:00:00+00:00')
    const later = makeBrief({}, '2026-08-11T00:00:00+00:00')
    expect(earlier).toEqual(later)
  })

  it('creates a review-only signal proposal with immutable bindings', () => {
    const marketBrief = makeBrief()
    const strategy = createBuyerSearchStrategy({
      profile: profile(), marketBrief, evidence, asOf: '2026-08-10T00:00:00+00:00', version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS,
      draft: { executionMode: 'DRAFT', queryFamilies: [{ type: 'EXACT', terms: ['filter'], geographyCodes: ['DE'] }], inclusionRules: [], exclusionRules: [], evidenceRequirements: { requiredTypes: [], minimumEvidenceRefs: 0, freshnessWindowDays: 180 }, assumptions: [{ ...unknown('Not assessed'), statement: 'Search scope is not assessed' }], evidenceRefs: [], budgets: { maxResults: 10, maxProviderCalls: 1, maxCredits: 0 }, deduplicationKeys: ['DOMAIN'] },
    })
    const result = createMarketSignalChangeProposal({
      profile: profile(), marketBrief, strategy, evidence, proposalId: 'proposal-1', observedAt: '2026-08-10T00:00:00+00:00',
      changedAssumption: { before: 'UNKNOWN', after: 'CONFIRMED', statement: 'Demand is growing' },
      affectedArtifacts: [strategy.version], evidenceRefs: ['ev-market'], uncertainty: 'One period only', recommendedAction: 'Review before activation',
    })
    expect(result.status).toBe('REVIEW_REQUIRED')
    expect(result.searchStrategyFingerprint).toBe(strategy.fingerprint)
  })

  it('rejects a forged strategy fingerprint before creating a signal proposal', () => {
    const marketBrief = makeBrief()
    const strategy = createBuyerSearchStrategy({
      profile: profile(), marketBrief, evidence, asOf: '2026-08-10T00:00:00+00:00', version: 'buyer-search-strategy/1.0.0', freshness: FRESHNESS,
      draft: { executionMode: 'DRAFT', queryFamilies: [{ type: 'EXACT', terms: ['filter'], geographyCodes: ['DE'] }], inclusionRules: [], exclusionRules: [], evidenceRequirements: { requiredTypes: [], minimumEvidenceRefs: 0, freshnessWindowDays: 180 }, assumptions: [{ ...unknown('Not assessed'), statement: 'Search scope is not assessed' }], evidenceRefs: [], budgets: { maxResults: 10, maxProviderCalls: 1, maxCredits: 0 }, deduplicationKeys: ['DOMAIN'] },
    })
    expect(() => createMarketSignalChangeProposal({
      profile: profile(), marketBrief, strategy: { ...strategy, fingerprint: HASH }, evidence, proposalId: 'proposal-forged', observedAt: '2026-08-10T00:00:00+00:00',
      changedAssumption: { before: 'UNKNOWN', after: 'UNKNOWN', statement: 'No change' }, affectedArtifacts: [strategy.version], evidenceRefs: [], uncertainty: 'Uncertain', recommendedAction: 'Review',
    })).toThrow(/strategy.*fingerprint/i)
  })
})
