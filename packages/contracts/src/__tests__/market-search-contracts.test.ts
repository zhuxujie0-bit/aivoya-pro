import { describe, expect, it } from 'vitest'

import {
  buyerSearchStrategySchema,
  buyerSearchStrategyVersionSchema,
  freshnessSchemaAt,
  guanlanTargetMarketBriefVersionSchema,
  marketBriefSchema,
  marketBriefVersionSchema,
  marketSignalChangeProposalSchema,
} from '../index.js'

const HASH = 'a'.repeat(64)
const OTHER_HASH = 'b'.repeat(64)
const FRESHNESS = {
  capturedAt: '2026-08-10T00:00:00+00:00',
  observedFrom: '2026-01-01',
  observedTo: '2026-07-31',
  maxAgeDays: 90,
}
const EVIDENCE = ['evidence:market-report-1']

const baseBrief = {
  schemaVersion: 'market-brief/v1',
  version: 'market-brief/1.0.0',
  fingerprint: HASH,
  tenantId: 'tenant-1',
  productId: 'product-1',
  productProfileVersion: 'product-profile/1.0.0',
  productProfileFingerprint: OTHER_HASH,
  targetGeographies: ['DE', 'NL'],
  excludedGeographies: ['IR'],
  buyerArchetypes: ['DISTRIBUTOR', 'OEM'],
  applications: ['industrial filtration'],
  demandPatterns: ['replacement cycle'],
  vocabulary: {
    exactTerms: ['industrial filter'],
    synonyms: ['process filter'],
    localLanguageTerms: [{ language: 'de', terms: ['Industriefilter'] }],
    hsCodes: ['842199'],
  },
  negativeTerms: ['consumer filter'],
  disqualifiers: ['residential-only business'],
  timingHypotheses: [{ state: 'UNKNOWN', reason: 'No current timing evidence', evidenceRefs: [] }],
  constraints: [{ state: 'UNKNOWN', reason: 'MOQ not yet confirmed', evidenceRefs: [] }],
  assumptions: [{ state: 'UNKNOWN', statement: 'Distributor demand is addressable', evidenceRefs: [] }],
  inclusionRules: ['importers of industrial filtration equipment'],
  exclusionRules: ['retail-only companies'],
  freshness: FRESHNESS,
  evidenceRefs: EVIDENCE,
}

const baseStrategy = {
  schemaVersion: 'buyer-search-strategy/v1',
  version: 'buyer-search-strategy/1.0.0',
  fingerprint: HASH,
  tenantId: 'tenant-1',
  productId: 'product-1',
  productProfileVersion: 'product-profile/1.0.0',
  productProfileFingerprint: OTHER_HASH,
  marketBriefVersion: 'market-brief/1.0.0',
      marketBriefFingerprint: HASH,
      queryFamilies: [
    { type: 'EXACT', terms: ['industrial filter'], geographyCodes: ['DE'] },
    { type: 'SYNONYM', terms: ['process filter'], geographyCodes: ['NL'] },
    { type: 'HS_CODE', terms: ['842199'], geographyCodes: ['DE', 'NL'] },
    { type: 'CATEGORY', terms: ['industrial filtration equipment'], geographyCodes: ['DE'] },
    { type: 'REGIONAL', terms: ['filter importer'], geographyCodes: ['EU'] },
  ],
  inclusionRules: ['industrial importers'],
      exclusionRules: ['residential-only companies'],
  executionMode: 'EXECUTABLE',
  evidenceRequirements: {
    requiredTypes: ['TRADE_ACTIVITY', 'PUBLIC_BUSINESS_PROFILE'],
    minimumEvidenceRefs: 1,
    freshnessWindowDays: 180,
  },
  freshness: FRESHNESS,
  assumptions: [{ state: 'UNKNOWN', statement: 'HS code is sufficiently specific', evidenceRefs: [] }],
  evidenceRefs: EVIDENCE,
  budgets: { maxResults: 100, maxProviderCalls: 10, maxCredits: 500 },
  deduplicationKeys: ['CANONICAL_COMPANY_ID', 'DOMAIN', 'PROVIDER_ENTITY_ID'],
}

describe('market/search strategy contracts', () => {
  it('accepts an opaque product profile version across the Guanlan artifact chain', () => {
    const opaqueVersion = 'seller-profile/rev-A'
    const brief = marketBriefSchema.parse({ ...baseBrief, productProfileVersion: opaqueVersion })
    const strategy = buyerSearchStrategySchema.parse({ ...baseStrategy, productProfileVersion: opaqueVersion })
    const proposal = marketSignalChangeProposalSchema.parse({
      schemaVersion: 'market-signal-change-proposal/v1',
      proposalId: 'proposal-opaque-version',
      status: 'REVIEW_REQUIRED',
      tenantId: 'tenant-1',
      productId: 'product-1',
      productProfileVersion: opaqueVersion,
      productProfileFingerprint: OTHER_HASH,
      marketBriefVersion: brief.version,
      marketBriefFingerprint: brief.fingerprint,
      searchStrategyVersion: strategy.version,
      searchStrategyFingerprint: strategy.fingerprint,
      changedAssumption: { before: 'UNKNOWN', after: 'UNKNOWN', statement: 'No change' },
      affectedArtifacts: [opaqueVersion, brief.version, strategy.version],
      evidenceRefs: [],
      uncertainty: 'No uncertainty',
      recommendedAction: 'Review',
      observedAt: '2026-08-10T00:00:00+00:00',
    })

    expect(brief.productProfileVersion).toBe(opaqueVersion)
    expect(strategy.productProfileVersion).toBe(opaqueVersion)
    expect(proposal.productProfileVersion).toBe(opaqueVersion)
    expect(proposal.affectedArtifacts).toEqual([opaqueVersion, brief.version, strategy.version])
  })

  it('accepts raw opaque buyer-search strategy versions and preserves exact bytes', () => {
    for (const version of ['buyer-search-strategy/rev-A', 'buyer-search-strategy/2026-08-14', 'buyer-search-strategy/1.0.0']) {
      expect(buyerSearchStrategyVersionSchema.parse(version)).toBe(version)
      expect(buyerSearchStrategySchema.parse({ ...baseStrategy, version }).version).toBe(version)
    }
  })

  it.each([
    '',
    ' ',
    ' buyer-search-strategy/rev-A',
    'buyer-search-strategy/rev-A ',
    'buyer-search-strategy/rev-\nA',
    'buyer-search-strategy/',
    'market-brief/rev-A',
    'profile/2',
    `buyer-search-strategy/${'x'.repeat(129)}`,
  ])('rejects malformed or aliased strategy versions: %j', (version) => {
    expect(buyerSearchStrategyVersionSchema.safeParse(version).success).toBe(false)
    expect(buyerSearchStrategySchema.safeParse({ ...baseStrategy, version }).success).toBe(false)
  })

  it.each([
    'buyer-search-strategy/market-brief/rev-A',
    'buyer-search-strategy/market-signal-change-proposal/rev-A',
    'buyer-search-strategy/profile/rev-A',
    'buyer-search-strategy/buyer-discovery/rev-A',
    'buyer-search-strategy/xiwei-product-rev-A',
  ])('rejects nested reserved strategy namespaces: %j', (version) => {
    expect(buyerSearchStrategyVersionSchema.safeParse(version).success).toBe(false)
    expect(buyerSearchStrategySchema.safeParse({ ...baseStrategy, version }).success).toBe(false)
  })

  it.each([
    '',
    'x'.repeat(129),
    'seller-profile/rev-\nA',
    'seller-profile/rev-\tA',
  ])('rejects invalid opaque product profile versions: %j', (version) => {
    expect(marketBriefSchema.safeParse({ ...baseBrief, productProfileVersion: version }).success).toBe(false)
    expect(buyerSearchStrategySchema.safeParse({ ...baseStrategy, productProfileVersion: version }).success).toBe(false)
    expect(marketSignalChangeProposalSchema.safeParse({
      schemaVersion: 'market-signal-change-proposal/v1',
      proposalId: 'proposal-invalid-opaque-version',
      status: 'REVIEW_REQUIRED',
      tenantId: 'tenant-1',
      productId: 'product-1',
      productProfileVersion: version,
      productProfileFingerprint: OTHER_HASH,
      marketBriefVersion: 'market-brief/1.0.0',
      marketBriefFingerprint: HASH,
      searchStrategyVersion: 'buyer-search-strategy/1.0.0',
      searchStrategyFingerprint: HASH,
      changedAssumption: { before: 'UNKNOWN', after: 'UNKNOWN', statement: 'No change' },
      affectedArtifacts: [version],
      evidenceRefs: [],
      uncertainty: 'No uncertainty',
      recommendedAction: 'Review',
      observedAt: '2026-08-10T00:00:00+00:00',
    }).success).toBe(false)
  })

  it('accepts a strict, tenant-bound market brief', () => {
    const parsed = marketBriefSchema.parse(baseBrief)
    expect(parsed.productProfileFingerprint).toBe(OTHER_HASH)
  })

  it('accepts a strict, tenant-bound provider-neutral search strategy', () => {
    const parsed = buyerSearchStrategySchema.parse(baseStrategy)
    expect(parsed.queryFamilies.map((family) => family.type)).toEqual(['EXACT', 'SYNONYM', 'HS_CODE', 'CATEGORY', 'REGIONAL'])
  })

  it('carries closed required downstream capabilities and rejects invented capabilities', () => {
    const requiredCapabilities = ['STRUCTURED_EXCLUSIONS', 'SOURCE_SEPARATED_QUERIES', 'SELECTABLE_DEDUPLICATION']
    expect(buyerSearchStrategySchema.parse({ ...baseStrategy, requiredCapabilities }).requiredCapabilities).toEqual(requiredCapabilities)
    expect(buyerSearchStrategySchema.safeParse({ ...baseStrategy, requiredCapabilities: ['FREE_TEXT_EXCLUSION_MAGIC'] }).success).toBe(false)
  })

  it('accepts a signal change proposal without activating it', () => {
    const parsed = marketSignalChangeProposalSchema.parse({
      schemaVersion: 'market-signal-change-proposal/v1',
      proposalId: 'proposal-1',
      status: 'REVIEW_REQUIRED',
      tenantId: 'tenant-1',
      productId: 'product-1',
      productProfileVersion: 'product-profile/1.0.0',
      productProfileFingerprint: OTHER_HASH,
      marketBriefVersion: 'market-brief/1.0.0',
      marketBriefFingerprint: HASH,
      searchStrategyVersion: 'buyer-search-strategy/1.0.0',
      searchStrategyFingerprint: HASH,
      changedAssumption: { before: 'UNKNOWN', after: 'CONFIRMED', statement: 'Demand is growing' },
      affectedArtifacts: ['buyer-search-strategy/1.0.0'],
      evidenceRefs: EVIDENCE,
      uncertainty: 'Evidence covers one quarter only',
      recommendedAction: 'Review regional query budget',
      observedAt: '2026-08-10T00:00:00+00:00',
    })
    expect(parsed.status).toBe('REVIEW_REQUIRED')
  })

  it('rejects confirmed or contradicted change proposals without evidence', () => {
    expect(marketSignalChangeProposalSchema.safeParse({
      schemaVersion: 'market-signal-change-proposal/v1',
      proposalId: 'proposal-1',
      status: 'REVIEW_REQUIRED',
      tenantId: 'tenant-1',
      productId: 'product-1',
      productProfileVersion: 'product-profile/1.0.0',
      productProfileFingerprint: OTHER_HASH,
      marketBriefVersion: 'market-brief/1.0.0',
      marketBriefFingerprint: HASH,
      searchStrategyVersion: 'buyer-search-strategy/1.0.0',
      searchStrategyFingerprint: HASH,
      changedAssumption: { before: 'UNKNOWN', after: 'CONFIRMED', statement: 'Demand is growing' },
      affectedArtifacts: ['buyer-search-strategy/1.0.0'],
      evidenceRefs: [],
      uncertainty: 'No supporting observation',
      recommendedAction: 'Do not activate',
      observedAt: '2026-08-10T00:00:00+00:00',
    }).success).toBe(false)
  })

  it('preserves UNKNOWN rather than coercing it to false', () => {
    const parsed = marketBriefSchema.parse(baseBrief)
    expect(parsed.timingHypotheses[0].state).toBe('UNKNOWN')
    expect(parsed.constraints[0].state).toBe('UNKNOWN')
  })

  it('rejects invalid bindings, fingerprints, and budgets', () => {
    expect(marketBriefSchema.safeParse({ ...baseBrief, fingerprint: 'not-a-sha256' }).success).toBe(false)
    expect(buyerSearchStrategySchema.safeParse({ ...baseStrategy, tenantId: '' }).success).toBe(false)
    expect(buyerSearchStrategySchema.safeParse({ ...baseStrategy, budgets: { ...baseStrategy.budgets, maxCredits: -1 } }).success).toBe(false)
  })

  it('requires artifact-specific namespaces for version references', () => {
    expect(marketBriefSchema.safeParse({ ...baseBrief, version: 'buyer-search-strategy/1.0.0' }).success).toBe(false)
    expect(marketBriefSchema.safeParse({ ...baseBrief, productProfileVersion: 'market-brief/1.0.0' }).success).toBe(false)
    expect(marketSignalChangeProposalSchema.safeParse({
      schemaVersion: 'market-signal-change-proposal/v1', proposalId: 'proposal-1', status: 'REVIEW_REQUIRED',
      tenantId: 'tenant-1', productId: 'product-1', productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: OTHER_HASH,
      marketBriefVersion: 'market-brief/1.0.0', marketBriefFingerprint: HASH,
      searchStrategyVersion: 'buyer-search-strategy/1.0.0', searchStrategyFingerprint: HASH,
      changedAssumption: { before: 'UNKNOWN', after: 'UNKNOWN', statement: 'No change' }, affectedArtifacts: ['random/1.0.0'],
      evidenceRefs: [], uncertainty: 'No uncertainty', recommendedAction: 'Review', observedAt: '2026-08-10T00:00:00+00:00',
    }).success).toBe(false)
  })

  describe('market brief version parity with the Guanlan portable input contract', () => {
    it('shares exactly one bounded opaque version schema with the Guanlan target version', () => {
      // One validator, two names: drift between the portable input contract
      // and the domain artifact contract is impossible by construction.
      expect(marketBriefVersionSchema).toBe(guanlanTargetMarketBriefVersionSchema)
    })

    it.each([
      'market-brief/rev-A',
      'market-brief/2026-08-14',
      'market-brief/1.0',
      'market-brief/2.0.0',
      'market-brief/2026.8.14',
    ])('accepts bounded opaque brief versions across the artifact chain: %j', (version) => {
      const brief = marketBriefSchema.parse({ ...baseBrief, version })
      expect(brief.version).toBe(version)
      const strategy = buyerSearchStrategySchema.parse({ ...baseStrategy, marketBriefVersion: version })
      expect(strategy.marketBriefVersion).toBe(version)
      const proposal = marketSignalChangeProposalSchema.parse({
        schemaVersion: 'market-signal-change-proposal/v1',
        proposalId: 'proposal-opaque-brief-version',
        status: 'REVIEW_REQUIRED',
        tenantId: 'tenant-1',
        productId: 'product-1',
        productProfileVersion: 'product-profile/1.0.0',
        productProfileFingerprint: OTHER_HASH,
        marketBriefVersion: version,
        marketBriefFingerprint: HASH,
        searchStrategyVersion: 'buyer-search-strategy/1.0.0',
        searchStrategyFingerprint: HASH,
        changedAssumption: { before: 'UNKNOWN', after: 'UNKNOWN', statement: 'No change' },
        affectedArtifacts: [version],
        evidenceRefs: [],
        uncertainty: 'No uncertainty',
        recommendedAction: 'Review',
        observedAt: '2026-08-10T00:00:00+00:00',
      })
      expect(proposal.marketBriefVersion).toBe(version)
    })

    it.each([
      '',
      '   ',
      ' market-brief/rev-A',
      'market-brief/rev-A ',
      '\tmarket-brief/rev-A',
      'market-brief/rev-A\n',
      'market-brief/rev-\rA',
      'market-brief/rev-\u0000A',
      'market-brief/',
      'rev-A',
      'MARKET-BRIEF/rev-A',
      'seller-profile/rev-A',
      'product-profile/rev-A',
      'product-v3:rev-A',
      'market-brief/1.\t0.0',
      'market-brief/1.0.0\nextra',
      `market-brief/${'1'.repeat(130)}`,
      'buyer-search-strategy/1.0.0',
      'market-signal-change-proposal/1.0.0',
      'product-qualification-profile-v2-2/1',
      'xiwei-profile/1',
      'profile/2',
    ])('rejects empty, control-character, over-long, and reserved-namespace brief versions: %j', (version) => {
      expect(marketBriefSchema.safeParse({ ...baseBrief, version }).success).toBe(false)
      expect(buyerSearchStrategySchema.safeParse({ ...baseStrategy, marketBriefVersion: version }).success).toBe(false)
    })

    it('preserves the raw market-brief version and rejects proposal identity aliases', () => {
      const raw = 'market-brief/rev-A'
      expect(marketBriefVersionSchema.parse(raw)).toBe(raw)
      const proposal = {
        schemaVersion: 'market-signal-change-proposal/v1' as const,
        proposalId: 'proposal-alias',
        status: 'REVIEW_REQUIRED' as const,
        tenantId: 'tenant-1',
        productId: 'product-1',
        productProfileVersion: 'product-profile/1.0.0',
        productProfileFingerprint: OTHER_HASH,
        marketBriefVersion: raw,
        marketBriefFingerprint: HASH,
        searchStrategyVersion: 'buyer-search-strategy/1.0.0',
        searchStrategyFingerprint: HASH,
        changedAssumption: { before: 'UNKNOWN' as const, after: 'UNKNOWN' as const, statement: 'No change' },
        evidenceRefs: [],
        uncertainty: 'No uncertainty',
        recommendedAction: 'Review',
        observedAt: '2026-08-10T00:00:00+00:00',
      }
      expect(marketSignalChangeProposalSchema.safeParse({ ...proposal, affectedArtifacts: [raw] }).success).toBe(true)
      expect(marketSignalChangeProposalSchema.safeParse({ ...proposal, productProfileVersion: raw, affectedArtifacts: [raw] }).success).toBe(false)
      expect(marketSignalChangeProposalSchema.safeParse({ ...proposal, searchStrategyVersion: raw, affectedArtifacts: [raw] }).success).toBe(false)
      expect(marketSignalChangeProposalSchema.safeParse({ ...proposal, affectedArtifacts: ['market-brief/rev-A', 'market-brief/rev-A'] }).success).toBe(false)
    })

    it('keeps top-level membership lineage authoritative over the now-overlapping opaque union', () => {
      // Brief and profile versions share the opaque value space, so the
      // proposal's explicit membership refinement — not the field schema — is
      // what rejects undeclared versions.
      const baseProposal = {
        schemaVersion: 'market-signal-change-proposal/v1',
        proposalId: 'proposal-opaque-membership',
        status: 'REVIEW_REQUIRED',
        tenantId: 'tenant-1',
        productId: 'product-1',
        productProfileVersion: 'product-profile/1.0.0',
        productProfileFingerprint: OTHER_HASH,
        marketBriefVersion: 'market-brief/rev-A',
        marketBriefFingerprint: HASH,
        searchStrategyVersion: 'buyer-search-strategy/1.0.0',
        searchStrategyFingerprint: HASH,
        changedAssumption: { before: 'UNKNOWN', after: 'UNKNOWN', statement: 'No change' },
        evidenceRefs: [],
        uncertainty: 'No uncertainty',
        recommendedAction: 'Review',
        observedAt: '2026-08-10T00:00:00+00:00',
      }
      expect(marketSignalChangeProposalSchema.safeParse({
        ...baseProposal, affectedArtifacts: ['market-brief/rev-A'],
      }).success).toBe(true)
      expect(marketSignalChangeProposalSchema.safeParse({
        ...baseProposal, affectedArtifacts: ['market-brief/undeclared'],
      }).success).toBe(false)
      expect(marketSignalChangeProposalSchema.safeParse({
        ...baseProposal, affectedArtifacts: ['rev-A'],
      }).success).toBe(false)
    })
  })

  it('rejects impossible, inverted, and future freshness metadata', () => {
    expect(marketBriefSchema.safeParse({ ...baseBrief, freshness: { ...FRESHNESS, observedFrom: '2026-02-30' } }).success).toBe(false)
    expect(marketBriefSchema.safeParse({ ...baseBrief, freshness: { ...FRESHNESS, observedFrom: '2026-07-31', observedTo: '2026-01-01' } }).success).toBe(false)
    expect(freshnessSchemaAt('2026-08-09T00:00:00+00:00').safeParse({ ...FRESHNESS, capturedAt: '2099-01-01T00:00:00+00:00' }).success).toBe(false)
  })

  it('returns a validation failure for an invalid shaped observedFrom date', () => {
    expect(() => marketBriefSchema.safeParse({ ...baseBrief, freshness: { ...FRESHNESS, observedFrom: '2026-00-00' } })).not.toThrow()
    expect(marketBriefSchema.safeParse({ ...baseBrief, freshness: { ...FRESHNESS, observedFrom: '2026-00-00' } }).success).toBe(false)
  })

  it('returns a validation failure for an invalid shaped observedTo date', () => {
    expect(() => marketBriefSchema.safeParse({ ...baseBrief, freshness: { ...FRESHNESS, observedTo: '2026-00-00' } })).not.toThrow()
    expect(marketBriefSchema.safeParse({ ...baseBrief, freshness: { ...FRESHNESS, observedTo: '2026-00-00' } }).success).toBe(false)
  })

  it('requires evidence for executable strategies while allowing explicit drafts', () => {
    expect(buyerSearchStrategySchema.safeParse({
      ...baseStrategy,
      evidenceRequirements: { requiredTypes: [], minimumEvidenceRefs: 0, freshnessWindowDays: 180 },
      evidenceRefs: [],
    }).success).toBe(false)
    expect(buyerSearchStrategySchema.safeParse({
      ...baseStrategy,
      executionMode: 'DRAFT',
      evidenceRequirements: { requiredTypes: [], minimumEvidenceRefs: 0, freshnessWindowDays: 180 },
      evidenceRefs: [],
    }).success).toBe(true)
  })

  it('rejects raw provider payloads from canonical artifacts', () => {
    expect(marketBriefSchema.safeParse({ ...baseBrief, payload: { provider: 'raw' } }).success).toBe(false)
    expect(buyerSearchStrategySchema.safeParse({ ...baseStrategy, providerPayload: { rows: [] } }).success).toBe(false)
  })

  it('requires evidence references for confirmed assumptions', () => {
    expect(marketBriefSchema.safeParse({
      ...baseBrief,
      assumptions: [{ state: 'CONFIRMED', statement: 'Demand is addressable', evidenceRefs: [] }],
    }).success).toBe(false)
  })
})
