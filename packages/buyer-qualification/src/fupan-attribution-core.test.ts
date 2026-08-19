import { describe, expect, it } from 'vitest'

import {
  agentStableStringify,
  computeAttributionPolicyFingerprint,
  computeClassifiedOutcomeFingerprint,
  computeOutcomeAttributionFingerprint,
  deriveAttributionArtifactClosure,
  fromFupanAttributeOutcomesInputManifest,
  fromFupanAttributeOutcomesResultManifest,
  fupanAttributeOutcomesInputManifestSchema,
  fupanAttributeOutcomesResultManifestSchema,
  toFupanAttributeOutcomesInputManifest,
  toFupanAttributeOutcomesResultManifest,
  type AgentEvidenceRef,
  type AgentRunContext,
  type FupanAttributeOutcomesResult,
  type OutcomeAttribution,
  type OutcomeAttributionRequest,
} from '@aivoya/contracts'

import {
  FUPAN_ATTRIBUTION_ARTIFACT_SCHEMA_VERSION,
  FUPAN_ATTRIBUTION_ARTIFACT_VERSION,
  FUPAN_ATTRIBUTION_MODULE_VERSION,
  FUPAN_ATTRIBUTION_PROMPT_VERSION,
  attributeFupanOutcomes,
  evaluateFupanOutcomeAttribution,
  runFupanAttributeOutcomes,
} from './fupan-attribution-core.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '99999999-9999-4999-8999-999999999999'
const LEAD_ID = '22222222-2222-4222-8222-222222222222'
const CONTACT_ID = '33333333-3333-4333-8333-333333333333'
const HASH_B = 'b'.repeat(64)
const EVALUATED_AT = '2026-08-13T10:00:00.000Z'
const WINDOW = { start: '2026-08-01T00:00:00.000Z', end: '2026-08-13T00:00:00.000Z' } as const
const EXPOSED_AT = '2026-08-05T09:00:00.000Z'
const OUTCOME_AT = '2026-08-06T09:00:00.000Z'

function fingerprintOf(seed: string): string {
  return seed.repeat(64).slice(0, 64).replaceAll(/[^0-9a-f]/g, 'f')
}

function context(overrides: Record<string, unknown> = {}): AgentRunContext {
  return {
    tenantId: TENANT_ID,
    actorId: '22222222-2222-4222-8222-222222222222',
    agentId: 'fupan',
    agentRunId: '33333333-3333-4333-8333-333333333333',
    skillRunId: '44444444-4444-4444-8444-444444444444',
    productProfileVersion: 'profile/1',
    productProfileFingerprint: HASH_B,
    idempotencyKey: 'fupan-attribution-core-1',
    asOf: EVALUATED_AT,
    ...overrides,
  } as AgentRunContext
}

function evidence(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    tenantId: TENANT_ID,
    referenceKind: 'interaction_event',
    sourceType: 'interaction_event',
    sourceId: `event-${id}`,
    claim: 'Synthetic conformance interaction evidence.',
    capturedAt: OUTCOME_AT,
    confidence: 1,
    ...overrides,
  }
}

function humanReviewEvidence(id: string, outcomeFingerprint: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    tenantId: TENANT_ID,
    referenceKind: 'human_review',
    sourceType: 'human',
    sourceId: outcomeFingerprint,
    claim: 'Synthetic human review approval.',
    capturedAt: OUTCOME_AT,
    confidence: 1,
    ...overrides,
  }
}

function policy(overrides: Record<string, unknown> = {}) {
  const value = {
    version: 'policy/1',
    minimumConfirmedSample: 2,
    requiredDimensions: ['buyerSegment', 'channel'],
    uncertaintyMethod: 'DESCRIPTIVE_REASON_CODES',
    ...overrides,
  }
  return { ...value, fingerprint: computeAttributionPolicyFingerprint(value) }
}

function outcome(seed: string, outcomeType: string, overrides: Record<string, unknown> = {}) {
  const reviewResolution = (overrides.reviewResolution ?? 'NOT_REQUIRED') as string
  const reviewEvidenceId = overrides.reviewEvidenceId as string | null | undefined
  const canonicalBase = {
    schemaVersion: 'classified-outcome/v1',
    version: 'outcome/1',
    tenantId: TENANT_ID,
    sourceEventId: `event-${seed}`,
    sourceEventFingerprint: fingerprintOf(`source-${seed}`),
    leadId: LEAD_ID,
    contactId: CONTACT_ID,
    channel: 'email',
    sourceOutcomeType: outcomeType === 'POSITIVE_REPLY' ? 'REPLIED' : outcomeType,
    outcomeType,
    intentSignal: outcomeType === 'REPLIED' || outcomeType === 'POSITIVE_REPLY' ? 'POSITIVE' : 'NOT_APPLICABLE',
    language: 'und',
    stopSequenceSignal: 'UNKNOWN',
    confidence: 1,
    observedAt: OUTCOME_AT,
    evidenceIds: [`evidence-${seed}`],
    reviewRequired: reviewResolution !== 'NOT_REQUIRED',
    reviewReasonCodes: reviewResolution === 'NOT_REQUIRED' ? [] : ['REVIEW_REQUIRED'],
  }
  const canonical = {
    ...canonicalBase,
    ...(overrides.observedAt === undefined ? {} : { observedAt: overrides.observedAt }),
    ...(overrides.version === undefined ? {} : { version: overrides.version }),
    ...(overrides.sourceEventId === undefined ? {} : { sourceEventId: overrides.sourceEventId }),
    ...(overrides.sourceEventFingerprint === undefined ? {} : { sourceEventFingerprint: overrides.sourceEventFingerprint }),
    ...(overrides.outcomeType === undefined ? {} : { outcomeType: overrides.outcomeType }),
    ...(overrides.outcomeType === undefined ? {} : {
      sourceOutcomeType: overrides.outcomeType === 'POSITIVE_REPLY' ? 'REPLIED' : overrides.outcomeType,
    }),
    ...(overrides.reviewRequired === undefined ? {} : { reviewRequired: overrides.reviewRequired }),
    ...(overrides.reviewReasonCodes === undefined ? {} : { reviewReasonCodes: overrides.reviewReasonCodes }),
    ...(overrides.evidenceIds === undefined ? {} : { evidenceIds: overrides.evidenceIds }),
  }
  const canonicalWithFingerprint = {
    ...canonical,
    fingerprint: computeClassifiedOutcomeFingerprint(canonical),
  }
  return {
    classifiedOutcome: canonicalWithFingerprint,
    schemaVersion: 'classified-outcome/v1',
    version: canonicalWithFingerprint.version,
    fingerprint: canonicalWithFingerprint.fingerprint,
    outcomeType: canonicalWithFingerprint.outcomeType,
    observedAt: canonicalWithFingerprint.observedAt,
    reviewResolution,
    ...(reviewEvidenceId === undefined ? {} : { reviewEvidenceId }),
  }
}

function dimensionValue(value: string, overrides: Record<string, unknown> = {}) {
  return { value, version: `${value}/1`, fingerprint: HASH_B, ...overrides }
}

function allDimensions(segment: string, overrides: Record<string, unknown> = {}) {
  return {
    productProfile: dimensionValue('profile-a', { version: 'profile/1' }),
    buyerSegment: dimensionValue(segment),
    scoreBand: dimensionValue('band-60-80'),
    evidenceQualityBand: dimensionValue('band-high'),
    offer: dimensionValue('offer-1'),
    contentVariant: dimensionValue('variant-a'),
    sequenceStep: dimensionValue('step-1'),
    channel: { value: 'email', version: 'channel/1', fingerprint: HASH_B },
    scheduleBucket: dimensionValue('weekday-am'),
    ...overrides,
  }
}

function exposure(id: string, segment: string, outcomes: unknown[], overrides: Record<string, unknown> = {}) {
  const evidenceIds = (overrides.evidenceIds as string[] | undefined) ?? [`evidence-${id}`]
  const evidenceRefs = (overrides.evidenceRefs as AgentEvidenceRef[] | undefined) ?? [evidence(`evidence-${id}`, { sourceId: `event-${id}` })]
  const normalizedOutcomes = (outcomes as Array<Record<string, unknown>>).map((entry) => {
    const canonical = entry.classifiedOutcome as Record<string, unknown>
    const reviewEvidenceId = entry.reviewEvidenceId as string | undefined
    const canonicalWithoutFingerprint = {
      ...canonical,
      sourceEventId: `event-${id}`,
      evidenceIds: [...new Set([...evidenceIds, ...(reviewEvidenceId ? [reviewEvidenceId] : [])])],
    }
    const complete = {
      ...canonicalWithoutFingerprint,
      fingerprint: computeClassifiedOutcomeFingerprint(canonicalWithoutFingerprint),
    }
    return {
      ...entry,
      classifiedOutcome: complete,
      version: complete.version,
      fingerprint: complete.fingerprint,
      outcomeType: complete.outcomeType,
      observedAt: complete.observedAt,
    }
  })
  return {
    exposureId: `exposure-${id}`,
    leadId: LEAD_ID,
    contactId: CONTACT_ID,
    exposedAt: EXPOSED_AT,
    outcomes: normalizedOutcomes,
    dimensions: allDimensions(segment),
    approval: { id: `approval-${id}`, version: 'approval/1', fingerprint: HASH_B },
    send: { id: `send-${id}`, version: 'send/1', fingerprint: HASH_B },
    evidenceIds,
    evidenceRefs,
    ...overrides,
  }
}

function baseExposures() {
  return [
    exposure('e1', 'segment-a', [outcome('1', 'REPLIED')]),
    exposure('e2', 'segment-a', [outcome('2', 'REPLIED'), outcome('3', 'CLICKED')]),
    exposure('e3', 'segment-b', [outcome('4', 'NO_RESPONSE')]),
    exposure('e4', 'segment-b', [outcome('5', 'CLICKED')]),
  ]
}

function request(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 'outcome-attribution-request/v1',
    tenantId: TENANT_ID,
    evaluatedAt: EVALUATED_AT,
    window: { ...WINDOW },
    datasetKind: 'SYNTHETIC_CONFORMANCE',
    policy: policy(),
    exposures: baseExposures(),
    ...overrides,
  }
}

function envelopeRefs(requestValue: ReturnType<typeof request>): AgentEvidenceRef[] {
  return requestValue.exposures.flatMap((entry) => entry.evidenceRefs) as AgentEvidenceRef[]
}

function run(overrides: Record<string, unknown> = {}, refs?: AgentEvidenceRef[]) {
  const requestValue = request(overrides)
  return attributeFupanOutcomes(context(), requestValue, refs ?? envelopeRefs(requestValue))
}

function artifactOf(result: FupanAttributeOutcomesResult): OutcomeAttribution {
  return result.data.outcomeAttribution as OutcomeAttribution
}

function expectEmptyTerminal(result: FupanAttributeOutcomesResult) {
  expect(result.data).toEqual({})
  expect(result.evidenceRefs).toEqual([])
  expect(result.nextHandoffs).toEqual([])
  expect(result.skillId).toBe('fupan/attribute-outcomes')
  expect(result.telemetry).toEqual({
    durationMs: 0,
    toolCalls: 0,
    modelVersion: 'deterministic',
    promptVersion: FUPAN_ATTRIBUTION_PROMPT_VERSION,
  })
}

function expectedObservation(
  dimension: string,
  level: string,
  outcomeType: string,
  denominator: number,
  numerator: number,
  confirmed: number,
) {
  return {
    dimension,
    level,
    outcomeType,
    denominator,
    numerator,
    observedRate: denominator === 0 ? 0 : numerator / denominator,
    coverage: confirmed === 0 ? 0 : denominator / confirmed,
    uncertaintyReasons: [],
  }
}

describe('fupan attribute-outcomes pure core', () => {
  it('closes every aggregate through the shared lineage/policy derivation', () => {
    const artifact = artifactOf(run())
    const closure = deriveAttributionArtifactClosure(artifact.exposureLineage, artifact.policy)
    expect(artifact.sampleLedger).toEqual(closure.ledger)
    expect(artifact.outcomeCounts).toEqual(closure.outcomeCounts)
    expect(artifact.observations).toEqual(closure.observations)
    expect(artifact.missingnessByField).toEqual(closure.missingnessByField)
    expect(artifact.reviewRequired).toBe(closure.reviewRequired)
    expect(artifact.reviewReasonCodes).toEqual(closure.reviewReasonCodes)
    expect(artifact.exposureLineage.map((entry) => entry.ledgerCategory)).toEqual(
      closure.categories.map((entry) => entry.ledgerCategory),
    )
  })

  it('completes the synthetic descriptive fixture with exact ledger, observations, and lineage', () => {
    const result = run()
    expect(result.status).toBe('completed')
    expect(result.error).toBeUndefined()
    const artifact = artifactOf(result)
    expect(artifact.schemaVersion).toBe(FUPAN_ATTRIBUTION_ARTIFACT_SCHEMA_VERSION)
    expect(artifact.version).toBe(FUPAN_ATTRIBUTION_ARTIFACT_VERSION)
    expect(artifact.analysisMode).toBe('DESCRIPTIVE_ASSOCIATION')
    expect(artifact.causalClaimAllowed).toBe(false)
    expect(artifact.dataset).toEqual({
      datasetKind: 'SYNTHETIC_CONFORMANCE',
      exposureCount: 4,
      datasetFingerprint: artifact.dataset.datasetFingerprint,
    })
    expect(artifact.sampleLedger).toEqual({
      totalExposures: 4,
      confirmedIncluded: 4,
      unattributed: 0,
      missingOutcome: 0,
      unknownOutcome: 0,
      pendingReview: 0,
      rejectedReview: 0,
      historicallyStale: 0,
    })
    const countFor = (type: string) => artifact.outcomeCounts.find((count) => count.outcomeType === type)?.count
    expect(countFor('REPLIED')).toBe(2)
    expect(countFor('CLICKED')).toBe(2)
    expect(countFor('NO_RESPONSE')).toBe(1)
    expect(countFor('UNKNOWN')).toBe(0)
    expect(artifact.outcomeCounts.reduce((sum, count) => sum + count.count, 0)).toBe(5)

    const sharedLevels: Array<[string, string]> = [
      ['channel', 'email'],
      ['contentVariant', 'variant-a'],
      ['evidenceQualityBand', 'band-high'],
      ['offer', 'offer-1'],
      ['productProfile', 'profile-a'],
      ['scheduleBucket', 'weekday-am'],
      ['scoreBand', 'band-60-80'],
      ['sequenceStep', 'step-1'],
    ]
    const expected = [
      expectedObservation('buyerSegment', 'segment-a', 'CLICKED', 2, 1, 4),
      expectedObservation('buyerSegment', 'segment-a', 'REPLIED', 2, 2, 4),
      expectedObservation('buyerSegment', 'segment-b', 'CLICKED', 2, 1, 4),
      expectedObservation('buyerSegment', 'segment-b', 'NO_RESPONSE', 2, 1, 4),
      ...sharedLevels.flatMap(([dimension, level]) => [
        expectedObservation(dimension, level, 'CLICKED', 4, 2, 4),
        expectedObservation(dimension, level, 'NO_RESPONSE', 4, 1, 4),
        expectedObservation(dimension, level, 'REPLIED', 4, 2, 4),
      ]),
    ]
    expect(artifact.observations).toEqual(expected)
    expect(artifact.missingnessByField).toEqual([
      ['buyerSegment', 'channel', 'contentVariant', 'evidenceQualityBand', 'offer', 'productProfile', 'scheduleBucket', 'scoreBand', 'sequenceStep']
        .map((field) => ({ field, missingCount: 0, totalCount: 4 })),
    ].flat())
    expect(artifact.exposureLineage.map((entry) => [entry.exposureId, entry.ledgerCategory])).toEqual([
      ['exposure-e1', 'CONFIRMED_INCLUDED'],
      ['exposure-e2', 'CONFIRMED_INCLUDED'],
      ['exposure-e3', 'CONFIRMED_INCLUDED'],
      ['exposure-e4', 'CONFIRMED_INCLUDED'],
    ])
    expect(artifact.reviewRequired).toBe(false)
    expect(artifact.reviewReasonCodes).toEqual([])
    expect(artifact.fingerprint).toBe(computeOutcomeAttributionFingerprint(artifact))
    expect(result.evidenceRefs.map((ref) => ref.id)).toEqual([
      'evidence-e1', 'evidence-e2', 'evidence-e3', 'evidence-e4',
    ])
  })

  it('keeps module identity constants stable', () => {
    expect(FUPAN_ATTRIBUTION_MODULE_VERSION).toBe('fupan-runtime/1')
    expect(FUPAN_ATTRIBUTION_ARTIFACT_SCHEMA_VERSION).toBe('outcome-attribution/v1')
    expect(FUPAN_ATTRIBUTION_ARTIFACT_VERSION).toBe('attribution/1')
    expect(FUPAN_ATTRIBUTION_PROMPT_VERSION).toBe('fupan/attribute-outcomes/v1')
    expect(evaluateFupanOutcomeAttribution).toBe(attributeFupanOutcomes)
    expect(runFupanAttributeOutcomes).toBe(attributeFupanOutcomes)
  })

  it('routes pending review to needs_review and excludes it from confirmed metrics', () => {
    const exposures = baseExposures()
    exposures[3] = exposure('e4', 'segment-b', [outcome('5', 'WIN', { reviewResolution: 'PENDING' })])
    const result = run({ exposures })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger).toMatchObject({
      totalExposures: 4,
      confirmedIncluded: 3,
      pendingReview: 1,
    })
    expect(artifact.reviewReasonCodes).toEqual(['PENDING_REVIEW_OUTCOMES', 'UNCERTAIN_OBSERVATIONS'])
    expect(artifact.exposureLineage[3]?.ledgerCategory).toBe('PENDING_REVIEW')
    const segmentBObservations = artifact.observations.filter((entry) => entry.level === 'segment-b')
    expect(segmentBObservations).toEqual([
      { ...expectedObservation('buyerSegment', 'segment-b', 'NO_RESPONSE', 1, 1, 3), uncertaintyReasons: ['BELOW_POLICY_SAMPLE'] },
    ])
  })

  it('retains unresolved siblings when a confirmed outcome shares one exposure', () => {
    const exposures = baseExposures()
    exposures[3] = exposure('e4', 'segment-b', [
      outcome('5', 'CLICKED'),
      outcome('6', 'WIN', { reviewResolution: 'PENDING' }),
    ], { dimensions: allDimensions('segment-b') })
    const result = run({ exposures })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger).toMatchObject({ confirmedIncluded: 4, pendingReview: 1 })
    expect(artifact.exposureLineage[3]?.ledgerCategory).toBe('CONFIRMED_INCLUDED')
    expect(artifact.outcomeCounts.find((entry) => entry.outcomeType === 'WIN')?.count).toBe(1)
    expect(artifact.observations).toContainEqual(expectedObservation('buyerSegment', 'segment-b', 'CLICKED', 2, 1, 4))
    expect(artifact.reviewReasonCodes).toContain('MIXED_UNRESOLVED_OUTCOMES')
  })

  it('retains APPROVED and PENDING siblings without completing the result', () => {
    const exposures = baseExposures()
    const mixed = exposure('e4', 'segment-b', [
      outcome('5', 'WIN', { reviewResolution: 'APPROVED', reviewEvidenceId: 'review-e4' }),
      outcome('6', 'WIN', { reviewResolution: 'PENDING' }),
    ], {
      evidenceIds: ['evidence-e4', 'review-e4'],
      evidenceRefs: [
        evidence('evidence-e4', { sourceId: 'event-e4' }),
        humanReviewEvidence('review-e4', '0'.repeat(64)),
      ],
    })
    const approvedFingerprint = (mixed.outcomes[0] as Record<string, unknown>)
      .classifiedOutcome as Record<string, unknown>
    mixed.evidenceRefs[1] = humanReviewEvidence('review-e4', approvedFingerprint.fingerprint as string)
    exposures[3] = mixed

    const result = run({ exposures })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger).toMatchObject({ confirmedIncluded: 4, pendingReview: 1 })
    expect(artifact.exposureLineage[3]?.ledgerCategory).toBe('CONFIRMED_INCLUDED')
    expect(artifact.reviewReasonCodes).toContain('MIXED_UNRESOLVED_OUTCOMES')
    expect(artifact.reviewReasonCodes).toContain('PENDING_REVIEW_OUTCOMES')
  })

  it('retains multiple mixed unresolved outcomes in one deterministic ledger', () => {
    const exposures = baseExposures()
    exposures[1] = exposure('e2', 'segment-a', [
      outcome('2', 'CLICKED'),
      outcome('3', 'UNKNOWN'),
    ])
    const mixed = exposure('e4', 'segment-b', [
      outcome('5', 'WIN', { reviewResolution: 'APPROVED', reviewEvidenceId: 'review-e4' }),
      outcome('6', 'WIN', { reviewResolution: 'PENDING' }),
    ], {
      evidenceIds: ['evidence-e4', 'review-e4'],
      evidenceRefs: [
        evidence('evidence-e4', { sourceId: 'event-e4' }),
        humanReviewEvidence('review-e4', '0'.repeat(64)),
      ],
    })
    const approvedFingerprint = (mixed.outcomes[0] as Record<string, unknown>)
      .classifiedOutcome as Record<string, unknown>
    mixed.evidenceRefs[1] = humanReviewEvidence('review-e4', approvedFingerprint.fingerprint as string)
    exposures[3] = mixed

    const result = run({ exposures })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger).toMatchObject({ confirmedIncluded: 4, pendingReview: 1, unknownOutcome: 1 })
    expect(artifact.reviewReasonCodes).toEqual(expect.arrayContaining([
      'MIXED_UNRESOLVED_OUTCOMES',
      'PENDING_REVIEW_OUTCOMES',
      'UNKNOWN_OUTCOMES_PRESENT',
    ]))
  })

  it('retains UNKNOWN siblings without treating them as false or no response', () => {
    const exposures = baseExposures()
    exposures[3] = exposure('e4', 'segment-b', [
      outcome('5', 'CLICKED'),
      outcome('6', 'UNKNOWN'),
    ], { dimensions: allDimensions('segment-b') })
    const result = run({ exposures })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger).toMatchObject({ confirmedIncluded: 4, unknownOutcome: 1 })
    expect(artifact.exposureLineage[3]?.ledgerCategory).toBe('CONFIRMED_INCLUDED')
    expect(artifact.outcomeCounts.find((entry) => entry.outcomeType === 'UNKNOWN')?.count).toBe(1)
    expect(artifact.outcomeCounts.find((entry) => entry.outcomeType === 'NO_RESPONSE')?.count).toBe(1)
    expect(artifact.reviewReasonCodes).toContain('MIXED_UNRESOLVED_OUTCOMES')
  })

  it('includes WIN outcomes only with exact human-review binding', () => {
    const exposures = baseExposures()
    const approved = exposure('e4', 'segment-b', [
      outcome('5', 'WIN', { reviewResolution: 'APPROVED', reviewEvidenceId: 'review-e4' }),
    ], {
      evidenceIds: ['evidence-e4', 'review-e4'],
      dimensions: allDimensions('segment-b'),
    })
    const approvedFingerprint = (approved.outcomes[0] as Record<string, unknown>)
      .classifiedOutcome as Record<string, unknown>
    approved.evidenceRefs = [
      evidence('evidence-e4', { sourceId: 'event-e4' }),
      humanReviewEvidence('review-e4', approvedFingerprint.fingerprint as string),
    ]
    exposures[3] = approved
    const result = run({ exposures })
    expect(result.status).toBe('completed')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger.confirmedIncluded).toBe(4)
    expect(artifact.outcomeCounts.find((count) => count.outcomeType === 'WIN')?.count).toBe(1)
    expect(artifact.observations).toContainEqual(
      expectedObservation('buyerSegment', 'segment-b', 'WIN', 2, 1, 4),
    )
    expect(result.evidenceRefs.map((ref) => ref.id)).toContain('review-e4')
  })

  it('keeps UNKNOWN outcomes distinct and review-visible', () => {
    const exposures = baseExposures()
    exposures[3] = exposure('e4', 'segment-b', [outcome('5', 'UNKNOWN')])
    const result = run({ exposures })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger).toMatchObject({ confirmedIncluded: 3, unknownOutcome: 1 })
    expect(artifact.reviewReasonCodes).toEqual(['UNCERTAIN_OBSERVATIONS', 'UNKNOWN_OUTCOMES_PRESENT'])
    expect(artifact.outcomeCounts.find((count) => count.outcomeType === 'UNKNOWN')?.count).toBe(1)
  })

  it('never infers missing outcome data as NO_RESPONSE', () => {
    const exposures = baseExposures()
    exposures[3] = exposure('e4', 'segment-b', [])
    const result = run({ exposures })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger).toMatchObject({ confirmedIncluded: 3, missingOutcome: 1 })
    expect(artifact.reviewReasonCodes).toEqual(['MISSING_OUTCOME_DATA', 'UNCERTAIN_OBSERVATIONS'])
    expect(artifact.outcomeCounts.find((count) => count.outcomeType === 'NO_RESPONSE')?.count).toBe(1)
    expect(artifact.exposureLineage[3]?.ledgerCategory).toBe('MISSING_OUTCOME')
  })

  it('retains unattributed exposures missing required dimensions', () => {
    const exposures = baseExposures()
    const dimensions = allDimensions('segment-b') as Record<string, unknown>
    delete dimensions.buyerSegment
    exposures[3] = exposure('e4', 'segment-b', [outcome('5', 'CLICKED')], { dimensions })
    const result = run({ exposures })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger).toMatchObject({ confirmedIncluded: 3, unattributed: 1 })
    expect(artifact.reviewReasonCodes).toEqual(['UNATTRIBUTED_EXPOSURES', 'UNCERTAIN_OBSERVATIONS'])
    expect(artifact.exposureLineage[3]?.ledgerCategory).toBe('UNATTRIBUTED')
    expect(artifact.observations.some((entry) => entry.level === 'segment-b' && entry.outcomeType === 'CLICKED')).toBe(false)
    expect(artifact.missingnessByField.find((entry) => entry.field === 'buyerSegment')).toEqual({
      field: 'buyerSegment',
      missingCount: 1,
      totalCount: 4,
    })
  })

  it('routes optional descriptive missingness to needs_review', () => {
    const exposures = baseExposures()
    const dimensions = allDimensions('segment-b') as Record<string, unknown>
    delete dimensions.offer
    exposures[3] = exposure('e4', 'segment-b', [outcome('5', 'CLICKED')], { dimensions })
    const result = run({ exposures })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger.confirmedIncluded).toBe(4)
    expect(artifact.reviewReasonCodes).toContain('NON_CRITICAL_MISSINGNESS')
  })

  it('retains several optional missing dimensions as review-visible uncertainty', () => {
    const exposures = baseExposures()
    const dimensions = allDimensions('segment-b') as Record<string, unknown>
    delete dimensions.scoreBand
    delete dimensions.offer
    delete dimensions.contentVariant
    exposures[3] = exposure('e4', 'segment-b', [outcome('5', 'CLICKED')], { dimensions })
    const result = run({ exposures })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger.confirmedIncluded).toBe(4)
    expect(artifact.reviewReasonCodes).toEqual(expect.arrayContaining(['NON_CRITICAL_MISSINGNESS']))
  })

  it('retains all optional dimensions missing while required dimensions still join', () => {
    const exposures = baseExposures()
    const dimensions = allDimensions('segment-b') as Record<string, unknown>
    for (const field of [
      'productProfile', 'scoreBand', 'evidenceQualityBand', 'offer',
      'contentVariant', 'sequenceStep', 'scheduleBucket',
    ]) delete dimensions[field]
    exposures[3] = exposure('e4', 'segment-b', [outcome('5', 'CLICKED')], { dimensions })
    const result = run({ exposures })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger).toMatchObject({ confirmedIncluded: 4 })
    expect(artifact.reviewReasonCodes).toContain('NON_CRITICAL_MISSINGNESS')
  })

  it('flags non-critical historical staleness without erasing later-expiring evidence', () => {
    const staleExposures = baseExposures()
    staleExposures[3] = exposure('e4', 'segment-b', [outcome('5', 'CLICKED')], {
      evidenceRefs: [evidence('evidence-e4', { sourceId: 'event-e4', expiresAt: '2026-08-05T00:00:00.000Z' })],
    })
    const stale = run({ exposures: staleExposures })
    expect(stale.status).toBe('needs_review')
    const staleArtifact = artifactOf(stale)
    expect(staleArtifact.sampleLedger).toMatchObject({ confirmedIncluded: 3, historicallyStale: 1 })
    expect(staleArtifact.reviewReasonCodes).toEqual(['NON_CRITICAL_HISTORICAL_STALE', 'UNCERTAIN_OBSERVATIONS'])
    expect(staleArtifact.exposureLineage[3]?.ledgerCategory).toBe('HISTORICALLY_STALE')

    // Evidence expiring after the event but before analysis stays current.
    const currentExposures = baseExposures()
    currentExposures[3] = exposure('e4', 'segment-b', [outcome('5', 'CLICKED')], {
      evidenceRefs: [evidence('evidence-e4', { sourceId: 'event-e4', expiresAt: '2026-08-10T00:00:00.000Z' })],
    })
    const current = run({ exposures: currentExposures })
    expect(current.status).toBe('completed')
  })

  it('flags per-level samples below the policy as uncertainty', () => {
    const result = run({ policy: policy({ minimumConfirmedSample: 3 }) })
    expect(result.status).toBe('needs_review')
    const artifact = artifactOf(result)
    expect(artifact.sampleLedger.confirmedIncluded).toBe(4)
    expect(artifact.reviewReasonCodes).toEqual(['UNCERTAIN_OBSERVATIONS'])
    expect(artifact.observations.filter((entry) => entry.dimension === 'buyerSegment')).toEqual([
      { ...expectedObservation('buyerSegment', 'segment-a', 'CLICKED', 2, 1, 4), uncertaintyReasons: ['BELOW_POLICY_SAMPLE'] },
      { ...expectedObservation('buyerSegment', 'segment-a', 'REPLIED', 2, 2, 4), uncertaintyReasons: ['BELOW_POLICY_SAMPLE'] },
      { ...expectedObservation('buyerSegment', 'segment-b', 'CLICKED', 2, 1, 4), uncertaintyReasons: ['BELOW_POLICY_SAMPLE'] },
      { ...expectedObservation('buyerSegment', 'segment-b', 'NO_RESPONSE', 2, 1, 4), uncertaintyReasons: ['BELOW_POLICY_SAMPLE'] },
    ])
  })

  it.each([
    ['insufficient confirmed sample', { policy: policy({ minimumConfirmedSample: 10 }) }],
    ['future event', {
      exposures: [exposure('e1', 'segment-a', [outcome('1', 'REPLIED')], { exposedAt: '2026-08-13T11:00:00.000Z' })],
    }],
    ['out-of-window event', {
      exposures: [exposure('e1', 'segment-a', [outcome('1', 'REPLIED')], { exposedAt: '2026-07-01T00:00:00.000Z' })],
    }],
    ['policy fingerprint conflict', { policy: { ...policy(), fingerprint: '0'.repeat(64) } }],
    ['version conflict', { schemaVersion: 'outcome-attribution-request/v2' }],
  ])('stops with empty outputs on %s', (_label, overrides) => {
    const result = run(overrides)
    expect(result.status).toBe('stopped')
    expect(result.error).toBeUndefined()
    expectEmptyTerminal(result)
  })

  it.each([
    ['future captured evidence', { capturedAt: '2026-08-14T00:00:00.000Z' }],
    ['future observed evidence', { observedAt: '2026-08-14T00:00:00.000Z' }],
  ])('stops on %s', (_label, evidenceOverrides) => {
    const exposures = baseExposures()
    exposures[0] = exposure('e1', 'segment-a', [outcome('1', 'REPLIED')], {
      evidenceRefs: [evidence('evidence-e1', { sourceId: 'event-e1', ...evidenceOverrides })],
    })
    const result = run({ exposures })
    expect(result.status).toBe('stopped')
    expectEmptyTerminal(result)
  })

  it('stops on critical historical stale evidence', () => {
    const exposures = baseExposures()
    exposures[3] = exposure('e4', 'segment-b', [outcome('5', 'CLICKED')], {
      evidenceRefs: [evidence('evidence-e4', { sourceId: 'event-e4', expiresAt: '2026-08-05T00:00:00.000Z', critical: true })],
    })
    const result = run({ exposures })
    expect(result.status).toBe('stopped')
    expectEmptyTerminal(result)
  })

  it('stops on tenant mismatch and envelope evidence closure failures', () => {
    const crossTenant = attributeFupanOutcomes(context({ tenantId: OTHER_TENANT_ID }), request(), envelopeRefs(request()))
    expect(crossTenant.status).toBe('stopped')
    expectEmptyTerminal(crossTenant)

    const missingEnvelope = run({}, envelopeRefs(request()).slice(0, 3))
    expect(missingEnvelope.status).toBe('stopped')
    expectEmptyTerminal(missingEnvelope)

    const noInteraction = baseExposures()
    noInteraction[0] = exposure('e1', 'segment-a', [outcome('1', 'REPLIED')], {
      evidenceRefs: [evidence('evidence-e1', {
        referenceKind: 'human_review',
        sourceType: 'human',
      })],
    })
    const noInteractionResult = run({ exposures: noInteraction })
    expect(noInteractionResult.status).toBe('stopped')
    expectEmptyTerminal(noInteractionResult)
  })

  it.each([
    ['non-human review evidence', {
      evidenceIds: ['evidence-e4', 'review-e4'],
      evidenceRefs: [evidence('evidence-e4', { sourceId: 'event-e4' }), evidence('review-e4')],
    }],
    ['human review bound to another fingerprint', {
      evidenceIds: ['evidence-e4', 'review-e4'],
      evidenceRefs: [evidence('evidence-e4', { sourceId: 'event-e4' }), humanReviewEvidence('review-e4', fingerprintOf('9'))],
    }],
  ])('stops on manual-review provenance failure: %s', (_label, e4Overrides) => {
    const exposures = baseExposures()
    exposures[3] = exposure('e4', 'segment-b', [
      outcome('5', 'WIN', { reviewResolution: 'APPROVED', reviewEvidenceId: 'review-e4' }),
    ], e4Overrides)
    const result = run({ exposures })
    expect(result.status).toBe('stopped')
    expectEmptyTerminal(result)
  })

  it('fails closed with a safe error on malformed bounded input', () => {
    const malformed = attributeFupanOutcomes(context(), 'echo-me-not', [])
    expect(malformed.status).toBe('failed')
    expectEmptyTerminal(malformed)
    expect(malformed.error).toEqual({
      code: 'INVALID_OUTCOME_ATTRIBUTION_REQUEST',
      message: 'outcome attribution request is invalid',
      retryable: false,
    })
    expect(JSON.stringify(malformed)).not.toContain('echo-me-not')

    const unknownField = run({ unexpectedField: 'echo-me-not' })
    expect(unknownField.status).toBe('failed')
    expect(JSON.stringify(unknownField)).not.toContain('echo-me-not')
  })

  it('safe-fails when a schema-valid bounded request expands past 1 MiB output', () => {
    // 5,000 exposures are still within the frozen request bound; each
    // bounded claim keeps this deterministic case comfortably over 1 MiB.
    const oversizedExposures = Array.from({ length: 5_000 }, (_, index) => {
      const id = `large-${index}`
      return exposure(id, 'segment-a', [outcome(`large-${index}`, 'REPLIED')], {
        evidenceRefs: [evidence(`evidence-${id}`, {
          sourceId: `event-${id}`,
          claim: 'x'.repeat(1_000),
        })],
      })
    })
    const result = run({ exposures: oversizedExposures })
    expect(result.status).toBe('failed')
    expectEmptyTerminal(result)
    expect(JSON.stringify(result)).not.toContain('xxxxx')
  })

  it('keeps a large but sub-1MiB legal control completed', () => {
    const mediumExposures = Array.from({ length: 80 }, (_, index) => {
      const id = `medium-${index}`
      return exposure(id, 'segment-a', [outcome(id, 'REPLIED')], {
        evidenceRefs: [evidence(`evidence-${id}`, {
          sourceId: `event-${id}`,
          claim: 'x'.repeat(1_000),
        })],
      })
    })
    const result = run({ exposures: mediumExposures })
    expect(result.status).toBe('completed')
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThan(1_048_576)
  })

  it('stops on invalid or non-fupan context', () => {
    const wrongAgent = attributeFupanOutcomes(context({ agentId: 'zhibi' } as AgentRunContext), request(), envelopeRefs(request()))
    expect(wrongAgent.status).toBe('stopped')
    const malformedContext = attributeFupanOutcomes({ agentId: 'fupan' }, request(), [])
    expect(malformedContext.status).toBe('stopped')
  })

  it('accepts the Foundation input envelope form', () => {
    const requestValue = request()
    const result = attributeFupanOutcomes({
      context: context(),
      data: requestValue,
      evidenceRefs: envelopeRefs(requestValue),
    })
    expect(result.status).toBe('completed')
  })

  it('produces byte-semantic stable output under reordered inputs', () => {
    const first = run()

    const reorderedExposures = [...baseExposures()].reverse()
    const e2 = reorderedExposures.find((entry) => entry.exposureId === 'exposure-e2')
    if (e2) {
      e2.outcomes = [...e2.outcomes].reverse()
      const dimensions = e2.dimensions as Record<string, unknown>
      e2.dimensions = Object.fromEntries(Object.entries(dimensions).reverse())
    }
    const reordered = run({ exposures: reorderedExposures }, envelopeRefs(request({ exposures: reorderedExposures })).reverse())

    expect(agentStableStringify(reordered)).toBe(agentStableStringify(first))
    expect(reordered).toEqual(first)
  })

  it('changes the canonical fingerprint when any versioned input changes', () => {
    const baseline = artifactOf(run()).fingerprint
    const mutations: Array<Record<string, unknown>> = [
      { policy: policy({ version: 'policy/2' }) },
      { window: { start: '2026-08-02T00:00:00.000Z', end: WINDOW.end } },
      { evaluatedAt: '2026-08-13T12:00:00.000Z' },
      { exposures: [exposure('e1', 'segment-a', [outcome('7', 'REPLIED')]), ...baseExposures().slice(1)] },
      {
        exposures: [
          exposure('e1', 'segment-a', [outcome('1', 'REPLIED')], {
            dimensions: allDimensions('segment-a', { buyerSegment: dimensionValue('segment-a', { fingerprint: '1'.repeat(64) }) }),
          }),
          ...baseExposures().slice(1),
        ],
      },
      {
        exposures: [
          exposure('e1', 'segment-a', [outcome('1', 'REPLIED')], {
            approval: { id: 'approval-other', version: 'approval/1', fingerprint: HASH_B },
          }),
          ...baseExposures().slice(1),
        ],
      },
      { policy: policy({ requiredDimensions: ['buyerSegment'] }) },
    ]
    for (const mutation of mutations) {
      const result = run(mutation)
      expect(result.status).toBe('completed')
      expect(artifactOf(result).fingerprint).not.toBe(baseline)
    }
  })

  it('closes profile, identity, approval/send and evidence semantics', () => {
    const baseline = artifactOf(run()).fingerprint
    const profileMismatch = run({ exposures: [
      exposure('e1', 'segment-a', [outcome('1', 'REPLIED')], {
        dimensions: allDimensions('segment-a', {
          productProfile: dimensionValue('profile-a', { version: 'profile/2' }),
        }),
      }),
      ...baseExposures().slice(1),
    ] })
    expect(profileMismatch.status).toBe('stopped')

    const evidenceMutation = run({ exposures: baseExposures().map((entry, index) => index === 0
      ? exposure('e1', 'segment-a', [outcome('1', 'REPLIED')], {
        evidenceRefs: [evidence('evidence-e1', { sourceId: 'event-e1', claim: 'mutated immutable source claim' })],
      })
      : entry) })
    expect(evidenceMutation.status).toBe('completed')
    expect(artifactOf(evidenceMutation).fingerprint).not.toBe(baseline)

    for (const field of ['leadId', 'contactId'] as const) {
      const mutated = baseExposures()
      const canonical = (mutated[0]?.outcomes[0] as Record<string, unknown>).classifiedOutcome as Record<string, unknown>
      const changed = { ...canonical, [field]: field === 'leadId' ? OTHER_TENANT_ID : null }
      changed.fingerprint = computeClassifiedOutcomeFingerprint({ ...changed, fingerprint: undefined })
      ;(mutated[0]?.outcomes[0] as Record<string, unknown>).classifiedOutcome = changed
      const result = run({ exposures: mutated })
      expect(result.status).not.toBe('completed')
    }

    for (const field of ['approval', 'send'] as const) {
      const mutated = baseExposures()
      mutated[0] = exposure('e1', 'segment-a', [outcome('1', 'REPLIED')], { [field]: null })
      const result = run({ exposures: mutated })
      expect(result.status).not.toBe('completed')
    }
  })

  it('contains no causal, lift, winner, promotion, or recommendation language', () => {
    const forbidden = /causal|lift|winner|significan|counterfactual|promot|recommend|independent contribution/i
    const violations: string[] = []
    const visit = (value: unknown, keyPath: string[]): void => {
      if (typeof value === 'string') {
        if (forbidden.test(value) && !keyPath.includes('causalClaimAllowed')) {
          violations.push(`${keyPath.join('.')}: ${value}`)
        }
      } else if (Array.isArray(value)) {
        value.forEach((entry, index) => visit(entry, [...keyPath, String(index)]))
      } else if (value !== null && typeof value === 'object') {
        Object.entries(value as Record<string, unknown>).forEach(([key, entry]) => {
          if (key !== 'causalClaimAllowed' && forbidden.test(key)) violations.push(`key ${key}`)
          visit(entry, [...keyPath, key])
        })
      }
    }
    for (const result of [run(), run({ policy: policy({ minimumConfirmedSample: 3 }) })]) {
      visit(result, [])
      const artifact = artifactOf(result)
      expect(artifact.causalClaimAllowed).toBe(false)
      expect(artifact.analysisMode).toBe('DESCRIPTIVE_ASSOCIATION')
    }
    expect(violations).toEqual([])
  })
})

describe('fupan attribute-outcomes public manifest parity', () => {
  it('round-trips all four terminal states through the strict public manifest', () => {
    const results: FupanAttributeOutcomesResult[] = [
      run(),
      run({ policy: policy({ minimumConfirmedSample: 3 }) }),
      run({ policy: policy({ minimumConfirmedSample: 10 }) }),
      attributeFupanOutcomes(context(), 'malformed', []),
    ]
    expect(results.map((result) => result.status)).toEqual(['completed', 'needs_review', 'stopped', 'failed'])
    for (const result of results) {
      const manifest = toFupanAttributeOutcomesResultManifest(result)
      expect(fupanAttributeOutcomesResultManifestSchema.parse(manifest)).toBeTruthy()
      expect(fromFupanAttributeOutcomesResultManifest(manifest)).toEqual(result)
    }
  })

  it('round-trips the input manifest', () => {
    const requestValue = request()
    const input = {
      context: context(),
      data: requestValue,
      evidenceRefs: envelopeRefs(requestValue),
    }
    const manifest = toFupanAttributeOutcomesInputManifest(input)
    expect(fupanAttributeOutcomesInputManifestSchema.parse(manifest)).toBeTruthy()
    const restored = fromFupanAttributeOutcomesInputManifest(manifest)
    expect(restored.context).toEqual(input.context)
    expect(restored.evidenceRefs).toEqual(input.evidenceRefs)
    expect(restored.data).toEqual(requestValue as unknown as OutcomeAttributionRequest)
  })

  it('exports manifests accepted by the Fupan AJV skill schemas', async () => {
    const { default: Ajv2020 } = await import('../../agent-contracts/node_modules/ajv/dist/2020.js')
    const ajv = new Ajv2020({ allErrors: true, strict: true })
    ajv.addFormat('date-time', true)
    ajv.addFormat('uuid', true)
    const contractsRoot = new URL('../../agent-contracts/contracts/', import.meta.url)
    const sharedSchemaNames = [
      'evidence.schema.json', 'run-context.schema.json', 'skill-input.schema.json',
      'skill-result.schema.json', 'tool-error.schema.json',
      'fupan-outcome-attribution.schema.json', 'fupan-outcome-attribution-request.schema.json',
    ]
    for (const name of sharedSchemaNames) {
      const schema = await import(new URL(name, contractsRoot), { with: { type: 'json' } })
      ajv.addSchema(schema.default)
    }
    const skillRoot = new URL('../../agent-contracts/agents/fupan/skills/attribute-outcomes/', import.meta.url)
    const outputSchema = await import(new URL('output.schema.json', skillRoot), { with: { type: 'json' } })
    const inputSchema = await import(new URL('input.schema.json', skillRoot), { with: { type: 'json' } })
    const validateOutput = ajv.compile(outputSchema.default)
    const validateInput = ajv.compile(inputSchema.default)

    for (const result of [run(), run({ policy: policy({ minimumConfirmedSample: 3 }) }),
      run({ policy: policy({ minimumConfirmedSample: 10 }) }), attributeFupanOutcomes(context(), 'malformed', [])]) {
      const manifest = toFupanAttributeOutcomesResultManifest(result)
      expect(validateOutput(manifest), JSON.stringify(validateOutput.errors)).toBe(true)
    }
    const requestValue = request()
    const inputManifest = toFupanAttributeOutcomesInputManifest({
      context: context(),
      data: requestValue,
      evidenceRefs: envelopeRefs(requestValue),
    })
    expect(validateInput(inputManifest), JSON.stringify(validateInput.errors)).toBe(true)
  })
})
