import { describe, expect, it } from 'vitest'

import {
  GUANLAN_PORTABLE_CONTRACT_VERSION,
  guanlanPortableDesignDataSchema,
  guanlanPortableMonitorDataSchema,
  guanlanPortableProfileArtifactIdentitySchema,
  guanlanPortableMarketBriefArtifactIdentitySchema,
  guanlanPortableStrategyArtifactIdentitySchema,
  guanlanPortableResearchDataSchema,
  guanlanPortableSkillInputSchema,
  guanlanTargetMarketBriefVersionSchema,
  guanlanTargetBuyerSearchStrategyVersionSchema,
} from './guanlan-portable.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const AGENT_RUN_ID = '66666666-6666-4666-8666-666666666666'
const SKILL_RUN_ID = '77777777-7777-4777-8777-777777777777'
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333'
const NOW = '2026-08-14T09:00:00.000Z'
const FINGERPRINT = 'a'.repeat(64)
const CONTENT_FINGERPRINT = 'b'.repeat(64)

function evidenceRef(id: string, tenantId: string = TENANT_ID) {
  return {
    id,
    tenantId,
    referenceKind: 'canonical_external',
    sourceType: 'public_web',
    sourceId: `market:${id}`,
    claim: `Market evidence claim for ${id}.`,
    capturedAt: '2026-08-12T00:00:00.000Z',
    confidence: 0.8,
  } as const
}

function validIdentity() {
  return {
    artifactId: 'xiwei-profile-ref-1',
    artifactType: 'product_qualification_profile_ref',
    schemaVersion: 'product-qualification-profile-v2-2/1',
    version: 'profile/2',
    fingerprint: FINGERPRINT,
    contentFingerprint: CONTENT_FINGERPRINT,
    tenantId: TENANT_ID,
    entityId: PRODUCT_ID,
  } as const
}

function validMarketBriefIdentity() {
  return {
    artifactId: 'guanlan-market-brief-1',
    artifactType: 'market_brief',
    schemaVersion: 'market-brief/v1',
    version: 'market-brief/2.0.0',
    fingerprint: 'c'.repeat(64),
    contentFingerprint: 'd'.repeat(64),
    tenantId: TENANT_ID,
    entityId: PRODUCT_ID,
  } as const
}

function validStrategyIdentity() {
  return {
    artifactId: 'guanlan-strategy-1',
    artifactType: 'buyer_search_strategy',
    schemaVersion: 'buyer-search-strategy/v1',
    version: 'buyer-search-strategy/1.0.0',
    fingerprint: 'e'.repeat(64),
    contentFingerprint: 'f'.repeat(64),
    tenantId: TENANT_ID,
    entityId: PRODUCT_ID,
  } as const
}

function validObservation(overrides: Record<string, unknown> = {}) {
  return {
    id: 'obs-1',
    kind: 'buyer_archetype',
    state: 'CONFIRMED',
    values: ['DISTRIBUTOR'],
    reason: 'synthetic trade data',
    evidenceRefs: ['ev-1'],
    ...overrides,
  }
}

function validData() {
  return {
    operation: 'research-target-market',
    productId: PRODUCT_ID,
    profileArtifact: validIdentity(),
    targetMarketBriefVersion: 'market-brief/2.0.0',
    targetGeographies: ['DE', 'NL'],
    excludedGeographies: ['IR'],
    observations: [validObservation()],
    marketEvidence: [{ id: 'ev-1', evidenceType: 'PUBLIC_MARKET' }],
    evidenceRefs: [evidenceRef('ev-1')],
  }
}

function validDesignData() {
  return {
    operation: 'design-buyer-search',
    productId: PRODUCT_ID,
    profileArtifact: validIdentity(),
    marketBriefArtifact: validMarketBriefIdentity(),
    targetBuyerSearchStrategyVersion: 'buyer-search-strategy/1.0.0',
    policy: {
      maxResults: 250,
      maxProviderCalls: 12,
      maxCredits: 500,
      freshnessWindowDays: 30,
      requiredEvidenceTypes: ['PUBLIC_MARKET'],
      minimumEvidenceRefs: 1,
    },
    marketEvidence: [{ id: 'ev-1', evidenceType: 'PUBLIC_MARKET' }],
    evidenceRefs: [evidenceRef('ev-1')],
  }
}

function validMonitorData() {
  return {
    operation: 'monitor-market-signals',
    productId: PRODUCT_ID,
    profileArtifact: validIdentity(),
    marketBriefArtifact: validMarketBriefIdentity(),
    strategyArtifact: validStrategyIdentity(),
    signals: [{
      id: 'signal-1',
      signalType: 'demand',
      state: 'CONFIRMED',
      score: 0.9,
      baselineScore: 0.1,
      statement: 'Demand increased in the target segment.',
      evidenceRefs: ['ev-1'],
      observedAt: NOW,
    }],
    materialityPolicy: { minimumScore: 0.5 },
    marketEvidence: [{ id: 'ev-1', evidenceType: 'PUBLIC_MARKET' }],
    evidenceRefs: [evidenceRef('ev-1')],
  }
}

function validSkillInput() {
  return {
    context: {
      tenantId: TENANT_ID,
      actorId: ACTOR_ID,
      agentId: 'guanlan',
      agentRunId: AGENT_RUN_ID,
      skillRunId: SKILL_RUN_ID,
      productProfileVersion: 'profile/2',
      productProfileFingerprint: FINGERPRINT,
      idempotencyKey: 'guanlan-portable-test',
      asOf: NOW,
    },
    data: validData(),
    evidenceRefs: [],
  }
}

describe('guanlanTargetMarketBriefVersionSchema', () => {
  it('accepts explicit bounded opaque market-brief versions without requiring SemVer', () => {
    for (const version of [
      'market-brief/rev-A',
      'market-brief/2026-08-14',
      'market-brief/2.0.0',
      'market-brief/1.0',
      'market-brief/2026.8.14',
    ]) {
      expect(guanlanTargetMarketBriefVersionSchema.parse(version)).toBe(version)
    }
  })

  it('requires the disjoint market-brief namespace and a nonempty suffix', () => {
    for (const version of ['rev-A', 'MARKET-BRIEF/1.0.0', 'market-brief/']) {
      expect(() => guanlanTargetMarketBriefVersionSchema.parse(version)).toThrow()
    }
  })

  it('rejects empty, whitespace-only, and over-long versions', () => {
    expect(() => guanlanTargetMarketBriefVersionSchema.parse('')).toThrow()
    expect(() => guanlanTargetMarketBriefVersionSchema.parse('   ')).toThrow()
    expect(() => guanlanTargetMarketBriefVersionSchema.parse(`market-brief/${'1'.repeat(130)}`)).toThrow()
  })

  it('rejects control characters', () => {
    expect(() => guanlanTargetMarketBriefVersionSchema.parse('market-brief/1.\t0.0')).toThrow()
    expect(() => guanlanTargetMarketBriefVersionSchema.parse('market-brief/1.0.0\nextra')).toThrow()
    expect(() => guanlanTargetMarketBriefVersionSchema.parse('market-brief/1.0.0')).not.toThrow()
  })

  it('rejects raw boundary whitespace without normalizing accepted identity', () => {
    const accepted = 'market-brief/rev-A'
    expect(guanlanTargetMarketBriefVersionSchema.parse(accepted)).toBe(accepted)
    for (const version of [
      ' market-brief/rev-A',
      'market-brief/rev-A ',
      '\tmarket-brief/rev-A',
      'market-brief/rev-A\n',
      'market-brief/rev-\rA',
      'market-brief/rev-\u0000A',
      '\t \n',
    ]) {
      expect(() => guanlanTargetMarketBriefVersionSchema.parse(version)).toThrow()
    }
  })

  it('rejects reserved non-brief artifact namespaces', () => {
    for (const version of [
      'buyer-search-strategy/1.0.0',
      'buyer-search-strategy/rev-A',
      'market-signal-change-proposal/1.0.0',
      'product-qualification-profile-v2-2/1',
      'xiwei-profile/1',
      'profile/2',
      'seller-profile/rev-A',
      'product-profile/rev-A',
      'product-v3:rev-A',
    ]) {
      expect(() => guanlanTargetMarketBriefVersionSchema.parse(version)).toThrow()
    }
  })
})

describe('guanlanPortableProfileArtifactIdentitySchema', () => {
  it('requires the full portable artifact identity including content fingerprint and entity', () => {
    expect(() => guanlanPortableProfileArtifactIdentitySchema.parse(validIdentity())).not.toThrow()
    for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId'] as const) {
      const identity = { ...validIdentity() } as Record<string, unknown>
      delete identity[field]
      expect(() => guanlanPortableProfileArtifactIdentitySchema.parse(identity)).toThrow()
    }
  })

  it('rejects malformed fingerprints and unknown keys', () => {
    expect(() => guanlanPortableProfileArtifactIdentitySchema.parse({
      ...validIdentity(),
      fingerprint: 'not-a-sha',
    })).toThrow()
    expect(() => guanlanPortableProfileArtifactIdentitySchema.parse({
      ...validIdentity(),
      contentFingerprint: 'NOT-LOWER-HEX'.padEnd(64, '0'),
    })).toThrow()
    expect(() => guanlanPortableProfileArtifactIdentitySchema.parse({
      ...validIdentity(),
      unexpected: true,
    })).toThrow()
  })
})

describe('guanlanPortableResearchDataSchema', () => {
  it('accepts a complete provider-neutral research input', () => {
    expect(() => guanlanPortableResearchDataSchema.parse(validData())).not.toThrow()
    const withoutMetadata = validData() as unknown as Record<string, unknown>
    delete withoutMetadata['marketEvidence']
    expect(guanlanPortableResearchDataSchema.parse(withoutMetadata).marketEvidence).toEqual([])
  })

  it('requires the full profile artifact identity and an explicit output version', () => {
    const missingArtifact = validData() as unknown as Record<string, unknown>
    delete missingArtifact['profileArtifact']
    expect(() => guanlanPortableResearchDataSchema.parse(missingArtifact)).toThrow()
    const missingVersion = validData() as unknown as Record<string, unknown>
    delete missingVersion['targetMarketBriefVersion']
    expect(() => guanlanPortableResearchDataSchema.parse(missingVersion)).toThrow()
    expect(() => guanlanPortableResearchDataSchema.parse({
      ...validData(),
      targetMarketBriefVersion: 'buyer-search-strategy/1.0.0',
    })).toThrow()
    expect(() => guanlanPortableResearchDataSchema.parse({
      ...validData(),
      profileArtifact: { artifactId: 'xiwei-profile-ref-1' },
    })).toThrow()
  })

  it('enforces evidence closure and uniqueness', () => {
    expect(() => guanlanPortableResearchDataSchema.parse({
      ...validData(),
      evidenceRefs: [evidenceRef('ev-1'), evidenceRef('ev-1')],
    })).toThrow()
    expect(() => guanlanPortableResearchDataSchema.parse({
      ...validData(),
      observations: [validObservation({ evidenceRefs: ['ev-missing'] })],
    })).toThrow()
    expect(() => guanlanPortableResearchDataSchema.parse({
      ...validData(),
      observations: [validObservation({ id: 'obs-1' }), validObservation({ id: 'obs-1' })],
    })).toThrow()
    expect(() => guanlanPortableResearchDataSchema.parse({
      ...validData(),
      marketEvidence: [{ id: 'ev-missing', evidenceType: 'PUBLIC_MARKET' }],
    })).toThrow()
  })

  it('rejects an unknown operation and unknown keys', () => {
    expect(() => guanlanPortableResearchDataSchema.parse({
      ...validData(),
      operation: 'design-buyer-search',
    })).toThrow()
    expect(() => guanlanPortableResearchDataSchema.parse({
      ...validData(),
      unexpected: true,
    })).toThrow()
  })
})

describe('guanlan Portable design and monitor contracts', () => {
  it('accepts strict design and monitor inputs and exact artifact identities', () => {
    expect(() => guanlanPortableMarketBriefArtifactIdentitySchema.parse(validMarketBriefIdentity())).not.toThrow()
    expect(() => guanlanPortableStrategyArtifactIdentitySchema.parse(validStrategyIdentity())).not.toThrow()
    expect(() => guanlanPortableDesignDataSchema.parse(validDesignData())).not.toThrow()
    expect(() => guanlanPortableMonitorDataSchema.parse(validMonitorData())).not.toThrow()
    expect(guanlanTargetBuyerSearchStrategyVersionSchema.parse('buyer-search-strategy/1.0.0')).toBe('buyer-search-strategy/1.0.0')
  })

  it('requires explicit market evidence on design and monitor inputs', () => {
    const design = validDesignData() as Record<string, unknown>
    delete design.marketEvidence
    expect(() => guanlanPortableDesignDataSchema.parse(design)).toThrow()

    const monitor = validMonitorData() as Record<string, unknown>
    delete monitor.marketEvidence
    expect(() => guanlanPortableMonitorDataSchema.parse(monitor)).toThrow()
  })

  it('rejects unsupported operations, invalid artifact identity, duplicate signal evidence, and aliased versions', () => {
    expect(() => guanlanPortableDesignDataSchema.parse({ ...validDesignData(), operation: 'research-target-market' })).toThrow()
    expect(() => guanlanPortableMarketBriefArtifactIdentitySchema.parse({ ...validMarketBriefIdentity(), artifactType: 'buyer_search_strategy' })).toThrow()
    expect(() => guanlanPortableStrategyArtifactIdentitySchema.parse({ ...validStrategyIdentity(), schemaVersion: 'market-brief/v1' })).toThrow()
    expect(() => guanlanPortableMonitorDataSchema.parse({
      ...validMonitorData(),
      signals: [{ ...validMonitorData().signals[0], evidenceRefs: ['ev-1', 'ev-1'] }],
    })).toThrow()
    expect(() => guanlanTargetBuyerSearchStrategyVersionSchema.parse(' buyer-search-strategy/1.0.0')).toThrow()
    expect(() => guanlanTargetBuyerSearchStrategyVersionSchema.parse('buyer-search-strategy/market-brief/rev-A')).toThrow()
  })
})

describe('guanlanPortableSkillInputSchema', () => {
  it('accepts a guanlan envelope carrying portable research data', () => {
    expect(() => guanlanPortableSkillInputSchema.parse(validSkillInput())).not.toThrow()
  })

  it('rejects an envelope owned by another Agent', () => {
    expect(() => guanlanPortableSkillInputSchema.parse({
      ...validSkillInput(),
      context: { ...validSkillInput().context, agentId: 'xiwei' },
    })).toThrow()
  })

  it('rejects an envelope whose data does not match the portable research input', () => {
    expect(() => guanlanPortableSkillInputSchema.parse({
      ...validSkillInput(),
      data: { ...validData(), targetMarketBriefVersion: 'profile/2' },
    })).toThrow()
    expect(() => guanlanPortableSkillInputSchema.parse({
      ...validSkillInput(),
      data: {},
    })).toThrow()
  })

  it('declares a frozen portable contract version', () => {
    expect(GUANLAN_PORTABLE_CONTRACT_VERSION).toBe('guanlan-portable/1')
  })

  it('accepts design and monitor envelopes while preserving research compatibility', () => {
    expect(() => guanlanPortableSkillInputSchema.parse({ ...validSkillInput(), data: validDesignData() })).not.toThrow()
    expect(() => guanlanPortableSkillInputSchema.parse({ ...validSkillInput(), data: validMonitorData() })).not.toThrow()
  })
})
