import { describe, expect, it } from 'vitest'

import {
  computeAgentCanonicalFingerprint,
  toAgentSkillResultManifest,
} from '../agent-runtime.js'
import { qualificationV21InputSchema } from '../qualification-v2-1.js'
import {
  BUYER_OPPORTUNITY_SCORE_SCHEMA_VERSION,
  BUYER_QUALIFICATION_SCHEMA_VERSION,
  computeZhiyinEvaluatorDecisionBinding,
  ZHIYIN_QUALIFY_BUYER_SKILL_ID,
  ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID,
  fromZhiyinQualifyBuyerInputManifest,
  fromZhiyinQualifyBuyerResultManifest,
  fromZhiyinScoreBuyerOpportunityInputManifest,
  fromZhiyinScoreBuyerOpportunityResultManifest,
  toZhiyinQualifyBuyerInputManifest,
  toZhiyinQualifyBuyerResultManifest,
  toZhiyinScoreBuyerOpportunityInputManifest,
  toZhiyinScoreBuyerOpportunityResultManifest,
  zhiyinBuyerOpportunityScoreArtifactSchema,
  zhiyinBuyerQualificationArtifactSchema,
  zhiyinQualifyBuyerInputSchema,
  zhiyinQualifyBuyerResultSchema,
  zhiyinScoreBuyerOpportunityInputSchema,
  zhiyinScoreBuyerOpportunityResultSchema,
} from '../zhiyin-runtime.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT = '99999999-9999-4999-8999-999999999999'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const RUN = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN = '44444444-4444-4444-8444-444444444444'
const AS_OF = '2026-08-14T00:00:00.000Z'
const PROFILE_VERSION = 'profile/2026-08-01'
const PROFILE_FINGERPRINT = 'a'.repeat(64)
const MODEL_FINGERPRINT = 'b'.repeat(64)
const PRODUCT_ID = 'product-1'
const COMPANY_ID = 'company-1'
const EVIDENCE_ID = 'ev-trade-1'

const envelopeEvidenceRef = {
  id: EVIDENCE_ID,
  tenantId: TENANT,
  referenceKind: 'canonical_external',
  sourceType: 'trade',
  sourceId: 'trade-source-1',
  claim: 'Observed import shipment for the buyer.',
  capturedAt: '2026-08-10T00:00:00.000Z',
  confidence: 0.9,
  critical: true,
} as const

const evaluatorEvidence = {
  id: EVIDENCE_ID,
  tenantId: TENANT,
  referenceKind: 'canonical',
  sourceType: 'trade',
  sourceId: 'trade-source-1',
  claim: 'Observed import shipment for the buyer.',
  capturedAt: '2026-08-10T00:00:00.000Z',
  confidence: 0.9,
  critical: true,
} as const

function signal(value: number, evidenceIds: string[] = [EVIDENCE_ID]) {
  return { state: 'OBSERVED', value, evidenceIds, explanation: 'Observed fixture fact.', impact: 'MEDIUM' }
}

function qualificationInput() {
  return {
    tenantId: TENANT,
    companyId: COMPANY_ID,
    productId: PRODUCT_ID,
    productQualificationProfileVersion: PROFILE_VERSION,
    productQualificationProfileFingerprint: PROFILE_FINGERPRINT,
    evaluatedAt: AS_OF,
    evidence: [{ ...evaluatorEvidence }],
    signals: {
      buyerProductFit: {
        productIdentity: signal(1),
        technicalCompatibility: signal(1),
        applicationCompatibility: signal(1),
        buyerArchetype: signal(1),
        commercialCompatibility: signal(1),
        operationalCompatibility: signal(1),
        missingRequiredCapability: signal(0),
        excludedBuyerType: signal(0),
        unsupportedMarket: signal(0),
        explicitProductMismatch: signal(0),
      },
      purchaseTiming: {
        shipmentRecency: signal(1),
        frequencyTrend: signal(1),
        replenishmentCadence: signal(1),
        sourcingTrigger: signal(1),
        supplierChangePotential: signal(1),
      },
      companyIdentity: {
        providerIdentifiers: signal(1),
        nameAgreement: signal(1),
        domainAgreement: signal(1),
        phoneAgreement: signal(1),
        addressAgreement: signal(1),
        geographyAgreement: signal(1),
        operatingStatus: signal(1),
        websiteOwnership: signal(1),
        businessCategory: signal(1),
        businessClosed: signal(0),
        conflicts: [],
      },
      contactConfidence: {
        present: true,
        purchasingInfluence: signal(1),
        seniority: signal(1),
        employmentDomainMatch: signal(1),
        verifiedReachableChannels: signal(1),
        freshness: signal(1),
        corroboration: signal(1),
      },
      compliance: {
        suppressed: signal(0),
        hardBounce: signal(0),
        complaint: signal(0),
        prohibitedOutreach: signal(0),
      },
    },
  }
}

function profileArtifactPayload() {
  return {
    adapterId: 'xiwei.product-profile-store/1',
    tenantId: TENANT,
    productId: PRODUCT_ID,
    profileVersionId: '55555555-5555-4555-8555-555555555555',
    profileVersion: PROFILE_VERSION,
    profileFingerprint: PROFILE_FINGERPRINT,
    semanticFingerprint: 'd'.repeat(64),
    effectiveAt: '2026-08-01T00:00:00.000Z',
    profile: { productId: PRODUCT_ID, profileVersion: PROFILE_VERSION },
    evidence: [],
    evidenceRefs: [],
    sourceBundles: [],
  }
}

function profileRefIdentity(payload = profileArtifactPayload()) {
  return {
    artifactId: 'xiwei-profile-ref:fixture',
    artifactType: 'product_qualification_profile_ref',
    schemaVersion: 'product-qualification-profile-v2-2/1',
    version: PROFILE_VERSION,
    fingerprint: PROFILE_FINGERPRINT,
    contentFingerprint: computeAgentCanonicalFingerprint(payload),
    tenantId: TENANT,
    entityId: PRODUCT_ID,
    effectiveAt: payload.effectiveAt,
  }
}

const IDENTITY_COMPONENT_KEYS = [
  'provider_identifiers',
  'name_agreement',
  'domain_agreement',
  'phone_agreement',
  'address_agreement',
  'geography_agreement',
  'operating_status',
  'website_ownership',
  'business_category',
] as const

function identityEvaluation() {
  return {
    identityStrength: 90,
    evidenceCoverage: 100,
    evidenceConfidence: 90,
    components: IDENTITY_COMPONENT_KEYS.map((key) => ({
      key,
      state: 'OBSERVED',
      score: 10,
      maxScore: 10,
      coverage: 100,
      confidence: 90,
      evidenceRefs: [EVIDENCE_ID],
      ignoredEvidence: [],
      explanation: 'Observed identity fixture.',
    })),
    conflicts: [],
    evidenceGaps: [],
    supportingEvidenceIds: [EVIDENCE_ID],
    ignoredEvidenceIds: [],
    unmappedFacts: [],
    warnings: [],
  }
}

function companyIdentityArtifact() {
  const content = {
    candidateId: 'candidate-1',
    candidateFingerprint: 'e'.repeat(64),
    discoveryRunId: 'discovery-run-1',
    resolvedCompanyId: COMPANY_ID,
    evaluatedAt: '2026-08-12T00:00:00.000Z',
    scoringModelVersion: 'qualification-v2.1/2.1.0',
    scoringModelFingerprint: MODEL_FINGERPRINT,
    evaluation: identityEvaluation(),
    verificationState: 'VERIFIED',
    evidenceIds: [EVIDENCE_ID],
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

function companyIdentityRef(artifact = companyIdentityArtifact()) {
  return {
    artifactId: artifact.artifactId,
    artifactType: artifact.artifactType,
    schemaVersion: artifact.schemaVersion,
    version: artifact.version,
    fingerprint: artifact.fingerprint,
    contentFingerprint: artifact.contentFingerprint,
    tenantId: artifact.tenantId,
    entityId: artifact.entityId,
    evaluatedAt: artifact.evaluatedAt,
  }
}

function runContext(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: TENANT,
    actorId: ACTOR,
    agentId: 'zhiyin',
    agentRunId: RUN,
    skillRunId: SKILL_RUN,
    productProfileVersion: PROFILE_VERSION,
    productProfileFingerprint: PROFILE_FINGERPRINT,
    idempotencyKey: 'zhiyin-score-fixture',
    asOf: AS_OF,
    ...overrides,
  }
}

function scoreInput(overrides: { context?: Record<string, unknown>; data?: Record<string, unknown>; evidenceRefs?: unknown[] } = {}) {
  const profilePayload = profileArtifactPayload()
  const identityArtifact = companyIdentityArtifact()
  return {
    context: runContext(overrides.context),
    data: {
      profileRef: profileRefIdentity(profilePayload),
      profileArtifact: profilePayload,
      companyIdentityRef: companyIdentityRef(identityArtifact),
      companyIdentityArtifact: identityArtifact,
      qualificationInput: qualificationInput(),
      buyer: canonicalBuyerSource(),
      sourceEvidence: [canonicalSourceEvidence()],
      ...overrides.data,
    },
    evidenceRefs: overrides.evidenceRefs ?? [{ ...envelopeEvidenceRef }],
  }
}

function canonicalBuyerSource() {
  const fact = <T>(value: T) => ({ value, evidenceKeys: [EVIDENCE_ID] })
  return {
    tenantId: TENANT,
    buyerId: 'buyer-1',
    company: {
      id: COMPANY_ID,
      name: fact('Acme Bearings'),
      domain: fact('acme.example'),
      phone: fact('+1 555 0100'),
      address: fact('1 Main St'),
      geography: fact('US'),
      category: fact('distributor'),
      buyerType: fact('distributor'),
      operatingStatus: fact('operating'),
      websiteOwned: fact(true),
      providerIdentifiers: fact(['outscraper:1']),
      conflicts: [],
    },
    trade: {
      matchedProductNames: fact(['industrial bearing']),
      matchedHsCodes: fact(['848210']),
      applications: fact(['industrial motion']),
      requiredCertifications: fact(['iso 9001']),
      requiredMinimumOrderQuantity: fact(500),
      requiredAnnualVolume: fact(10_000),
      destinationGeography: fact('US'),
      latestImportAt: fact('2026-07-20T00:00:00.000Z'),
      currentShipmentCount: fact(24),
      previousShipmentCount: fact(16),
      replenishmentCadenceDays: fact(30),
      sourcingTrigger: fact(true),
      supplierAdditions: fact(1),
      supplierRemovals: fact(1),
    },
    contact: {
      id: 'contact-1',
      title: fact('Procurement Director'),
      employmentDomainMatch: fact(true),
      email: fact('pat@acme.example'),
      emailVerification: fact('verified'),
      verifiedAt: fact('2026-08-01T00:00:00.000Z'),
      sourceCount: fact(2),
    },
    suppression: [],
  }
}

function canonicalSourceEvidence() {
  return {
    key: EVIDENCE_ID,
    tenantId: TENANT,
    canonicalId: EVIDENCE_ID,
    providerId: 'importyeti',
    sourceId: evaluatorEvidence.sourceId,
    claim: evaluatorEvidence.claim,
    capturedAt: evaluatorEvidence.capturedAt,
    confidence: evaluatorEvidence.confidence,
    critical: evaluatorEvidence.critical,
  }
}

function component() {
  return {
    key: 'product_identity',
    state: 'OBSERVED',
    score: 12,
    maxScore: 12,
    coverage: 100,
    confidence: 90,
    evidenceRefs: [EVIDENCE_ID],
    ignoredEvidence: [],
    explanation: 'Observed fixture component.',
  }
}

function dimension() {
  return {
    score: 90,
    coverage: 100,
    confidence: 90,
    components: [component()],
    evidenceRefs: [EVIDENCE_ID],
    ignoredEvidence: [],
  }
}

function scoreProjection() {
  return {
    scoringModelVersion: 'qualification-v2.1/2.1.0',
    scoringModelFingerprint: MODEL_FINGERPRINT,
    productQualificationProfileVersion: PROFILE_VERSION,
    productQualificationProfileFingerprint: PROFILE_FINGERPRINT,
    evaluatedAt: AS_OF,
    inputFingerprint: computeAgentCanonicalFingerprint(qualificationInput()),
    dimensions: {
      buyerProductFit: dimension(),
      purchaseTiming: dimension(),
      companyIdentity: dimension(),
      contactConfidence: dimension(),
    },
    overall: { qualificationStrength: 90, evidenceCoverage: 100, evidenceConfidence: 90 },
    hardFailureFacts: [],
    conflicts: [],
    evidenceGaps: [],
    supportingEvidenceRefs: [EVIDENCE_ID],
    ignoredEvidence: [],
  }
}

function scoreArtifact(overrides: Record<string, unknown> = {}) {
  const evaluatorStatus = Array.isArray(overrides.evidenceGaps) && overrides.evidenceGaps.length > 0
    ? 'needs_review'
    : 'completed'
  const content = {
    ...scoreProjection(),
    evaluatorDecisionBinding: {
      schemaVersion: 'qualification-v2.1/decision-binding/v1',
      status: evaluatorStatus,
      evaluatorInputFingerprint: computeAgentCanonicalFingerprint(qualificationInput()),
      fingerprint: computeAgentCanonicalFingerprint({
        schemaVersion: 'qualification-v2.1/decision-binding/v1',
        evaluatorInputFingerprint: computeAgentCanonicalFingerprint(qualificationInput()),
        scoringModelVersion: 'qualification-v2.1/2.1.0',
        scoringModelFingerprint: MODEL_FINGERPRINT,
        decision: 'OUTREACH_READY',
        decisionConfidence: 'HIGH',
        hardGates: [],
      }),
    },
    canonicalInput: qualificationInput(),
    upstream: {
      profileRef: profileRefIdentity(),
      companyIdentityRef: companyIdentityRef(),
    },
    evidenceIds: [EVIDENCE_ID],
    ...overrides,
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    artifactId: `zhiyin-score:${fingerprint}`,
    artifactType: 'buyer_opportunity_score',
    schemaVersion: BUYER_OPPORTUNITY_SCORE_SCHEMA_VERSION,
    version: 'qualification-v2.1/2.1.0',
    fingerprint,
    contentFingerprint: fingerprint,
    tenantId: TENANT,
    entityId: COMPANY_ID,
    ...content,
  }
}

function scoreArtifactWithCriticalPresence(presence: 'omitted' | 'false') {
  const artifact = scoreArtifact()
  const canonicalInput = structuredClone(artifact.canonicalInput)
  if (presence === 'omitted') delete (canonicalInput.evidence[0] as Record<string, unknown>).critical
  else (canonicalInput.evidence[0] as Record<string, unknown>).critical = false
  const inputFingerprint = computeAgentCanonicalFingerprint(qualificationV21InputSchema.parse(canonicalInput))
  artifact.canonicalInput = canonicalInput
  artifact.inputFingerprint = inputFingerprint
  artifact.evaluatorDecisionBinding = computeZhiyinEvaluatorDecisionBinding({
    decision: 'OUTREACH_READY',
    decisionConfidence: 'HIGH',
    scoringModelVersion: 'qualification-v2.1/2.1.0',
    scoringModelFingerprint: MODEL_FINGERPRINT,
    inputFingerprint,
    hardGates: [],
  })
  const content = { ...artifact }
  for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) delete (content as Record<string, unknown>)[field]
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    ...artifact,
    artifactId: `zhiyin-score:${fingerprint}`,
    fingerprint,
    contentFingerprint: fingerprint,
  }
}

function evaluatorResult(decision = 'OUTREACH_READY') {
  return {
    decision,
    decisionConfidence: 'HIGH',
    ...scoreProjection(),
    hardGates: [],
    reasons: ['All outreach gates pass, but priority thresholds are not satisfied.'],
    warnings: [],
  }
}

function qualificationArtifact(overrides: { decision?: string; sourceScore?: Record<string, unknown>; scoreBindingReceipt?: Record<string, unknown> } = {}) {
  const result = evaluatorResult(overrides.decision ?? 'OUTREACH_READY')
  const qualificationProjection = scoreProjection()
  const qualificationBinding = computeZhiyinEvaluatorDecisionBinding(result)
  const score = scoreArtifact({ evaluatorDecisionBinding: qualificationBinding })
  const sourceScoreContent = {
    canonicalInput: score.canonicalInput,
    scoreProjection: qualificationProjection,
    evaluatorDecisionBinding: qualificationBinding,
    upstream: score.upstream,
    evidenceIds: [...score.evidenceIds],
  }
  const sourceScore = {
    artifactId: score.artifactId,
    artifactType: score.artifactType,
    schemaVersion: score.schemaVersion,
    version: score.version,
    fingerprint: score.fingerprint,
    contentFingerprint: score.contentFingerprint,
    tenantId: score.tenantId,
    entityId: score.entityId,
  }
  const scoreBindingReceiptContent = { sourceScore, ...sourceScoreContent }
  const scoreBindingReceiptFingerprint = computeAgentCanonicalFingerprint(scoreBindingReceiptContent)
  const content = {
    sourceScore: overrides.sourceScore ?? sourceScore,
    scoreBindingReceipt: overrides.scoreBindingReceipt ?? {
      receiptId: `zhiyin-score-binding-receipt:${scoreBindingReceiptFingerprint}`,
      schemaVersion: 'zhiyin-score-binding-receipt/v1',
      fingerprint: scoreBindingReceiptFingerprint,
      ...scoreBindingReceiptContent,
    },
    canonicalInput: score.canonicalInput,
    scoreProjection: qualificationProjection,
    evaluatorDecisionBinding: qualificationBinding,
    result,
    evidenceIds: [EVIDENCE_ID],
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    artifactId: `zhiyin-qualification:${fingerprint}`,
    artifactType: 'buyer_qualification',
    schemaVersion: BUYER_QUALIFICATION_SCHEMA_VERSION,
    version: 'qualification-v2.1/2.1.0',
    fingerprint,
    contentFingerprint: fingerprint,
    tenantId: TENANT,
    entityId: COMPANY_ID,
    ...content,
  }
}

function qualificationArtifactWithCriticalPresence(presence: 'omitted' | 'false') {
  const artifact = qualificationArtifact()
  const canonicalInput = structuredClone(artifact.canonicalInput)
  if (presence === 'omitted') delete (canonicalInput.evidence[0] as Record<string, unknown>).critical
  else (canonicalInput.evidence[0] as Record<string, unknown>).critical = false
  const inputFingerprint = computeAgentCanonicalFingerprint(qualificationV21InputSchema.parse(canonicalInput))
  artifact.canonicalInput = canonicalInput
  artifact.result = { ...artifact.result, inputFingerprint }
  artifact.scoreProjection = { ...artifact.scoreProjection, inputFingerprint }
  artifact.evaluatorDecisionBinding = computeZhiyinEvaluatorDecisionBinding(artifact.result)
  const receipt = {
    ...artifact.scoreBindingReceipt,
    canonicalInput,
    scoreProjection: artifact.scoreProjection,
    evaluatorDecisionBinding: artifact.evaluatorDecisionBinding,
  }
  const sourceFingerprint = computeAgentCanonicalFingerprint({
    ...receipt.scoreProjection,
    evaluatorDecisionBinding: receipt.evaluatorDecisionBinding,
    canonicalInput: receipt.canonicalInput,
    upstream: receipt.upstream,
    evidenceIds: receipt.evidenceIds,
  })
  const sourceScore = {
    ...artifact.sourceScore,
    artifactId: `zhiyin-score:${sourceFingerprint}`,
    fingerprint: sourceFingerprint,
    contentFingerprint: sourceFingerprint,
  }
  const receiptContent = { ...receipt, sourceScore }
  delete (receiptContent as Record<string, unknown>).receiptId
  delete (receiptContent as Record<string, unknown>).schemaVersion
  delete (receiptContent as Record<string, unknown>).fingerprint
  const receiptFingerprint = computeAgentCanonicalFingerprint(receiptContent)
  artifact.sourceScore = sourceScore
  artifact.scoreBindingReceipt = {
    ...receiptContent,
    receiptId: `zhiyin-score-binding-receipt:${receiptFingerprint}`,
    schemaVersion: 'zhiyin-score-binding-receipt/v1',
    fingerprint: receiptFingerprint,
  }
  const content = { ...artifact }
  for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) delete (content as Record<string, unknown>)[field]
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    ...artifact,
    artifactId: `zhiyin-qualification:${fingerprint}`,
    fingerprint,
    contentFingerprint: fingerprint,
  }
}

const telemetry = { durationMs: 0, toolCalls: 0, modelVersion: 'qualification-v2.1/2.1.0', promptVersion: 'none/1' }

function scoreResult(status: string, data: unknown, nextHandoffs: string[] = [], extra: Record<string, unknown> = {}) {
  return {
    status,
    skillId: ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID,
    data,
    evidenceRefs: status === 'completed' || status === 'needs_review' ? [{ ...envelopeEvidenceRef }] : [],
    telemetry,
    nextHandoffs,
    ...extra,
  }
}

function qualifyResult(status: string, data: unknown, nextHandoffs: string[] = [], extra: Record<string, unknown> = {}) {
  return {
    status,
    skillId: ZHIYIN_QUALIFY_BUYER_SKILL_ID,
    data,
    evidenceRefs: status === 'completed' || status === 'needs_review' ? [{ ...envelopeEvidenceRef }] : [],
    telemetry,
    nextHandoffs,
    ...extra,
  }
}

function qualifyInput(overrides: { context?: Record<string, unknown>; scoreArtifact?: Record<string, unknown>; evidenceRefs?: unknown[] } = {}) {
  return {
    context: runContext(overrides.context),
    data: { scoreArtifact: overrides.scoreArtifact ?? scoreArtifact() },
    evidenceRefs: overrides.evidenceRefs ?? [{ ...envelopeEvidenceRef }],
  }
}

type TestQualificationInput = Record<string, unknown> & { evidence: Array<Record<string, unknown>> }

function canonicalEvidenceOrder(input: TestQualificationInput) {
  return {
    ...input,
    evidence: [...input.evidence].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
  }
}

function scoreArtifactWithEvidenceOrder(mode: 'canonical' | 'reordered', fingerprintMode: 'authority' | 'raw') {
  const artifact = scoreArtifact()
  const canonicalInput = structuredClone(artifact.canonicalInput) as TestQualificationInput
  const second = { ...evaluatorEvidence, id: 'ev-trade-2', sourceId: 'trade-source-2' }
  canonicalInput.evidence = mode === 'reordered'
    ? [second, canonicalInput.evidence[0]]
    : [canonicalInput.evidence[0], second]
  const authorityFingerprint = computeAgentCanonicalFingerprint(canonicalEvidenceOrder(canonicalInput))
  const declaredFingerprint = fingerprintMode === 'authority'
    ? authorityFingerprint
    : computeAgentCanonicalFingerprint(canonicalInput)
  artifact.canonicalInput = canonicalInput
  artifact.evidenceIds = [EVIDENCE_ID, 'ev-trade-2']
  artifact.inputFingerprint = declaredFingerprint
  artifact.evaluatorDecisionBinding = computeZhiyinEvaluatorDecisionBinding({
    decision: 'OUTREACH_READY',
    decisionConfidence: 'HIGH',
    scoringModelVersion: 'qualification-v2.1/2.1.0',
    scoringModelFingerprint: MODEL_FINGERPRINT,
    inputFingerprint: declaredFingerprint,
    hardGates: [],
  })
  const content = { ...artifact }
  for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) delete content[field]
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    ...artifact,
    artifactId: `zhiyin-score:${fingerprint}`,
    fingerprint,
    contentFingerprint: fingerprint,
  }
}

function qualificationArtifactWithEvidenceOrder(mode: 'canonical' | 'reordered', fingerprintMode: 'authority' | 'raw') {
  const artifact = qualificationArtifact()
  const canonicalInput = structuredClone(artifact.canonicalInput) as TestQualificationInput
  const second = { ...evaluatorEvidence, id: 'ev-trade-2', sourceId: 'trade-source-2' }
  canonicalInput.evidence = mode === 'reordered'
    ? [second, canonicalInput.evidence[0]]
    : [canonicalInput.evidence[0], second]
  const authorityFingerprint = computeAgentCanonicalFingerprint(canonicalEvidenceOrder(canonicalInput))
  const declaredFingerprint = fingerprintMode === 'authority'
    ? authorityFingerprint
    : computeAgentCanonicalFingerprint(canonicalInput)
  artifact.canonicalInput = canonicalInput
  artifact.evidenceIds = [EVIDENCE_ID, 'ev-trade-2']
  artifact.result = { ...artifact.result, inputFingerprint: declaredFingerprint }
  artifact.scoreProjection = { ...artifact.scoreProjection, inputFingerprint: declaredFingerprint }
  artifact.evaluatorDecisionBinding = computeZhiyinEvaluatorDecisionBinding({
    ...artifact.result,
    inputFingerprint: declaredFingerprint,
  })
  const receipt = {
    ...artifact.scoreBindingReceipt,
    canonicalInput,
    scoreProjection: artifact.scoreProjection,
    evaluatorDecisionBinding: artifact.evaluatorDecisionBinding,
    evidenceIds: [EVIDENCE_ID, 'ev-trade-2'],
  }
  const sourceFingerprint = computeAgentCanonicalFingerprint({
    ...receipt.scoreProjection,
    evaluatorDecisionBinding: receipt.evaluatorDecisionBinding,
    canonicalInput: receipt.canonicalInput,
    upstream: receipt.upstream,
    evidenceIds: receipt.evidenceIds,
  })
  const sourceScore = {
    ...artifact.sourceScore,
    artifactId: `zhiyin-score:${sourceFingerprint}`,
    fingerprint: sourceFingerprint,
    contentFingerprint: sourceFingerprint,
  }
  const receiptContent = { ...receipt, sourceScore }
  delete (receiptContent as Record<string, unknown>).receiptId
  delete (receiptContent as Record<string, unknown>).schemaVersion
  delete (receiptContent as Record<string, unknown>).fingerprint
  const receiptFingerprint = computeAgentCanonicalFingerprint(receiptContent)
  artifact.sourceScore = sourceScore
  artifact.scoreBindingReceipt = {
    ...receiptContent,
    receiptId: `zhiyin-score-binding-receipt:${receiptFingerprint}`,
    schemaVersion: 'zhiyin-score-binding-receipt/v1',
    fingerprint: receiptFingerprint,
  }
  const content = { ...artifact }
  for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) delete content[field]
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    ...artifact,
    artifactId: `zhiyin-qualification:${fingerprint}`,
    fingerprint,
    contentFingerprint: fingerprint,
  }
}

describe('Zhiyin score/qualify strict runtime contracts', () => {
  it('exports the public contract boundary', () => {
    expect(ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID).toBe('zhiyin/score-buyer-opportunity')
    expect(ZHIYIN_QUALIFY_BUYER_SKILL_ID).toBe('zhiyin/qualify-buyer')
    expect(BUYER_OPPORTUNITY_SCORE_SCHEMA_VERSION).toBe('buyer-opportunity-score/v1')
    expect(BUYER_QUALIFICATION_SCHEMA_VERSION).toBe('buyer-qualification/v1')
    expect(zhiyinScoreBuyerOpportunityInputSchema).toBeDefined()
    expect(zhiyinScoreBuyerOpportunityResultSchema).toBeDefined()
    expect(zhiyinQualifyBuyerInputSchema).toBeDefined()
    expect(zhiyinQualifyBuyerResultSchema).toBeDefined()
  })

  it('accepts a fully bound score input', () => {
    const parsed = zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput())
    expect(parsed.context.agentId).toBe('zhiyin')
    expect(parsed.data.qualificationInput.companyId).toBe(COMPANY_ID)
  })

  it('normalizes equivalent as-of instants when binding context to the evaluator input', () => {
    const parsed = zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({
      context: { asOf: '2026-08-14T02:00:00.000+02:00' },
    }))
    expect(parsed.context.asOf).toBe('2026-08-14T02:00:00.000+02:00')
  })

  it('rejects unknown fields anywhere in the strict score input', () => {
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({
      data: { unexpected: true },
    }))).toThrow()
    const input = scoreInput()
    ;(input.data.qualificationInput as Record<string, unknown>).decision = 'PRIORITY'
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(input)).toThrow()
  })

  it('rejects scope, profile, company, and as-of mismatches', () => {
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({ context: { agentId: 'lieying' } }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({ context: { tenantId: OTHER_TENANT } }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({ context: { productProfileVersion: 'profile/other' } }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({ context: { productProfileFingerprint: 'f'.repeat(64) } }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({ context: { asOf: '2026-08-14T00:00:01.000Z' } }))).toThrow()

    const wrongProduct = scoreInput()
    wrongProduct.data.qualificationInput.productId = 'product-2'
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(wrongProduct)).toThrow()

    const wrongCompany = scoreInput()
    wrongCompany.data.qualificationInput.companyId = 'company-2'
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(wrongCompany)).toThrow()

    const wrongInputTenant = scoreInput()
    wrongInputTenant.data.qualificationInput.tenantId = OTHER_TENANT
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(wrongInputTenant)).toThrow()
  })

  it('rejects wrong Xiwei profile identity and content bindings', () => {
    const byRef = (mutate: (ref: Record<string, unknown>) => void) => {
      const input = scoreInput()
      mutate(input.data.profileRef as unknown as Record<string, unknown>)
      return input
    }
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.artifactType = 'product_evidence_bundle' }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.schemaVersion = 'product-qualification-profile/1' }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.version = 'profile/other' }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.fingerprint = 'f'.repeat(64) }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.entityId = 'product-2' }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.tenantId = OTHER_TENANT }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.contentFingerprint = '0'.repeat(64) }))).toThrow()

    const driftedPayload = scoreInput()
    driftedPayload.data.profileArtifact = { ...profileArtifactPayload(), profileVersion: 'profile/other' }
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(driftedPayload)).toThrow()
  })

  it('rejects upstream artifacts that are newer than the invocation as-of', () => {
    const futureProfile = scoreInput()
    ;(futureProfile.data.profileArtifact as Record<string, unknown>).effectiveAt = '2026-08-15T00:00:00.000Z'
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(futureProfile)).toThrow(/effectiveAt|as-of/i)

    const futureIdentity = scoreInput()
    ;(futureIdentity.data.companyIdentityArtifact as Record<string, unknown>).evaluatedAt = '2026-08-15T00:00:00.000Z'
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(futureIdentity)).toThrow(/evaluatedAt|as-of/i)

    const equalBoundary = scoreInput()
    ;(equalBoundary.data.profileArtifact as Record<string, unknown>).effectiveAt = AS_OF
    ;(equalBoundary.data.companyIdentityArtifact as Record<string, unknown>).evaluatedAt = AS_OF
    const profile = equalBoundary.data.profileArtifact as Record<string, unknown>
    const profileRef = equalBoundary.data.profileRef as Record<string, unknown>
    profileRef.effectiveAt = AS_OF
    profileRef.contentFingerprint = computeAgentCanonicalFingerprint(profile)
    const identity = equalBoundary.data.companyIdentityArtifact as Record<string, unknown>
    const identityBody = { ...identity }
    for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) delete identityBody[field]
    const identityFingerprint = computeAgentCanonicalFingerprint(identityBody)
    identity.artifactId = `verified-company-identity:${identityFingerprint.slice(0, 16)}`
    identity.fingerprint = identityFingerprint
    identity.contentFingerprint = identityFingerprint
    const identityRef = equalBoundary.data.companyIdentityRef as Record<string, unknown>
    Object.assign(identityRef, {
      artifactId: identity.artifactId,
      fingerprint: identityFingerprint,
      contentFingerprint: identityFingerprint,
      evaluatedAt: AS_OF,
    })
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(equalBoundary)).not.toThrow()
  })

  it('rejects wrong Lieying company identity and content bindings', () => {
    const byRef = (mutate: (ref: Record<string, unknown>) => void) => {
      const input = scoreInput()
      mutate(input.data.companyIdentityRef as unknown as Record<string, unknown>)
      return input
    }
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.artifactType = 'company_identity_review' }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.schemaVersion = 'company-identity-review/v1' }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.entityId = 'company-2' }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.tenantId = OTHER_TENANT }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(byRef((ref) => { ref.fingerprint = '0'.repeat(64) }))).toThrow()

    const driftedArtifact = scoreInput()
    driftedArtifact.data.companyIdentityArtifact = {
      ...(driftedArtifact.data.companyIdentityArtifact as Record<string, unknown>),
      resolvedCompanyId: 'company-2',
    }
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(driftedArtifact)).toThrow()
  })

  it('rejects a coordinated Lieying native fingerprint tamper and disjoint identity evidence', () => {
    const coordinated = scoreInput()
    const zeroFingerprint = '0'.repeat(64)
    ;(coordinated.data.companyIdentityArtifact as Record<string, unknown>).fingerprint = zeroFingerprint
    ;(coordinated.data.companyIdentityRef as Record<string, unknown>).fingerprint = zeroFingerprint
    // The content and contentFingerprint are deliberately untouched. A
    // ref/artifact pair must not be able to re-sign a native identity claim.
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(coordinated)).toThrow()

    const disjointEvidence = scoreInput()
    ;(disjointEvidence.data.companyIdentityArtifact as Record<string, unknown>).evidenceIds = ['ev-identity-only']
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(disjointEvidence)).toThrow()
  })

  it('rejects future captured or observed evidence but accepts the exact as-of boundary', () => {
    const futureCaptured = scoreInput()
    ;(futureCaptured.data.qualificationInput.evidence[0] as Record<string, unknown>).capturedAt = '2026-08-14T00:00:00.001Z'
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(futureCaptured)).toThrow()

    const futureObserved = scoreInput()
    ;(futureObserved.data.qualificationInput.evidence[0] as Record<string, unknown>).observedAt = '2026-08-14T00:00:00.001Z'
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(futureObserved)).toThrow()

    const exactBoundary = scoreInput()
    ;(exactBoundary.data.qualificationInput.evidence[0] as Record<string, unknown>).capturedAt = AS_OF
    ;(exactBoundary.data.qualificationInput.evidence[0] as Record<string, unknown>).observedAt = AS_OF
    ;(exactBoundary.evidenceRefs[0] as Record<string, unknown>).capturedAt = AS_OF
    ;(exactBoundary.evidenceRefs[0] as Record<string, unknown>).observedAt = AS_OF
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(exactBoundary)).not.toThrow()
  })

  it('rejects missing, extra, cross-tenant, and content-drifted evidence closure', () => {
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({ evidenceRefs: [] }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({
      evidenceRefs: [{ ...envelopeEvidenceRef }, { ...envelopeEvidenceRef, id: 'ev-extra' }],
    }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({
      evidenceRefs: [{ ...envelopeEvidenceRef, tenantId: OTHER_TENANT }],
    }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({
      evidenceRefs: [{ ...envelopeEvidenceRef, claim: 'A different claim.' }],
    }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({
      evidenceRefs: [{ ...envelopeEvidenceRef, referenceKind: 'legacy_scoped' }],
    }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput({
      evidenceRefs: [{ ...envelopeEvidenceRef, referenceKind: 'knowledge_evidence' }],
    }))).toThrow()
  })

  it('preserves raw critical presence at score input boundary', () => {
    const omittedBoth = scoreInput()
    delete (omittedBoth.data.qualificationInput.evidence[0] as Record<string, unknown>).critical
    delete (omittedBoth.evidenceRefs[0] as Record<string, unknown>).critical
    const parsed = zhiyinScoreBuyerOpportunityInputSchema.parse(omittedBoth)
    expect(Object.hasOwn(parsed.data.qualificationInput.evidence[0]!, 'critical')).toBe(false)
    const inputManifest = toZhiyinScoreBuyerOpportunityInputManifest(parsed)
    const inputRoundTrip = fromZhiyinScoreBuyerOpportunityInputManifest(inputManifest)
    expect(Object.hasOwn(inputRoundTrip.data.qualificationInput.evidence[0]!, 'critical')).toBe(false)

    const explicitFalseVsOmitted = scoreInput()
    ;(explicitFalseVsOmitted.data.qualificationInput.evidence[0] as Record<string, unknown>).critical = false
    delete (explicitFalseVsOmitted.evidenceRefs[0] as Record<string, unknown>).critical
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(explicitFalseVsOmitted)).toThrow(/evidence|critical/)

    const omittedVsExplicitFalse = scoreInput()
    delete (omittedVsExplicitFalse.data.qualificationInput.evidence[0] as Record<string, unknown>).critical
    ;(omittedVsExplicitFalse.evidenceRefs[0] as Record<string, unknown>).critical = false
    expect(() => zhiyinScoreBuyerOpportunityInputSchema.parse(omittedVsExplicitFalse)).toThrow(/evidence|critical/)
  })

  it('accepts a valid score artifact and recomputes its self-binding fingerprints', () => {
    const parsed = zhiyinBuyerOpportunityScoreArtifactSchema.parse(scoreArtifact())
    expect(parsed.artifactId).toBe(`zhiyin-score:${parsed.fingerprint}`)
    expect(parsed.entityId).toBe(COMPANY_ID)
  })

  it('uses the canonical V2.1 input fingerprint rather than a raw evidence-order hash', () => {
    const reorderedAuthority = scoreArtifactWithEvidenceOrder('reordered', 'authority')
    expect(() => zhiyinBuyerOpportunityScoreArtifactSchema.parse(reorderedAuthority)).not.toThrow()

    const coordinatedRaw = scoreArtifactWithEvidenceOrder('reordered', 'raw')
    expect(() => zhiyinBuyerOpportunityScoreArtifactSchema.parse(coordinatedRaw)).toThrow(/shared V2\.1 evaluator input/)

    const qualificationReorderedAuthority = qualificationArtifactWithEvidenceOrder('reordered', 'authority')
    expect(() => zhiyinBuyerQualificationArtifactSchema.parse(qualificationReorderedAuthority)).not.toThrow()

    const qualificationCoordinatedRaw = qualificationArtifactWithEvidenceOrder('reordered', 'raw')
    expect(() => zhiyinBuyerQualificationArtifactSchema.parse(qualificationCoordinatedRaw)).toThrow(/shared V2\.1 evaluator/)
  })

  it('requires an immutable evaluator decision binding on every score artifact', () => {
    // The score artifact intentionally omits raw decision fields. A separate
    // binding is required so the terminal result can still be checked against
    // the authoritative evaluator during replay.
    const artifact = scoreArtifact()
    delete (artifact as Record<string, unknown>).evaluatorDecisionBinding
    expect(() => zhiyinBuyerOpportunityScoreArtifactSchema.parse(artifact)).toThrow(/decision binding|evaluator/i)
  })

  it('forbids decision, hard-gate, and action fields on the score artifact', () => {
    for (const field of ['decision', 'decisionConfidence', 'hardGates', 'leadStage', 'action', 'eligibility', 'sendRecommendation', 'reasons']) {
      const artifact = scoreArtifact()
      ;(artifact as Record<string, unknown>)[field] = field === 'hardGates' ? [] : 'PRIORITY'
      expect(() => zhiyinBuyerOpportunityScoreArtifactSchema.parse(artifact), field).toThrow()
    }
  })

  it('fails closed on any score projection or identity tamper', () => {
    const tamperedProjection = scoreArtifact()
    tamperedProjection.overall = { ...tamperedProjection.overall, qualificationStrength: 10 }
    expect(() => zhiyinBuyerOpportunityScoreArtifactSchema.parse(tamperedProjection)).toThrow()

    const tamperedId = scoreArtifact()
    tamperedId.artifactId = `zhiyin-score:${'0'.repeat(64)}`
    expect(() => zhiyinBuyerOpportunityScoreArtifactSchema.parse(tamperedId)).toThrow()

    const tamperedEntity = scoreArtifact()
    tamperedEntity.entityId = 'company-2'
    expect(() => zhiyinBuyerOpportunityScoreArtifactSchema.parse(tamperedEntity)).toThrow()

    const tamperedFingerprint = scoreArtifact()
    tamperedFingerprint.contentFingerprint = '0'.repeat(64)
    expect(() => zhiyinBuyerOpportunityScoreArtifactSchema.parse(tamperedFingerprint)).toThrow()

    const unsorted = scoreArtifact({ evidenceIds: [EVIDENCE_ID, EVIDENCE_ID] })
    expect(() => zhiyinBuyerOpportunityScoreArtifactSchema.parse(unsorted)).toThrow()
  })

  it('enforces the score result four-state contract', () => {
    const artifact = scoreArtifact()
    const completed = scoreResult('completed', { artifact, summary: 'Scored.' }, ['zhiyin/qualify-buyer'])
    expect(zhiyinScoreBuyerOpportunityResultSchema.parse(completed).status).toBe('completed')

    expect(() => zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult('completed', { artifact, summary: 'Scored.' }, []))).toThrow()

    const review = scoreResult('needs_review', { artifact, summary: 'Enrichment required.' }, ['lieying/verify-company-identity'])
    expect(() => zhiyinScoreBuyerOpportunityResultSchema.parse(review)).toThrow()

    const stopped = scoreResult('stopped', { reasonCode: 'no_usable_current_evidence', summary: 'No usable current evidence.' })
    expect(zhiyinScoreBuyerOpportunityResultSchema.parse(stopped).status).toBe('stopped')
    expect(() => zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult('stopped', { reasonCode: 'other', summary: 'x' }))).toThrow()
    expect(() => zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult('stopped', { reasonCode: 'no_usable_current_evidence', summary: 'x' }, ['zhiyin/qualify-buyer']))).toThrow()

    const failed = scoreResult('failed', { reasonCode: 'ZHIYIN_SCORE_INPUT_INVALID', summary: 'Rejected safely.' }, [], {
      error: { code: 'ZHIYIN_SCORE_INPUT_INVALID', message: 'invalid input', retryable: false },
    })
    expect(zhiyinScoreBuyerOpportunityResultSchema.parse(failed).status).toBe('failed')
    expect(() => zhiyinScoreBuyerOpportunityResultSchema.parse({
      ...completed,
      error: { code: 'UNEXPECTED', message: 'success must not carry an error', retryable: false },
    })).toThrow()
  })

  it('rejects full AgentEvidenceRef byte drift in score and qualify result envelopes', () => {
    const score = scoreResult('completed', { artifact: scoreArtifact(), summary: 'Scored.' }, ['zhiyin/qualify-buyer'])
    score.evidenceRefs[0] = { ...score.evidenceRefs[0], claim: 'Tampered claim.' }
    expect(() => zhiyinScoreBuyerOpportunityResultSchema.parse(score)).toThrow(/byte-match|canonical evaluator evidence/)

    const qualify = qualifyResult('completed', {
      artifact: qualificationArtifact({ decision: 'OUTREACH_READY' }),
      summary: 'Qualified.',
    }, ['zhiyin/form-value-hypothesis'])
    qualify.evidenceRefs[0] = { ...qualify.evidenceRefs[0], capturedAt: '2026-08-11T00:00:00.000Z' }
    expect(() => zhiyinQualifyBuyerResultSchema.parse(qualify)).toThrow(/byte-match|canonical evaluator evidence/)

    const kindDrift = scoreResult('completed', { artifact: scoreArtifact(), summary: 'Scored.' }, ['zhiyin/qualify-buyer'])
    kindDrift.evidenceRefs[0] = { ...kindDrift.evidenceRefs[0], referenceKind: 'knowledge_evidence' }
    expect(() => zhiyinScoreBuyerOpportunityResultSchema.parse(kindDrift)).toThrow(/byte-match|canonical evaluator evidence/)
  })

  it('preserves raw critical presence through score and qualify result boundaries', () => {
    const scoreOmitted = scoreResult(
      'completed',
      { artifact: scoreArtifactWithCriticalPresence('omitted'), summary: 'Scored.' },
      ['zhiyin/qualify-buyer'],
    )
    delete (scoreOmitted.evidenceRefs[0] as Record<string, unknown>).critical
    const parsedScore = zhiyinScoreBuyerOpportunityResultSchema.parse(scoreOmitted)
    expect(Object.hasOwn(parsedScore.data.artifact.canonicalInput.evidence[0]!, 'critical')).toBe(false)
    const scoreManifest = toZhiyinScoreBuyerOpportunityResultManifest(parsedScore)
    const scoreRoundTrip = fromZhiyinScoreBuyerOpportunityResultManifest(scoreManifest)
    expect(Object.hasOwn(scoreRoundTrip.data.artifact.canonicalInput.evidence[0]!, 'critical')).toBe(false)

    const scoreFalseVsOmitted = scoreResult(
      'completed',
      { artifact: scoreArtifactWithCriticalPresence('false'), summary: 'Scored.' },
      ['zhiyin/qualify-buyer'],
    )
    delete (scoreFalseVsOmitted.evidenceRefs[0] as Record<string, unknown>).critical
    expect(() => zhiyinScoreBuyerOpportunityResultSchema.parse(scoreFalseVsOmitted)).toThrow(/byte-match|canonical evaluator evidence/)

    const qualifyOmitted = qualifyResult(
      'completed',
      { artifact: qualificationArtifactWithCriticalPresence('omitted'), summary: 'Qualified.' },
      ['zhiyin/form-value-hypothesis'],
    )
    delete (qualifyOmitted.evidenceRefs[0] as Record<string, unknown>).critical
    const parsedQualify = zhiyinQualifyBuyerResultSchema.parse(qualifyOmitted)
    expect(Object.hasOwn(parsedQualify.data.artifact.canonicalInput.evidence[0]!, 'critical')).toBe(false)
    const qualifyManifest = toZhiyinQualifyBuyerResultManifest(parsedQualify)
    const qualifyRoundTrip = fromZhiyinQualifyBuyerResultManifest(qualifyManifest)
    expect(Object.hasOwn(qualifyRoundTrip.data.artifact.canonicalInput.evidence[0]!, 'critical')).toBe(false)

    const qualifyFalseVsOmitted = qualifyResult(
      'completed',
      { artifact: qualificationArtifactWithCriticalPresence('false'), summary: 'Qualified.' },
      ['zhiyin/form-value-hypothesis'],
    )
    delete (qualifyFalseVsOmitted.evidenceRefs[0] as Record<string, unknown>).critical
    expect(() => zhiyinQualifyBuyerResultSchema.parse(qualifyFalseVsOmitted)).toThrow(/byte-match|canonical evaluator evidence/)
  })

  it('derives needs_review enrichment handoffs from score gap pillars', () => {
    const withGaps = (pillars: string[]) => scoreArtifact({
      evidenceGaps: pillars.map((pillar) => ({
        criterion: 'product_identity',
        pillar,
        state: 'UNKNOWN',
        impact: 'HIGH',
        reason: 'Unresolved fixture gap.',
        evidenceRefs: [],
      })),
    })
    const identity = zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult(
      'needs_review',
      { artifact: withGaps(['companyIdentity']), summary: 'Identity gap.' },
      ['lieying/verify-company-identity'],
    ))
    expect(identity.nextHandoffs).toEqual(['lieying/verify-company-identity'])

    const contact = zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult(
      'needs_review',
      { artifact: withGaps(['contactConfidence']), summary: 'Contact gap.' },
      ['lieying/enrich-buyer-contacts'],
    ))
    expect(contact.nextHandoffs).toEqual(['lieying/enrich-buyer-contacts'])

    const both = zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult(
      'needs_review',
      { artifact: withGaps(['companyIdentity', 'contactConfidence']), summary: 'Both gaps.' },
      ['lieying/enrich-buyer-contacts', 'lieying/verify-company-identity'],
    ))
    expect(both.nextHandoffs).toHaveLength(2)

    const productOnly = zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult(
      'needs_review',
      { artifact: withGaps(['buyerProductFit']), summary: 'Product gap.' },
      [],
    ))
    expect(productOnly.nextHandoffs).toEqual([])

    expect(() => zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult(
      'needs_review',
      { artifact: withGaps(['contactConfidence']), summary: 'Wrong handoff.' },
      ['lieying/verify-company-identity'],
    ))).toThrow()
  })

  it('accepts a bound qualify input and rejects tenant drift', () => {
    expect(zhiyinQualifyBuyerInputSchema.parse(qualifyInput()).data.scoreArtifact.entityId).toBe(COMPANY_ID)
    expect(() => zhiyinQualifyBuyerInputSchema.parse(qualifyInput({ context: { tenantId: OTHER_TENANT } }))).toThrow()
    expect(() => zhiyinQualifyBuyerInputSchema.parse(qualifyInput({ context: { agentId: 'lieying' } }))).toThrow()
  })

  it('accepts a valid qualification artifact and fails closed on tamper', () => {
    const parsed = zhiyinBuyerQualificationArtifactSchema.parse(qualificationArtifact())
    expect(parsed.result.decision).toBe('OUTREACH_READY')

    const tampered = qualificationArtifact()
    ;(tampered.result as Record<string, unknown>).decision = 'PRIORITY'
    expect(() => zhiyinBuyerQualificationArtifactSchema.parse(tampered)).toThrow()

    const wrongSource = qualificationArtifact({ sourceScore: {
      artifactId: 'zhiyin-score:0'.padEnd(76, '0'),
      artifactType: 'buyer_qualification',
      schemaVersion: BUYER_OPPORTUNITY_SCORE_SCHEMA_VERSION,
      version: 'qualification-v2.1/2.1.0',
      fingerprint: '0'.repeat(64),
      contentFingerprint: '0'.repeat(64),
    } })
    expect(() => zhiyinBuyerQualificationArtifactSchema.parse(wrongSource)).toThrow()

    const wrongReceiptNamespace = qualificationArtifact()
    wrongReceiptNamespace.scoreBindingReceipt.schemaVersion = BUYER_OPPORTUNITY_SCORE_SCHEMA_VERSION
    expect(() => zhiyinBuyerQualificationArtifactSchema.parse(wrongReceiptNamespace)).toThrow()

    const staleReceipt = qualificationArtifact()
    ;(staleReceipt.scoreBindingReceipt.canonicalInput as Record<string, unknown>).companyId = 'company-rebound'
    expect(() => zhiyinBuyerQualificationArtifactSchema.parse(staleReceipt)).toThrow(/source score receipt|canonical input/)

    const coordinatedReceipt = qualificationArtifact()
    ;(coordinatedReceipt.scoreBindingReceipt.canonicalInput as Record<string, unknown>).companyId = 'company-rebound'
    const receiptContent = { ...coordinatedReceipt.scoreBindingReceipt }
    delete (receiptContent as Record<string, unknown>).receiptId
    delete (receiptContent as Record<string, unknown>).schemaVersion
    delete (receiptContent as Record<string, unknown>).fingerprint
    const receiptFingerprint = computeAgentCanonicalFingerprint(receiptContent)
    coordinatedReceipt.scoreBindingReceipt = {
      ...coordinatedReceipt.scoreBindingReceipt,
      receiptId: `zhiyin-score-binding-receipt:${receiptFingerprint}`,
      schemaVersion: 'zhiyin-score-binding-receipt/v1',
      fingerprint: receiptFingerprint,
    }
    expect(() => zhiyinBuyerQualificationArtifactSchema.parse(coordinatedReceipt)).toThrow(/score binding receipt|canonical score receipt content|canonical input/)
  })

  it('enforces the qualify handoff matrix per adopted decision', () => {
    const completedWith = (decision: string, handoffs: string[]) => qualifyResult(
      'completed',
      { artifact: qualificationArtifact({ decision }), summary: 'Qualified.' },
      handoffs,
    )
    expect(zhiyinQualifyBuyerResultSchema.parse(completedWith('REJECTED', [])).status).toBe('completed')
    expect(zhiyinQualifyBuyerResultSchema.parse(completedWith('QUALIFIED_COMPANY', ['lieying/enrich-buyer-contacts', 'zhiyin/form-value-hypothesis'])).nextHandoffs).toHaveLength(2)
    expect(zhiyinQualifyBuyerResultSchema.parse(completedWith('NURTURE', ['zhiyin/form-value-hypothesis'])).nextHandoffs).toEqual(['zhiyin/form-value-hypothesis'])
    expect(zhiyinQualifyBuyerResultSchema.parse(completedWith('OUTREACH_READY', ['zhiyin/form-value-hypothesis'])).nextHandoffs).toEqual(['zhiyin/form-value-hypothesis'])
    expect(zhiyinQualifyBuyerResultSchema.parse(completedWith('PRIORITY', ['zhiyin/form-value-hypothesis'])).nextHandoffs).toEqual(['zhiyin/form-value-hypothesis'])
    expect(() => zhiyinQualifyBuyerResultSchema.parse(completedWith('REJECTED', ['zhiyin/form-value-hypothesis']))).toThrow()
    expect(() => zhiyinQualifyBuyerResultSchema.parse(completedWith('QUALIFIED_COMPANY', ['zhiyin/form-value-hypothesis']))).toThrow()
    expect(() => zhiyinQualifyBuyerResultSchema.parse(completedWith('PRIORITY', []))).toThrow()
  })

  it('enforces qualify four-state terminal data and needs_review enrichment intents', () => {
    const artifact = qualificationArtifact({ decision: 'NEEDS_ENRICHMENT' })
    ;(artifact.result as { evidenceGaps: unknown[] }).evidenceGaps = [{
      criterion: 'domain_agreement',
      pillar: 'companyIdentity',
      state: 'UNKNOWN',
      impact: 'HIGH',
      reason: 'Unresolved identity.',
      evidenceRefs: [],
    }]
    const refreshed = qualificationArtifact()
    refreshed.result = artifact.result
    refreshed.scoreProjection = scoreProjection()
    refreshed.scoreProjection.evidenceGaps = refreshed.result.evidenceGaps
    refreshed.evaluatorDecisionBinding = computeZhiyinEvaluatorDecisionBinding(refreshed.result)
    const refreshedSourceScoreContent = {
      ...refreshed.scoreProjection,
      evaluatorDecisionBinding: refreshed.evaluatorDecisionBinding,
      canonicalInput: refreshed.canonicalInput,
      upstream: refreshed.scoreBindingReceipt.upstream,
      evidenceIds: [...refreshed.evidenceIds],
    }
    const refreshedSourceScoreFingerprint = computeAgentCanonicalFingerprint(refreshedSourceScoreContent)
    refreshed.sourceScore = {
      ...refreshed.sourceScore,
      artifactId: `zhiyin-score:${refreshedSourceScoreFingerprint}`,
      fingerprint: refreshedSourceScoreFingerprint,
      contentFingerprint: refreshedSourceScoreFingerprint,
    }
    const refreshedScoreBindingReceiptContent = {
      sourceScore: refreshed.sourceScore,
      canonicalInput: refreshed.canonicalInput,
      scoreProjection: refreshed.scoreProjection,
      evaluatorDecisionBinding: refreshed.evaluatorDecisionBinding,
      upstream: refreshed.scoreBindingReceipt.upstream,
      evidenceIds: [...refreshed.evidenceIds],
    }
    const refreshedScoreBindingReceiptFingerprint = computeAgentCanonicalFingerprint(refreshedScoreBindingReceiptContent)
    refreshed.scoreBindingReceipt = {
      receiptId: `zhiyin-score-binding-receipt:${refreshedScoreBindingReceiptFingerprint}`,
      schemaVersion: 'zhiyin-score-binding-receipt/v1',
      fingerprint: refreshedScoreBindingReceiptFingerprint,
      ...refreshedScoreBindingReceiptContent,
    }
    const fingerprint = computeAgentCanonicalFingerprint({
      sourceScore: refreshed.sourceScore,
      scoreBindingReceipt: refreshed.scoreBindingReceipt,
      canonicalInput: refreshed.canonicalInput,
      scoreProjection: refreshed.scoreProjection,
      evaluatorDecisionBinding: refreshed.evaluatorDecisionBinding,
      result: refreshed.result,
      evidenceIds: refreshed.evidenceIds,
    })
    refreshed.artifactId = `zhiyin-qualification:${fingerprint}`
    refreshed.fingerprint = fingerprint
    refreshed.contentFingerprint = fingerprint

    const review = qualifyResult('needs_review', { artifact: refreshed, summary: 'Enrichment required.' }, ['lieying/verify-company-identity'])
    expect(zhiyinQualifyBuyerResultSchema.parse(review).status).toBe('needs_review')
    expect(() => zhiyinQualifyBuyerResultSchema.parse(qualifyResult('needs_review', { artifact: refreshed, summary: 'x' }, ['zhiyin/form-value-hypothesis']))).toThrow()

    for (const reasonCode of ['score_as_of_not_applicable', 'score_profile_not_applicable']) {
      expect(zhiyinQualifyBuyerResultSchema.parse(qualifyResult('stopped', { reasonCode, summary: 'Not applicable.' })).status).toBe('stopped')
    }
    expect(() => zhiyinQualifyBuyerResultSchema.parse(qualifyResult('stopped', { reasonCode: 'other', summary: 'x' }))).toThrow()

    const completedNeedsReviewArtifact = qualificationArtifact({ decision: 'NEEDS_ENRICHMENT' })
    expect(() => zhiyinQualifyBuyerResultSchema.parse(qualifyResult(
      'completed',
      { artifact: completedNeedsReviewArtifact, summary: 'Invalid completed state.' },
      [],
    ))).toThrow()

    const reviewCompletedArtifact = qualificationArtifact({ decision: 'PRIORITY' })
    expect(() => zhiyinQualifyBuyerResultSchema.parse(qualifyResult(
      'needs_review',
      { artifact: reviewCompletedArtifact, summary: 'Invalid review state.' },
      ['zhiyin/form-value-hypothesis'],
    ))).toThrow()
  })

  it('round-trips the score input manifest exactly', () => {
    const input = zhiyinScoreBuyerOpportunityInputSchema.parse(scoreInput())
    const manifest = toZhiyinScoreBuyerOpportunityInputManifest(input)
    expect(manifest.data.profile_ref.artifact_type).toBe('product_qualification_profile_ref')
    expect(manifest.data.profile_ref.schema_version).toBe('product-qualification-profile-v2-2/1')
    expect(manifest.data.company_identity_ref.artifact_type).toBe('verified_company_identity')
    expect(manifest.data.qualification_input.companyId).toBe(COMPANY_ID)
    expect(manifest.context.as_of).toBe(AS_OF)
    expect(fromZhiyinScoreBuyerOpportunityInputManifest(manifest)).toEqual(input)
  })

  it('round-trips the qualify input manifest exactly', () => {
    const input = zhiyinQualifyBuyerInputSchema.parse(qualifyInput())
    const manifest = toZhiyinQualifyBuyerInputManifest(input)
    expect(manifest.data.score_artifact.artifactType).toBe('buyer_opportunity_score')
    expect(fromZhiyinQualifyBuyerInputManifest(manifest)).toEqual(input)
  })

  it('round-trips score results across all four terminal states', () => {
    const artifact = scoreArtifact()
    const results = [
      zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult('completed', { artifact, summary: 'Scored.' }, ['zhiyin/qualify-buyer'])),
      zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult('needs_review', { artifact: scoreArtifact({
        evidenceGaps: [{ criterion: 'domain_agreement', pillar: 'companyIdentity', state: 'UNKNOWN', impact: 'HIGH', reason: 'Unresolved.', evidenceRefs: [] }],
      }), summary: 'Enrichment.' }, ['lieying/verify-company-identity'])),
      zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult('stopped', { reasonCode: 'no_usable_current_evidence', summary: 'No usable current evidence.' })),
      zhiyinScoreBuyerOpportunityResultSchema.parse(scoreResult('failed', { reasonCode: 'ZHIYIN_SCORE_INPUT_INVALID', summary: 'Rejected safely.' }, [], {
        error: { code: 'ZHIYIN_SCORE_INPUT_INVALID', message: 'invalid input', retryable: false },
      })),
    ]
    for (const result of results) {
      const manifest = toZhiyinScoreBuyerOpportunityResultManifest(result)
      expect(manifest.skill_id).toBe(ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID)
      expect(fromZhiyinScoreBuyerOpportunityResultManifest(manifest)).toEqual(result)
      expect(toAgentSkillResultManifest(result)).toEqual(manifest)
    }
  })

  it('round-trips qualify results across all four terminal states', () => {
    const results = [
      zhiyinQualifyBuyerResultSchema.parse(qualifyResult('completed', { artifact: qualificationArtifact({ decision: 'PRIORITY' }), summary: 'Qualified.' }, ['zhiyin/form-value-hypothesis'])),
      zhiyinQualifyBuyerResultSchema.parse(qualifyResult('completed', { artifact: qualificationArtifact({ decision: 'REJECTED' }), summary: 'Rejected.' }, [])),
      zhiyinQualifyBuyerResultSchema.parse(qualifyResult('stopped', { reasonCode: 'score_profile_not_applicable', summary: 'Stale profile binding.' })),
      zhiyinQualifyBuyerResultSchema.parse(qualifyResult('failed', { reasonCode: 'ZHIYIN_SCORE_REPLAY_DRIFT', summary: 'Rejected safely.' }, [], {
        error: { code: 'ZHIYIN_SCORE_REPLAY_DRIFT', message: 'score replay drift', retryable: false },
      })),
    ]
    for (const result of results) {
      const manifest = toZhiyinQualifyBuyerResultManifest(result)
      expect(manifest.skill_id).toBe(ZHIYIN_QUALIFY_BUYER_SKILL_ID)
      expect(fromZhiyinQualifyBuyerResultManifest(manifest)).toEqual(result)
    }
  })
})
