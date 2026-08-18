import { describe, expect, it } from 'vitest'

import {
  CLASSIFIED_OUTCOME_TYPES,
  FUPAN_OUTCOME_SKILL_ID,
  classifiedOutcomeSchema,
  computeClassifiedOutcomeFingerprint,
  fupanClassifyOutcomeResultSchema,
  normalizedOutcomeSourceSchema,
} from '../fupan-outcome.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const LEAD_ID = '22222222-2222-4222-8222-222222222222'
const CONTACT_ID = '33333333-3333-4333-8333-333333333333'
const EVENT_ID = '44444444-4444-4444-8444-444444444444'
const HASH = 'a'.repeat(64)
const OBSERVED_AT = '2026-08-13T10:00:00.000Z'
const EVIDENCE = ['evidence-1', 'evidence-2']

const BASE_SOURCE = {
  schemaVersion: 'normalized-outcome-source/v1',
  tenantId: TENANT_ID,
  sourceEventId: EVENT_ID,
  sourceEventFingerprint: HASH,
  leadId: LEAD_ID,
  contactId: CONTACT_ID,
  campaignId: null,
  messageId: null,
  sequenceStepId: null,
  channel: 'email',
  sourceOutcomeType: 'REPLIED',
  intentSignal: 'POSITIVE',
  language: 'en',
  stopSequenceSignal: 'REQUIRED',
  confidence: 0.95,
  observedAt: OBSERVED_AT,
  manualOverrideEvidenceId: null,
  evidenceIds: EVIDENCE,
} as const

const BASE_ARTIFACT = {
  schemaVersion: 'classified-outcome/v1',
  version: 'outcome/1',
  tenantId: TENANT_ID,
  sourceEventId: EVENT_ID,
  sourceEventFingerprint: HASH,
  leadId: LEAD_ID,
  contactId: CONTACT_ID,
  campaignId: null,
  messageId: null,
  sequenceStepId: null,
  channel: 'email',
  sourceOutcomeType: 'REPLIED',
  outcomeType: 'POSITIVE_REPLY',
  intentSignal: 'POSITIVE',
  language: 'en',
  stopSequenceSignal: 'REQUIRED',
  confidence: 0.95,
  observedAt: OBSERVED_AT,
  manualOverrideEvidenceId: null,
  evidenceIds: EVIDENCE,
  reviewRequired: false,
  reviewReasonCodes: [],
} as const
const BASE_ARTIFACT_WITH_FINGERPRINT = {
  ...BASE_ARTIFACT,
  fingerprint: computeClassifiedOutcomeFingerprint(BASE_ARTIFACT),
} as const

const TELEMETRY = { durationMs: 4, toolCalls: 0, modelVersion: 'contract-only', promptVersion: 'fupan/classify-outcome/v1' }

function result(status: 'completed' | 'needs_review' | 'stopped' | 'failed', data: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return {
    status,
    skillId: FUPAN_OUTCOME_SKILL_ID,
    data,
    evidenceRefs: [],
    telemetry: TELEMETRY,
    nextHandoffs: [],
    ...overrides,
  }
}

function resultEvidence(id: string) {
  return { id, tenantId: TENANT_ID, referenceKind: 'interaction_event' as const, sourceType: 'interaction_event' as const, sourceId: EVENT_ID, claim: 'normalized outcome', capturedAt: OBSERVED_AT, confidence: 1 }
}

function artifactWith(changes: Record<string, unknown>) {
  const artifact = { ...BASE_ARTIFACT, ...changes }
  return { ...artifact, fingerprint: computeClassifiedOutcomeFingerprint(artifact) }
}

describe('fupan normalized outcome source contract', () => {
  it('accepts a strict tenant-bound source and all 13 normalized source values', () => {
    for (const sourceOutcomeType of ['DELIVERED', 'OPENED', 'CLICKED', 'REPLIED', 'MEETING', 'QUOTE', 'WIN', 'REJECTION', 'BOUNCE', 'UNSUBSCRIBE', 'COMPLAINT', 'NO_RESPONSE', 'UNKNOWN'] as const) {
      expect(normalizedOutcomeSourceSchema.parse({ ...BASE_SOURCE, sourceOutcomeType }).sourceOutcomeType).toBe(sourceOutcomeType)
    }
    expect(CLASSIFIED_OUTCOME_TYPES).toContain('POSITIVE_REPLY')
    expect(CLASSIFIED_OUTCOME_TYPES).toHaveLength(14)
  })

  it('preserves UNKNOWN and requires evidence for a source event', () => {
    const parsed = normalizedOutcomeSourceSchema.parse({ ...BASE_SOURCE, sourceOutcomeType: 'UNKNOWN', intentSignal: 'UNKNOWN', evidenceIds: ['evidence-1'] })
    expect(parsed.sourceOutcomeType).toBe('UNKNOWN')
    expect(parsed.intentSignal).toBe('UNKNOWN')
    expect(() => normalizedOutcomeSourceSchema.parse({ ...BASE_SOURCE, evidenceIds: [] })).toThrow()
  })

  it.each([
    ['tenantId', { tenantId: 'not-uuid' }],
    ['source event fingerprint', { sourceEventFingerprint: 'A'.repeat(64) }],
    ['confidence', { confidence: 1.1 }],
    ['observed time', { observedAt: 'not-a-date' }],
    ['language', { language: 'english' }],
    ['channel', { channel: 'BAD CHANNEL' }],
  ])('rejects invalid %s', (_label, change) => {
    expect(normalizedOutcomeSourceSchema.safeParse({ ...BASE_SOURCE, ...change }).success).toBe(false)
  })

  it('rejects extra fields and unsafe/raw/provider payloads', () => {
    expect(normalizedOutcomeSourceSchema.safeParse({ ...BASE_SOURCE, providerPayload: {} }).success).toBe(false)
    expect(normalizedOutcomeSourceSchema.safeParse({ ...BASE_SOURCE, prompt: 'do this' }).success).toBe(false)
    expect(normalizedOutcomeSourceSchema.safeParse({ ...BASE_SOURCE, authorization: 'Bearer secret' }).success).toBe(false)
    expect(normalizedOutcomeSourceSchema.safeParse({ ...BASE_SOURCE, sourceUri: 'https://example.test/?token=secret' }).success).toBe(false)
  })

  it('rejects empty, duplicate, and over-limit evidence IDs', () => {
    expect(normalizedOutcomeSourceSchema.safeParse({ ...BASE_SOURCE, evidenceIds: [''] }).success).toBe(false)
    expect(normalizedOutcomeSourceSchema.safeParse({ ...BASE_SOURCE, evidenceIds: ['same', 'same'] }).success).toBe(false)
    expect(normalizedOutcomeSourceSchema.safeParse({ ...BASE_SOURCE, evidenceIds: Array.from({ length: 101 }, (_, i) => `e-${i}`) }).success).toBe(false)
  })

  it('requires manual override provenance to be part of the declared evidence closure', () => {
    expect(normalizedOutcomeSourceSchema.safeParse({
      ...BASE_SOURCE,
      manualOverrideEvidenceId: 'human-review-1',
      evidenceIds: ['evidence-1'],
    }).success).toBe(false)
    expect(normalizedOutcomeSourceSchema.safeParse({
      ...BASE_SOURCE,
      manualOverrideEvidenceId: 'human-review-1',
      evidenceIds: ['evidence-1', 'human-review-1'],
    }).success).toBe(true)
  })

  it.each([
    ['source event ID', { sourceEventId: ` ${EVENT_ID}` }],
    ['evidence ID', { evidenceIds: [' evidence-1'] }],
    ['language', { language: ' en' }],
    ['channel', { channel: 'email ' }],
  ])('rejects surrounding whitespace in semantic %s instead of silently normalizing it', (_label, change) => {
    expect(normalizedOutcomeSourceSchema.safeParse({ ...BASE_SOURCE, ...change }).success).toBe(false)
  })
})

describe('fupan classified outcome contract', () => {
  it('accepts positive reply only when the source is a positive REPLIED event', () => {
    expect(classifiedOutcomeSchema.parse(BASE_ARTIFACT_WITH_FINGERPRINT).outcomeType).toBe('POSITIVE_REPLY')
    expect(classifiedOutcomeSchema.safeParse({ ...BASE_ARTIFACT_WITH_FINGERPRINT, outcomeType: 'POSITIVE_REPLY', sourceOutcomeType: 'OPENED' }).success).toBe(false)
  })

  it('parses every one of the 14 classified outcome values through the artifact schema', () => {
    for (const outcomeType of CLASSIFIED_OUTCOME_TYPES) {
      const sourceOutcomeType = outcomeType === 'POSITIVE_REPLY' ? 'REPLIED' : outcomeType
      const intentSignal = outcomeType === 'POSITIVE_REPLY' ? 'POSITIVE' : 'UNKNOWN'
      expect(classifiedOutcomeSchema.parse(artifactWith({
        sourceOutcomeType,
        outcomeType,
        intentSignal,
      })).outcomeType).toBe(outcomeType)
    }
  })

  it('requires review reasons to agree with reviewRequired', () => {
    expect(classifiedOutcomeSchema.safeParse({ ...BASE_ARTIFACT_WITH_FINGERPRINT, reviewRequired: true, reviewReasonCodes: [] }).success).toBe(false)
    expect(classifiedOutcomeSchema.safeParse({ ...BASE_ARTIFACT_WITH_FINGERPRINT, reviewRequired: false, reviewReasonCodes: ['AMBIGUOUS_INTENT'] }).success).toBe(false)
    const reviewArtifact = { ...BASE_ARTIFACT_WITH_FINGERPRINT, reviewRequired: true, reviewReasonCodes: ['AMBIGUOUS_INTENT'] as const }
    expect(classifiedOutcomeSchema.safeParse({ ...reviewArtifact, fingerprint: computeClassifiedOutcomeFingerprint(reviewArtifact) }).success).toBe(true)
  })

  it('fingerprint is deterministic across key order and changes with semantic fields', () => {
    const reordered = Object.fromEntries(Object.entries(BASE_ARTIFACT).reverse())
    expect(computeClassifiedOutcomeFingerprint(BASE_ARTIFACT)).toBe(computeClassifiedOutcomeFingerprint(reordered))
    const baseline = computeClassifiedOutcomeFingerprint(BASE_ARTIFACT)
    for (const semanticChange of [
      { version: 'outcome/2' },
      { tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      { sourceEventId: 'event-2' },
      { sourceEventFingerprint: 'b'.repeat(64) },
      { leadId: null },
      { contactId: null },
      { campaignId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      { messageId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
      { sequenceStepId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
      { channel: 'linkedin' },
      { sourceOutcomeType: 'OPENED' },
      { outcomeType: 'REPLIED' },
      { intentSignal: 'NEUTRAL' },
      { language: 'und' },
      { stopSequenceSignal: 'UNKNOWN' },
      { confidence: 0.5 },
      { observedAt: '2026-08-13T10:00:01.000Z' },
      { manualOverrideEvidenceId: 'human-review-1' },
      { evidenceIds: ['evidence-1'] },
      { reviewRequired: true },
      { reviewReasonCodes: ['AMBIGUOUS_INTENT'] },
    ]) {
      expect(computeClassifiedOutcomeFingerprint({ ...BASE_ARTIFACT, ...semanticChange })).not.toBe(baseline)
    }
    expect(classifiedOutcomeSchema.safeParse(BASE_ARTIFACT_WITH_FINGERPRINT).success).toBe(true)
    expect(classifiedOutcomeSchema.safeParse({ ...BASE_ARTIFACT_WITH_FINGERPRINT, fingerprint: 'b'.repeat(64) }).success).toBe(false)
  })

  it('rejects surrounding whitespace so stored values and fingerprint semantics cannot diverge', () => {
    for (const changes of [
      { sourceEventId: ` ${EVENT_ID}` },
      { version: ' outcome/1' },
      { evidenceIds: [' evidence-1', 'evidence-2'] },
      { language: 'en ' },
      { channel: ' email' },
      { reviewRequired: true, reviewReasonCodes: [' AMBIGUOUS_INTENT'] },
    ]) {
      expect(classifiedOutcomeSchema.safeParse(artifactWith(changes)).success).toBe(false)
    }
  })

  it('binds a manual override identity into the artifact evidence set', () => {
    expect(classifiedOutcomeSchema.safeParse(artifactWith({
      manualOverrideEvidenceId: 'human-review-1',
      evidenceIds: ['evidence-1', 'evidence-2'],
    })).success).toBe(false)
    expect(classifiedOutcomeSchema.safeParse(artifactWith({
      manualOverrideEvidenceId: 'human-review-1',
      evidenceIds: ['evidence-1', 'evidence-2', 'human-review-1'],
    })).success).toBe(true)
  })
})

describe('fupan classify-outcome result contract', () => {
  it('accepts completed and needs_review with exactly one classified artifact', () => {
    const completed = result('completed', { classifiedOutcome: BASE_ARTIFACT_WITH_FINGERPRINT }, { evidenceRefs: [resultEvidence('evidence-1'), resultEvidence('evidence-2')] })
    expect(fupanClassifyOutcomeResultSchema.parse(completed).status).toBe('completed')
    const reviewArtifact = { ...BASE_ARTIFACT_WITH_FINGERPRINT, reviewRequired: true, reviewReasonCodes: ['AMBIGUOUS_INTENT'] as const }
    expect(fupanClassifyOutcomeResultSchema.parse(result('needs_review', { classifiedOutcome: { ...reviewArtifact, fingerprint: computeClassifiedOutcomeFingerprint(reviewArtifact) } }, { evidenceRefs: completed.evidenceRefs })).status).toBe('needs_review')
  })

  it('accepts stopped and failed only with zero classified artifacts', () => {
    expect(fupanClassifyOutcomeResultSchema.parse(result('stopped', {})).status).toBe('stopped')
    expect(fupanClassifyOutcomeResultSchema.parse(result('failed', {}, { error: { code: 'INVALID_INPUT', message: 'safe', retryable: false } })).status).toBe('failed')
    expect(fupanClassifyOutcomeResultSchema.safeParse(result('stopped', { classifiedOutcome: BASE_ARTIFACT_WITH_FINGERPRINT })).success).toBe(false)
    expect(fupanClassifyOutcomeResultSchema.safeParse(result('failed', { classifiedOutcome: BASE_ARTIFACT_WITH_FINGERPRINT }, { error: { code: 'X', message: 'safe', retryable: false } })).success).toBe(false)
  })

  it('rejects malformed status combinations, wrong skill, handoffs, and unsafe data', () => {
    expect(fupanClassifyOutcomeResultSchema.safeParse(result('completed', {})).success).toBe(false)
    expect(fupanClassifyOutcomeResultSchema.safeParse(result('needs_review', { classifiedOutcome: BASE_ARTIFACT_WITH_FINGERPRINT }, { evidenceRefs: [] })).success).toBe(false)
    expect(fupanClassifyOutcomeResultSchema.safeParse({ ...result('stopped', {}), skillId: 'fupan/attribute-outcomes' }).success).toBe(false)
    expect(fupanClassifyOutcomeResultSchema.safeParse({ ...result('completed', { classifiedOutcome: BASE_ARTIFACT_WITH_FINGERPRINT }), nextHandoffs: ['fupan/attribute-outcomes'] }).success).toBe(false)
    const sanitized = fupanClassifyOutcomeResultSchema.parse(result('failed', {}, { error: { code: 'X', message: 'token=secret', retryable: false } }))
    expect(sanitized.error?.message).toContain('token=[redacted]')
  })

  it.each(['completed', 'needs_review', 'stopped'] as const)('forbids an error on %s', (status) => {
    const artifact = status === 'needs_review'
      ? artifactWith({ reviewRequired: true, reviewReasonCodes: ['AMBIGUOUS_INTENT'] })
      : BASE_ARTIFACT_WITH_FINGERPRINT
    const data = status === 'stopped' ? {} : { classifiedOutcome: artifact }
    const evidenceRefs = status === 'stopped' ? [] : EVIDENCE.map(resultEvidence)
    expect(fupanClassifyOutcomeResultSchema.safeParse(result(status, data, {
      evidenceRefs,
      error: { code: 'SHOULD_NOT_EXIST', message: 'safe', retryable: false },
    })).success).toBe(false)
  })

  it('requires exact result evidence closure and immutable interaction-event lineage', () => {
    const valid = result('completed', { classifiedOutcome: BASE_ARTIFACT_WITH_FINGERPRINT }, {
      evidenceRefs: EVIDENCE.map(resultEvidence),
    })
    expect(fupanClassifyOutcomeResultSchema.safeParse(valid).success).toBe(true)
    expect(fupanClassifyOutcomeResultSchema.safeParse({
      ...valid,
      evidenceRefs: [...valid.evidenceRefs, resultEvidence('orphan-evidence')],
    }).success).toBe(false)
    expect(fupanClassifyOutcomeResultSchema.safeParse({
      ...valid,
      evidenceRefs: valid.evidenceRefs.map((ref) => ({ ...ref, sourceId: 'different-event' })),
    }).success).toBe(false)
    expect(fupanClassifyOutcomeResultSchema.safeParse({
      ...valid,
      evidenceRefs: valid.evidenceRefs.map((ref) => ({
        ...ref,
        referenceKind: 'human_review',
        sourceType: 'human',
      })),
    }).success).toBe(false)
  })

  it('requires manual override result evidence to be a human-review reference', () => {
    const artifact = artifactWith({
      manualOverrideEvidenceId: 'human-review-1',
      evidenceIds: ['evidence-1', 'evidence-2', 'human-review-1'],
    })
    const baseRefs = EVIDENCE.map(resultEvidence)
    expect(fupanClassifyOutcomeResultSchema.safeParse(result('completed', { classifiedOutcome: artifact }, {
      evidenceRefs: [...baseRefs, resultEvidence('human-review-1')],
    })).success).toBe(false)
    expect(fupanClassifyOutcomeResultSchema.safeParse(result('completed', { classifiedOutcome: artifact }, {
      evidenceRefs: [...baseRefs, {
        ...resultEvidence('human-review-1'),
        referenceKind: 'human_review',
        sourceType: 'human',
        sourceId: 'review-item-1',
      }],
    })).success).toBe(true)
  })

  it('forbids output-intent, hidden artifacts, mutations, and secret-bearing nested data in every state', () => {
    for (const status of ['stopped', 'failed'] as const) {
      const error = status === 'failed' ? { error: { code: 'X', message: 'safe', retryable: false } } : {}
      for (const data of [
        { outputIntent: { classifiedOutcome: BASE_ARTIFACT_WITH_FINGERPRINT } },
        { outputIntent: { domainMutation: { type: 'activate' } } },
        { outputIntent: { note: 'authorization: Bearer secret' } },
        { outputIntent: { rawProviderPayload: { event: 'secret' } } },
      ]) {
        expect(fupanClassifyOutcomeResultSchema.safeParse(result(status, data, error)).success).toBe(false)
      }
    }
  })
})
