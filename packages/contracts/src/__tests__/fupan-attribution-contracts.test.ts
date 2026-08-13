import { describe, expect, it } from 'vitest'

import {
  ATTRIBUTION_DIMENSION_KEYS,
  ATTRIBUTION_REVIEW_RESOLUTIONS,
  CLASSIFIED_OUTCOME_TYPES,
  FUPAN_ATTRIBUTION_SKILL_ID,
  OUTCOME_ATTRIBUTION_REQUEST_SCHEMA_VERSION,
  OUTCOME_ATTRIBUTION_SCHEMA_VERSION,
  attributionPolicySchema,
  compareAgentDateTimes,
  computeAttributionDatasetFingerprint,
  computeAttributionPolicyFingerprint,
  computeOutcomeAttributionFingerprint,
  deriveAttributionArtifactClosure,
  fromFupanAttributeOutcomesInputManifest,
  fromFupanAttributeOutcomesResultManifest,
  fupanAttributeOutcomesResultSchema,
  outcomeAttributionRequestSchema,
  outcomeAttributionSchema,
  toFupanAttributeOutcomesInputManifest,
  toFupanAttributeOutcomesResultManifest,
} from '../fupan-attribution.js'
import { computeClassifiedOutcomeFingerprint } from '../fupan-outcome.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '99999999-9999-4999-8999-999999999999'
const LEAD_ID = '22222222-2222-4222-8222-222222222222'
const CONTACT_ID = '33333333-3333-4333-8333-333333333333'
const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)
const HASH_C = 'c'.repeat(64)
const EVALUATED_AT = '2026-08-13T10:00:00.000Z'
const WINDOW = { start: '2026-08-01T00:00:00.000Z', end: '2026-08-13T00:00:00.000Z' } as const
const EXPOSED_AT = '2026-08-05T09:00:00.000Z'
const OUTCOME_AT = '2026-08-06T09:00:00.000Z'

function basePolicy(overrides: Record<string, unknown> = {}) {
  const policy = {
    version: 'policy/1',
    minimumConfirmedSample: 2,
    requiredDimensions: ['buyerSegment', 'channel'],
    uncertaintyMethod: 'DESCRIPTIVE_REASON_CODES',
    ...overrides,
  }
  return { ...policy, fingerprint: computeAttributionPolicyFingerprint(policy) }
}

function dimensionValue(value: string, overrides: Record<string, unknown> = {}) {
  return { value, version: `${value}/1`, fingerprint: HASH_B, ...overrides }
}

function baseDimensions() {
  return {
    productProfile: dimensionValue('profile-a', { version: 'profile/1' }),
    buyerSegment: dimensionValue('segment-a'),
    scoreBand: dimensionValue('band-60-80'),
    evidenceQualityBand: dimensionValue('band-high'),
    offer: dimensionValue('offer-1'),
    contentVariant: dimensionValue('variant-a'),
    sequenceStep: dimensionValue('step-1'),
    channel: { value: 'email', version: 'channel/1', fingerprint: HASH_B },
    scheduleBucket: dimensionValue('weekday-am'),
  }
}

function baseOutcome(overrides: Record<string, unknown> = {}) {
  const reviewResolution = (overrides.reviewResolution ?? 'NOT_REQUIRED') as string
  const reviewEvidenceId = overrides.reviewEvidenceId as string | null | undefined
  const canonicalBase = {
    schemaVersion: 'classified-outcome/v1',
    version: 'outcome/1',
    tenantId: TENANT_ID,
    sourceEventId: 'event-exposure-1',
    sourceEventFingerprint: HASH_C,
    leadId: LEAD_ID,
    contactId: CONTACT_ID,
    channel: 'email',
    sourceOutcomeType: 'REPLIED',
    outcomeType: 'REPLIED',
    intentSignal: 'POSITIVE',
    language: 'und',
    stopSequenceSignal: 'UNKNOWN',
    confidence: 1,
    observedAt: OUTCOME_AT,
    evidenceIds: ['evidence-1'],
    reviewRequired: reviewResolution !== 'NOT_REQUIRED',
    reviewReasonCodes: reviewResolution === 'NOT_REQUIRED' ? [] : ['REVIEW_REQUIRED'],
    ...overrides,
  }
  delete (canonicalBase as Record<string, unknown>).reviewResolution
  delete (canonicalBase as Record<string, unknown>).reviewEvidenceId
  const canonical = { ...canonicalBase, fingerprint: computeClassifiedOutcomeFingerprint(canonicalBase) }
  return {
    classifiedOutcome: canonical,
    schemaVersion: canonical.schemaVersion,
    version: canonical.version,
    fingerprint: canonical.fingerprint,
    outcomeType: canonical.outcomeType,
    observedAt: canonical.observedAt,
    reviewResolution,
    ...(reviewEvidenceId === undefined ? {} : { reviewEvidenceId }),
  }
}

function baseEvidenceRef(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    tenantId: TENANT_ID,
    referenceKind: 'interaction_event',
    sourceType: 'interaction_event',
    sourceId: 'event-exposure-1',
    claim: 'Synthetic conformance interaction evidence.',
    capturedAt: OUTCOME_AT,
    confidence: 1,
    ...overrides,
  }
}

function baseExposure(overrides: Record<string, unknown> = {}) {
  return {
    exposureId: 'exposure-1',
    leadId: LEAD_ID,
    contactId: CONTACT_ID,
    exposedAt: EXPOSED_AT,
    outcomes: [baseOutcome()],
    dimensions: baseDimensions(),
    approval: { id: 'approval-1', version: 'approval/1', fingerprint: HASH_A },
    send: { id: 'send-1', version: 'send/1', fingerprint: HASH_A },
    evidenceIds: ['evidence-1'],
    evidenceRefs: [baseEvidenceRef('evidence-1')],
    ...overrides,
  }
}

function baseRequest(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: OUTCOME_ATTRIBUTION_REQUEST_SCHEMA_VERSION,
    tenantId: TENANT_ID,
    evaluatedAt: EVALUATED_AT,
    window: { ...WINDOW },
    datasetKind: 'SYNTHETIC_CONFORMANCE',
    policy: basePolicy(),
    exposures: [baseExposure()],
    ...overrides,
  }
}

function validRequest(overrides: Record<string, unknown> = {}) {
  return outcomeAttributionRequestSchema.parse(baseRequest(overrides))
}

function baseArtifact(overrides: Record<string, unknown> = {}) {
  const artifactPolicy = basePolicy({ minimumConfirmedSample: 1 })
  const artifact = {
    schemaVersion: OUTCOME_ATTRIBUTION_SCHEMA_VERSION,
    version: 'attribution/1',
    tenantId: TENANT_ID,
    evaluatedAt: EVALUATED_AT,
    window: { ...WINDOW },
    analysisMode: 'DESCRIPTIVE_ASSOCIATION',
    causalClaimAllowed: false,
    dataset: {
      datasetKind: 'SYNTHETIC_CONFORMANCE',
      exposureCount: 1,
      datasetFingerprint: HASH_A,
    },
    policy: artifactPolicy,
    sampleLedger: {
      totalExposures: 1,
      confirmedIncluded: 1,
      unattributed: 0,
      missingOutcome: 0,
      unknownOutcome: 0,
      pendingReview: 0,
      rejectedReview: 0,
      historicallyStale: 0,
    },
    outcomeCounts: CLASSIFIED_OUTCOME_TYPES.map((outcomeType) => ({
      outcomeType,
      count: outcomeType === 'REPLIED' ? 1 : 0,
    })).sort((left, right) => (left.outcomeType < right.outcomeType ? -1 : 1)),
    observations: [],
    missingnessByField: ATTRIBUTION_DIMENSION_KEYS.map((field) => ({
      field,
      missingCount: 0,
      totalCount: 1,
    })).sort((left, right) => (left.field < right.field ? -1 : 1)),
    exposureLineage: [{
      exposureId: 'exposure-1',
      leadId: LEAD_ID,
      contactId: CONTACT_ID,
      exposedAt: EXPOSED_AT,
      ledgerCategory: 'CONFIRMED_INCLUDED',
      outcomes: [baseOutcome()],
      dimensions: baseDimensions(),
      dimensionBindings: [
        { dimension: 'contentVariant', version: 'variant-a/1', fingerprint: HASH_B },
        { dimension: 'evidenceQualityBand', version: 'band-high/1', fingerprint: HASH_B },
        { dimension: 'offer', version: 'offer-1/1', fingerprint: HASH_B },
        { dimension: 'buyerSegment', version: 'segment-a/1', fingerprint: HASH_B },
        { dimension: 'channel', version: 'channel/1', fingerprint: HASH_B },
        { dimension: 'productProfile', version: 'profile/1', fingerprint: HASH_B },
        { dimension: 'scoreBand', version: 'band-60-80/1', fingerprint: HASH_B },
        { dimension: 'scheduleBucket', version: 'weekday-am/1', fingerprint: HASH_B },
        { dimension: 'sequenceStep', version: 'step-1/1', fingerprint: HASH_B },
      ],
      approval: { id: 'approval-1', version: 'approval/1', fingerprint: HASH_A },
      send: { id: 'send-1', version: 'send/1', fingerprint: HASH_A },
      evidenceIds: ['evidence-1'],
      evidenceRefs: [baseEvidenceRef('evidence-1')],
    }],
    reviewRequired: false,
    reviewReasonCodes: [],
    ...overrides,
  }
  const resolved = artifact as typeof artifact & { dataset: typeof artifact.dataset }
  const aggregateOverrides = [
    'sampleLedger', 'outcomeCounts', 'observations', 'missingnessByField',
    'reviewRequired', 'reviewReasonCodes', 'exposureLineage', 'policy',
  ].some((key) => Object.prototype.hasOwnProperty.call(overrides, key))
  if (!aggregateOverrides) {
    const closure = deriveAttributionArtifactClosure(resolved.exposureLineage, resolved.policy)
    resolved.sampleLedger = closure.ledger
    resolved.outcomeCounts = closure.outcomeCounts
    resolved.observations = closure.observations
    resolved.missingnessByField = closure.missingnessByField
    resolved.reviewRequired = closure.reviewRequired
    resolved.reviewReasonCodes = closure.reviewReasonCodes
    const categoryById = new Map(closure.categories.map((entry) => [entry.exposureId, entry.ledgerCategory]))
    resolved.exposureLineage.forEach((entry) => {
      entry.ledgerCategory = categoryById.get(entry.exposureId) as typeof entry.ledgerCategory
    })
  }
  resolved.dataset.datasetFingerprint = computeAttributionDatasetFingerprint(resolved.exposureLineage)
  return { ...resolved, fingerprint: computeOutcomeAttributionFingerprint(resolved) }
}

function baseResult(status: 'completed' | 'needs_review' | 'stopped' | 'failed', overrides: Record<string, unknown> = {}) {
  const successful = status === 'completed' || status === 'needs_review'
  const artifact = successful ? baseArtifact() : undefined
  if (artifact && status === 'needs_review') {
    artifact.exposureLineage[0]!.outcomes = [baseOutcome({ outcomeType: 'WIN', reviewResolution: 'PENDING' })]
    artifact.exposureLineage[0]!.ledgerCategory = 'PENDING_REVIEW'
    artifact.sampleLedger.confirmedIncluded = 0
    artifact.sampleLedger.pendingReview = 1
    artifact.outcomeCounts = CLASSIFIED_OUTCOME_TYPES.map((outcomeType) => ({
      outcomeType,
      count: outcomeType === 'WIN' ? 1 : 0,
    })).sort((left, right) => (left.outcomeType < right.outcomeType ? -1 : 1))
    const closure = deriveAttributionArtifactClosure(artifact.exposureLineage, artifact.policy)
    artifact.sampleLedger = closure.ledger
    artifact.outcomeCounts = closure.outcomeCounts
    artifact.observations = closure.observations
    artifact.missingnessByField = closure.missingnessByField
    artifact.reviewRequired = closure.reviewRequired
    artifact.reviewReasonCodes = closure.reviewReasonCodes
    const categoryById = new Map(closure.categories.map((entry) => [entry.exposureId, entry.ledgerCategory]))
    artifact.exposureLineage.forEach((entry) => {
      entry.ledgerCategory = categoryById.get(entry.exposureId) as typeof entry.ledgerCategory
    })
    artifact.dataset.datasetFingerprint = computeAttributionDatasetFingerprint(artifact.exposureLineage)
    artifact.fingerprint = computeOutcomeAttributionFingerprint(artifact)
  }
  return {
    status,
    skillId: FUPAN_ATTRIBUTION_SKILL_ID,
    data: artifact ? { outcomeAttribution: artifact } : {},
    evidenceRefs: successful ? [baseEvidenceRef('evidence-1')] : [],
    telemetry: {
      durationMs: 0,
      toolCalls: 0,
      modelVersion: 'deterministic',
      promptVersion: 'fupan/attribute-outcomes/v1',
    },
    nextHandoffs: [],
    ...(status === 'failed'
      ? { error: { code: 'INVALID_OUTCOME_ATTRIBUTION_REQUEST', message: 'outcome attribution request is invalid', retryable: false } }
      : {}),
    ...overrides,
  }
}

describe('outcome-attribution-request/v1 strict contract', () => {
  it('accepts a valid synthetic conformance request', () => {
    const request = validRequest()
    expect(request.schemaVersion).toBe(OUTCOME_ATTRIBUTION_REQUEST_SCHEMA_VERSION)
    expect(request.datasetKind).toBe('SYNTHETIC_CONFORMANCE')
    expect(ATTRIBUTION_REVIEW_RESOLUTIONS).toEqual(['NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED'])
  })

  it('rejects unknown fields at every strict level', () => {
    expect(() => validRequest({ unexpected: true })).toThrow()
    expect(() => validRequest({ window: { ...WINDOW, extra: 1 } })).toThrow()
    expect(() => validRequest({ policy: basePolicy({ extra: 1 }) })).toThrow()
    expect(() => validRequest({ exposures: [baseExposure({ extra: 1 })] })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({ outcomes: [baseOutcome({ extra: 1 })] })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({ dimensions: { ...baseDimensions(), persona: dimensionValue('x') } })],
    })).toThrow()
  })

  it('rejects wrong schema and dataset identities', () => {
    expect(() => validRequest({ schemaVersion: 'outcome-attribution-request/v0' })).toThrow()
    expect(() => validRequest({ datasetKind: 'PRODUCTION' })).toThrow()
    expect(() => validRequest({ datasetKind: 'SYNTHETIC' })).toThrow()
  })

  it('rejects invalid windows', () => {
    expect(() => validRequest({ window: { start: WINDOW.end, end: WINDOW.start } })).toThrow()
    expect(() => validRequest({ window: { start: WINDOW.start, end: WINDOW.start } })).toThrow()
    expect(() => validRequest({ window: { start: WINDOW.start, end: '2026-08-14T00:00:00.000Z' } })).toThrow()
  })

  it('rejects future events and out-of-window events', () => {
    expect(() => validRequest({
      exposures: [baseExposure({ exposedAt: '2026-08-13T11:00:00.000Z' })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({ exposedAt: '2026-07-31T23:59:59.000Z' })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({ outcomes: [baseOutcome({ observedAt: '2026-08-13T10:00:01.000Z' })] })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({ outcomes: [baseOutcome({ observedAt: '2026-08-13T00:00:01.000Z' })] })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({
        evidenceRefs: [baseEvidenceRef('evidence-1', { capturedAt: '2026-08-14T00:00:00.000Z' })],
      })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({
        evidenceRefs: [baseEvidenceRef('evidence-1', { observedAt: '2026-08-14T00:00:00.000Z' })],
      })],
    })).toThrow()
    expect(validRequest({
      exposures: [baseExposure({
        evidenceRefs: [baseEvidenceRef('evidence-1', { capturedAt: '2026-08-13T18:00:00+08:00' })],
      })],
    }).exposures[0]?.evidenceRefs[0]?.capturedAt).toBe('2026-08-13T18:00:00+08:00')
  })

  it('rejects tenant, duplicate, and evidence-closure conflicts', () => {
    expect(() => validRequest({
      exposures: [baseExposure({ evidenceRefs: [baseEvidenceRef('evidence-1', { tenantId: OTHER_TENANT_ID })] })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure(), baseExposure({ exposureId: 'exposure-2' })].map((exposure) => ({ ...exposure, exposureId: 'exposure-1' })),
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({ evidenceIds: ['evidence-1', 'evidence-2'] })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({ evidenceRefs: [baseEvidenceRef('evidence-1'), baseEvidenceRef('evidence-1')] })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({
        outcomes: (() => {
          const duplicate = baseOutcome()
          return [duplicate, structuredClone(duplicate)]
        })(),
      })],
    })).toThrow()
  })

  it('rejects unbound human review and keeps WIN review-gated', () => {
    expect(() => validRequest({
      exposures: [baseExposure({ outcomes: [baseOutcome({ reviewResolution: 'APPROVED' })] })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({
        outcomes: [baseOutcome({ reviewResolution: 'APPROVED', reviewEvidenceId: 'evidence-9' })],
      })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({
        outcomes: [baseOutcome({ reviewResolution: 'NOT_REQUIRED', reviewEvidenceId: 'evidence-1' })],
      })],
    })).toThrow()
    expect(() => validRequest({
      exposures: [baseExposure({ outcomes: [baseOutcome({ outcomeType: 'WIN' })] })],
    })).toThrow()
    const gated = validRequest({
      exposures: [baseExposure({ outcomes: [baseOutcome({ outcomeType: 'WIN', reviewResolution: 'PENDING' })] })],
    })
    expect(gated.exposures[0]?.outcomes[0]?.reviewResolution).toBe('PENDING')

    const interactionReview = baseOutcome({
      reviewResolution: 'APPROVED',
      reviewEvidenceId: 'review-1',
      evidenceIds: ['evidence-1', 'review-1'],
    })
    expect(() => validRequest({
      exposures: [baseExposure({
        outcomes: [interactionReview],
        evidenceIds: ['evidence-1', 'review-1'],
        evidenceRefs: [
          baseEvidenceRef('evidence-1'),
          baseEvidenceRef('review-1', {
            referenceKind: 'interaction_event',
            sourceType: 'interaction_event',
          }),
        ],
      })],
    })).toThrow()
  })

  it('rejects policy fingerprint conflicts and malformed fingerprints', () => {
    expect(() => validRequest({ policy: { ...basePolicy(), fingerprint: HASH_A } })).toThrow()
    expect(() => validRequest({ policy: { ...basePolicy(), fingerprint: 'not-a-sha' } })).toThrow()
    expect(() => validRequest({ policy: { ...basePolicy(), version: 'policy/2' } })).toThrow()
    expect(() => attributionPolicySchema.parse(basePolicy({ minimumConfirmedSample: 0 }))).toThrow()
  })

  it('keeps missing outcome data distinct from NO_RESPONSE', () => {
    const missing = validRequest({ exposures: [baseExposure({ outcomes: [] })] })
    expect(missing.exposures[0]?.outcomes).toEqual([])
    expect(() => validRequest({
      exposures: [baseExposure({ outcomes: [baseOutcome({ outcomeType: 'MISSING' })] })],
    })).toThrow()
    const explicit = validRequest({
      exposures: [baseExposure({ outcomes: [baseOutcome({ outcomeType: 'NO_RESPONSE' })] })],
    })
    expect(explicit.exposures[0]?.outcomes[0]?.outcomeType).toBe('NO_RESPONSE')
  })

  it('keeps UNKNOWN distinct from false, rejection, and no response', () => {
    const unknown = validRequest({
      exposures: [baseExposure({ outcomes: [baseOutcome({ outcomeType: 'UNKNOWN' })] })],
    })
    expect(unknown.exposures[0]?.outcomes[0]?.outcomeType).toBe('UNKNOWN')
    expect(() => validRequest({
      exposures: [baseExposure({ outcomes: [baseOutcome({ reviewResolution: false })] })],
    })).toThrow()
    expect(CLASSIFIED_OUTCOME_TYPES).not.toContain('MISSING')
    expect(new Set(CLASSIFIED_OUTCOME_TYPES).size).toBe(CLASSIFIED_OUTCOME_TYPES.length)
  })

  it('rejects secret-bearing URLs anywhere in the request', () => {
    expect(() => validRequest({
      exposures: [baseExposure({
        evidenceRefs: [baseEvidenceRef('evidence-1', { claim: 'see https://x.test/y?api_key=secret1' })],
      })],
    })).toThrow()
  })
})

describe('outcome-attribution/v1 strict contract', () => {
  it('accepts a valid descriptive attribution artifact', () => {
    const artifact = outcomeAttributionSchema.parse(baseArtifact())
    expect(artifact.analysisMode).toBe('DESCRIPTIVE_ASSOCIATION')
    expect(artifact.causalClaimAllowed).toBe(false)
    expect(artifact.fingerprint).toMatch(/^[0-9a-f]{64}$/)
  })

  it('rejects causal or non-descriptive output shapes', () => {
    expect(() => outcomeAttributionSchema.parse(baseArtifact({ causalClaimAllowed: true }))).toThrow()
    expect(() => outcomeAttributionSchema.parse(baseArtifact({ analysisMode: 'CAUSAL_EFFECT' }))).toThrow()
    expect(() => outcomeAttributionSchema.parse(baseArtifact({ lift: 0.2 }))).toThrow()
    expect(() => outcomeAttributionSchema.parse(baseArtifact({
      observations: [{
        dimension: 'buyerSegment', level: 'winner-segment', outcomeType: 'REPLIED',
        denominator: 1, numerator: 1, observedRate: 1, coverage: 1, uncertaintyReasons: [],
      }],
    }))).toThrow()
    expect(() => outcomeAttributionSchema.parse(baseArtifact({
      reviewRequired: true,
      reviewReasonCodes: ['RECOMMEND_PRODUCTION'],
    }))).toThrow()

    const forbiddenLineage = baseArtifact()
    forbiddenLineage.exposureLineage[0]!.dimensions.productProfile = {
      value: 'winner-segment',
      version: 'profile/1',
      fingerprint: HASH_B,
    }
    forbiddenLineage.fingerprint = computeOutcomeAttributionFingerprint(forbiddenLineage)
    expect(() => outcomeAttributionSchema.parse(forbiddenLineage)).toThrow()

    const forbiddenEvidence = baseArtifact()
    forbiddenEvidence.exposureLineage[0]!.evidenceRefs[0]!.claim = 'recommend-production claim'
    forbiddenEvidence.fingerprint = computeOutcomeAttributionFingerprint(forbiddenEvidence)
    expect(() => outcomeAttributionSchema.parse(forbiddenEvidence)).toThrow()
  })

  it('rejects expanded forbidden word forms but permits opaque identifiers', () => {
    for (const value of ['recommend', 'recommend-production', 'recommendations', 'winners', 'winning', 'lifting', 'recalibrating', 'promoting']) {
      const artifact = baseArtifact()
      artifact.exposureLineage[0]!.dimensions.productProfile = {
        value,
        version: 'profile/1',
        fingerprint: HASH_B,
      }
      artifact.fingerprint = computeOutcomeAttributionFingerprint(artifact)
      expect(() => outcomeAttributionSchema.parse(artifact), value).toThrow()
    }

    const opaqueId = baseArtifact()
    opaqueId.exposureLineage[0]!.exposureId = 'winner-2026'
    const opaqueOutcome = opaqueId.exposureLineage[0]!.outcomes[0]!.classifiedOutcome
    opaqueOutcome.sourceEventId = 'recommendations-2026'
    opaqueId.exposureLineage[0]!.evidenceRefs[0]!.sourceId = 'recommendations-2026'
    opaqueOutcome.fingerprint = computeClassifiedOutcomeFingerprint(opaqueOutcome)
    opaqueId.exposureLineage[0]!.outcomes[0]!.fingerprint = opaqueOutcome.fingerprint
    opaqueId.dataset.datasetFingerprint = computeAttributionDatasetFingerprint(opaqueId.exposureLineage)
    opaqueId.fingerprint = computeOutcomeAttributionFingerprint(opaqueId)
    expect(() => outcomeAttributionSchema.parse(opaqueId)).not.toThrow()
  })

  it('keeps complete classified outcome identity and output lineage', () => {
    const requestValue = validRequest()
    const outcomeValue = requestValue.exposures[0]?.outcomes[0]
    expect(outcomeValue?.classifiedOutcome.sourceEventId).toBe('event-exposure-1')
    const artifact = outcomeAttributionSchema.parse(baseArtifact())
    const lineage = artifact.exposureLineage[0]
    expect(lineage?.leadId).toBe(LEAD_ID)
    expect(lineage?.dimensions.productProfile?.version).toBe('profile/1')
    expect(lineage?.evidenceRefs[0]?.claim).toContain('Synthetic')
    expect(lineage?.outcomes[0]?.classifiedOutcome.sourceEventFingerprint).toBe(HASH_C)
  })

  it('requires APPROVED output lineage review evidence to be human-bound', () => {
    const artifact = baseArtifact()
    const approved = baseOutcome({
      reviewResolution: 'APPROVED',
      reviewEvidenceId: 'review-1',
      evidenceIds: ['evidence-1', 'review-1'],
    })
    const lineage = artifact.exposureLineage[0]!
    lineage.outcomes = [approved]
    lineage.evidenceIds = ['evidence-1', 'review-1']
    lineage.evidenceRefs = [
      baseEvidenceRef('evidence-1'),
      baseEvidenceRef('review-1', {
        referenceKind: 'interaction_event',
        sourceType: 'interaction_event',
      }),
    ]
    const closure = deriveAttributionArtifactClosure(artifact.exposureLineage, artifact.policy)
    artifact.sampleLedger = closure.ledger
    artifact.outcomeCounts = closure.outcomeCounts
    artifact.observations = closure.observations
    artifact.missingnessByField = closure.missingnessByField
    artifact.reviewRequired = closure.reviewRequired
    artifact.reviewReasonCodes = closure.reviewReasonCodes
    artifact.dataset.datasetFingerprint = computeAttributionDatasetFingerprint(artifact.exposureLineage)
    artifact.fingerprint = computeOutcomeAttributionFingerprint(artifact)
    expect(() => outcomeAttributionSchema.parse(artifact)).toThrow()

    lineage.evidenceRefs[1] = baseEvidenceRef('review-1', {
      referenceKind: 'human_review',
      sourceType: 'human',
      sourceId: approved.fingerprint,
    })
    artifact.dataset.datasetFingerprint = computeAttributionDatasetFingerprint(artifact.exposureLineage)
    artifact.fingerprint = computeOutcomeAttributionFingerprint(artifact)
    expect(() => outcomeAttributionSchema.parse(artifact)).not.toThrow()
  })

  it('rejects fingerprint drift on any semantic field', () => {
    const artifact = baseArtifact()
    expect(() => outcomeAttributionSchema.parse({ ...artifact, fingerprint: HASH_B })).toThrow()
    expect(() => outcomeAttributionSchema.parse({ ...artifact, evaluatedAt: '2026-08-13T11:00:00.000Z' })).toThrow()
  })

  it('rejects self-hashed artifacts whose dataset, ledger, approval, or evidence closure is forged', () => {
    const datasetForge = baseArtifact()
    datasetForge.dataset.datasetFingerprint = HASH_B
    datasetForge.fingerprint = computeOutcomeAttributionFingerprint(datasetForge)
    expect(() => outcomeAttributionSchema.parse(datasetForge)).toThrow()

    const ledgerForge = baseArtifact({
      sampleLedger: {
        totalExposures: 1,
        confirmedIncluded: 1,
        unattributed: 0,
        missingOutcome: 0,
        unknownOutcome: 0,
        pendingReview: 1,
        rejectedReview: 0,
        historicallyStale: 0,
      },
      reviewRequired: true,
      reviewReasonCodes: ['PENDING_REVIEW_OUTCOMES'],
    })
    ledgerForge.fingerprint = computeOutcomeAttributionFingerprint(ledgerForge)
    expect(() => outcomeAttributionSchema.parse(ledgerForge)).toThrow()

    const missingApproval = baseArtifact()
    missingApproval.exposureLineage[0]!.approval = null
    missingApproval.fingerprint = computeOutcomeAttributionFingerprint(missingApproval)
    expect(() => outcomeAttributionSchema.parse(missingApproval)).toThrow()

    const categoryForge = baseArtifact()
    categoryForge.exposureLineage[0]!.ledgerCategory = 'UNATTRIBUTED'
    categoryForge.fingerprint = computeOutcomeAttributionFingerprint(categoryForge)
    expect(() => outcomeAttributionSchema.parse(categoryForge)).toThrow()

    const evidenceForge = baseArtifact()
    evidenceForge.exposureLineage[0]!.evidenceRefs[0]!.claim = 'mutated source claim'
    evidenceForge.fingerprint = computeOutcomeAttributionFingerprint(evidenceForge)
    expect(() => outcomeAttributionSchema.parse(evidenceForge)).toThrow()

    const sourceJoinForge = baseArtifact()
    sourceJoinForge.exposureLineage[0]!.evidenceRefs[0]!.sourceId = 'different-source'
    sourceJoinForge.dataset.datasetFingerprint = computeAttributionDatasetFingerprint(sourceJoinForge.exposureLineage)
    sourceJoinForge.fingerprint = computeOutcomeAttributionFingerprint(sourceJoinForge)
    expect(() => outcomeAttributionSchema.parse(sourceJoinForge)).toThrow()
  })

  it('rejects coordinated self-hashes for observations, missingness, and review closure', () => {
    const observationForge = baseArtifact({
      observations: [{
        dimension: 'buyerSegment',
        level: 'segment-a',
        outcomeType: 'REPLIED',
        denominator: 1,
        numerator: 0,
        observedRate: 0,
        coverage: 1,
        uncertaintyReasons: [],
      }],
    })
    observationForge.fingerprint = computeOutcomeAttributionFingerprint(observationForge)
    expect(() => outcomeAttributionSchema.parse(observationForge)).toThrow()

    const missingnessForge = baseArtifact()
    missingnessForge.missingnessByField[0]!.missingCount = 1
    missingnessForge.fingerprint = computeOutcomeAttributionFingerprint(missingnessForge)
    expect(() => outcomeAttributionSchema.parse(missingnessForge)).toThrow()

    const coordinatedForge = baseArtifact({
      observations: [{
        dimension: 'buyerSegment',
        level: 'segment-a',
        outcomeType: 'REPLIED',
        denominator: 1,
        numerator: 0,
        observedRate: 0,
        coverage: 1,
        uncertaintyReasons: ['BELOW_POLICY_SAMPLE'],
      }],
      missingnessByField: ATTRIBUTION_DIMENSION_KEYS.map((field) => ({
        field,
        missingCount: field === 'offer' ? 1 : 0,
        totalCount: 1,
      })).sort((left, right) => (left.field < right.field ? -1 : 1)),
      reviewRequired: true,
      reviewReasonCodes: ['NON_CRITICAL_MISSINGNESS', 'UNCERTAIN_OBSERVATIONS'],
    })
    coordinatedForge.fingerprint = computeOutcomeAttributionFingerprint(coordinatedForge)
    expect(() => outcomeAttributionSchema.parse(coordinatedForge)).toThrow()
  })

  it('rejects incoherent ledgers and unsorted collections', () => {
    expect(() => outcomeAttributionSchema.parse(baseArtifact({
      sampleLedger: {
        totalExposures: 2,
        confirmedIncluded: 1,
        unattributed: 0,
        missingOutcome: 0,
        unknownOutcome: 0,
        pendingReview: 0,
        rejectedReview: 0,
        historicallyStale: 0,
      },
    }))).toThrow()
    expect(() => outcomeAttributionSchema.parse(baseArtifact({
      outcomeCounts: [...baseArtifact().outcomeCounts].reverse(),
    }))).toThrow()
    expect(() => outcomeAttributionSchema.parse(baseArtifact({
      reviewRequired: true,
    }))).toThrow()
    expect(() => outcomeAttributionSchema.parse(baseArtifact({
      reviewReasonCodes: ['PENDING_REVIEW_OUTCOMES'],
    }))).toThrow()
  })

  it('rejects incoherent observations', () => {
    const observation = {
      dimension: 'buyerSegment',
      level: 'segment-a',
      outcomeType: 'REPLIED',
      denominator: 2,
      numerator: 3,
      observedRate: 1.5,
      coverage: 1,
      uncertaintyReasons: [],
    }
    expect(() => outcomeAttributionSchema.parse(baseArtifact({ observations: [observation] }))).toThrow()
    expect(() => outcomeAttributionSchema.parse(baseArtifact({
      observations: [{ ...observation, numerator: 1, observedRate: 0.4 }],
    }))).toThrow()
  })
})

describe('fupan attribute-outcomes result contract', () => {
  it('accepts all four terminal states', () => {
    for (const status of ['completed', 'needs_review', 'stopped', 'failed'] as const) {
      const result = fupanAttributeOutcomesResultSchema.parse(baseResult(status))
      expect(result.status).toBe(status)
      expect(result.skillId).toBe(FUPAN_ATTRIBUTION_SKILL_ID)
    }
  })

  it('rejects handoffs, wrong skill, and status/data mismatches', () => {
    expect(() => fupanAttributeOutcomesResultSchema.parse(baseResult('completed', {
      nextHandoffs: ['fupan/propose-recalibration'],
    }))).toThrow()
    expect(() => fupanAttributeOutcomesResultSchema.parse(baseResult('completed', {
      skillId: 'fupan/classify-outcome',
    }))).toThrow()
    expect(() => fupanAttributeOutcomesResultSchema.parse(baseResult('stopped', {
      data: { outcomeAttribution: baseArtifact() },
    }))).toThrow()
    expect(() => fupanAttributeOutcomesResultSchema.parse(baseResult('completed', {
      error: { code: 'X', message: 'completed cannot fail', retryable: false },
    }))).toThrow()
    expect(() => fupanAttributeOutcomesResultSchema.parse(baseResult('failed', {
      error: undefined,
    }))).toThrow()
    expect(() => fupanAttributeOutcomesResultSchema.parse(baseResult('completed', {
      data: { outcomeAttribution: baseArtifact({ reviewRequired: true, reviewReasonCodes: ['PENDING_REVIEW_OUTCOMES'] }) },
    }))).toThrow()
  })

  it('closes result evidence against per-exposure lineage', () => {
    expect(() => fupanAttributeOutcomesResultSchema.parse(baseResult('completed', {
      evidenceRefs: [baseEvidenceRef('evidence-2')],
    }))).toThrow()
    expect(() => fupanAttributeOutcomesResultSchema.parse(baseResult('completed', {
      evidenceRefs: [baseEvidenceRef('evidence-1', { tenantId: OTHER_TENANT_ID })],
    }))).toThrow()
    expect(() => fupanAttributeOutcomesResultSchema.parse(baseResult('completed', {
      evidenceRefs: [baseEvidenceRef('evidence-1', { claim: 'mutated envelope claim' })],
    }))).toThrow()
  })

  it('rejects evidence refs on stopped and failed runtime results', () => {
    for (const status of ['stopped', 'failed'] as const) {
      expect(() => fupanAttributeOutcomesResultSchema.parse(baseResult(status, {
        evidenceRefs: [baseEvidenceRef('evidence-1')],
      }))).toThrow()
    }
  })
})

describe('fupan attribute-outcomes manifest adapters', () => {
  const MANIFEST_CONTEXT = {
    tenant_id: TENANT_ID,
    actor_id: '22222222-2222-4222-8222-222222222222',
    agent_id: 'fupan',
    workflow_run_id: '33333333-3333-4333-8333-333333333333',
    skill_run_id: '44444444-4444-4444-8444-444444444444',
    product_profile_version: 'profile/1',
    product_profile_fingerprint: HASH_B,
    idempotency_key: 'fupan-attribution-1',
    as_of: EVALUATED_AT,
  }

  function runtimeInput() {
    return {
      context: {
        tenantId: TENANT_ID,
        actorId: '22222222-2222-4222-8222-222222222222',
        agentId: 'fupan',
        agentRunId: '33333333-3333-4333-8333-333333333333',
        skillRunId: '44444444-4444-4444-8444-444444444444',
        productProfileVersion: 'profile/1',
        productProfileFingerprint: HASH_B,
        idempotencyKey: 'fupan-attribution-1',
        asOf: EVALUATED_AT,
      },
      data: validRequest(),
      evidenceRefs: [baseEvidenceRef('evidence-1')],
    }
  }

  it('round-trips the input manifest losslessly', () => {
    const input = runtimeInput()
    const manifest = toFupanAttributeOutcomesInputManifest(input)
    expect(manifest.context).toEqual(MANIFEST_CONTEXT)
    expect(manifest.data.schema_version).toBe(OUTCOME_ATTRIBUTION_REQUEST_SCHEMA_VERSION)
    expect(manifest.data.dataset_kind).toBe('SYNTHETIC_CONFORMANCE')
    expect(manifest.data.policy.minimum_confirmed_sample).toBe(2)
    expect(manifest.data.exposures[0]?.evidence_refs[0]?.tenant_id).toBe(TENANT_ID)
    const restored = fromFupanAttributeOutcomesInputManifest(manifest)
    expect(restored.context).toEqual(input.context)
    expect(restored.data).toEqual(input.data)
    expect(restored.evidenceRefs).toEqual(input.evidenceRefs)
  })

  it('round-trips all four result states losslessly', () => {
    for (const status of ['completed', 'needs_review', 'stopped', 'failed'] as const) {
      const result = fupanAttributeOutcomesResultSchema.parse(baseResult(status))
      const manifest = toFupanAttributeOutcomesResultManifest(result)
      expect(manifest.skill_id).toBe(FUPAN_ATTRIBUTION_SKILL_ID)
      expect(manifest.next_handoffs).toEqual([])
      if (status === 'completed' || status === 'needs_review') {
        const artifact = manifest.data.outcome_attribution as Record<string, unknown>
        expect(artifact.analysis_mode).toBe('DESCRIPTIVE_ASSOCIATION')
        expect(artifact.causal_claim_allowed).toBe(false)
      } else {
        expect(manifest.data).toEqual({})
        expect(manifest.evidence_refs).toEqual([])
      }
      expect(fromFupanAttributeOutcomesResultManifest(manifest)).toEqual(result)
    }
  })

  it('rejects manifests that break tenant or evidence closure', () => {
    const manifest = toFupanAttributeOutcomesInputManifest(runtimeInput())
    const crossTenant = structuredClone(manifest)
    crossTenant.data.tenant_id = OTHER_TENANT_ID
    expect(() => fromFupanAttributeOutcomesInputManifest(crossTenant)).toThrow()

    const missingEnvelopeRef = structuredClone(manifest)
    missingEnvelopeRef.evidence_refs = []
    expect(() => fromFupanAttributeOutcomesInputManifest(missingEnvelopeRef)).toThrow()
  })

  it('rejects stopped/failed manifests carrying evidence refs at the adapter boundary', () => {
    for (const status of ['stopped', 'failed'] as const) {
      const poisoned = toFupanAttributeOutcomesResultManifest(baseResult('completed'))
      poisoned.status = status
      poisoned.data = {}
      if (status === 'failed') {
        poisoned.error = { code: 'INVALID_INPUT', message: 'outcome attribution request is invalid', retryable: false }
      }
      expect(poisoned.evidence_refs).toHaveLength(1)
      expect(() => fromFupanAttributeOutcomesResultManifest(poisoned)).toThrow()
    }
  })

  it('rejects input manifests whose product profile binding conflicts with context', () => {
    const manifest = toFupanAttributeOutcomesInputManifest(runtimeInput())
    manifest.data.exposures[0]!.dimensions.product_profile!.version = 'profile/2'
    expect(() => fromFupanAttributeOutcomesInputManifest(manifest)).toThrow()
  })
})

describe('compareAgentDateTimes', () => {
  it('orders instants across offsets without wall-clock access', () => {
    expect(compareAgentDateTimes('2026-08-13T10:00:00.000Z', '2026-08-13T10:00:00.000Z')).toBe(0)
    expect(compareAgentDateTimes('2026-08-13T10:00:00+02:00', '2026-08-13T09:00:00.000Z')).toBeLessThan(0)
    expect(compareAgentDateTimes('2026-08-13T12:00:00+08:00', '2026-08-13T04:00:00.000Z')).toBe(0)
    expect(compareAgentDateTimes('2026-08-13T10:00:00.001Z', '2026-08-13T10:00:00.000Z')).toBeGreaterThan(0)
    expect(compareAgentDateTimes('2026-03-01T00:00:00.000Z', '2026-02-28T23:59:59.999Z')).toBeGreaterThan(0)
  })
})
