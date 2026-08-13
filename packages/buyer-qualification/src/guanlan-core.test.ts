import { describe, expect, it } from 'vitest'

import { createProductQualificationProfile, prepareGuanlanSkill } from './index.js'

const HASH = 'a'.repeat(64)
const profile = createProductQualificationProfile({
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
})

const evidence = [
  { id: 'ev-profile', tenantId: 'tenant-1', referenceKind: 'knowledge_evidence' as const, sourceType: 'tenant_document' as const, sourceId: 'profile', claim: 'Product profile evidence', capturedAt: '2026-08-09T00:00:00+00:00', confidence: 0.95 },
  { id: 'ev-market', tenantId: 'tenant-1', referenceKind: 'canonical_external' as const, sourceType: 'public_web' as const, sourceId: 'market-report', claim: 'Public market evidence', capturedAt: '2026-08-09T00:00:00+00:00', confidence: 0.8 },
]

const base = {
  tenantId: 'tenant-1', productId: 'product-1', asOf: '2026-08-10T00:00:00+00:00', profile,
  profileVersion: profile.profileVersion, profileFingerprint: profile.profileFingerprint,
  marketEvidence: [{ id: 'ev-profile', evidenceType: 'PRODUCT_PROFILE' }, { id: 'ev-market', evidenceType: 'PUBLIC_MARKET' }],
  targetGeographies: ['DE'], excludedGeographies: ['IR'],
}

describe('Guanlan pure runtime core', () => {
  it('builds a deterministic research brief and preserves UNKNOWN rather than false', () => {
    const observations = [
      { id: 'obs-1', kind: 'buyer_archetype' as const, values: ['DISTRIBUTOR'], state: 'CONFIRMED' as const, reason: 'trade', evidenceRefs: ['ev-market'] },
      { id: 'obs-2', kind: 'timing_hypothesis' as const, values: [], state: 'UNKNOWN' as const, reason: 'not measured', evidenceRefs: [] },
    ]
    const first = prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations, evidenceRefs: evidence })
    const second = prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations: [...observations].reverse(), evidenceRefs: evidence })
    expect(first.status).toBe('completed')
    expect(first).toEqual(second)
    expect(first.data.kind).toBe('market_brief')
    expect(first.data.brief.timingHypotheses[0]?.state).toBe('UNKNOWN')
  })

  it('stops on stale evidence and rejects cross-tenant evidence closure', () => {
    const observations = [{ id: 'obs-1', kind: 'buyer_archetype' as const, values: ['DISTRIBUTOR'], state: 'CONFIRMED' as const, reason: 'trade', evidenceRefs: ['ev-market'] }]
    const stale = [{ ...evidence[0] }, { ...evidence[1], expiresAt: '2026-08-01T00:00:00+00:00' }]
    expect(prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations, evidenceRefs: stale }).status).toBe('stopped')
    expect(prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations, evidenceRefs: [{ ...evidence[1], tenantId: 'tenant-2' }] })).toMatchObject({ status: 'failed' })
  })

  it('returns no material change without a proposal, and review for a confirmed material change', () => {
    const brief = prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations: [], evidenceRefs: evidence })
    expect(brief.status).toBe('completed')
    const strategy = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/design-buyer-search', marketBrief: brief.data.brief, marketEvidence: base.marketEvidence, evidenceRefs: evidence, policy: { maxResults: 100, maxProviderCalls: 2, maxCredits: 0, freshnessWindowDays: 180 } })
    expect(strategy.status).toBe('completed')
    const unchanged = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/monitor-market-signals', marketBrief: brief.data.brief, strategy: strategy.data.strategy, signals: [], materialityPolicy: { minimumScore: 0.7 }, marketEvidence: base.marketEvidence, evidenceRefs: evidence })
    expect(unchanged).toMatchObject({ status: 'completed', data: { kind: 'no_material_change', proposal: null } })
    const changed = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/monitor-market-signals', marketBrief: brief.data.brief, strategy: strategy.data.strategy, signals: [{ id: 'sig-1', signalType: 'demand', state: 'CONFIRMED', score: 0.9, baselineScore: 0.1, statement: 'Demand changed', evidenceRefs: ['ev-market'], observedAt: '2026-08-10T00:00:00+00:00' }], materialityPolicy: { minimumScore: 0.7 }, marketEvidence: base.marketEvidence, evidenceRefs: evidence })
    expect(changed).toMatchObject({ status: 'needs_review', data: { kind: 'market_signal_change_proposal', proposal: { status: 'REVIEW_REQUIRED' } } })
  })

  it('sanitizes malformed bounded input as failed', () => {
    const result = prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations: 'bad', evidenceRefs: evidence } as never)
    expect(result.status).toBe('failed')
    expect(result.error?.message).not.toMatch(/prompt|token|password/i)
    expect(prepareGuanlanSkill({ ...base, skillId: 'unknown/skill', observations: [], evidenceRefs: evidence } as never).status).toBe('failed')
  })

  it('does not accidentally change the profile fingerprint', () => {
    expect(profile.profileFingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(profile.profileFingerprint).not.toBe(HASH)
  })

  it('fails closed when an observation references evidence outside the input closure', () => {
    const result = prepareGuanlanSkill({
      ...base,
      skillId: 'guanlan/research-target-market',
      observations: [{ id: 'obs-gap', kind: 'buyer_archetype', values: ['DISTRIBUTOR'], state: 'CONFIRMED', reason: 'trade', evidenceRefs: ['missing'] }],
      evidenceRefs: evidence,
    })
    expect(result.status).toBe('failed')
  })

  it('stops future or expired research observations', () => {
    const result = prepareGuanlanSkill({
      ...base,
      skillId: 'guanlan/research-target-market',
      observations: [{ id: 'obs-expired', kind: 'buyer_archetype', values: ['DISTRIBUTOR'], state: 'CONFIRMED', reason: 'trade', evidenceRefs: ['ev-market'], observedAt: base.asOf, expiresAt: base.asOf }],
      evidenceRefs: evidence,
    })
    expect(result.status).toBe('stopped')
  })

  it('fails closed when a monitor signal references evidence outside the input closure', () => {
    const brief = prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations: [], evidenceRefs: evidence })
    const strategy = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/design-buyer-search', marketBrief: brief.data.brief, marketEvidence: base.marketEvidence, evidenceRefs: evidence, policy: { maxResults: 100, maxProviderCalls: 2, maxCredits: 0, freshnessWindowDays: 180 } })
    const result = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/monitor-market-signals', marketBrief: brief.data.brief, strategy: strategy.data.strategy, signals: [{ id: 'sig-gap', signalType: 'demand', state: 'CONFIRMED', score: 0.9, baselineScore: 0.1, statement: 'Demand changed', evidenceRefs: ['missing'], observedAt: base.asOf }], materialityPolicy: { minimumScore: 0.7 }, marketEvidence: base.marketEvidence, evidenceRefs: evidence })
    expect(result.status).toBe('failed')
  })

  it('revalidates native artifact fingerprints before monitor decisions', () => {
    const brief = prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations: [], evidenceRefs: evidence })
    const strategy = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/design-buyer-search', marketBrief: brief.data.brief, marketEvidence: base.marketEvidence, evidenceRefs: evidence, policy: { maxResults: 100, maxProviderCalls: 2, maxCredits: 0, freshnessWindowDays: 180 } })
    const forgedBrief = { ...brief.data.brief, fingerprint: HASH }
    const forgedStrategy = { ...strategy.data.strategy, marketBriefFingerprint: HASH }
    const result = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/monitor-market-signals', marketBrief: forgedBrief, strategy: forgedStrategy, signals: [], materialityPolicy: { minimumScore: 0.7 }, marketEvidence: base.marketEvidence, evidenceRefs: evidence })
    expect(result.status).toBe('failed')
  })

  it('stops on monitor artifact tenant or product mismatch', () => {
    const brief = prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations: [], evidenceRefs: evidence })
    const strategy = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/design-buyer-search', marketBrief: brief.data.brief, marketEvidence: base.marketEvidence, evidenceRefs: evidence, policy: { maxResults: 100, maxProviderCalls: 2, maxCredits: 0, freshnessWindowDays: 180 } })
    const mismatchedBrief = { ...brief.data.brief, tenantId: 'tenant-other' }
    const result = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/monitor-market-signals', marketBrief: mismatchedBrief, strategy: strategy.data.strategy, signals: [], materialityPolicy: { minimumScore: 0.7 }, marketEvidence: base.marketEvidence, evidenceRefs: evidence })
    expect(result.status).toBe('stopped')
  })

  it('stops when monitor has no supporting evidence and when a signal expires at asOf', () => {
    const brief = prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations: [], evidenceRefs: evidence })
    const strategy = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/design-buyer-search', marketBrief: brief.data.brief, marketEvidence: base.marketEvidence, evidenceRefs: evidence, policy: { maxResults: 100, maxProviderCalls: 2, maxCredits: 0, freshnessWindowDays: 180 } })
    const noEvidence = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/monitor-market-signals', marketBrief: brief.data.brief, strategy: strategy.data.strategy, signals: [], materialityPolicy: { minimumScore: 0.7 }, marketEvidence: base.marketEvidence, evidenceRefs: [] })
    expect(noEvidence.status).toBe('failed')
    const expired = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/monitor-market-signals', marketBrief: brief.data.brief, strategy: strategy.data.strategy, signals: [{ id: 'sig-expired', signalType: 'demand', state: 'CONFIRMED', score: 0.1, baselineScore: 0.1, statement: 'No change', evidenceRefs: ['ev-market'], observedAt: '2026-08-09T00:00:00+00:00', expiresAt: base.asOf }], materialityPolicy: { minimumScore: 0.7 }, marketEvidence: base.marketEvidence, evidenceRefs: evidence })
    expect(expired.status).toBe('stopped')
  })

  it('is stable when material signals are reordered', () => {
    const brief = prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations: [], evidenceRefs: evidence })
    const strategy = prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/design-buyer-search', marketBrief: brief.data.brief, marketEvidence: base.marketEvidence, evidenceRefs: evidence, policy: { maxResults: 100, maxProviderCalls: 2, maxCredits: 0, freshnessWindowDays: 180 } })
    const signals = [
      { id: '信号-b', signalType: 'demand', state: 'CONFIRMED' as const, score: 0.95, baselineScore: 0.1, statement: 'B changed', evidenceRefs: ['ev-market'], observedAt: '2026-08-10T00:00:00+00:00' },
      { id: '信号-a', signalType: 'demand', state: 'CONFIRMED' as const, score: 0.9, baselineScore: 0.1, statement: 'A changed', evidenceRefs: ['ev-market'], observedAt: '2026-08-10T00:00:00+00:00' },
    ]
    const run = (ordered: typeof signals) => prepareGuanlanSkill({ tenantId: base.tenantId, productId: base.productId, asOf: base.asOf, profile: base.profile, profileVersion: base.profileVersion, profileFingerprint: base.profileFingerprint, skillId: 'guanlan/monitor-market-signals', marketBrief: brief.data.brief, strategy: strategy.data.strategy, signals: ordered, materialityPolicy: { minimumScore: 0.7 }, marketEvidence: base.marketEvidence, evidenceRefs: evidence })
    expect(run(signals)).toEqual(run([...signals].reverse()))
  })

  it('keeps research output stable for reordered non-ASCII observation and evidence ids', () => {
    const nonAsciiEvidence = [evidence[0], { ...evidence[1], id: '证据-b' }, { ...evidence[1], id: '证据-a' }]
    const nonAsciiMetadata = [base.marketEvidence[0], { id: '证据-b', evidenceType: 'PUBLIC_MARKET' }, { id: '证据-a', evidenceType: 'PUBLIC_MARKET' }]
    const observations = [
      { id: '观测-b', kind: 'timing_hypothesis' as const, values: ['quarterly'], state: 'UNKNOWN' as const, reason: 'b', evidenceRefs: ['证据-b'] },
      { id: '观测-a', kind: 'timing_hypothesis' as const, values: ['monthly'], state: 'UNKNOWN' as const, reason: 'a', evidenceRefs: ['证据-a'] },
    ]
    const run = (ordered: typeof observations) => prepareGuanlanSkill({ ...base, skillId: 'guanlan/research-target-market', observations: ordered, marketEvidence: nonAsciiMetadata, evidenceRefs: nonAsciiEvidence })
    expect(run(observations)).toEqual(run([...observations].reverse()))
  })
})
