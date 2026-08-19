import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  computeAgentCanonicalFingerprint,
  agentStableStringify,
  zhiyinBuyerOpportunityScoreArtifactSchema,
  zhiyinBuyerQualificationArtifactSchema,
} from '@aivoya/contracts'

import {
  assembleCanonicalQualificationV21Input,
} from './canonical-input-assembler-v2-1.js'
import { evaluateCompanyIdentityV21 } from './company-identity-evaluator.js'
import type {
  CanonicalBuyerSource,
  CanonicalSourceEvidence,
  ProvenancedValue,
} from './canonical-input-assembler.js'
import {
  createProductQualificationProfile,
  notApplicableProfileFact,
  observedProfileFact,
  type ProductQualificationProfile,
} from './product-qualification-profile.js'
import {
  canonicalizeQualificationV21Input,
  evaluateQualificationV21,
  QUALIFICATION_V21_MODEL_FINGERPRINT,
} from './qualification-v2-1.js'
import {
  executeZhiyinQualifyBuyer,
  executeZhiyinScoreBuyerOpportunity,
} from './zhiyin-agent-core.js'

vi.mock('./qualification-v2-1.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('./qualification-v2-1.js')>()
  return { ...original, evaluateQualificationV21: vi.fn(original.evaluateQualificationV21) }
})

const evaluatorMock = vi.mocked(evaluateQualificationV21)

const TENANT = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const RUN = '33333333-3333-4333-8333-333333333333'
const SCORE_RUN = '44444444-4444-4444-8444-444444444444'
const QUALIFY_RUN = '66666666-6666-4666-8666-666666666666'
const AS_OF = '2026-08-14T00:00:00.000Z'
const PROFILE_VERSION = 'profile/2026-08-01'
const PRODUCT_ID = 'product-1'
const COMPANY_ID = 'company-1'

interface EvidenceSpec {
  id: string
  critical?: boolean
  claim?: string
  expiresAt?: string
  sourceType?: string
  capturedAt?: string
  observedAt?: string
}

function evaluatorEvidence(spec: EvidenceSpec) {
  return {
    id: spec.id,
    tenantId: TENANT,
    referenceKind: 'canonical',
    sourceType: spec.sourceType ?? 'trade',
    sourceId: `source-${spec.id}`,
    claim: spec.claim ?? `Fixture claim for ${spec.id}.`,
    capturedAt: spec.capturedAt ?? '2026-08-10T00:00:00.000Z',
    ...(spec.observedAt ? { observedAt: spec.observedAt } : {}),
    ...(spec.expiresAt ? { expiresAt: spec.expiresAt } : {}),
    confidence: 0.9,
    critical: spec.critical ?? false,
  }
}

function envelopeRef(spec: EvidenceSpec) {
  return {
    id: spec.id,
    tenantId: TENANT,
    referenceKind: 'canonical_external',
    sourceType: spec.sourceType ?? 'trade',
    sourceId: `source-${spec.id}`,
    claim: spec.claim ?? `Fixture claim for ${spec.id}.`,
    capturedAt: spec.capturedAt ?? '2026-08-10T00:00:00.000Z',
    ...(spec.observedAt ? { observedAt: spec.observedAt } : {}),
    ...(spec.expiresAt ? { expiresAt: spec.expiresAt } : {}),
    confidence: 0.9,
    critical: spec.critical ?? false,
  }
}

type Signal = ReturnType<typeof observedSignal>

function observedSignal(value: number, evidenceIds: string[] = ['ev-1'], impact = 'MEDIUM') {
  return { state: 'OBSERVED', value, evidenceIds, explanation: 'Observed fixture fact.', impact }
}

function qualificationInput(overrides: {
  evidence?: ReturnType<typeof evaluatorEvidence>[]
  signals?: Record<string, unknown>
  evaluatedAt?: string
} = {}) {
  const fit: Record<string, Signal | unknown> = {
    productIdentity: observedSignal(1),
    technicalCompatibility: observedSignal(1),
    applicationCompatibility: observedSignal(1),
    buyerArchetype: observedSignal(1),
    commercialCompatibility: observedSignal(1),
    operationalCompatibility: observedSignal(1),
    missingRequiredCapability: observedSignal(0),
    excludedBuyerType: observedSignal(0),
    unsupportedMarket: observedSignal(0),
    explicitProductMismatch: observedSignal(0),
  }
  const input = {
    tenantId: TENANT,
    companyId: COMPANY_ID,
    productId: PRODUCT_ID,
    productQualificationProfileVersion: PROFILE_VERSION,
    productQualificationProfileFingerprint: PROFILE_FINGERPRINT,
    evaluatedAt: overrides.evaluatedAt ?? AS_OF,
    evidence: overrides.evidence ?? [evaluatorEvidence({ id: 'ev-1', critical: true })],
    signals: {
      buyerProductFit: fit,
      purchaseTiming: {
        shipmentRecency: observedSignal(1),
        frequencyTrend: observedSignal(1),
        replenishmentCadence: observedSignal(1),
        sourcingTrigger: observedSignal(1),
        supplierChangePotential: observedSignal(1),
      },
      companyIdentity: {
        providerIdentifiers: observedSignal(1),
        nameAgreement: observedSignal(1),
        domainAgreement: observedSignal(1),
        phoneAgreement: observedSignal(1),
        addressAgreement: observedSignal(1),
        geographyAgreement: observedSignal(1),
        operatingStatus: observedSignal(1),
        websiteOwnership: observedSignal(1),
        businessCategory: observedSignal(1),
        businessClosed: observedSignal(0),
        conflicts: [],
      },
      contactConfidence: {
        present: true,
        purchasingInfluence: observedSignal(1),
        seniority: observedSignal(1),
        employmentDomainMatch: observedSignal(1),
        verifiedReachableChannels: observedSignal(1),
        freshness: observedSignal(1),
        corroboration: observedSignal(1),
      },
      compliance: {
        suppressed: observedSignal(0),
        hardBounce: observedSignal(0),
        complaint: observedSignal(0),
        prohibitedOutreach: observedSignal(0),
      },
      ...overrides.signals,
    },
  }
  return input
}

function productProfile(evidenceKey = 'ev-1'): ProductQualificationProfile {
  const strings = (value: string[]) => observedProfileFact(value, [evidenceKey])
  const na = <T>(reason: string) => notApplicableProfileFact<T>(reason)
  return createProductQualificationProfile({
    tenantId: TENANT,
    productId: PRODUCT_ID,
    profileVersion: PROFILE_VERSION,
    identity: {
      canonicalName: observedProfileFact('industrial bearing', [evidenceKey]),
      aliases: strings([]), productFamilies: strings([]), hsCodes: strings(['848210']),
      applications: strings(['industrial motion']), industries: strings(['industrial equipment']),
    },
    capabilities: {
      certifications: strings(['iso 9001']), materials: na('Material is not separately scored.'),
      specifications: na('Specifications are not separately scored.'), oem: na('OEM is not applicable.'),
      odm: na('ODM is not applicable.'), privateLabel: na('Private label is not applicable.'),
      customization: na('Customization is not applicable.'),
    },
    commercial: {
      minimumOrderQuantity: observedProfileFact(100, [evidenceKey]),
      viableOrderSize: na('Viable range is not separately scored.'),
      annualCapacity: observedProfileFact(100_000, [evidenceKey]),
      leadTimeDays: na('Lead time is not separately scored.'),
    },
    markets: {
      targetCountries: strings(['US']), excludedCountries: strings([]),
      targetRegions: na('Country targeting is explicit.'),
    },
    buyerTargeting: {
      preferredArchetypes: strings(['distributor']), acceptableArchetypes: strings([]),
      excludedArchetypes: strings(['consumer']),
    },
    disqualifiers: {
      mandatoryCertifications: strings(['iso 9001']), unsupportedMarkets: strings([]),
      incompatibleBuyerTypes: strings(['consumer']), other: na('No other disqualifier applies.'),
    },
    evidenceRefs: [evidenceKey],
    unstructuredEvidenceRefs: [],
  })
}

const PROFILE_FINGERPRINT = productProfile().profileFingerprint

function profileArtifactPayload(profile = productProfile()) {
  return {
    adapterId: 'xiwei.product-profile-store/1',
    tenantId: TENANT,
    productId: PRODUCT_ID,
    profileVersionId: '55555555-5555-4555-8555-555555555555',
    profileVersion: PROFILE_VERSION,
    profileFingerprint: profile.profileFingerprint,
    semanticFingerprint: 'd'.repeat(64),
    effectiveAt: '2026-08-01T00:00:00.000Z',
    profile,
    evidence: [],
    evidenceRefs: [],
    sourceBundles: [],
  }
}

function companyIdentityArtifact(
  dimension: ReturnType<typeof evaluateCompanyIdentityV21>,
  conflicts: ReturnType<typeof assembleCanonicalQualificationV21Input>['input']['signals']['companyIdentity']['conflicts'],
  evidenceId: string,
  asOf: string,
) {
  const identityEvidenceIds = [...new Set([
    evidenceId,
    ...dimension.components.flatMap(({ evidenceRefs, ignoredEvidence }) => [
      ...evidenceRefs,
      ...ignoredEvidence.map(({ id }) => id),
    ]),
    ...conflicts.flatMap(({ evidenceIds }) => evidenceIds),
  ])].sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
  const content = {
    candidateId: 'candidate-1',
    candidateFingerprint: 'e'.repeat(64),
    discoveryRunId: 'discovery-run-1',
    resolvedCompanyId: COMPANY_ID,
    evaluatedAt: Date.parse('2026-08-12T00:00:00.000Z') > Date.parse(asOf) ? asOf : '2026-08-12T00:00:00.000Z',
    scoringModelVersion: 'qualification-v2.1/2.1.0',
    scoringModelFingerprint: QUALIFICATION_V21_MODEL_FINGERPRINT,
    evaluation: {
      identityStrength: dimension.score,
      evidenceCoverage: dimension.coverage,
      evidenceConfidence: dimension.confidence,
      components: dimension.components,
      conflicts,
      evidenceGaps: dimension.components
        .filter(({ state }) => state === 'UNKNOWN' || state === 'CONTRADICTED' || state === 'STALE')
        .map((component) => ({
          criterion: component.key,
          state: component.state as 'UNKNOWN' | 'CONTRADICTED' | 'STALE',
          impact: 'HIGH' as const,
          reason: 'Identity evidence is missing, stale, or contradictory.',
          evidenceRefs: [...new Set([...component.evidenceRefs, ...component.ignoredEvidence.map(({ id }) => id)])],
        })),
      supportingEvidenceIds: dimension.evidenceRefs,
      ignoredEvidenceIds: dimension.ignoredEvidence.map(({ id }) => id),
      unmappedFacts: [],
      warnings: [],
    },
    verificationState: 'VERIFIED',
    evidenceIds: identityEvidenceIds,
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    artifactId: `verified-company-identity:${fingerprint.slice(0, 16)}`,
    artifactType: 'verified_company_identity',
    schemaVersion: 'verified-company-identity/v1',
    version: '1.0.0',
    fingerprint,
    contentFingerprint: fingerprint,
    tenantId: TENANT,
    entityId: COMPANY_ID,
    ...content,
  }
}

function buyerSource(evidenceKey: string): CanonicalBuyerSource {
  const value = <T>(raw: T): ProvenancedValue<T> => ({ value: raw, evidenceKeys: [evidenceKey] })
  return {
    tenantId: TENANT,
    buyerId: 'buyer-1',
    company: {
      id: COMPANY_ID,
      name: value('Acme Bearings'), domain: value('acme.example'), phone: value('+1 555 0100'),
      address: value('1 Main St'), geography: value('US'), category: value('distributor'),
      buyerType: value('distributor'), operatingStatus: value('operating'), websiteOwned: value(true),
      providerIdentifiers: value(['outscraper:1', 'importyeti:1']), conflicts: [],
    },
    trade: {
      matchedProductNames: value(['industrial bearing']), matchedHsCodes: value(['848210']),
      applications: value(['industrial motion']), requiredCertifications: value(['iso 9001']),
      requiredMinimumOrderQuantity: value(500), requiredAnnualVolume: value(10_000),
      destinationGeography: value('US'), latestImportAt: value('2026-07-20T00:00:00.000Z'),
      currentShipmentCount: value(24), previousShipmentCount: value(16),
      replenishmentCadenceDays: value(30), sourcingTrigger: value(true),
      supplierAdditions: value(1), supplierRemovals: value(1),
    },
    contact: {
      id: 'contact-1', title: value('Procurement Director'), employmentDomainMatch: value(true),
      email: value('pat@acme.example'), emailVerification: value('verified'),
      verifiedAt: value('2026-08-01T00:00:00.000Z'), sourceCount: value(2),
    },
    suppression: [],
  }
}

function providerIdFor(sourceType: string | undefined): string {
  switch (sourceType) {
    case 'public_business': return 'outscraper'
    case 'contact_provider': return 'apollo'
    case 'email_verifier': return 'zerobounce'
    case 'tenant_document': return 'knowledge'
    case 'human': return 'human'
    case 'interaction_event': return 'interaction'
    case 'public_web': return 'web'
    default: return 'importyeti'
  }
}

function sourceEvidence(spec: EvidenceSpec): CanonicalSourceEvidence {
  return {
    key: spec.id,
    tenantId: TENANT,
    canonicalId: spec.id,
    providerId: providerIdFor(spec.sourceType),
    sourceId: `source-${spec.id}`,
    claim: spec.claim ?? `Fixture claim for ${spec.id}.`,
    capturedAt: spec.capturedAt ?? '2026-08-10T00:00:00.000Z',
    ...(spec.observedAt ? { observedAt: spec.observedAt } : {}),
    ...(spec.expiresAt ? { expiresAt: spec.expiresAt } : {}),
    confidence: 0.9,
    critical: spec.critical ?? false,
  }
}

function scoreInput(overrides: {
  evidenceSpecs?: EvidenceSpec[]
  signals?: Record<string, unknown>
  context?: Record<string, unknown>
  data?: Record<string, unknown>
  evaluatedAt?: string
  mutateBuyer?: (buyer: CanonicalBuyerSource) => void
} = {}) {
  const specs = overrides.evidenceSpecs ?? [{ id: 'ev-1', critical: true }]
  const asOf = overrides.evaluatedAt ?? AS_OF
  const primaryEvidenceId = [...specs.map(({ id }) => id)].sort((left, right) => left < right ? -1 : left > right ? 1 : 0)[0] ?? 'ev-1'
  const profile = productProfile(primaryEvidenceId)
  const buyer = buyerSource(primaryEvidenceId)
  overrides.mutateBuyer?.(buyer)
  const sourceEvidenceRecords = specs.map(sourceEvidence)
  const assembly = assembleCanonicalQualificationV21Input({ tenantId: TENANT, evaluatedAt: asOf, profile, buyer, evidence: sourceEvidenceRecords })
  const derivedIdentity = evaluateCompanyIdentityV21({
    tenantId: TENANT,
    evaluatedAt: asOf,
    evidence: assembly.input.evidence,
    signals: assembly.input.signals.companyIdentity,
  })
  const profilePayload = profileArtifactPayload(profile)
  const identityArtifact = companyIdentityArtifact(
    derivedIdentity,
    assembly.input.signals.companyIdentity.conflicts,
    primaryEvidenceId,
    asOf,
  )
  if (Date.parse(profilePayload.effectiveAt) > Date.parse(asOf)) profilePayload.effectiveAt = asOf
  if (Date.parse(identityArtifact.evaluatedAt) > Date.parse(asOf)) {
    identityArtifact.evaluatedAt = asOf
    const identityBody = { ...identityArtifact }
    for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) delete identityBody[field]
    const identityFingerprint = computeAgentCanonicalFingerprint(identityBody)
    identityArtifact.artifactId = `verified-company-identity:${identityFingerprint.slice(0, 16)}`
    identityArtifact.fingerprint = identityFingerprint
    identityArtifact.contentFingerprint = identityFingerprint
  }
  return {
    context: {
      tenantId: TENANT,
      actorId: ACTOR,
      agentId: 'zhiyin',
      agentRunId: RUN,
      skillRunId: SCORE_RUN,
      productProfileVersion: PROFILE_VERSION,
      productProfileFingerprint: profile.profileFingerprint,
      idempotencyKey: 'zhiyin-score-fixture',
      asOf,
      ...overrides.context,
    },
    data: {
      profileRef: {
        artifactId: 'xiwei-profile-ref:fixture',
        artifactType: 'product_qualification_profile_ref',
        schemaVersion: 'product-qualification-profile-v2-2/1',
        version: PROFILE_VERSION,
        fingerprint: profile.profileFingerprint,
        contentFingerprint: computeAgentCanonicalFingerprint(profilePayload),
        tenantId: TENANT,
        entityId: PRODUCT_ID,
        effectiveAt: profilePayload.effectiveAt,
      },
      profileArtifact: profilePayload,
      companyIdentityRef: {
        artifactId: identityArtifact.artifactId,
        artifactType: identityArtifact.artifactType,
        schemaVersion: identityArtifact.schemaVersion,
        version: identityArtifact.version,
        fingerprint: identityArtifact.fingerprint,
        contentFingerprint: identityArtifact.contentFingerprint,
        tenantId: identityArtifact.tenantId,
        entityId: identityArtifact.entityId,
        evaluatedAt: identityArtifact.evaluatedAt,
      },
      companyIdentityArtifact: identityArtifact,
      qualificationInput: {
        ...assembly.input,
        ...(overrides.signals ? { signals: { ...assembly.input.signals, ...overrides.signals } } : {}),
      },
      buyer,
      sourceEvidence: sourceEvidenceRecords,
      ...overrides.data,
    },
    evidenceRefs: specs.map(envelopeRef),
  }
}

const PROJECTION_KEYS = [
  'scoringModelVersion',
  'scoringModelFingerprint',
  'productQualificationProfileVersion',
  'productQualificationProfileFingerprint',
  'evaluatedAt',
  'inputFingerprint',
  'dimensions',
  'overall',
  'hardFailureFacts',
  'conflicts',
  'evidenceGaps',
  'supportingEvidenceRefs',
  'ignoredEvidence',
] as const

function pickProjection(source: Record<string, unknown>) {
  return Object.fromEntries(PROJECTION_KEYS.map((key) => [key, source[key]]))
}

function expectedProjection(rawInput: ReturnType<typeof scoreInput>) {
  const canonical = canonicalizeQualificationV21Input(rawInput.data.qualificationInput as never)
  const result = evaluateQualificationV21(canonical)
  return { canonical, result, projection: pickProjection(result as unknown as Record<string, unknown>) }
}

function artifactFrom(execution: ReturnType<typeof executeZhiyinScoreBuyerOpportunity>) {
  expect(execution.artifacts).toHaveLength(1)
  return execution.artifacts[0]!.canonicalJson as Record<string, unknown>
}

function qualifyInputFor(artifact: Record<string, unknown>, specs: EvidenceSpec[] = [{ id: 'ev-1', critical: true }], context: Record<string, unknown> = {}) {
  return {
    context: {
      tenantId: TENANT,
      actorId: ACTOR,
      agentId: 'zhiyin',
      agentRunId: RUN,
      skillRunId: QUALIFY_RUN,
      productProfileVersion: PROFILE_VERSION,
      productProfileFingerprint: PROFILE_FINGERPRINT,
      idempotencyKey: 'zhiyin-qualify-fixture',
      asOf: AS_OF,
      ...context,
    },
    data: { scoreArtifact: artifact },
    evidenceRefs: specs.map(envelopeRef),
  }
}

/** Re-sign a tampered artifact so only internal consistency can catch the drift. */
function resign(artifact: Record<string, unknown>, prefix: string) {
  const content = { ...artifact }
  for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) {
    delete content[field]
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    ...artifact,
    artifactId: `${prefix}:${fingerprint}`,
    fingerprint,
    contentFingerprint: fingerprint,
  }
}

beforeEach(() => {
  evaluatorMock.mockClear()
})

describe('zhiyin score-buyer-opportunity core', () => {
  it('scores a fully observed opportunity exactly once through the V2.1 evaluator', () => {
    const input = scoreInput()
    const execution = executeZhiyinScoreBuyerOpportunity(input)
    expect(evaluatorMock).toHaveBeenCalledTimes(1)
    const { result, projection } = expectedProjection(input)

    expect(execution.tenantId).toBe(TENANT)
    expect(execution.domainMutations).toEqual([])
    expect(execution.result.status).toBe(result.decision === 'NEEDS_ENRICHMENT' ? 'needs_review' : 'completed')
    expect(result.decision).toBe('PRIORITY')
    expect(execution.result.status).toBe('completed')
    expect(execution.result.nextHandoffs).toEqual(['zhiyin/qualify-buyer'])

    const artifact = artifactFrom(execution)
    expect(zhiyinBuyerOpportunityScoreArtifactSchema.parse(artifact)).toBeTruthy()
    expect(pickProjection(artifact)).toEqual(projection)
    expect(artifact.artifactId).toBe(`zhiyin-score:${artifact.fingerprint}`)
    expect(artifact.version).toBe('qualification-v2.1/2.1.0')
    expect(artifact.entityId).toBe(COMPANY_ID)
    expect(artifact).not.toHaveProperty('decision')
    expect(artifact).not.toHaveProperty('decisionConfidence')
    expect(artifact).not.toHaveProperty('hardGates')
    expect(artifact).not.toHaveProperty('reasons')
    expect(artifact).not.toHaveProperty('warnings')
    expect(artifact.evaluatorDecisionBinding).toMatchObject({
      status: 'completed',
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    expect(artifact.canonicalInput).toEqual(canonicalizeQualificationV21Input(input.data.qualificationInput as never))
    expect(execution.result.evidenceRefs.map(({ id }) => id)).toEqual(['ev-1'])
  })

  it('projects UNKNOWN facts as gaps, never as false or zero scores', () => {
    const input = scoreInput({
      mutateBuyer: (buyer) => {
        delete buyer.trade?.matchedProductNames
        delete buyer.trade?.matchedHsCodes
      },
    })
    const execution = executeZhiyinScoreBuyerOpportunity(input)
    const { result, projection } = expectedProjection(input)

    expect(result.decision).toBe('NEEDS_ENRICHMENT')
    expect(execution.result.status).toBe('needs_review')
    const artifact = artifactFrom(execution)
    expect(pickProjection(artifact)).toEqual(projection)
    const component = result.dimensions.buyerProductFit.components.find(({ key }) => key === 'product_identity')!
    expect(component.state).toBe('UNKNOWN')
    expect(component.score).toBeNull()
    expect(result.evidenceGaps.some((gap) => gap.criterion === 'product_identity' && gap.state === 'UNKNOWN')).toBe(true)
    // A buyerProductFit gap routes to no enrichment skill.
    expect(execution.result.nextHandoffs).toEqual([])
  })

  it('projects STALE evidence as expired, never as false', () => {
    const staleSpec: EvidenceSpec = { id: 'ev-1', expiresAt: '2026-01-01T00:00:00.000Z' }
    const freshSpec: EvidenceSpec = { id: 'ev-2' }
    const input = scoreInput({
      evidenceSpecs: [staleSpec, freshSpec],
    })
    const execution = executeZhiyinScoreBuyerOpportunity(input)
    const { result, projection } = expectedProjection(input)

    expect(pickProjection(artifactFrom(execution))).toEqual(projection)
    const component = result.dimensions.purchaseTiming.components.find(({ key }) => key === 'shipment_recency')!
    expect(component.state).toBe('STALE')
    expect(component.score).toBeNull()
    expect(result.ignoredEvidence.some((entry) => entry.id === 'ev-1' && entry.reason === 'EXPIRED')).toBe(true)
  })

  it('projects CONTRADICTED identity facts with their gap metadata', () => {
    const specs: EvidenceSpec[] = [{ id: 'ev-1', critical: true }, { id: 'ev-2' }]
    const input = scoreInput({
      evidenceSpecs: specs,
      mutateBuyer: (buyer) => {
        buyer.company.conflicts = [{
          field: 'domain',
          severity: 'high',
          resolution: 'needs_enrichment',
          evidenceKeys: ['ev-1', 'ev-2'],
          explanation: 'Domains conflict across sources.',
        }]
      },
    })
    const execution = executeZhiyinScoreBuyerOpportunity(input)
    const { result, projection } = expectedProjection(input)

    expect(pickProjection(artifactFrom(execution))).toEqual(projection)
    expect(result.dimensions.companyIdentity.components.find(({ key }) => key === 'domain_agreement')!.state).toBe('CONTRADICTED')
    expect(result.evidenceGaps.some((gap) => gap.criterion === 'domain_agreement' && gap.state === 'CONTRADICTED')).toBe(true)
    expect(execution.result.nextHandoffs).toEqual(['lieying/verify-company-identity'])
  })

  it('completes with a REJECTED evaluator decision for suppression and hard mismatch facts', () => {
    for (const [mutateBuyer, fact] of [
      [(buyer: CanonicalBuyerSource) => buyer.suppression.push({ kind: 'manual_suppression', channel: 'email', evidenceKey: 'ev-1' }), 'suppressed'],
      [(buyer: CanonicalBuyerSource) => {
        buyer.trade!.matchedProductNames = { value: ['unrelated product'], evidenceKeys: ['ev-1'] }
        buyer.trade!.matchedHsCodes = { value: ['000000'], evidenceKeys: ['ev-1'] }
      }, 'explicit_product_mismatch'],
    ] as const) {
      const input = scoreInput({ mutateBuyer })
      const execution = executeZhiyinScoreBuyerOpportunity(input)
      const { result, projection } = expectedProjection(input)
      expect(result.decision).toBe('REJECTED')
      expect(result.hardFailureFacts).toContain(fact)
      expect(execution.result.status).toBe('completed')
      expect(execution.result.nextHandoffs).toEqual(['zhiyin/qualify-buyer'])
      expect(pickProjection(artifactFrom(execution))).toEqual(projection)
    }
  })

  it('stops without an artifact when no current usable evidence exists', () => {
    const execution = executeZhiyinScoreBuyerOpportunity(scoreInput({ evidenceSpecs: [] }))
    expect(evaluatorMock).not.toHaveBeenCalled()
    // An empty evaluator evidence set cannot close a verified Lieying identity
    // artifact, so the stricter upstream lineage contract fails closed.
    expect(execution.result.status).toBe('failed')
    expect(execution.result.data).toMatchObject({ reasonCode: 'ZHIYIN_SCORE_INPUT_INVALID' })
    expect(execution.artifacts).toEqual([])
    expect(execution.domainMutations).toEqual([])
    expect(execution.result.evidenceRefs).toEqual([])
    expect(execution.result.nextHandoffs).toEqual([])

    const staleOnly = executeZhiyinScoreBuyerOpportunity(scoreInput({
      evidenceSpecs: [{ id: 'ev-1', critical: true, expiresAt: '2026-01-01T00:00:00.000Z' }],
    }))
    expect(staleOnly.result.status).toBe('stopped')
    expect(staleOnly.result.data).toMatchObject({ reasonCode: 'no_usable_current_evidence' })
  })

  it('stops when all critical evidence is stale at the caller as-of', () => {
    const execution = executeZhiyinScoreBuyerOpportunity(scoreInput({
      evidenceSpecs: [
        { id: 'ev-1', critical: true, expiresAt: '2026-01-01T00:00:00.000Z' },
        { id: 'ev-2' },
      ],
      signals: Object.fromEntries(Object.entries(qualificationInput().signals).map(([pillar, group]) => [
        pillar,
        pillar === 'contactConfidence'
          ? { ...(group as Record<string, unknown>) }
          : Object.fromEntries(Object.entries(group as Record<string, unknown>).map(([key, value]) => [
            key,
            Array.isArray(value) ? value : { ...(value as Record<string, unknown>), evidenceIds: ['ev-2'] },
          ])),
      ])),
    }))
    expect(execution.result.status).toBe('stopped')
    expect(execution.result.data).toMatchObject({ reasonCode: 'critical_evidence_stale' })
    expect(execution.artifacts).toEqual([])
  })

  it('fails closed with zero outputs on upstream identity or closure drift', () => {
    const wrongProfile = scoreInput()
    ;(wrongProfile.data.profileRef as { fingerprint: string }).fingerprint = '0'.repeat(64)
    const execution = executeZhiyinScoreBuyerOpportunity(wrongProfile)
    expect(evaluatorMock).not.toHaveBeenCalled()
    expect(execution.result.status).toBe('failed')
    expect(execution.result.data).toMatchObject({ reasonCode: 'ZHIYIN_SCORE_INPUT_INVALID' })
    expect(execution.result.error?.code).toBe('ZHIYIN_SCORE_INPUT_INVALID')
    expect(execution.artifacts).toEqual([])
    expect(execution.result.evidenceRefs).toEqual([])
    expect(execution.result.nextHandoffs).toEqual([])

    const missingEvidence = scoreInput()
    missingEvidence.evidenceRefs = []
    expect(executeZhiyinScoreBuyerOpportunity(missingEvidence).result.status).toBe('failed')
  })

  it('fails closed when Xiwei or Lieying upstream evidence is newer than the caller as-of', () => {
    const futureProfile = scoreInput()
    ;(futureProfile.data.profileArtifact as Record<string, unknown>).effectiveAt = '2026-08-15T00:00:00.000Z'
    const profileExecution = executeZhiyinScoreBuyerOpportunity(futureProfile)
    expect(profileExecution.result.status).toBe('failed')
    expect(profileExecution.artifacts).toEqual([])

    const futureIdentity = scoreInput()
    ;(futureIdentity.data.companyIdentityArtifact as Record<string, unknown>).evaluatedAt = '2026-08-15T00:00:00.000Z'
    const identityExecution = executeZhiyinScoreBuyerOpportunity(futureIdentity)
    expect(identityExecution.result.status).toBe('failed')
    expect(identityExecution.artifacts).toEqual([])

    const boundary = scoreInput()
    ;(boundary.data.profileArtifact as Record<string, unknown>).effectiveAt = AS_OF
    ;(boundary.data.companyIdentityArtifact as Record<string, unknown>).evaluatedAt = AS_OF
    const profile = boundary.data.profileArtifact as Record<string, unknown>
    const profileRef = boundary.data.profileRef as Record<string, unknown>
    profileRef.effectiveAt = AS_OF
    profileRef.contentFingerprint = computeAgentCanonicalFingerprint(profile)
    const identity = boundary.data.companyIdentityArtifact as Record<string, unknown>
    const identityBody = { ...identity }
    for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) delete identityBody[field]
    const identityFingerprint = computeAgentCanonicalFingerprint(identityBody)
    identity.artifactId = `verified-company-identity:${identityFingerprint.slice(0, 16)}`
    identity.fingerprint = identityFingerprint
    identity.contentFingerprint = identityFingerprint
    const identityRef = boundary.data.companyIdentityRef as Record<string, unknown>
    Object.assign(identityRef, {
      artifactId: identity.artifactId,
      fingerprint: identityFingerprint,
      contentFingerprint: identityFingerprint,
      evaluatedAt: AS_OF,
    })
    expect(executeZhiyinScoreBuyerOpportunity(boundary).result.status).toBe('completed')
  })

  it('never reads the wall clock and stays byte-identical across runs', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-08-14T10:00:00.000Z'))
      const first = executeZhiyinScoreBuyerOpportunity(scoreInput())
      vi.setSystemTime(new Date('2031-01-01T00:00:00.000Z'))
      const second = executeZhiyinScoreBuyerOpportunity(scoreInput())
      expect(agentStableStringify(second)).toBe(agentStableStringify(first))
    } finally {
      vi.useRealTimers()
    }
  })

  it('orders evidence by stable UTF-16 code units', () => {
    const specs: EvidenceSpec[] = [{ id: 'ev-a' }, { id: 'ev-1', critical: true }, { id: 'ev-Z' }]
    const signals = Object.fromEntries(Object.entries(qualificationInput().signals).map(([pillar, group]) => [
      pillar,
      Object.fromEntries(Object.entries(group as Record<string, unknown>).map(([key, value]) => [
        key,
        Array.isArray(value) || typeof value !== 'object' ? value : { ...(value as Record<string, unknown>), evidenceIds: ['ev-a', 'ev-1', 'ev-Z'] },
      ])),
    ]))
    const execution = executeZhiyinScoreBuyerOpportunity(scoreInput({ evidenceSpecs: specs, signals }))
    expect(execution.result.status).toBe('completed')
    expect(artifactFrom(execution).evidenceIds).toEqual(['ev-1', 'ev-Z', 'ev-a'])
    expect(execution.result.evidenceRefs.map(({ id }) => id)).toEqual(['ev-1', 'ev-Z', 'ev-a'])
  })

  it('keeps non-ASCII evidence, facts, and references byte-identical after reorder', () => {
    const ids = ['ev-1', 'a', 'e', 'z']
    const mutateFor = (evidenceIds: string[]) => (buyer: CanonicalBuyerSource) => {
      buyer.company.conflicts = [{
        field: 'é',
        severity: 'medium',
        resolution: 'visible',
        evidenceKeys: evidenceIds.slice(1, 3),
        explanation: '非 ASCII 冲突事实。',
      }]
    }
    const firstExecution = executeZhiyinScoreBuyerOpportunity(scoreInput({
      evidenceSpecs: ids.map((id) => ({ id, critical: id === 'ev-1', claim: id === 'e' ? '非 ASCII 证据事实。' : undefined })),
      mutateBuyer: mutateFor(ids),
    }))
    const first = artifactFrom(firstExecution)
    const secondIds = [...ids].reverse()
    const second = artifactFrom(executeZhiyinScoreBuyerOpportunity(scoreInput({
      evidenceSpecs: secondIds.map((id) => ({ id, critical: id === 'ev-1', claim: id === 'e' ? '非 ASCII 证据事实。' : undefined })),
      mutateBuyer: mutateFor(ids),
    })))
    expect(second.fingerprint).toBe(first.fingerprint)
    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
  })

  it('changes the semantic fingerprint when any related input changes', () => {
    const base = artifactFrom(executeZhiyinScoreBuyerOpportunity(scoreInput()))
    const changed = artifactFrom(executeZhiyinScoreBuyerOpportunity(scoreInput({
      mutateBuyer: (buyer) => {
        buyer.trade!.latestImportAt = { value: '2025-10-01T00:00:00.000Z', evidenceKeys: ['ev-1'] }
      },
    })))
    expect(changed.fingerprint).not.toBe(base.fingerprint)
    expect(changed.artifactId).not.toBe(base.artifactId)
  })
})

describe('zhiyin qualify-buyer core', () => {
  function scoreArtifactFor(overrides: Parameters<typeof scoreInput>[0] = {}) {
    const execution = executeZhiyinScoreBuyerOpportunity(scoreInput(overrides))
    expect(execution.result.status).not.toBe('failed')
    return artifactFrom(execution)
  }

  it('replays the score snapshot byte-semantically and adopts the evaluator decision', () => {
    const artifact = scoreArtifactFor()
    evaluatorMock.mockClear()
    const execution = executeZhiyinQualifyBuyer(qualifyInputFor(artifact))

    expect(evaluatorMock).toHaveBeenCalledTimes(1)
    expect(execution.result.status).toBe('completed')
    expect(execution.domainMutations).toEqual([])
    expect(execution.result.nextHandoffs).toEqual(['zhiyin/form-value-hypothesis'])

    const qualification = artifactFrom(execution)
    expect(zhiyinBuyerQualificationArtifactSchema.parse(qualification)).toBeTruthy()
    expect(qualification.artifactId).toBe(`zhiyin-qualification:${qualification.fingerprint}`)
    expect(qualification.version).toBe('qualification-v2.1/2.1.0')
    expect(qualification.entityId).toBe(COMPANY_ID)
    expect(qualification.sourceScore).toMatchObject({
      artifactId: artifact.artifactId,
      artifactType: 'buyer_opportunity_score',
      schemaVersion: 'buyer-opportunity-score/v1',
      fingerprint: artifact.fingerprint,
      contentFingerprint: artifact.contentFingerprint,
    })
    const scoreBindingReceiptContent = {
      sourceScore: qualification.sourceScore,
      canonicalInput: artifact.canonicalInput,
      scoreProjection: artifact,
      evaluatorDecisionBinding: artifact.evaluatorDecisionBinding,
      upstream: artifact.upstream,
      evidenceIds: artifact.evidenceIds,
    }
    const scoreBindingReceiptFingerprint = computeAgentCanonicalFingerprint({
      sourceScore: scoreBindingReceiptContent.sourceScore,
      canonicalInput: scoreBindingReceiptContent.canonicalInput,
      scoreProjection: pickProjection(scoreBindingReceiptContent.scoreProjection),
      evaluatorDecisionBinding: scoreBindingReceiptContent.evaluatorDecisionBinding,
      upstream: scoreBindingReceiptContent.upstream,
      evidenceIds: scoreBindingReceiptContent.evidenceIds,
    })
    expect(qualification.scoreBindingReceipt.receiptId).toBe(`zhiyin-score-binding-receipt:${scoreBindingReceiptFingerprint}`)
    expect(qualification.scoreBindingReceipt.fingerprint).toBe(scoreBindingReceiptFingerprint)
    const replayed = evaluateQualificationV21(artifact.canonicalInput as never)
    expect(agentStableStringify(qualification.result)).toBe(agentStableStringify(replayed))
    expect((qualification.result as { decision: string }).decision).toBe('PRIORITY')
  })

  it('preserves omitted critical presence through a completed score/qualify lifecycle', () => {
    const omittedInput = structuredClone(scoreInput())
    delete (omittedInput.data.qualificationInput.evidence[0] as Record<string, unknown>).critical
    delete (omittedInput.evidenceRefs[0] as Record<string, unknown>).critical
    delete (omittedInput.data.sourceEvidence[0] as Record<string, unknown>).critical

    const scoreExecution = executeZhiyinScoreBuyerOpportunity(omittedInput)
    expect(scoreExecution.result.status).toBe('completed')
    const scoreArtifact = artifactFrom(scoreExecution)
    expect(Object.hasOwn(scoreArtifact.canonicalInput.evidence[0], 'critical')).toBe(false)
    const scoreRoundTrip = JSON.parse(JSON.stringify(scoreArtifact)) as {
      canonicalInput: { evidence: Array<Record<string, unknown>> }
    }
    expect(Object.hasOwn(scoreRoundTrip.canonicalInput.evidence[0], 'critical')).toBe(false)

    const qualifyInput = qualifyInputFor(scoreArtifact, [{ id: 'ev-1' }])
    delete (qualifyInput.evidenceRefs[0] as Record<string, unknown>).critical
    const qualifyExecution = executeZhiyinQualifyBuyer(qualifyInput)
    expect(qualifyExecution.result.status).toBe('completed')
    const qualification = artifactFrom(qualifyExecution)
    expect(Object.hasOwn(qualification.canonicalInput.evidence[0], 'critical')).toBe(false)
    const qualifyRoundTrip = JSON.parse(JSON.stringify(qualification)) as {
      canonicalInput: { evidence: Array<Record<string, unknown>> }
    }
    expect(Object.hasOwn(qualifyRoundTrip.canonicalInput.evidence[0], 'critical')).toBe(false)

    const explicitFalseInput = structuredClone(scoreInput())
    ;(explicitFalseInput.data.qualificationInput.evidence[0] as Record<string, unknown>).critical = false
    ;(explicitFalseInput.evidenceRefs[0] as Record<string, unknown>).critical = false
    ;(explicitFalseInput.data.sourceEvidence[0] as Record<string, unknown>).critical = false
    const explicitFalseArtifact = artifactFrom(executeZhiyinScoreBuyerOpportunity(explicitFalseInput))
    expect(Object.hasOwn(explicitFalseArtifact.canonicalInput.evidence[0], 'critical')).toBe(true)
    expect(explicitFalseArtifact.canonicalInput.evidence[0].critical).toBe(false)
    const explicitFalseQualify = executeZhiyinQualifyBuyer(qualifyInputFor(explicitFalseArtifact, [{ id: 'ev-1', critical: false }]))
    expect(explicitFalseQualify.result.status).toBe('completed')
    const explicitFalseQualification = artifactFrom(explicitFalseQualify)
    expect(Object.hasOwn(explicitFalseQualification.canonicalInput.evidence[0], 'critical')).toBe(true)
    expect(explicitFalseQualification.canonicalInput.evidence[0].critical).toBe(false)
  })

  it('adopts every evaluator decision without a second decision tree', () => {
    const scenarios: Array<[Parameters<typeof scoreInput>[0], string, string[]]> = [
      [{}, 'PRIORITY', ['zhiyin/form-value-hypothesis']],
      [{ mutateBuyer: (buyer) => buyer.suppression.push({ kind: 'manual_suppression', channel: 'email', evidenceKey: 'ev-1' }) }, 'REJECTED', []],
      [{ mutateBuyer: (buyer) => { delete buyer.company.name } }, 'NEEDS_ENRICHMENT', ['lieying/verify-company-identity']],
      [{ mutateBuyer: (buyer) => { delete buyer.contact?.employmentDomainMatch } }, 'NEEDS_ENRICHMENT', ['lieying/enrich-buyer-contacts']],
    ]
    for (const [overrides, decision, handoffs] of scenarios) {
      const artifact = scoreArtifactFor(overrides)
      const execution = executeZhiyinQualifyBuyer(qualifyInputFor(artifact, overrides.evidenceSpecs ?? [{ id: 'ev-1', critical: true }]))
      const qualification = artifactFrom(execution)
      const replayed = evaluateQualificationV21(artifact.canonicalInput as never)
      expect(replayed.decision).toBe(decision)
      expect((qualification.result as { decision: string }).decision).toBe(decision)
      expect(execution.result.status).toBe(decision === 'NEEDS_ENRICHMENT' ? 'needs_review' : 'completed')
      expect(execution.result.nextHandoffs).toEqual(handoffs)
    }
  })

  it('fails closed when a re-signed score projection drifts from the replay', () => {
    const artifact = scoreArtifactFor()
    const tampered = resign({
      ...artifact,
      overall: { ...(artifact.overall as Record<string, unknown>), qualificationStrength: 1 },
    }, 'zhiyin-score')
    const execution = executeZhiyinQualifyBuyer(qualifyInputFor(tampered))
    expect(execution.result.status).toBe('failed')
    expect(execution.result.data).toMatchObject({ reasonCode: 'ZHIYIN_SCORE_REPLAY_DRIFT' })
    expect(execution.artifacts).toEqual([])
    expect(execution.result.evidenceRefs).toEqual([])
    expect(execution.result.nextHandoffs).toEqual([])
  })

  it('fails closed when a re-signed evaluator decision binding drifts from the replay', () => {
    const artifact = scoreArtifactFor()
    const binding = artifact.evaluatorDecisionBinding as Record<string, unknown>
    const tampered = resign({
      ...artifact,
      evaluatorDecisionBinding: {
        ...binding,
        status: 'needs_review',
        fingerprint: '0'.repeat(64),
      },
    }, 'zhiyin-score')
    const execution = executeZhiyinQualifyBuyer(qualifyInputFor(tampered))
    expect(execution.result.status).toBe('failed')
    expect(execution.result.data).toMatchObject({ reasonCode: 'ZHIYIN_SCORE_DECISION_BINDING_DRIFT' })
    expect(execution.artifacts).toEqual([])
    expect(execution.result.evidenceRefs).toEqual([])
    expect(execution.result.nextHandoffs).toEqual([])
  })

  it('fails closed on every score, model, profile, as-of, fingerprint, identity, and evidence tamper', () => {
    const cases: Array<Record<string, unknown>> = []
    const base = scoreArtifactFor()

    const unsigned = { ...base, fingerprint: '0'.repeat(64) }
    cases.push(unsigned)

    const modelDrift = resign({ ...base, scoringModelFingerprint: '0'.repeat(64) }, 'zhiyin-score')
    cases.push(modelDrift)

    const profileDrift = resign({ ...base, productQualificationProfileFingerprint: '0'.repeat(64) }, 'zhiyin-score')
    cases.push(profileDrift)

    const inputDrift = resign({
      ...base,
      canonicalInput: {
        ...(base.canonicalInput as Record<string, unknown>),
        signals: {
          ...(base.canonicalInput as { signals: Record<string, unknown> }).signals,
          purchaseTiming: {
            ...(base.canonicalInput as { signals: { purchaseTiming: Record<string, unknown> } }).signals.purchaseTiming,
            shipmentRecency: { state: 'OBSERVED', value: 0.1, evidenceIds: ['ev-1'], explanation: 'Observed fixture fact.', impact: 'MEDIUM' },
          },
        },
      },
    }, 'zhiyin-score')
    cases.push(inputDrift)

    const identityDrift = {
      ...base,
      upstream: {
        ...(base.upstream as Record<string, unknown>),
        companyIdentityRef: { ...(base.upstream as { companyIdentityRef: Record<string, unknown> }).companyIdentityRef, entityId: 'company-2' },
      },
    }
    cases.push(identityDrift)

    for (const scoreArtifact of cases) {
      const execution = executeZhiyinQualifyBuyer(qualifyInputFor(scoreArtifact))
      expect(execution.result.status, JSON.stringify(scoreArtifact.artifactId)).toBe('failed')
      expect(execution.artifacts).toEqual([])
      expect(execution.domainMutations).toEqual([])
      expect(execution.result.nextHandoffs).toEqual([])
    }

    const evidenceDrift = qualifyInputFor(base)
    evidenceDrift.evidenceRefs = [{ ...evidenceDrift.evidenceRefs[0]!, claim: 'Tampered claim.' }]
    expect(executeZhiyinQualifyBuyer(evidenceDrift).result.status).toBe('failed')
  })

  it('stops without outputs when an internally valid score does not apply to the requested context', () => {
    // A genuinely internally valid score produced under an earlier as-of.
    const earlierScore = scoreArtifactFor({
      evaluatedAt: '2026-08-01T00:00:00.000Z',
      evidenceSpecs: [{ id: 'ev-1', critical: true, capturedAt: '2026-07-30T00:00:00.000Z' }],
    })
    const asOfExecution = executeZhiyinQualifyBuyer(qualifyInputFor(earlierScore, [{ id: 'ev-1', critical: true, capturedAt: '2026-07-30T00:00:00.000Z' }]))
    expect(asOfExecution.result.status, JSON.stringify(asOfExecution.result.error)).toBe('stopped')
    expect(asOfExecution.result.data).toMatchObject({ reasonCode: 'score_as_of_not_applicable' })
    expect(asOfExecution.artifacts).toEqual([])
    expect(asOfExecution.result.evidenceRefs).toEqual([])

    const profileExecution = executeZhiyinQualifyBuyer(qualifyInputFor(scoreArtifactFor(), [{ id: 'ev-1', critical: true }], {
      productProfileVersion: 'profile/2099-01-01',
    }))
    expect(profileExecution.result.status).toBe('stopped')
    expect(profileExecution.result.data).toMatchObject({ reasonCode: 'score_profile_not_applicable' })

    const fingerprintExecution = executeZhiyinQualifyBuyer(qualifyInputFor(scoreArtifactFor(), [{ id: 'ev-1', critical: true }], {
      productProfileFingerprint: 'f'.repeat(64),
    }))
    expect(fingerprintExecution.result.status).toBe('stopped')
    expect(fingerprintExecution.result.data).toMatchObject({ reasonCode: 'score_profile_not_applicable' })
  })
})
