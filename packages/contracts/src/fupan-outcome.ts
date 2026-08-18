import { z } from 'zod'

import {
  agentDateTimeSchema,
  agentSha256Schema,
  agentSkillResultSchema,
  computeAgentCanonicalFingerprint,
} from './agent-runtime.js'

export const FUPAN_OUTCOME_SKILL_ID = 'fupan/classify-outcome' as const

export const NORMALIZED_OUTCOME_TYPES = Object.freeze([
  'DELIVERED', 'OPENED', 'CLICKED', 'REPLIED', 'MEETING', 'QUOTE', 'WIN',
  'REJECTION', 'BOUNCE', 'UNSUBSCRIBE', 'COMPLAINT', 'NO_RESPONSE', 'UNKNOWN',
] as const)

export const CLASSIFIED_OUTCOME_TYPES = Object.freeze([
  ...NORMALIZED_OUTCOME_TYPES,
  'POSITIVE_REPLY',
] as const)

const boundedIdentifierSchema = z.string().min(1).max(256).regex(
  /^[A-Za-z0-9][A-Za-z0-9._:-]*$/,
  'must be a bounded opaque identifier',
)
const artifactVersionSchema = z.string().min(1).max(128).regex(/^[\x21-\x7E]+$/)
const languageSchema = z.string().regex(/^(?:und|[a-z]{2}(?:-[A-Z]{2})?)$/)
const channelSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/)
const evidenceIdsSchema = z.array(boundedIdentifierSchema).min(1).max(100).superRefine((ids, context) => {
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: 'custom', message: 'evidence IDs must be unique' })
  }
})
const sortedUniqueEvidenceIdsSchema = evidenceIdsSchema.superRefine((ids, context) => {
  if (ids.some((id, index) => {
    const previous = ids[index - 1]
    return previous !== undefined && previous >= id
  })) {
    context.addIssue({ code: 'custom', message: 'evidence IDs must be sorted' })
  }
})
const nullableUuidSchema = z.string().uuid().nullable()
const optionalNullableUuidSchema = nullableUuidSchema.optional()
const intentSignalSchema = z.enum(['POSITIVE', 'NEGATIVE', 'NEUTRAL', 'UNKNOWN', 'NOT_APPLICABLE'])
const stopSequenceSignalSchema = z.enum(['REQUIRED', 'NOT_REQUIRED', 'UNKNOWN'])
const confidenceSchema = z.number().finite().min(0).max(1)
const reviewReasonCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/)
const sortedUniqueReviewReasonCodesSchema = z.array(reviewReasonCodeSchema).max(32).superRefine((codes, context) => {
  if (new Set(codes).size !== codes.length) {
    context.addIssue({ code: 'custom', message: 'review reason codes must be unique' })
  }
  if (codes.some((code, index) => {
    const previous = codes[index - 1]
    return previous !== undefined && previous >= code
  })) {
    context.addIssue({ code: 'custom', message: 'review reason codes must be sorted' })
  }
})

function hasSensitiveUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false
  return /https?:\/\/[^\s?]+\?(?:[^\s&]+&)*(?:api[-_]?key|access[-_]?token|refresh[-_]?token|session[-_]?token|private[-_]?key|token|secret|password|key|credential|sig|signature)=[^\s&]+/i.test(value)
}

function addFingerprintIssue(value: { fingerprint: string }, context: z.RefinementCtx) {
  if (value.fingerprint !== computeClassifiedOutcomeFingerprint(value)) {
    context.addIssue({ code: 'custom', path: ['fingerprint'], message: 'fingerprint does not match semantic fields' })
  }
}

export const normalizedOutcomeSourceSchema = z.object({
  schemaVersion: z.literal('normalized-outcome-source/v1'),
  tenantId: z.string().uuid(),
  sourceEventId: boundedIdentifierSchema,
  sourceEventFingerprint: agentSha256Schema,
  leadId: nullableUuidSchema,
  contactId: optionalNullableUuidSchema,
  campaignId: optionalNullableUuidSchema,
  messageId: optionalNullableUuidSchema,
  sequenceStepId: optionalNullableUuidSchema,
  channel: channelSchema,
  sourceOutcomeType: z.enum(NORMALIZED_OUTCOME_TYPES),
  intentSignal: intentSignalSchema,
  language: languageSchema,
  stopSequenceSignal: stopSequenceSignalSchema,
  confidence: confidenceSchema,
  observedAt: agentDateTimeSchema,
  manualOverrideEvidenceId: boundedIdentifierSchema.nullable().optional(),
  evidenceIds: evidenceIdsSchema,
}).strict().superRefine((source, context) => {
  if (source.manualOverrideEvidenceId !== null
    && source.manualOverrideEvidenceId !== undefined
    && !source.evidenceIds.includes(source.manualOverrideEvidenceId)) {
    context.addIssue({
      code: 'custom',
      path: ['manualOverrideEvidenceId'],
      message: 'manual override evidence must be part of evidenceIds',
    })
  }
  if (Object.values(source).some(hasSensitiveUrl)) {
    context.addIssue({ code: 'custom', path: [], message: 'source must not carry secret-bearing URLs' })
  }
})

export type NormalizedOutcomeSource = z.infer<typeof normalizedOutcomeSourceSchema>

export const classifiedOutcomeSchema = z.object({
  schemaVersion: z.literal('classified-outcome/v1'),
  version: artifactVersionSchema,
  fingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  sourceEventId: boundedIdentifierSchema,
  sourceEventFingerprint: agentSha256Schema,
  leadId: nullableUuidSchema,
  contactId: optionalNullableUuidSchema,
  campaignId: optionalNullableUuidSchema,
  messageId: optionalNullableUuidSchema,
  sequenceStepId: optionalNullableUuidSchema,
  channel: channelSchema,
  sourceOutcomeType: z.enum(NORMALIZED_OUTCOME_TYPES),
  outcomeType: z.enum(CLASSIFIED_OUTCOME_TYPES),
  intentSignal: intentSignalSchema,
  language: languageSchema,
  stopSequenceSignal: stopSequenceSignalSchema,
  confidence: confidenceSchema,
  observedAt: agentDateTimeSchema,
  manualOverrideEvidenceId: boundedIdentifierSchema.nullable().optional(),
  evidenceIds: sortedUniqueEvidenceIdsSchema,
  reviewRequired: z.boolean(),
  reviewReasonCodes: sortedUniqueReviewReasonCodesSchema,
}).strict().superRefine((artifact, context) => {
  if (artifact.outcomeType === 'POSITIVE_REPLY' && (
    artifact.sourceOutcomeType !== 'REPLIED'
    || artifact.intentSignal !== 'POSITIVE'
    || artifact.evidenceIds.length === 0
  )) {
    context.addIssue({ code: 'custom', path: ['outcomeType'], message: 'POSITIVE_REPLY requires a positive REPLIED source with evidence' })
  }
  if (artifact.reviewRequired && artifact.reviewReasonCodes.length === 0) {
    context.addIssue({ code: 'custom', path: ['reviewReasonCodes'], message: 'reviewRequired artifacts need a review reason' })
  }
  if (!artifact.reviewRequired && artifact.reviewReasonCodes.length > 0) {
    context.addIssue({ code: 'custom', path: ['reviewReasonCodes'], message: 'non-review artifacts cannot carry review reasons' })
  }
  if (artifact.manualOverrideEvidenceId !== null
    && artifact.manualOverrideEvidenceId !== undefined
    && !artifact.evidenceIds.includes(artifact.manualOverrideEvidenceId)) {
    context.addIssue({
      code: 'custom',
      path: ['manualOverrideEvidenceId'],
      message: 'manual override evidence must be part of evidenceIds',
    })
  }
  addFingerprintIssue(artifact, context)
})

export type ClassifiedOutcome = z.infer<typeof classifiedOutcomeSchema>

/** Hashes the semantic classified-outcome payload, ignoring its stored fingerprint. */
export function computeClassifiedOutcomeFingerprint(value: unknown): string {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const semantic = { ...(value as Record<string, unknown>) }
    delete semantic.fingerprint
    return computeAgentCanonicalFingerprint(semantic)
  }
  return computeAgentCanonicalFingerprint(value)
}

function resultArtifact(data: Record<string, unknown>): ClassifiedOutcome | undefined {
  const artifact = data.classifiedOutcome
  if (artifact === undefined) return undefined
  const parsed = classifiedOutcomeSchema.safeParse(artifact)
  return parsed.success ? parsed.data : undefined
}

export const fupanClassifyOutcomeResultSchema = agentSkillResultSchema.superRefine((result, context) => {
  if (result.skillId !== FUPAN_OUTCOME_SKILL_ID) {
    context.addIssue({ code: 'custom', path: ['skillId'], message: `skillId must be ${FUPAN_OUTCOME_SKILL_ID}` })
  }
  if (result.nextHandoffs.length > 0) {
    context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'classify-outcome does not dispatch handoffs' })
  }

  const data = result.data
  const artifact = resultArtifact(data)
  const hasArtifactKey = Object.prototype.hasOwnProperty.call(data, 'classifiedOutcome')
  Object.keys(data).filter((key) => key !== 'classifiedOutcome').forEach((key) => {
    context.addIssue({ code: 'custom', path: ['data', key], message: 'unexpected classify-outcome data field' })
  })

  if (result.status !== 'failed' && result.error !== undefined) {
    context.addIssue({ code: 'custom', path: ['error'], message: `${result.status} results cannot contain an error` })
  }

  if (result.status === 'completed' || result.status === 'needs_review') {
    if (!hasArtifactKey || !artifact) {
      context.addIssue({ code: 'custom', path: ['data', 'classifiedOutcome'], message: 'successful results require one valid classified outcome' })
      return
    }
    const expectedReview = result.status === 'needs_review'
    if (artifact.reviewRequired !== expectedReview) {
      context.addIssue({ code: 'custom', path: ['data', 'classifiedOutcome', 'reviewRequired'], message: `${result.status} reviewRequired mismatch` })
    }
    const resultEvidenceIds = result.evidenceRefs.map((ref) => ref.id).sort()
    const artifactEvidenceIds = [...artifact.evidenceIds].sort()
    if (resultEvidenceIds.length !== artifactEvidenceIds.length
      || resultEvidenceIds.some((id, index) => id !== artifactEvidenceIds[index])) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceRefs'],
        message: 'result evidence must exactly match classified outcome evidenceIds',
      })
    }
    const evidenceIds = new Set(resultEvidenceIds)
    artifact.evidenceIds.forEach((id, index) => {
      if (!evidenceIds.has(id)) {
        context.addIssue({ code: 'custom', path: ['data', 'classifiedOutcome', 'evidenceIds', index], message: 'artifact evidence must be present in result evidenceRefs' })
      }
    })
    result.evidenceRefs.forEach((ref, index) => {
      if (ref.tenantId !== artifact.tenantId) {
        context.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'tenantId'], message: 'cross-tenant result evidence' })
      }
    })
    const interactionEventRefs = result.evidenceRefs.filter((ref) =>
      ref.referenceKind === 'interaction_event' && ref.sourceType === 'interaction_event')
    if (interactionEventRefs.length === 0) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceRefs'],
        message: 'classified outcomes require interaction-event evidence',
      })
    }
    interactionEventRefs.forEach((ref) => {
      if (ref.sourceId !== artifact.sourceEventId) {
        context.addIssue({
          code: 'custom',
          path: ['evidenceRefs'],
          message: 'interaction-event evidence must bind the classified source event',
        })
      }
    })
    if (artifact.manualOverrideEvidenceId !== null && artifact.manualOverrideEvidenceId !== undefined) {
      const manualOverrideRef = result.evidenceRefs.find((ref) => ref.id === artifact.manualOverrideEvidenceId)
      if (manualOverrideRef?.referenceKind !== 'human_review' || manualOverrideRef.sourceType !== 'human') {
        context.addIssue({
          code: 'custom',
          path: ['evidenceRefs'],
          message: 'manual override evidence must resolve to a human-review reference',
        })
      }
    }
  } else if (hasArtifactKey) {
    context.addIssue({ code: 'custom', path: ['data', 'classifiedOutcome'], message: `${result.status} results cannot contain classified artifacts` })
  }
})

export type FupanClassifyOutcomeResult = z.infer<typeof fupanClassifyOutcomeResultSchema>

// Explicit aliases make the provider-neutral boundary discoverable without changing the shared index.
export const fupanNormalizedOutcomeSourceSchema = normalizedOutcomeSourceSchema
export const fupanClassifiedOutcomeSchema = classifiedOutcomeSchema
