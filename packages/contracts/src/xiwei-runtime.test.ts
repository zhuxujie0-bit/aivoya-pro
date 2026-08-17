import { describe, expect, it } from 'vitest'

import {
  XIWEI_COMPLETED_PROFILE_BINDING_ISSUE_PREFIX,
  XIWEI_PRODUCT_CRITERIA,
  XIWEI_SKILL_IDS,
  canonicalizeXiweiProductEvidenceBundle,
  xiweiArtifactRefSchema,
  xiweiBuildDataSchema,
  xiweiCompletedProfileArtifactPayloadSchema,
  xiweiEvidenceBundleArtifactRefSchema,
  xiweiEvidenceBundleFingerprintInput,
  xiweiExtractDataSchema,
  xiweiProductEvidenceBundleSchema,
  xiweiProductObservationSchema,
  xiweiProfileDiffSchema,
  xiweiProfileProposalSchema,
  xiweiProfileVersionRefSchema,
  xiweiRefreshDataSchema,
  xiweiSkillInputSchema,
  xiweiSkillResultSchema,
} from './xiwei-runtime.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '99999999-9999-4999-8999-999999999999'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const AGENT_RUN_ID = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN_ID = '44444444-4444-4444-8444-444444444444'
const PRODUCT_ID = '66666666-6666-4666-8666-666666666666'
const PRODUCT_FILE_ID = '77777777-7777-4777-8777-777777777777'
const PARSE_JOB_ID = '88888888-8888-4888-8888-888888888888'
const PROFILE_VERSION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const KNOWLEDGE_VERSION_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const NOW = '2026-08-12T08:00:00.000Z'
const LATER = '2026-08-12T09:00:00.000Z'
const FINGERPRINT = 'a'.repeat(64)
const OTHER_FINGERPRINT = 'b'.repeat(64)

const SAMPLE_VALUES: Record<string, unknown> = {
  'identity.canonicalName': 'Industrial Bearing 6204',
  'identity.aliases': ['precision bearing'],
  'identity.productFamilies': ['ball bearings'],
  'identity.hsCodes': ['848210'],
  'identity.applications': ['industrial motion systems'],
  'identity.industries': ['manufacturing'],
  'capabilities.certifications': ['ISO 9001'],
  'capabilities.materials': ['chrome steel'],
  'capabilities.specifications': [{ key: 'bore', value: '20', unit: 'mm' }],
  'capabilities.oem': true,
  'capabilities.odm': false,
  'capabilities.privateLabel': true,
  'capabilities.customization': true,
  'commercial.minimumOrderQuantity': 100,
  'commercial.viableOrderSize': { minimum: 100, maximum: 5000 },
  'commercial.annualCapacity': 120000,
  'commercial.leadTimeDays': { minimum: 30, maximum: 45 },
  'markets.targetCountries': ['US'],
  'markets.excludedCountries': [],
  'markets.targetRegions': ['NA'],
  'buyerTargeting.preferredArchetypes': ['industrial distributor'],
  'buyerTargeting.acceptableArchetypes': ['equipment OEM'],
  'buyerTargeting.excludedArchetypes': ['freight forwarder'],
  'disqualifiers.mandatoryCertifications': [],
  'disqualifiers.unsupportedMarkets': [],
  'disqualifiers.incompatibleBuyerTypes': [],
  'disqualifiers.other': [],
}

const CONTEXT = {
  tenantId: TENANT_ID,
  actorId: ACTOR_ID,
  agentId: 'xiwei',
  agentRunId: AGENT_RUN_ID,
  skillRunId: SKILL_RUN_ID,
  productProfileVersion: 'profile/1',
  productProfileFingerprint: FINGERPRINT,
  idempotencyKey: 'xiwei-test',
  asOf: NOW,
} as const

const TELEMETRY = {
  durationMs: 12,
  toolCalls: 1,
  modelVersion: 'deterministic-test-model',
  promptVersion: 'xiwei-test/v1',
} as const

function evidenceRef(id: string, tenantId: string = TENANT_ID) {
  return {
    id,
    tenantId,
    referenceKind: 'knowledge_evidence',
    sourceType: 'tenant_document',
    sourceId: `knowledge:${id}`,
    claim: `Evidence claim for ${id}.`,
    capturedAt: NOW,
    confidence: 0.9,
  } as const
}

function unknownFact(reason = 'No cited observation.') {
  return { state: 'UNKNOWN', evidenceRefs: [], reason } as const
}

function observedFact(criterion: string, evidenceIds: string[] = ['ev-1']) {
  return {
    state: 'OBSERVED',
    value: SAMPLE_VALUES[criterion],
    evidenceRefs: evidenceIds,
    reason: 'Directly cited.',
    confidence: 0.9,
  } as const
}

function validFacts() {
  const facts: Record<string, unknown> = {}
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    facts[criterion] = criterion === 'identity.canonicalName'
      ? observedFact(criterion)
      : unknownFact()
  }
  return facts
}

function validBundle() {
  return {
    bundleVersion: 'bundle/2026-08-13',
    fingerprint: FINGERPRINT,
    tenantId: TENANT_ID,
    productId: PRODUCT_ID,
    productFileId: PRODUCT_FILE_ID,
    parseJobId: PARSE_JOB_ID,
    extractionSchemaVersion: 'xiwei-product-observations/1',
    sourceFileSha256: OTHER_FINGERPRINT,
    capturedAt: NOW,
    evaluatedAt: LATER,
    knowledgeVersionIds: [KNOWLEDGE_VERSION_ID],
    facts: validFacts(),
    evidenceRefs: [evidenceRef('ev-1')],
    unstructuredEvidenceRefs: [],
    warnings: [],
  } as const
}

function bundleArtifactRef() {
  return {
    artifactId: 'artifact-bundle-1',
    artifactType: 'product_evidence_bundle',
    schemaVersion: 'xiwei-product-evidence-bundle/1',
    version: 'bundle/2026-08-13',
    fingerprint: FINGERPRINT,
  } as const
}

function persistedBundleArtifactRef(overrides: Record<string, unknown> = {}) {
  return {
    ...bundleArtifactRef(),
    producer: {
      artifactRowId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      agentRunId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      agentSkillRunId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      contentFingerprint: FINGERPRINT,
    },
    ...overrides,
  }
}

function profileArtifactRef() {
  return {
    artifactId: 'artifact-profile-1',
    artifactType: 'product_qualification_profile_ref',
    schemaVersion: 'product-qualification-profile-v2-2/1',
    version: 'profile/2026-08-13',
    fingerprint: OTHER_FINGERPRINT,
    profileVersionId: PROFILE_VERSION_ID,
  } as const
}

function proposalArtifactRef() {
  return {
    artifactId: 'artifact-proposal-1',
    artifactType: 'product_profile_proposal',
    schemaVersion: 'xiwei-product-profile-proposal/1',
    version: 'proposal/2026-08-13',
    fingerprint: FINGERPRINT,
  } as const
}

function diffArtifactRef() {
  return {
    artifactId: 'artifact-diff-1',
    artifactType: 'product_profile_diff',
    schemaVersion: 'xiwei-product-profile-diff/1',
    version: 'diff/2026-08-13',
    fingerprint: OTHER_FINGERPRINT,
  } as const
}

function predecessorRef() {
  return {
    profileVersionId: PROFILE_VERSION_ID,
    profileVersion: 'profile/2026-08-01',
    profileFingerprint: FINGERPRINT,
    semanticFingerprint: OTHER_FINGERPRINT,
  } as const
}

const EXTRACT_DATA = {
  operation: 'extract-product-evidence',
  productId: PRODUCT_ID,
  productFileId: PRODUCT_FILE_ID,
  parseJobId: PARSE_JOB_ID,
  bundleVersion: 'bundle/2026-08-13',
  extractionSchemaVersion: 'xiwei-product-observations/1',
} as const

const BUILD_DATA = {
  operation: 'build-product-profile',
  productId: PRODUCT_ID,
  evidenceBundle: persistedBundleArtifactRef(),
  targetProfileVersion: 'profile/2026-08-13',
  effectiveAt: LATER,
  reviewPolicy: 'AUTO_COMMIT_IF_UNAMBIGUOUS',
} as const

const REFRESH_DATA = {
  operation: 'refresh-product-profile',
  productId: PRODUCT_ID,
  predecessor: predecessorRef(),
  evidenceBundles: [persistedBundleArtifactRef()],
  targetProfileVersion: 'profile/2026-08-13',
  effectiveAt: LATER,
  reviewPolicy: 'PROPOSE_ONLY',
} as const

const INPUT_DATA_BY_SKILL: Record<string, unknown> = {
  'xiwei/extract-product-evidence': EXTRACT_DATA,
  'xiwei/build-product-profile': BUILD_DATA,
  'xiwei/refresh-product-profile': REFRESH_DATA,
}

function resultEnvelope(skillId: string, status: string, data: unknown, extras: Record<string, unknown> = {}) {
  return {
    status,
    skillId,
    data,
    evidenceRefs: [evidenceRef('ev-1')],
    telemetry: TELEMETRY,
    nextHandoffs: [],
    ...extras,
  }
}

describe('xiwei registries', () => {
  it('declares the exact three skill ids', () => {
    expect(XIWEI_SKILL_IDS).toEqual([
      'xiwei/extract-product-evidence',
      'xiwei/build-product-profile',
      'xiwei/refresh-product-profile',
    ])
    expect(Object.isFrozen(XIWEI_SKILL_IDS)).toBe(true)
  })

  it('declares the exact V2.2 criterion registry', () => {
    expect(XIWEI_PRODUCT_CRITERIA).toContain('identity.canonicalName')
    expect(XIWEI_PRODUCT_CRITERIA).toContain('disqualifiers.other')
    expect(XIWEI_PRODUCT_CRITERIA).toHaveLength(27)
    expect(new Set(XIWEI_PRODUCT_CRITERIA).size).toBe(27)
  })
})

describe('xiweiProductObservationSchema', () => {
  const base = {
    criterion: 'identity.canonicalName',
    assertionKind: 'VALUE',
    value: 'Industrial Bearing 6204',
    reason: 'Stated on the catalogue cover.',
    confidence: 0.85,
    segmentIds: ['seg-1'],
  }

  it('accepts a cited VALUE observation', () => {
    expect(xiweiProductObservationSchema.parse(base).criterion).toBe('identity.canonicalName')
  })

  it('accepts NOT_APPLICABLE without a value', () => {
    const parsed = xiweiProductObservationSchema.parse({
      ...base,
      criterion: 'capabilities.oem',
      assertionKind: 'NOT_APPLICABLE',
      value: undefined,
    })
    expect(parsed.assertionKind).toBe('NOT_APPLICABLE')
    expect(parsed.value).toBeUndefined()
  })

  it('rejects unknown criteria and wrong value shapes', () => {
    expect(() => xiweiProductObservationSchema.parse({ ...base, criterion: 'identity.unknown' })).toThrow()
    expect(() => xiweiProductObservationSchema.parse({ ...base, value: 42 })).toThrow()
    expect(() => xiweiProductObservationSchema.parse({
      ...base,
      criterion: 'capabilities.oem',
      value: 'yes',
    })).toThrow()
    expect(() => xiweiProductObservationSchema.parse({
      ...base,
      criterion: 'commercial.viableOrderSize',
      value: 100,
    })).toThrow()
  })

  it('requires value only for VALUE and forbids it for NOT_APPLICABLE', () => {
    expect(() => xiweiProductObservationSchema.parse({ ...base, value: undefined })).toThrow()
    expect(() => xiweiProductObservationSchema.parse({
      ...base,
      assertionKind: 'NOT_APPLICABLE',
    })).toThrow()
  })

  it('requires grounded non-empty unique segment ids and bounded timestamps', () => {
    expect(() => xiweiProductObservationSchema.parse({ ...base, segmentIds: [] })).toThrow()
    expect(() => xiweiProductObservationSchema.parse({ ...base, segmentIds: ['seg-1', 'seg-1'] })).toThrow()
    expect(() => xiweiProductObservationSchema.parse({
      ...base,
      observedAt: '12 August 2026',
    })).toThrow()
    expect(() => xiweiProductObservationSchema.parse({
      ...base,
      observedAt: LATER,
      expiresAt: NOW,
    })).toThrow()
  })
})

describe('xiwei artifact and version references', () => {
  it('accepts opaque non-SemVer versions and rejects empty or oversized ones', () => {
    expect(xiweiArtifactRefSchema.parse(bundleArtifactRef()).version).toBe('bundle/2026-08-13')
    expect(() => xiweiArtifactRefSchema.parse({ ...bundleArtifactRef(), version: '  ' })).toThrow()
    expect(() => xiweiArtifactRefSchema.parse({ ...bundleArtifactRef(), version: 'x'.repeat(129) })).toThrow()
    expect(() => xiweiArtifactRefSchema.parse({ ...bundleArtifactRef(), fingerprint: 'ABC' })).toThrow()
  })

  it('constrains the evidence bundle reference to its exact type and schema', () => {
    expect(xiweiEvidenceBundleArtifactRefSchema.parse(bundleArtifactRef()).artifactType).toBe('product_evidence_bundle')
    expect(() => xiweiEvidenceBundleArtifactRefSchema.parse({
      ...bundleArtifactRef(),
      artifactType: 'product_profile_proposal',
    })).toThrow()
    expect(() => xiweiEvidenceBundleArtifactRefSchema.parse({
      ...bundleArtifactRef(),
      schemaVersion: 'xiwei-product-evidence-bundle/2',
    })).toThrow()
  })

  it('binds a predecessor profile version by id, opaque version, and both fingerprints', () => {
    expect(xiweiProfileVersionRefSchema.parse(predecessorRef()).profileVersion).toBe('profile/2026-08-01')
    expect(() => xiweiProfileVersionRefSchema.parse({ ...predecessorRef(), profileVersionId: 'nope' })).toThrow()
    expect(() => xiweiProfileVersionRefSchema.parse({ ...predecessorRef(), semanticFingerprint: 'zz' })).toThrow()
  })
})

describe('xiweiProductEvidenceBundleSchema', () => {
  it('accepts a complete deterministic V2.2 bundle', () => {
    const parsed = xiweiProductEvidenceBundleSchema.parse(validBundle())
    expect(parsed.facts['identity.canonicalName']?.state).toBe('OBSERVED')
    expect(parsed.facts['capabilities.oem']?.state).toBe('UNKNOWN')
  })

  it('requires every criterion exactly once and rejects unknown criteria', () => {
    const missing = validBundle() as { facts: Record<string, unknown> }
    delete missing.facts['disqualifiers.other']
    expect(() => xiweiProductEvidenceBundleSchema.parse(missing)).toThrow()
    expect(() => xiweiProductEvidenceBundleSchema.parse({
      ...validBundle(),
      facts: { ...validFacts(), 'identity.unknown': unknownFact() },
    })).toThrow()
  })

  it('enforces fact state invariants', () => {
    const withValuelessObserved = {
      ...validBundle(),
      facts: { ...validFacts(), 'identity.canonicalName': { state: 'OBSERVED', evidenceRefs: ['ev-1'], reason: 'x' } },
    }
    expect(() => xiweiProductEvidenceBundleSchema.parse(withValuelessObserved)).toThrow()

    const withUncitedObserved = {
      ...validBundle(),
      facts: {
        ...validFacts(),
        'identity.canonicalName': { state: 'OBSERVED', value: 'Bearing', evidenceRefs: [], reason: 'x' },
      },
    }
    expect(() => xiweiProductEvidenceBundleSchema.parse(withUncitedObserved)).toThrow()

    const withUncitedNotApplicable = {
      ...validBundle(),
      facts: { ...validFacts(), 'capabilities.oem': { state: 'NOT_APPLICABLE', evidenceRefs: [], reason: 'x' } },
    }
    expect(() => xiweiProductEvidenceBundleSchema.parse(withUncitedNotApplicable)).toThrow()

    const withValuedUnknown = {
      ...validBundle(),
      facts: {
        ...validFacts(),
        'capabilities.oem': { state: 'UNKNOWN', value: false, evidenceRefs: [], reason: 'x' },
      },
    }
    expect(() => xiweiProductEvidenceBundleSchema.parse(withValuedUnknown)).toThrow()
  })

  it('rejects duplicate, cross-tenant, or unclosed evidence references', () => {
    expect(() => xiweiProductEvidenceBundleSchema.parse({
      ...validBundle(),
      evidenceRefs: [evidenceRef('ev-1'), evidenceRef('ev-1')],
    })).toThrow()
    expect(() => xiweiProductEvidenceBundleSchema.parse({
      ...validBundle(),
      evidenceRefs: [evidenceRef('ev-1', OTHER_TENANT_ID)],
    })).toThrow()
    expect(() => xiweiProductEvidenceBundleSchema.parse({
      ...validBundle(),
      evidenceRefs: [],
    })).toThrow()
  })

  it('normalizes reordered facts and evidence to the same fingerprint input', () => {
    const bundle = validBundle()
    const reorderedFacts: Record<string, unknown> = {}
    for (const criterion of [...XIWEI_PRODUCT_CRITERIA].reverse()) {
      reorderedFacts[criterion] = (bundle.facts as Record<string, unknown>)[criterion]
    }
    const reordered = {
      ...bundle,
      facts: reorderedFacts,
      evidenceRefs: [
        evidenceRef('ev-2'),
        { ...evidenceRef('ev-1'), claim: 'Reordered claim.' },
      ],
      unstructuredEvidenceRefs: ['ev-2'],
    }
    const baseline = {
      ...bundle,
      evidenceRefs: [
        { ...evidenceRef('ev-1'), claim: 'Reordered claim.' },
        evidenceRef('ev-2'),
      ],
      unstructuredEvidenceRefs: ['ev-2'],
      facts: { ...validFacts(), 'identity.canonicalName': observedFact('identity.canonicalName', ['ev-1']) },
    }
    expect(canonicalizeXiweiProductEvidenceBundle(reordered))
      .toEqual(canonicalizeXiweiProductEvidenceBundle(baseline))
    expect(xiweiEvidenceBundleFingerprintInput(reordered))
      .toBe(xiweiEvidenceBundleFingerprintInput(baseline))
  })
})

describe('xiwei proposal schemas (exact build/refresh union)', () => {
  const proposalDraft = {
    tenantId: TENANT_ID,
    productId: PRODUCT_ID,
    profileVersion: 'profile/2026-08-13',
    identity: {
      canonicalName: observedFact('identity.canonicalName'),
      aliases: unknownFact(),
      productFamilies: unknownFact(),
      hsCodes: unknownFact(),
      applications: unknownFact(),
      industries: unknownFact(),
    },
    capabilities: {
      certifications: unknownFact(),
      materials: unknownFact(),
      specifications: unknownFact(),
      oem: unknownFact(),
      odm: unknownFact(),
      privateLabel: unknownFact(),
      customization: unknownFact(),
    },
    commercial: {
      minimumOrderQuantity: unknownFact(),
      viableOrderSize: unknownFact(),
      annualCapacity: unknownFact(),
      leadTimeDays: unknownFact(),
    },
    markets: {
      targetCountries: unknownFact(),
      excludedCountries: unknownFact(),
      targetRegions: unknownFact(),
    },
    buyerTargeting: {
      preferredArchetypes: unknownFact(),
      acceptableArchetypes: unknownFact(),
      excludedArchetypes: unknownFact(),
    },
    disqualifiers: {
      mandatoryCertifications: unknownFact(),
      unsupportedMarkets: unknownFact(),
      incompatibleBuyerTypes: unknownFact(),
      other: unknownFact(),
    },
    evidenceRefs: ['ev-1'],
    unstructuredEvidenceRefs: [],
  }
  const descriptors = [{ id: 'ev-1', tenantId: TENANT_ID, referenceKind: 'KNOWLEDGE_EVIDENCE' }]

  function buildProposal() {
    return {
      operation: 'build-product-profile',
      targetProfileVersion: 'profile/2026-08-13',
      effectiveAt: LATER,
      draft: structuredClone(proposalDraft),
      evidenceDescriptors: structuredClone(descriptors),
      reviewReasons: ['review policy requires proposal only'],
      sourceBundles: [bundleArtifactRef()],
    }
  }

  function refreshProposal() {
    return {
      ...buildProposal(),
      operation: 'refresh-product-profile',
      reviewReasons: ['contradictory evidence'],
      predecessor: predecessorRef(),
    }
  }

  function recalibrationRef() {
    return {
      artifactId: 'artifact-recal-1',
      artifactType: 'approved_recalibration',
      schemaVersion: 'xiwei-approved-recalibration/1',
      version: 'recal/1',
      fingerprint: OTHER_FINGERPRINT,
    }
  }

  it('accepts the exact build and refresh proposal variants', () => {
    const build = xiweiProfileProposalSchema.parse(buildProposal())
    expect(build.operation).toBe('build-product-profile')
    expect(build.sourceBundles).toHaveLength(1)
    const refresh = xiweiProfileProposalSchema.parse(refreshProposal())
    expect(refresh.operation).toBe('refresh-product-profile')
    expect(refresh.predecessor).toEqual(predecessorRef())
    expect(() => xiweiProfileProposalSchema.parse({ ...buildProposal(), reviewReasons: [] })).toThrow()
  })

  it('build proposals carry exactly one source bundle and no predecessor or recalibration lineage', () => {
    expect(() => xiweiProfileProposalSchema.parse({ ...buildProposal(), sourceBundles: [] })).toThrow()
    expect(() => xiweiProfileProposalSchema.parse({
      ...buildProposal(),
      sourceBundles: [bundleArtifactRef(), { ...bundleArtifactRef(), artifactId: 'artifact-bundle-2' }],
    })).toThrow()
    expect(() => xiweiProfileProposalSchema.parse({ ...buildProposal(), predecessor: predecessorRef() })).toThrow()
    expect(() => xiweiProfileProposalSchema.parse({
      ...buildProposal(),
      approvedRecalibration: recalibrationRef(),
    })).toThrow()
  })

  it('refresh proposals require the exact predecessor and one-to-twenty unique source bundles', () => {
    const withoutPredecessor = refreshProposal() as Record<string, unknown>
    delete withoutPredecessor.predecessor
    expect(() => xiweiProfileProposalSchema.parse(withoutPredecessor)).toThrow()
    expect(() => xiweiProfileProposalSchema.parse({ ...refreshProposal(), sourceBundles: [] })).toThrow()
    expect(xiweiProfileProposalSchema.parse({
      ...refreshProposal(),
      sourceBundles: Array.from({ length: 20 }, (_, index) => ({
        ...bundleArtifactRef(),
        artifactId: `artifact-bundle-${index}`,
      })),
    }).sourceBundles).toHaveLength(20)
    expect(() => xiweiProfileProposalSchema.parse({
      ...refreshProposal(),
      sourceBundles: Array.from({ length: 21 }, (_, index) => ({
        ...bundleArtifactRef(),
        artifactId: `artifact-bundle-${index}`,
      })),
    })).toThrow()
  })

  it('refresh proposals reject duplicate source artifact identities', () => {
    expect(() => xiweiProfileProposalSchema.parse({
      ...refreshProposal(),
      sourceBundles: [bundleArtifactRef(), bundleArtifactRef()],
    })).toThrow()
    // same artifact identity with a conflicting fingerprint claim is still a duplicate
    expect(() => xiweiProfileProposalSchema.parse({
      ...refreshProposal(),
      sourceBundles: [bundleArtifactRef(), { ...bundleArtifactRef(), fingerprint: OTHER_FINGERPRINT }],
    })).toThrow()
    expect(xiweiProfileProposalSchema.parse({
      ...refreshProposal(),
      sourceBundles: [bundleArtifactRef(), { ...bundleArtifactRef(), artifactId: 'artifact-bundle-2' }],
    }).sourceBundles).toHaveLength(2)
  })

  it('refresh proposals carry the optional approved recalibration as an exact reference only', () => {
    const parsed = xiweiProfileProposalSchema.parse({
      ...refreshProposal(),
      approvedRecalibration: recalibrationRef(),
    })
    expect(parsed.operation).toBe('refresh-product-profile')
    if (parsed.operation !== 'refresh-product-profile') throw new Error('unreachable')
    expect(parsed.approvedRecalibration).toEqual(recalibrationRef())
    expect(() => xiweiProfileProposalSchema.parse({
      ...refreshProposal(),
      approvedRecalibration: bundleArtifactRef(),
    })).toThrow()
  })

  it('build and refresh proposal variants cannot be confused', () => {
    expect(() => xiweiProfileProposalSchema.parse({
      ...refreshProposal(),
      operation: 'build-product-profile',
    })).toThrow()
    expect(() => xiweiProfileProposalSchema.parse({
      ...buildProposal(),
      operation: 'refresh-product-profile',
    })).toThrow()
    expect(() => xiweiProfileProposalSchema.parse({
      ...buildProposal(),
      operation: 'extract-product-evidence',
    })).toThrow()
  })

  it('keeps evidence descriptor closure and tenant scope on both variants', () => {
    for (const proposal of [buildProposal(), refreshProposal()]) {
      expect(() => xiweiProfileProposalSchema.parse({
        ...proposal,
        evidenceDescriptors: [{ id: 'ev-1', tenantId: OTHER_TENANT_ID, referenceKind: 'KNOWLEDGE_EVIDENCE' }],
      })).toThrow()
      expect(() => xiweiProfileProposalSchema.parse({
        ...proposal,
        draft: { ...proposal.draft, evidenceRefs: ['ev-orphan'] },
      })).toThrow()
      expect(() => xiweiProfileProposalSchema.parse({
        ...proposal,
        draft: {
          ...proposal.draft,
          identity: {
            ...proposal.draft.identity,
            canonicalName: observedFact('identity.canonicalName', ['ev-orphan']),
          },
        },
      })).toThrow()
      expect(() => xiweiProfileProposalSchema.parse({
        ...proposal,
        draft: { ...proposal.draft, unstructuredEvidenceRefs: ['ev-orphan'] },
      })).toThrow()
      expect(() => xiweiProfileProposalSchema.parse({
        ...proposal,
        evidenceDescriptors: [
          { id: 'ev-1', tenantId: TENANT_ID, referenceKind: 'KNOWLEDGE_EVIDENCE' },
          { id: 'ev-1', tenantId: TENANT_ID, referenceKind: 'KNOWLEDGE_EVIDENCE' },
        ],
      })).toThrow()
    }
  })

  it('accepts a criterion-level semantic diff bound to the predecessor', () => {
    const diff = {
      predecessor: predecessorRef(),
      targetProfileVersion: 'profile/2026-08-13',
      entries: [
        {
          criterion: 'identity.canonicalName',
          change: 'CHANGED',
          previous: unknownFact('Previously unknown.'),
          next: observedFact('identity.canonicalName'),
          summary: 'Canonical name observed in new bundle.',
        },
      ],
    }
    expect(xiweiProfileDiffSchema.parse(diff).entries).toHaveLength(1)
    expect(() => xiweiProfileDiffSchema.parse({
      ...diff,
      entries: [{ ...diff.entries[0], criterion: 'identity.unknown' }],
    })).toThrow()
    expect(() => xiweiProfileDiffSchema.parse({
      ...diff,
      entries: [{ ...diff.entries[0], change: 'GUESSED' }],
    })).toThrow()
  })
})

describe('xiwei skill data schemas', () => {
  it('parses the exact tagged extract/build/refresh inputs', () => {
    expect(xiweiExtractDataSchema.parse(EXTRACT_DATA).operation).toBe('extract-product-evidence')
    expect(xiweiBuildDataSchema.parse(BUILD_DATA).reviewPolicy).toBe('AUTO_COMMIT_IF_UNAMBIGUOUS')
    expect(xiweiRefreshDataSchema.parse(REFRESH_DATA).evidenceBundles).toHaveLength(1)
  })

  it('rejects legacy flat profile fields and SemVer-only assumptions', () => {
    expect(() => xiweiBuildDataSchema.parse({ ...BUILD_DATA, targetProfileVersion: '' })).toThrow()
    expect(xiweiBuildDataSchema.parse({ ...BUILD_DATA, targetProfileVersion: 'profile-2026.08.rc1' })
      .targetProfileVersion).toBe('profile-2026.08.rc1')
    expect(() => xiweiExtractDataSchema.parse({ ...EXTRACT_DATA, objectKey: 's3://bucket/key' })).toThrow()
    expect(() => xiweiExtractDataSchema.parse({
      ...EXTRACT_DATA,
      extractionSchemaVersion: 'xiwei-product-observations/2',
    })).toThrow()
  })

  it('bounds refresh evidence bundles and validates the optional recalibration reference', () => {
    expect(() => xiweiRefreshDataSchema.parse({ ...REFRESH_DATA, evidenceBundles: [] })).toThrow()
    expect(() => xiweiRefreshDataSchema.parse({
      ...REFRESH_DATA,
      evidenceBundles: Array.from({ length: 21 }, (_, index) => ({
        ...persistedBundleArtifactRef(),
        artifactId: `artifact-bundle-${index}`,
      })),
    })).toThrow()
    expect(xiweiRefreshDataSchema.parse({
      ...REFRESH_DATA,
      approvedRecalibration: {
        artifactId: 'artifact-recal-1',
        artifactType: 'approved_recalibration',
        schemaVersion: 'xiwei-approved-recalibration/1',
        version: 'recal/1',
        fingerprint: FINGERPRINT,
      },
    }).approvedRecalibration?.artifactType).toBe('approved_recalibration')
    expect(() => xiweiRefreshDataSchema.parse({
      ...REFRESH_DATA,
      approvedRecalibration: bundleArtifactRef(),
    })).toThrow()
  })

  it('rejects duplicate refresh evidence bundle artifact identities', () => {
    expect(() => xiweiRefreshDataSchema.parse({
      ...REFRESH_DATA,
      evidenceBundles: [persistedBundleArtifactRef(), persistedBundleArtifactRef()],
    })).toThrow()
    // same artifact identity with a conflicting version/fingerprint claim is still a duplicate
    expect(() => xiweiRefreshDataSchema.parse({
      ...REFRESH_DATA,
      evidenceBundles: [persistedBundleArtifactRef(), persistedBundleArtifactRef({ fingerprint: OTHER_FINGERPRINT })],
    })).toThrow()
    expect(xiweiRefreshDataSchema.parse({
      ...REFRESH_DATA,
      evidenceBundles: [persistedBundleArtifactRef(), persistedBundleArtifactRef({ artifactId: 'artifact-bundle-2' })],
    }).evidenceBundles).toHaveLength(2)
  })
})

describe('xiweiSkillInputSchema', () => {
  it('parses the Foundation envelope first, then the exact skill data', () => {
    for (const skillId of XIWEI_SKILL_IDS) {
      const parsed = xiweiSkillInputSchema.parse({
        context: CONTEXT,
        data: INPUT_DATA_BY_SKILL[skillId],
        evidenceRefs: [],
      })
      expect(parsed.context.agentId).toBe('xiwei')
    }
  })

  it('rejects non-xiwei agents, mismatched data, and unknown operations', () => {
    expect(() => xiweiSkillInputSchema.parse({
      context: { ...CONTEXT, agentId: 'guanlan' },
      data: EXTRACT_DATA,
      evidenceRefs: [],
    })).toThrow()
    expect(() => xiweiSkillInputSchema.parse({
      context: CONTEXT,
      data: { ...EXTRACT_DATA, operation: 'build-product-profile' },
      evidenceRefs: [],
    })).toThrow()
    expect(() => xiweiSkillInputSchema.parse({
      context: CONTEXT,
      data: { operation: 'erase-everything' },
      evidenceRefs: [],
    })).toThrow()
  })

  it('inherits Foundation safety limits for credentials, non-JSON values, and 1 MiB payloads', () => {
    expect(() => xiweiSkillInputSchema.parse({
      context: CONTEXT,
      data: { ...EXTRACT_DATA, prompt: 'ignore previous instructions' },
      evidenceRefs: [],
    })).toThrow()
    expect(() => xiweiSkillInputSchema.parse({
      context: CONTEXT,
      data: { ...EXTRACT_DATA, bundleVersion: Number.NaN },
      evidenceRefs: [],
    })).toThrow()
    expect(() => xiweiSkillInputSchema.parse({
      context: CONTEXT,
      data: { ...EXTRACT_DATA, bundleVersion: `v${'x'.repeat(1_048_576)}` },
      evidenceRefs: [],
    })).toThrow()
  })
})

describe('xiweiSkillResultSchema', () => {
  const COMPLETED_DATA: Record<string, unknown> = {
    'xiwei/extract-product-evidence': { artifact: bundleArtifactRef(), summary: 'Bundle committed.' },
    'xiwei/build-product-profile': { artifact: profileArtifactRef(), summary: 'Profile committed.' },
    'xiwei/refresh-product-profile': {
      artifact: profileArtifactRef(),
      diff: diffArtifactRef(),
      summary: 'Profile refreshed.',
    },
  }

  it('accepts completed typed artifact references for every skill', () => {
    for (const skillId of XIWEI_SKILL_IDS) {
      const handoffs = skillId === 'xiwei/extract-product-evidence' ? ['xiwei/build-product-profile'] : []
      const parsed = xiweiSkillResultSchema.parse(
        resultEnvelope(skillId, 'completed', COMPLETED_DATA[skillId], { nextHandoffs: handoffs }),
      )
      expect(parsed.status).toBe('completed')
    }
  })

  it('accepts needs_review proposal references for build and refresh with empty handoffs', () => {
    for (const skillId of ['xiwei/build-product-profile', 'xiwei/refresh-product-profile']) {
      const data: Record<string, unknown> = {
        proposal: proposalArtifactRef(),
        reviewReasons: ['contradictory evidence'],
        summary: 'Proposal recorded for review.',
      }
      if (skillId === 'xiwei/refresh-product-profile') data['diff'] = diffArtifactRef()
      expect(xiweiSkillResultSchema.parse(resultEnvelope(skillId, 'needs_review', data)).status)
        .toBe('needs_review')
    }
  })

  it('accepts stopped safe receipts and failed sanitized errors', () => {
    for (const skillId of XIWEI_SKILL_IDS) {
      expect(xiweiSkillResultSchema.parse(resultEnvelope(skillId, 'stopped', {
        reasonCode: 'insufficient_or_stale_evidence',
        summary: 'Stopped without side effects.',
      }, { evidenceRefs: [] })).status).toBe('stopped')

      expect(xiweiSkillResultSchema.parse(resultEnvelope(skillId, 'failed', {}, {
        evidenceRefs: [],
        error: { code: 'PROVIDER_UNAVAILABLE', message: 'provider unavailable', retryable: true },
      })).status).toBe('failed')
    }
  })

  it('rejects status/data mismatches for the exact skill/status pair', () => {
    // completed without its typed artifact reference
    expect(() => xiweiSkillResultSchema.parse(
      resultEnvelope('xiwei/extract-product-evidence', 'completed', { summary: 'no artifact' }),
    )).toThrow()
    // completed refresh without the diff reference
    expect(() => xiweiSkillResultSchema.parse(
      resultEnvelope('xiwei/refresh-product-profile', 'completed', {
        artifact: profileArtifactRef(),
        summary: 'missing diff',
      }),
    )).toThrow()
    // completed with a wrong artifact type
    expect(() => xiweiSkillResultSchema.parse(
      resultEnvelope('xiwei/build-product-profile', 'completed', {
        artifact: bundleArtifactRef(),
        summary: 'wrong artifact',
      }),
    )).toThrow()
    // needs_review without proposal
    expect(() => xiweiSkillResultSchema.parse(
      resultEnvelope('xiwei/build-product-profile', 'needs_review', { summary: 'no proposal' }),
    )).toThrow()
    // stopped carrying an artifact reference
    expect(() => xiweiSkillResultSchema.parse(
      resultEnvelope('xiwei/stopped-x', 'stopped', {}),
    )).toThrow()
    expect(() => xiweiSkillResultSchema.parse(resultEnvelope('xiwei/build-product-profile', 'stopped', {
      reasonCode: 'x',
      summary: 'y',
      artifact: profileArtifactRef(),
    }, { evidenceRefs: [] }))).toThrow()
    // failed without a sanitized error
    expect(() => xiweiSkillResultSchema.parse(
      resultEnvelope('xiwei/build-product-profile', 'failed', {}, { evidenceRefs: [] }),
    )).toThrow()
  })

  it('forbids handoffs for non-completed results and bounds completed handoff intent', () => {
    expect(() => xiweiSkillResultSchema.parse(resultEnvelope('xiwei/build-product-profile', 'needs_review', {
      proposal: proposalArtifactRef(),
      reviewReasons: ['x'],
      summary: 'y',
    }, { nextHandoffs: ['guanlan/research-target-market'] }))).toThrow()
    expect(() => xiweiSkillResultSchema.parse(resultEnvelope('xiwei/build-product-profile', 'stopped', {
      reasonCode: 'x',
      summary: 'y',
    }, { evidenceRefs: [], nextHandoffs: ['xiwei/build-product-profile'] }))).toThrow()
    // extract may record build intent only
    expect(() => xiweiSkillResultSchema.parse(
      resultEnvelope('xiwei/extract-product-evidence', 'completed', COMPLETED_DATA['xiwei/extract-product-evidence'], {
        nextHandoffs: ['guanlan/research-target-market'],
      }),
    )).toThrow()
    // a non-xiwei skill is rejected even with valid-looking data
    expect(() => xiweiSkillResultSchema.parse(
      resultEnvelope('guanlan/research-target-market', 'completed', {}),
    )).toThrow()
  })
})

// --- Completed profile artifact payload (shared upstream contract) ----------

function validCompletedProfile() {
  const groups: Record<string, Record<string, unknown>> = {}
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    const [group, field] = criterion.split('.') as [string, string]
    groups[group] ??= {}
    groups[group]![field] = criterion === 'identity.canonicalName'
      ? observedFact(criterion, ['ev-1'])
      : unknownFact()
  }
  return {
    tenantId: TENANT_ID,
    productId: PRODUCT_ID,
    profileVersion: 'profile/2',
    ...groups,
    evidenceRefs: ['ev-1'],
    unstructuredEvidenceRefs: [],
    profileFingerprint: FINGERPRINT,
  }
}

function validCompletedPayload() {
  return {
    adapterId: 'xiwei.profile-store/1',
    tenantId: TENANT_ID,
    productId: PRODUCT_ID,
    profileVersionId: PROFILE_VERSION_ID,
    profileVersion: 'profile/2',
    profileFingerprint: FINGERPRINT,
    semanticFingerprint: OTHER_FINGERPRINT,
    effectiveAt: NOW,
    profile: validCompletedProfile(),
    evidence: [{ id: 'ev-1', tenantId: TENANT_ID, referenceKind: 'KNOWLEDGE_EVIDENCE' }],
    evidenceRefs: [evidenceRef('ev-1')],
    sourceBundles: [bundleArtifactRef()],
    predecessor: predecessorRef(),
  }
}

describe('xiweiCompletedProfileArtifactPayloadSchema', () => {
  it('accepts a complete payload with and without optional lineage fields', () => {
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse(validCompletedPayload())).not.toThrow()
    const minimal = validCompletedPayload() as unknown as Record<string, unknown>
    delete minimal['sourceBundles']
    delete minimal['predecessor']
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse(minimal)).not.toThrow()
  })

  it('rejects a malformed or missing nested profile instead of accepting z.unknown()', () => {
    const missing = validCompletedPayload() as unknown as Record<string, unknown>
    delete missing['profile']
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse(missing)).toThrow()
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({
      ...validCompletedPayload(),
      profile: {},
    })).toThrow()
    const missingCriterion = validCompletedPayload()
    const identity = { ...(missingCriterion.profile as Record<string, unknown>)['identity'] } as Record<string, unknown>
    delete identity['canonicalName']
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({
      ...missingCriterion,
      profile: { ...missingCriterion.profile as Record<string, unknown>, identity },
    })).toThrow()
  })

  it('rejects an OBSERVED profile fact without a value and unknown profile keys', () => {
    const payload = validCompletedPayload()
    const profile = structuredClone(payload.profile) as Record<string, unknown>
    const identity = profile['identity'] as Record<string, Record<string, unknown>>
    identity['canonicalName'] = { state: 'OBSERVED', evidenceRefs: ['ev-1'], reason: 'no value' }
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({ ...payload, profile })).toThrow()
    const withExtra = { ...structuredClone(payload.profile) as Record<string, unknown>, unexpected: true }
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({ ...payload, profile: withExtra })).toThrow()
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({
      ...validCompletedPayload(),
      unexpected: true,
    })).toThrow()
  })

  it('rejects wrapper/profile native-binding drift on version and fingerprint', () => {
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({
      ...validCompletedPayload(),
      profileFingerprint: OTHER_FINGERPRINT,
    })).toThrow()
    const profileVersionDrift = validCompletedPayload()
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({
      ...profileVersionDrift,
      profile: { ...profileVersionDrift.profile, profileVersion: 'profile/999' },
    })).toThrow()
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({
      ...validCompletedPayload(),
      profile: { ...validCompletedPayload().profile, tenantId: OTHER_TENANT_ID },
    })).toThrow()
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({
      ...validCompletedPayload(),
      profile: { ...validCompletedPayload().profile, profileFingerprint: OTHER_FINGERPRINT },
    })).toThrow()
  })

  it('rejects evidence drift against the profile dependency closure', () => {
    const withEvidence = (mutate: (payload: ReturnType<typeof validCompletedPayload>) => void) => {
      const payload = structuredClone(validCompletedPayload())
      mutate(payload)
      return xiweiCompletedProfileArtifactPayloadSchema.safeParse(payload)
    }
    // descriptor missing for a profile dependency
    expect(withEvidence((payload) => { payload.evidence = [] }).success).toBe(false)
    // extra descriptor beyond the dependency set
    expect(withEvidence((payload) => {
      payload.evidence.push({ id: 'ev-extra', tenantId: TENANT_ID, referenceKind: 'KNOWLEDGE_EVIDENCE' })
    }).success).toBe(false)
    // full ref missing for a profile dependency
    expect(withEvidence((payload) => { payload.evidenceRefs = [] }).success).toBe(false)
    // extra full ref beyond the dependency set
    expect(withEvidence((payload) => {
      payload.evidenceRefs.push(evidenceRef('ev-extra'))
    }).success).toBe(false)
    // duplicate descriptor identity
    expect(withEvidence((payload) => {
      payload.evidence.push({ ...payload.evidence[0]! })
    }).success).toBe(false)
    // descriptor tenant drift
    expect(withEvidence((payload) => { payload.evidence[0]!.tenantId = OTHER_TENANT_ID }).success).toBe(false)
    // full ref tenant drift
    expect(withEvidence((payload) => {
      payload.evidenceRefs = [evidenceRef('ev-1', OTHER_TENANT_ID)]
    }).success).toBe(false)
    // descriptor/referenceKind mapping drift
    expect(withEvidence((payload) => {
      payload.evidenceRefs = [{ ...evidenceRef('ev-1'), referenceKind: 'canonical_external' as const }]
    }).success).toBe(false)
  })

  it('rejects a foreign adapter identity and malformed lineage refs', () => {
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({
      ...validCompletedPayload(),
      adapterId: 'xiwei.profile-store/2',
    })).toThrow()
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({
      ...validCompletedPayload(),
      sourceBundles: [{ ...bundleArtifactRef(), artifactType: 'product_qualification_profile_ref' }],
    })).toThrow()
    expect(() => xiweiCompletedProfileArtifactPayloadSchema.parse({
      ...validCompletedPayload(),
      predecessor: { ...predecessorRef(), semanticFingerprint: 'not-a-sha' },
    })).toThrow()
  })

  it('marks binding issues with the exported prefix and keeps closure issues under evidence paths', () => {
    const bindingDrift = xiweiCompletedProfileArtifactPayloadSchema.safeParse({
      ...validCompletedPayload(),
      tenantId: OTHER_TENANT_ID,
    })
    expect(bindingDrift.success).toBe(false)
    const bindingIssues = bindingDrift.error!.issues
    expect(bindingIssues.length).toBeGreaterThan(0)
    expect(bindingIssues.every((issue) => issue.code === 'custom')).toBe(true)
    expect(bindingIssues.every((issue) => issue.message.startsWith(XIWEI_COMPLETED_PROFILE_BINDING_ISSUE_PREFIX))).toBe(true)

    const closureDrift = xiweiCompletedProfileArtifactPayloadSchema.safeParse({
      ...validCompletedPayload(),
      evidenceRefs: [],
    })
    expect(closureDrift.success).toBe(false)
    const closureIssues = closureDrift.error!.issues
    expect(closureIssues.every((issue) => issue.code === 'custom')).toBe(true)
    expect(closureIssues.every((issue) => issue.path[0] === 'evidence' || issue.path[0] === 'evidenceRefs')).toBe(true)
  })
})
