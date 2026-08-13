import { z } from 'zod'

import {
  agentDateTimeSchema,
  agentEvidenceRefSchema,
  agentReferenceKindSchema,
  agentRunContextSchema,
  agentSha256Schema,
  agentSkillInputSchema,
  agentSkillResultSchema,
  agentStableStringify,
  computeAgentCanonicalFingerprint,
  type AgentEvidenceRef,
  type AgentRunContext,
  type AgentSkillInput,
} from './agent-runtime.js'
import {
  CLASSIFIED_OUTCOME_TYPES,
  classifiedOutcomeSchema,
  type ClassifiedOutcome,
} from './fupan-outcome.js'

export { CLASSIFIED_OUTCOME_TYPES }

export const FUPAN_ATTRIBUTION_SKILL_ID = 'fupan/attribute-outcomes' as const
export const OUTCOME_ATTRIBUTION_REQUEST_SCHEMA_VERSION = 'outcome-attribution-request/v1' as const
export const OUTCOME_ATTRIBUTION_SCHEMA_VERSION = 'outcome-attribution/v1' as const
export const ATTRIBUTION_DATASET_KIND = 'SYNTHETIC_CONFORMANCE' as const
export const ATTRIBUTION_ANALYSIS_MODE = 'DESCRIPTIVE_ASSOCIATION' as const

export const ATTRIBUTION_REVIEW_RESOLUTIONS = Object.freeze([
  'NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED',
] as const)

export const ATTRIBUTION_DIMENSION_KEYS = Object.freeze([
  'productProfile', 'buyerSegment', 'scoreBand', 'evidenceQualityBand', 'offer',
  'contentVariant', 'sequenceStep', 'channel', 'scheduleBucket',
] as const)

export const ATTRIBUTION_UNCERTAINTY_METHODS = Object.freeze([
  'DESCRIPTIVE_REASON_CODES',
] as const)

export const ATTRIBUTION_LEDGER_CATEGORIES = Object.freeze([
  'CONFIRMED_INCLUDED', 'UNATTRIBUTED', 'MISSING_OUTCOME', 'UNKNOWN_OUTCOME',
  'PENDING_REVIEW', 'REJECTED_REVIEW', 'HISTORICALLY_STALE',
] as const)

const boundedIdentifierSchema = z.string().min(1).max(256).regex(
  /^[A-Za-z0-9][A-Za-z0-9._:-]*$/,
  'must be a bounded opaque identifier',
)
const artifactVersionSchema = z.string().min(1).max(128).regex(/^[\x21-\x7E]+$/)
const channelSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/)
const dimensionLevelSchema = z.string().min(1).max(128).regex(/^[\x21-\x7E]+$/)
const nullableUuidSchema = z.string().uuid().nullable()
const optionalNullableUuidSchema = nullableUuidSchema.optional()
const reviewReasonCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/)
const countSchema = z.number().int().min(0)

/**
 * Attribution is intentionally descriptive.  Keep this rule at the
 * canonical runtime contract boundary so a public adapter or fixture
 * validator cannot accidentally re-introduce causal/decision language.
 * The expression is deliberately bounded to claim-like terms; ordinary
 * identifiers such as `production_v2` remain valid.
 */
export const ATTRIBUTION_FORBIDDEN_LANGUAGE_PATTERN =
  /(?:\bcausal(?:ity|effect|claim)?\b|\blift(?:s|ed|ing)?(?:\b|[-_])|\bsignifican(?:ce|t)\b|\bcounterfactual\b|\b(?:winner(?:s)?|winning)(?:\b|[-_])|\brecommend(?:s|ed|ing|ation(?:s)?)?(?:\b|[-_])|\bpromot(?:e|es|ed|ing|ion(?:s)?)(?:\b|[-_])|\brecalibrat(?:e|es|ed|ing|ion(?:s)?)(?:\b|[-_])|production[\s_-]+(?:recommend|activation|rollout)|independent[\s_-]+contribution)/i

export function containsForbiddenAttributionLanguage(value: string): boolean {
  return ATTRIBUTION_FORBIDDEN_LANGUAGE_PATTERN.test(value)
}

function sortedUniqueStrings(values: readonly string[]): boolean {
  return values.every((value, index) => {
    const previous = values[index - 1]
    return previous === undefined || previous < value
  })
}

const evidenceIdsSchema = z.array(boundedIdentifierSchema).min(1).max(100).superRefine((ids, context) => {
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: 'custom', message: 'evidence IDs must be unique' })
  }
})
const sortedUniqueEvidenceIdsSchema = evidenceIdsSchema.superRefine((ids, context) => {
  if (!sortedUniqueStrings(ids)) {
    context.addIssue({ code: 'custom', message: 'evidence IDs must be sorted' })
  }
})
const sortedUniqueReviewReasonCodesSchema = z.array(reviewReasonCodeSchema).max(32).superRefine((codes, context) => {
  if (!sortedUniqueStrings(codes)) {
    context.addIssue({ code: 'custom', message: 'review reason codes must be unique and sorted' })
  }
  codes.forEach((code, index) => {
    if (containsForbiddenAttributionLanguage(code)) {
      context.addIssue({
        code: 'custom',
        path: [index],
        message: 'descriptive attribution reason must not carry causal or decision language',
      })
    }
  })
})

function hasSensitiveUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false
  return /https?:\/\/[^\s?]+\?(?:[^\s&]+&)*(?:api[-_]?key|access[-_]?token|refresh[-_]?token|session[-_]?token|private[-_]?key|token|secret|password|key|credential|sig|signature)=[^\s&]+/i.test(value)
}

function collectStrings(value: unknown, sink: string[] = []): string[] {
  if (typeof value === 'string') sink.push(value)
  else if (Array.isArray(value)) value.forEach((entry) => collectStrings(entry, sink))
  else if (value !== null && typeof value === 'object') {
    Object.values(value as Record<string, unknown>).forEach((entry) => collectStrings(entry, sink))
  }
  return sink
}

/**
 * Orders two RFC 3339 instants using pure calendar arithmetic. No wall-clock,
 * Date, or locale source is consulted, which keeps attribution deterministic.
 */
const AGENT_INSTANT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/

function daysFromCivil(year: number, month: number, day: number): number {
  const adjustedYear = month <= 2 ? year - 1 : year
  const era = Math.floor(adjustedYear / 400)
  const yearOfEra = adjustedYear - era * 400
  const adjustedMonth = month > 2 ? month - 3 : month + 9
  const dayOfYear = Math.floor((153 * adjustedMonth + 2) / 5) + day - 1
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear
  return era * 146097 + dayOfEra - 719468
}

function agentInstantToEpochMs(value: string): number {
  const match = AGENT_INSTANT_PATTERN.exec(value)
  if (!match) return Number.NaN
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  const fraction = match[7] === undefined ? 0 : Number(match[7].padEnd(3, '0'))
  const offset = match[8] ?? 'Z'
  let offsetMinutes = 0
  if (offset !== 'Z') {
    const sign = offset.startsWith('+') ? 1 : -1
    offsetMinutes = sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6)))
  }
  return ((daysFromCivil(year, month, day) * 24 + hour) * 60 + minute - offsetMinutes) * 60_000
    + second * 1000 + fraction
}

export function compareAgentDateTimes(left: string, right: string): number {
  const leftMs = agentInstantToEpochMs(left)
  const rightMs = agentInstantToEpochMs(right)
  if (Number.isNaN(leftMs) || Number.isNaN(rightMs)) return 0
  return leftMs < rightMs ? -1 : leftMs > rightMs ? 1 : 0
}

/** Hashes the semantic attribution policy payload, ignoring its stored fingerprint. */
export function computeAttributionPolicyFingerprint(value: unknown): string {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const semantic = { ...(value as Record<string, unknown>) }
    delete semantic.fingerprint
    return computeAgentCanonicalFingerprint(semantic)
  }
  return computeAgentCanonicalFingerprint(value)
}

export const attributionPolicySchema = z.object({
  version: artifactVersionSchema,
  fingerprint: agentSha256Schema,
  minimumConfirmedSample: z.number().int().min(1).max(1_000_000),
  requiredDimensions: z.array(z.enum(ATTRIBUTION_DIMENSION_KEYS))
    .max(ATTRIBUTION_DIMENSION_KEYS.length)
    .superRefine((dimensions, context) => {
      if (!sortedUniqueStrings(dimensions)) {
        context.addIssue({ code: 'custom', message: 'required dimensions must be unique and sorted' })
      }
    }),
  uncertaintyMethod: z.enum(ATTRIBUTION_UNCERTAINTY_METHODS),
}).strict().superRefine((policy, context) => {
  if (policy.fingerprint !== computeAttributionPolicyFingerprint(policy)) {
    context.addIssue({ code: 'custom', path: ['fingerprint'], message: 'fingerprint does not match semantic policy fields' })
  }
})

export type AttributionPolicy = z.infer<typeof attributionPolicySchema>

const attributionLineageSchema = z.object({
  id: boundedIdentifierSchema,
  version: artifactVersionSchema,
  fingerprint: agentSha256Schema,
}).strict()

const attributionDimensionValueSchema = z.object({
  value: dimensionLevelSchema,
  version: artifactVersionSchema,
  fingerprint: agentSha256Schema,
}).strict()

const attributionChannelDimensionValueSchema = z.object({
  value: channelSchema,
  version: artifactVersionSchema,
  fingerprint: agentSha256Schema,
}).strict()

const attributionDimensionsSchema = z.object({
  productProfile: attributionDimensionValueSchema.optional(),
  buyerSegment: attributionDimensionValueSchema.optional(),
  scoreBand: attributionDimensionValueSchema.optional(),
  evidenceQualityBand: attributionDimensionValueSchema.optional(),
  offer: attributionDimensionValueSchema.optional(),
  contentVariant: attributionDimensionValueSchema.optional(),
  sequenceStep: attributionDimensionValueSchema.optional(),
  channel: attributionChannelDimensionValueSchema.optional(),
  scheduleBucket: attributionDimensionValueSchema.optional(),
}).strict()

export type AttributionDimensions = z.infer<typeof attributionDimensionsSchema>

const attributionOutcomeBindingSchema = z.object({
  /** Complete immutable classified-outcome/v1 identity. */
  classifiedOutcome: classifiedOutcomeSchema,
  schemaVersion: z.literal('classified-outcome/v1'),
  version: artifactVersionSchema,
  fingerprint: agentSha256Schema,
  outcomeType: z.enum(CLASSIFIED_OUTCOME_TYPES),
  observedAt: agentDateTimeSchema,
  reviewResolution: z.enum(ATTRIBUTION_REVIEW_RESOLUTIONS),
  reviewEvidenceId: boundedIdentifierSchema.nullable().optional(),
}).strict().superRefine((outcome, context) => {
  const canonical = outcome.classifiedOutcome
  if (outcome.schemaVersion !== canonical.schemaVersion
    || outcome.version !== canonical.version
    || outcome.fingerprint !== canonical.fingerprint
    || outcome.outcomeType !== canonical.outcomeType
    || outcome.observedAt !== canonical.observedAt) {
    context.addIssue({
      code: 'custom',
      path: ['classifiedOutcome'],
      message: 'outcome summary must exactly bind the complete classified-outcome identity',
    })
  }
  if (outcome.reviewResolution === 'NOT_REQUIRED' && canonical.reviewRequired) {
    context.addIssue({
      code: 'custom',
      path: ['reviewResolution'],
      message: 'classified outcome requiring review cannot be marked NOT_REQUIRED',
    })
  }
  if (outcome.reviewResolution !== 'NOT_REQUIRED' && !canonical.reviewRequired) {
    context.addIssue({
      code: 'custom',
      path: ['classifiedOutcome', 'reviewRequired'],
      message: 'reviewed attribution outcome must bind a review-required classified outcome',
    })
  }
  if (outcome.outcomeType === 'WIN' && outcome.reviewResolution === 'NOT_REQUIRED') {
    context.addIssue({
      code: 'custom',
      path: ['reviewResolution'],
      message: 'WIN outcomes remain review-gated and cannot skip review',
    })
  }
  if (outcome.reviewResolution === 'APPROVED') {
    if (outcome.reviewEvidenceId === null || outcome.reviewEvidenceId === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['reviewEvidenceId'],
        message: 'APPROVED outcomes require human-review evidence binding',
      })
    }
  } else if (outcome.reviewEvidenceId !== null && outcome.reviewEvidenceId !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['reviewEvidenceId'],
      message: 'only APPROVED outcomes may carry review evidence',
    })
  }
})

export type AttributionOutcomeBinding = z.infer<typeof attributionOutcomeBindingSchema>

function isBoundHumanReviewEvidence(
  outcome: AttributionOutcomeBinding,
  evidenceRef: AgentEvidenceRef | undefined,
): boolean {
  return outcome.reviewResolution === 'APPROVED'
    && outcome.reviewEvidenceId !== undefined
    && outcome.reviewEvidenceId !== null
    && evidenceRef !== undefined
    && evidenceRef.referenceKind === 'human_review'
    && evidenceRef.sourceType === 'human'
    && evidenceRef.sourceId === outcome.fingerprint
}

const attributionExposureSchema = z.object({
  exposureId: boundedIdentifierSchema,
  leadId: nullableUuidSchema,
  contactId: optionalNullableUuidSchema,
  exposedAt: agentDateTimeSchema,
  // An empty outcomes array is explicit missing outcome data (MISSING). It is
  // never inferred as NO_RESPONSE; NO_RESPONSE requires a classified outcome.
  outcomes: z.array(attributionOutcomeBindingSchema).max(100),
  dimensions: attributionDimensionsSchema,
  approval: attributionLineageSchema.nullable(),
  send: attributionLineageSchema.nullable(),
  evidenceIds: evidenceIdsSchema,
  evidenceRefs: z.array(agentEvidenceRefSchema).min(1).max(100),
}).strict().superRefine((exposure, context) => {
  const refIds = exposure.evidenceRefs.map((ref) => ref.id)
  if (new Set(refIds).size !== refIds.length) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'evidence refs must be unique' })
  }
  const declared = new Set(exposure.evidenceIds)
  if (declared.size !== refIds.length || refIds.some((id) => !declared.has(id))) {
    context.addIssue({
      code: 'custom',
      path: ['evidenceIds'],
      message: 'evidence refs must exactly close exposure evidenceIds',
    })
  }
  const outcomeFingerprints = exposure.outcomes.map((outcome) => outcome.fingerprint)
  if (new Set(outcomeFingerprints).size !== outcomeFingerprints.length) {
    context.addIssue({ code: 'custom', path: ['outcomes'], message: 'outcome fingerprints must be unique per exposure' })
  }
  exposure.outcomes.forEach((outcome, index) => {
    const canonical = outcome.classifiedOutcome
    const evidenceById = new Map(exposure.evidenceRefs.map((ref) => [ref.id, ref]))
    if (canonical.leadId !== exposure.leadId
      || (canonical.contactId ?? null) !== (exposure.contactId ?? null)) {
      context.addIssue({
        code: 'custom',
        path: ['outcomes', index, 'classifiedOutcome'],
        message: 'classified outcome lead/contact identity must bind the exposure',
      })
    }
    const canonicalEvidenceIds = new Set(canonical.evidenceIds)
    canonical.evidenceIds.forEach((id) => {
      if (!declared.has(id)) {
        context.addIssue({
          code: 'custom',
          path: ['outcomes', index, 'classifiedOutcome', 'evidenceIds'],
          message: 'classified outcome evidence must be present in exposure evidenceIds',
        })
      }
    })
    if (outcome.reviewEvidenceId !== null
      && outcome.reviewEvidenceId !== undefined
      && !declared.has(outcome.reviewEvidenceId)) {
      context.addIssue({
        code: 'custom',
        path: ['outcomes', index, 'reviewEvidenceId'],
        message: 'review evidence must be part of exposure evidenceIds',
      })
    }
    if (outcome.reviewEvidenceId !== undefined && outcome.reviewEvidenceId !== null
      && !canonicalEvidenceIds.has(outcome.reviewEvidenceId)) {
      context.addIssue({
        code: 'custom',
        path: ['outcomes', index, 'reviewEvidenceId'],
        message: 'review evidence must be included in the canonical classified outcome evidence',
      })
    }
    if (outcome.reviewResolution === 'APPROVED'
      && !isBoundHumanReviewEvidence(outcome, evidenceById.get(outcome.reviewEvidenceId ?? ''))) {
      context.addIssue({
        code: 'custom',
        path: ['outcomes', index, 'reviewEvidenceId'],
        message: 'APPROVED review evidence must be a human_review ref bound to the canonical outcome fingerprint',
      })
    }
  })
})

export type AttributionExposure = z.infer<typeof attributionExposureSchema>

export const outcomeAttributionRequestSchema = z.object({
  schemaVersion: z.literal(OUTCOME_ATTRIBUTION_REQUEST_SCHEMA_VERSION),
  tenantId: z.string().uuid(),
  evaluatedAt: agentDateTimeSchema,
  window: z.object({
    start: agentDateTimeSchema,
    end: agentDateTimeSchema,
  }).strict(),
  datasetKind: z.literal(ATTRIBUTION_DATASET_KIND),
  policy: attributionPolicySchema,
  exposures: z.array(attributionExposureSchema).min(1).max(10_000),
}).strict().superRefine((request, context) => {
  if (compareAgentDateTimes(request.window.start, request.window.end) >= 0) {
    context.addIssue({ code: 'custom', path: ['window'], message: 'window start must be before window end' })
  }
  if (compareAgentDateTimes(request.window.end, request.evaluatedAt) > 0) {
    context.addIssue({ code: 'custom', path: ['window'], message: 'window must not extend beyond evaluatedAt' })
  }
  const exposureIds = request.exposures.map((exposure) => exposure.exposureId)
  if (new Set(exposureIds).size !== exposureIds.length) {
    context.addIssue({ code: 'custom', path: ['exposures'], message: 'exposure IDs must be unique' })
  }
  request.exposures.forEach((exposure, exposureIndex) => {
    exposure.evidenceRefs.forEach((ref, refIndex) => {
      if (ref.tenantId !== request.tenantId) {
        context.addIssue({
          code: 'custom',
          path: ['exposures', exposureIndex, 'evidenceRefs', refIndex, 'tenantId'],
          message: 'cross-tenant evidence is not allowed',
        })
      }
    })
    const eventTimes = [exposure.exposedAt, ...exposure.outcomes.map((outcome) => outcome.observedAt)]
    eventTimes.forEach((eventTime) => {
      if (compareAgentDateTimes(eventTime, request.evaluatedAt) > 0) {
        context.addIssue({
          code: 'custom',
          path: ['exposures', exposureIndex],
          message: 'events must not be in the future of evaluatedAt',
        })
      }
      if (compareAgentDateTimes(eventTime, request.window.start) < 0
        || compareAgentDateTimes(eventTime, request.window.end) > 0) {
        context.addIssue({
          code: 'custom',
          path: ['exposures', exposureIndex],
          message: 'events must stay inside the observation window',
        })
      }
    })
    exposure.outcomes.forEach((outcome, outcomeIndex) => {
      const canonical = outcome.classifiedOutcome
      if (canonical.tenantId !== request.tenantId) {
        context.addIssue({
          code: 'custom',
          path: ['exposures', exposureIndex, 'outcomes', outcomeIndex, 'classifiedOutcome', 'tenantId'],
          message: 'classified outcome tenant must match request tenant',
        })
      }
    })
    exposure.evidenceRefs.forEach((ref, refIndex) => {
      if (compareAgentDateTimes(ref.capturedAt, request.evaluatedAt) > 0
        || (ref.observedAt !== undefined
          && compareAgentDateTimes(ref.observedAt, request.evaluatedAt) > 0)) {
        context.addIssue({
          code: 'custom',
          path: ['exposures', exposureIndex, 'evidenceRefs', refIndex],
          message: 'evidence captured/observed time must not be in the future of evaluatedAt',
        })
      }
    })
  })
  if (collectStrings(request).some(hasSensitiveUrl)) {
    context.addIssue({ code: 'custom', path: [], message: 'request must not carry secret-bearing URLs' })
  }
})

export type OutcomeAttributionRequest = z.infer<typeof outcomeAttributionRequestSchema>

const attributionSampleLedgerSchema = z.object({
  totalExposures: countSchema,
  confirmedIncluded: countSchema,
  unattributed: countSchema,
  missingOutcome: countSchema,
  unknownOutcome: countSchema,
  pendingReview: countSchema,
  rejectedReview: countSchema,
  historicallyStale: countSchema,
}).strict()

const attributionOutcomeCountSchema = z.object({
  outcomeType: z.enum(CLASSIFIED_OUTCOME_TYPES),
  count: countSchema,
}).strict()

const attributionObservationSchema = z.object({
  dimension: z.enum(ATTRIBUTION_DIMENSION_KEYS),
  level: dimensionLevelSchema,
  outcomeType: z.enum(CLASSIFIED_OUTCOME_TYPES),
  denominator: countSchema,
  numerator: countSchema,
  observedRate: z.number().finite().min(0).max(1),
  coverage: z.number().finite().min(0).max(1),
  uncertaintyReasons: sortedUniqueReviewReasonCodesSchema,
}).strict().superRefine((observation, context) => {
  if (containsForbiddenAttributionLanguage(observation.level)) {
    context.addIssue({
      code: 'custom',
      path: ['level'],
      message: 'descriptive attribution levels must not carry causal or decision language',
    })
  }
  if (observation.numerator > observation.denominator) {
    context.addIssue({ code: 'custom', path: ['numerator'], message: 'numerator cannot exceed denominator' })
  }
  const expectedRate = observation.denominator === 0 ? 0 : observation.numerator / observation.denominator
  if (observation.observedRate !== expectedRate) {
    context.addIssue({ code: 'custom', path: ['observedRate'], message: 'observedRate must equal numerator/denominator' })
  }
})

const attributionMissingnessSchema = z.object({
  field: z.enum(ATTRIBUTION_DIMENSION_KEYS),
  missingCount: countSchema,
  totalCount: countSchema,
}).strict().superRefine((missingness, context) => {
  if (missingness.missingCount > missingness.totalCount) {
    context.addIssue({ code: 'custom', path: ['missingCount'], message: 'missingCount cannot exceed totalCount' })
  }
})

// Preserve the complete classified-outcome identity in the output lineage;
// the old six-field projection was not independently recomputable.
const attributionLineageOutcomeSchema = attributionOutcomeBindingSchema

const attributionDimensionBindingSchema = z.object({
  dimension: z.enum(ATTRIBUTION_DIMENSION_KEYS),
  version: artifactVersionSchema,
  fingerprint: agentSha256Schema,
}).strict()

const attributionExposureLineageSchema = z.object({
  exposureId: boundedIdentifierSchema,
  leadId: nullableUuidSchema,
  contactId: optionalNullableUuidSchema,
  exposedAt: agentDateTimeSchema,
  ledgerCategory: z.enum(ATTRIBUTION_LEDGER_CATEGORIES),
  outcomes: z.array(attributionLineageOutcomeSchema).max(100),
  dimensions: attributionDimensionsSchema,
  dimensionBindings: z.array(attributionDimensionBindingSchema).max(ATTRIBUTION_DIMENSION_KEYS.length),
  approval: attributionLineageSchema.nullable(),
  send: attributionLineageSchema.nullable(),
  evidenceIds: sortedUniqueEvidenceIdsSchema,
  evidenceRefs: z.array(agentEvidenceRefSchema).min(1).max(100),
}).strict().superRefine((lineage, context) => {
  const ids = lineage.evidenceRefs.map((ref) => ref.id)
  if (new Set(ids).size !== ids.length || !sortedUniqueStrings(ids)) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'lineage evidence refs must be unique and sorted' })
  }
  if (ids.length !== lineage.evidenceIds.length || ids.some((id, index) => id !== lineage.evidenceIds[index])) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'lineage evidence refs must exactly close evidenceIds' })
  }
  if (lineage.ledgerCategory === 'CONFIRMED_INCLUDED'
    && (lineage.approval === null || lineage.send === null)) {
    context.addIssue({
      code: 'custom',
      path: ['ledgerCategory'],
      message: 'confirmed lineage requires approval and send bindings',
    })
  }
  const evidenceById = new Map(lineage.evidenceRefs.map((ref) => [ref.id, ref]))
  const dimensionBindingByKey = new Map(lineage.dimensionBindings.map((binding) => [binding.dimension, binding]))
  for (const dimension of ATTRIBUTION_DIMENSION_KEYS) {
    const value = lineage.dimensions[dimension]
    const binding = dimensionBindingByKey.get(dimension)
    if (value === undefined) {
      if (binding !== undefined) {
        context.addIssue({ code: 'custom', path: ['dimensionBindings'], message: 'dimension binding cannot outlive its value' })
      }
    } else if (binding === undefined
      || binding.version !== value.version
      || binding.fingerprint !== value.fingerprint) {
      context.addIssue({ code: 'custom', path: ['dimensionBindings'], message: 'dimension binding must exactly match its value' })
    }
  }
  if (dimensionBindingByKey.size !== Object.keys(lineage.dimensions).length) {
    context.addIssue({ code: 'custom', path: ['dimensionBindings'], message: 'dimension bindings must close all present dimensions' })
  }
  for (const [outcomeIndex, outcome] of lineage.outcomes.entries()) {
    const canonical = outcome.classifiedOutcome
    if (canonical.leadId !== lineage.leadId
      || (canonical.contactId ?? null) !== (lineage.contactId ?? null)) {
      context.addIssue({
        code: 'custom',
        path: ['outcomes', outcomeIndex, 'classifiedOutcome'],
        message: 'lineage outcome lead/contact identity must bind the exposure',
      })
    }
    const interactionRefs = canonical.evidenceIds
      .map((id) => evidenceById.get(id))
      .filter((ref): ref is AgentEvidenceRef => ref !== undefined
        && ref.referenceKind === 'interaction_event'
        && ref.sourceType === 'interaction_event')
    if (interactionRefs.length === 0) {
      context.addIssue({
        code: 'custom',
        path: ['outcomes', outcomeIndex, 'classifiedOutcome', 'evidenceIds'],
        message: 'lineage outcomes require interaction-event evidence',
      })
    }
    interactionRefs.forEach((ref) => {
      if (ref.sourceId !== canonical.sourceEventId) {
        context.addIssue({
          code: 'custom',
          path: ['outcomes', outcomeIndex, 'classifiedOutcome', 'sourceEventId'],
          message: 'interaction-event evidence source must bind the classified source event',
        })
      }
    })
    canonical.evidenceIds.forEach((id) => {
      if (!evidenceById.has(id)) {
        context.addIssue({
          code: 'custom',
          path: ['outcomes', outcomeIndex, 'classifiedOutcome', 'evidenceIds'],
          message: 'lineage outcome evidence must be present in evidenceRefs',
        })
      }
    })
    if (outcome.reviewEvidenceId !== undefined && outcome.reviewEvidenceId !== null
      && !canonical.evidenceIds.includes(outcome.reviewEvidenceId)) {
      context.addIssue({
        code: 'custom',
        path: ['outcomes', outcomeIndex, 'reviewEvidenceId'],
        message: 'review evidence must be included in the canonical outcome evidence',
      })
    }
    if (outcome.reviewResolution === 'APPROVED'
      && !isBoundHumanReviewEvidence(outcome, evidenceById.get(outcome.reviewEvidenceId ?? ''))) {
      context.addIssue({
        code: 'custom',
        path: ['outcomes', outcomeIndex, 'reviewEvidenceId'],
        message: 'APPROVED review evidence must be a human_review ref bound to the canonical outcome fingerprint',
      })
    }
  }
})

/** Hashes the semantic attribution payload, ignoring its stored fingerprint. */
export function computeOutcomeAttributionFingerprint(value: unknown): string {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const semantic = { ...(value as Record<string, unknown>) }
    delete semantic.fingerprint
    return computeAgentCanonicalFingerprint(semantic)
  }
  return computeAgentCanonicalFingerprint(value)
}

export const outcomeAttributionSchema = z.object({
  schemaVersion: z.literal(OUTCOME_ATTRIBUTION_SCHEMA_VERSION),
  version: artifactVersionSchema,
  fingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  evaluatedAt: agentDateTimeSchema,
  window: z.object({
    start: agentDateTimeSchema,
    end: agentDateTimeSchema,
  }).strict(),
  analysisMode: z.literal(ATTRIBUTION_ANALYSIS_MODE),
  causalClaimAllowed: z.literal(false),
  dataset: z.object({
    datasetKind: z.literal(ATTRIBUTION_DATASET_KIND),
    exposureCount: countSchema,
    datasetFingerprint: agentSha256Schema,
  }).strict(),
  policy: attributionPolicySchema,
  sampleLedger: attributionSampleLedgerSchema,
  outcomeCounts: z.array(attributionOutcomeCountSchema)
    .length(CLASSIFIED_OUTCOME_TYPES.length)
    .superRefine((counts, context) => {
      const types = counts.map((count) => count.outcomeType)
      if (!sortedUniqueStrings(types)
        || !CLASSIFIED_OUTCOME_TYPES.every((type) => types.includes(type))) {
        context.addIssue({ code: 'custom', message: 'outcomeCounts must cover every classified outcome type exactly once, sorted' })
      }
    }),
  observations: z.array(attributionObservationSchema).max(100_000).superRefine((observations, context) => {
    const keys = observations.map((observation) =>
      `${observation.dimension}|${observation.level}|${observation.outcomeType}`)
    if (new Set(keys).size !== keys.length) {
      context.addIssue({ code: 'custom', message: 'observations must be unique per dimension, level, and outcome type' })
    }
    const sorted = observations.every((observation, index) => {
      const previous = observations[index - 1]
      if (previous === undefined) return true
      if (previous.dimension !== observation.dimension) return previous.dimension < observation.dimension
      if (previous.level !== observation.level) return previous.level < observation.level
      return previous.outcomeType < observation.outcomeType
    })
    if (!sorted) {
      context.addIssue({ code: 'custom', message: 'observations must be sorted by dimension, level, and outcome type' })
    }
  }),
  missingnessByField: z.array(attributionMissingnessSchema)
    .length(ATTRIBUTION_DIMENSION_KEYS.length)
    .superRefine((missingness, context) => {
      const fields = missingness.map((entry) => entry.field)
      if (!sortedUniqueStrings(fields)
        || !ATTRIBUTION_DIMENSION_KEYS.every((field) => fields.includes(field))) {
        context.addIssue({ code: 'custom', message: 'missingnessByField must cover every dimension exactly once, sorted' })
      }
    }),
  exposureLineage: z.array(attributionExposureLineageSchema).max(10_000).superRefine((lineage, context) => {
    const ids = lineage.map((entry) => entry.exposureId)
    if (!sortedUniqueStrings(ids)) {
      context.addIssue({ code: 'custom', message: 'exposureLineage must be unique and sorted by exposureId' })
    }
  }),
  reviewRequired: z.boolean(),
  reviewReasonCodes: sortedUniqueReviewReasonCodesSchema,
}).strict().superRefine((artifact, context) => {
  if (artifact.reviewRequired && artifact.reviewReasonCodes.length === 0) {
    context.addIssue({ code: 'custom', path: ['reviewReasonCodes'], message: 'reviewRequired artifacts need a review reason' })
  }
  if (!artifact.reviewRequired && artifact.reviewReasonCodes.length > 0) {
    context.addIssue({ code: 'custom', path: ['reviewReasonCodes'], message: 'non-review artifacts cannot carry review reasons' })
  }
  if (artifact.dataset.exposureCount !== artifact.sampleLedger.totalExposures
    || artifact.dataset.exposureCount !== artifact.exposureLineage.length) {
    context.addIssue({
      code: 'custom',
      path: ['dataset', 'exposureCount'],
      message: 'dataset, ledger, and lineage exposure counts must agree',
    })
  }
  const expectedDatasetFingerprint = computeAttributionDatasetFingerprint(artifact.exposureLineage)
  if (artifact.dataset.datasetFingerprint !== expectedDatasetFingerprint) {
    context.addIssue({
      code: 'custom',
      path: ['dataset', 'datasetFingerprint'],
      message: 'datasetFingerprint must be recomputed from complete exposure lineage',
    })
  }
  const closure = deriveAttributionArtifactClosure(artifact.exposureLineage, artifact.policy)
  artifact.exposureLineage.forEach((entry, lineageIndex) => {
    const expectedCategory = closure.categories.find((category) => category.exposureId === entry.exposureId)
    if (expectedCategory === undefined || entry.ledgerCategory !== expectedCategory.ledgerCategory) {
      context.addIssue({
        code: 'custom',
        path: ['exposureLineage', lineageIndex, 'ledgerCategory'],
        message: 'ledger category must be deterministically derived from lineage',
      })
    }
    if (expectedCategory?.criticalHistoricalStale) {
      context.addIssue({
        code: 'custom',
        path: ['exposureLineage', lineageIndex, 'evidenceRefs'],
        message: 'critical historical stale lineage cannot form an attribution artifact',
      })
    }
    if (compareAgentDateTimes(entry.exposedAt, artifact.evaluatedAt) > 0
      || compareAgentDateTimes(entry.exposedAt, artifact.window.start) < 0
      || compareAgentDateTimes(entry.exposedAt, artifact.window.end) > 0) {
      context.addIssue({ code: 'custom', path: ['exposureLineage', lineageIndex, 'exposedAt'], message: 'lineage exposure time is outside the evaluated window' })
    }
    entry.outcomes.forEach((outcome, outcomeIndex) => {
      if (compareAgentDateTimes(outcome.observedAt, artifact.evaluatedAt) > 0
        || compareAgentDateTimes(outcome.observedAt, artifact.window.start) < 0
        || compareAgentDateTimes(outcome.observedAt, artifact.window.end) > 0) {
        context.addIssue({ code: 'custom', path: ['exposureLineage', lineageIndex, 'outcomes', outcomeIndex, 'observedAt'], message: 'lineage outcome time is outside the evaluated window' })
      }
    })
    entry.evidenceRefs.forEach((ref, refIndex) => {
      if (compareAgentDateTimes(ref.capturedAt, artifact.evaluatedAt) > 0
        || (ref.observedAt !== undefined && compareAgentDateTimes(ref.observedAt, artifact.evaluatedAt) > 0)) {
        context.addIssue({ code: 'custom', path: ['exposureLineage', lineageIndex, 'evidenceRefs', refIndex], message: 'lineage evidence cannot be from the future of evaluatedAt' })
      }
    })
  })
  if (agentStableStringify(artifact.sampleLedger) !== agentStableStringify(closure.ledger)) {
    context.addIssue({
      code: 'custom',
      path: ['sampleLedger'],
      message: 'sample ledger must be deterministically derived from exposure lineage',
    })
  }
  if (agentStableStringify(artifact.outcomeCounts) !== agentStableStringify(closure.outcomeCounts)) {
    context.addIssue({
      code: 'custom',
      path: ['outcomeCounts'],
      message: 'outcome counts must be deterministically derived from exposure lineage',
    })
  }
  for (const [lineageIndex, entry] of artifact.exposureLineage.entries()) {
    entry.evidenceRefs.forEach((ref, refIndex) => {
      if (ref.tenantId !== artifact.tenantId) {
        context.addIssue({
          code: 'custom',
          path: ['exposureLineage', lineageIndex, 'evidenceRefs', refIndex, 'tenantId'],
          message: 'lineage evidence tenant must match artifact tenant',
        })
      }
    })
    entry.outcomes.forEach((outcome, outcomeIndex) => {
      if (outcome.classifiedOutcome.tenantId !== artifact.tenantId) {
        context.addIssue({
          code: 'custom',
          path: ['exposureLineage', lineageIndex, 'outcomes', outcomeIndex, 'classifiedOutcome', 'tenantId'],
          message: 'lineage outcome tenant must match artifact tenant',
        })
      }
    })
  }
  const artifactEvidenceById = new Map<string, string>()
  for (const [lineageIndex, entry] of artifact.exposureLineage.entries()) {
    for (const [refIndex, ref] of entry.evidenceRefs.entries()) {
      const serialized = agentStableStringify(ref)
      const previous = artifactEvidenceById.get(ref.id)
      if (previous !== undefined && previous !== serialized) {
        context.addIssue({
          code: 'custom',
          path: ['exposureLineage', lineageIndex, 'evidenceRefs', refIndex],
          message: 'identical evidence IDs must carry identical complete evidence content',
        })
      }
      artifactEvidenceById.set(ref.id, serialized)
    }
  }
  if (agentStableStringify(artifact.observations) !== agentStableStringify(closure.observations)) {
    context.addIssue({
      code: 'custom',
      path: ['observations'],
      message: 'observations must be deterministically derived from exposure lineage and policy',
    })
  }
  if (agentStableStringify(artifact.missingnessByField) !== agentStableStringify(closure.missingnessByField)) {
    context.addIssue({
      code: 'custom',
      path: ['missingnessByField'],
      message: 'missingness must be deterministically derived from exposure lineage',
    })
  }
  if (artifact.fingerprint !== computeOutcomeAttributionFingerprint(artifact)) {
    context.addIssue({ code: 'custom', path: ['fingerprint'], message: 'fingerprint does not match semantic fields' })
  }
  // This is the authoritative runtime boundary for printable attribution
  // fields.  Keep the matcher bounded to claim-like terms so ordinary
  // identifiers such as `production_v2` remain legal while dimension levels,
  // reason text, evidence claims and nested outcome labels cannot smuggle a
  // causal/decision claim through the public adapter.
  if (agentStableStringify(artifact.reviewReasonCodes) !== agentStableStringify(closure.reviewReasonCodes)) {
    context.addIssue({
      code: 'custom',
      path: ['reviewReasonCodes'],
      message: 'review reason codes must be deterministically derived from lineage and observations',
    })
  }
  if (artifact.reviewRequired !== closure.reviewRequired) {
    context.addIssue({
      code: 'custom',
      path: ['reviewRequired'],
      message: 'reviewRequired must be deterministically derived from review reason codes',
    })
  }
  if (collectAttributionSemanticTexts(artifact).some(containsForbiddenAttributionLanguage)) {
    context.addIssue({
      code: 'custom',
      path: [],
      message: 'attribution artifact contains forbidden causal or decision language',
    })
  }
})

export type OutcomeAttribution = z.infer<typeof outcomeAttributionSchema>

export type AttributionDatasetExposure = {
  exposureId: string
  leadId: string | null
  contactId?: string | null | undefined
  exposedAt: string
  outcomes: readonly AttributionOutcomeBinding[]
  dimensions: AttributionDimensions
  approval: { id: string; version: string; fingerprint: string } | null
  send: { id: string; version: string; fingerprint: string } | null
  evidenceIds: readonly string[]
  evidenceRefs: readonly AgentEvidenceRef[]
}
type LedgerCategory = (typeof ATTRIBUTION_LEDGER_CATEGORIES)[number]
type AttributionLedger = OutcomeAttribution['sampleLedger']

function attributionDatasetSnapshot(exposures: readonly AttributionDatasetExposure[]) {
  return [...exposures]
    .sort((left, right) => left.exposureId < right.exposureId ? -1 : left.exposureId > right.exposureId ? 1 : 0)
    .map((exposure) => ({
      exposureId: exposure.exposureId,
      leadId: exposure.leadId,
      ...(exposure.contactId === undefined ? {} : { contactId: exposure.contactId }),
      exposedAt: exposure.exposedAt,
      outcomes: [...exposure.outcomes]
        .sort((left, right) => left.fingerprint < right.fingerprint ? -1 : left.fingerprint > right.fingerprint ? 1 : 0)
        .map((outcome) => outcome),
      dimensions: Object.fromEntries(ATTRIBUTION_DIMENSION_KEYS
        .filter((dimension) => exposure.dimensions[dimension] !== undefined)
        .sort()
        .map((dimension) => [dimension, exposure.dimensions[dimension]])),
      approval: exposure.approval,
      send: exposure.send,
      evidenceIds: [...new Set(exposure.evidenceIds)].sort(),
      evidenceRefs: [...exposure.evidenceRefs]
        .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
    }))
}

/** Recomputes the immutable dataset identity from the complete output lineage. */
export function computeAttributionDatasetFingerprint(exposures: readonly AttributionDatasetExposure[]): string {
  return computeAgentCanonicalFingerprint(attributionDatasetSnapshot(exposures))
}

export type AttributionArtifactClosure = {
  ledger: AttributionLedger
  outcomeCounts: OutcomeAttribution['outcomeCounts']
  observations: OutcomeAttribution['observations']
  missingnessByField: OutcomeAttribution['missingnessByField']
  reviewRequired: boolean
  reviewReasonCodes: string[]
  categories: Array<{
    exposureId: string
    ledgerCategory: LedgerCategory
    criticalHistoricalStale: boolean
  }>
}

function deriveAttributionLineageCategory(
  entry: AttributionDatasetExposure,
  requiredDimensions: readonly string[],
): { category: LedgerCategory; criticalHistoricalStale: boolean } {
  if (entry.outcomes.length === 0) return { category: 'MISSING_OUTCOME', criticalHistoricalStale: false }
  const eventTimes = [entry.exposedAt, ...entry.outcomes.map((outcome) => outcome.observedAt)]
  let stale = false
  let criticalHistoricalStale = false
  for (const ref of entry.evidenceRefs) {
    if (ref.expiresAt !== undefined && eventTimes.some((eventTime) => compareAgentDateTimes(ref.expiresAt as string, eventTime) <= 0)) {
      stale = true
      if (ref.critical === true) criticalHistoricalStale = true
    }
  }
  if (stale) return { category: 'HISTORICALLY_STALE', criticalHistoricalStale }
  const eligible = entry.outcomes.filter(attributionOutcomeIsEligible)
  if (eligible.length === 0) {
    if (entry.outcomes.some((outcome) => outcome.reviewResolution === 'PENDING')) {
      return { category: 'PENDING_REVIEW', criticalHistoricalStale: false }
    }
    if (entry.outcomes.some((outcome) =>
      outcome.outcomeType === 'UNKNOWN' && outcome.reviewResolution !== 'REJECTED')) {
      return { category: 'UNKNOWN_OUTCOME', criticalHistoricalStale: false }
    }
    return { category: 'REJECTED_REVIEW', criticalHistoricalStale: false }
  }
  if (requiredDimensions.some((dimension) =>
    entry.dimensions[dimension as keyof AttributionDimensions] === undefined)
    || entry.approval === null
    || entry.send === null) {
    return { category: 'UNATTRIBUTED', criticalHistoricalStale: false }
  }
  return { category: 'CONFIRMED_INCLUDED', criticalHistoricalStale: false }
}

function attributionOutcomeIsEligible(outcome: AttributionOutcomeBinding): boolean {
  return (outcome.reviewResolution === 'NOT_REQUIRED' || outcome.reviewResolution === 'APPROVED')
    && outcome.outcomeType !== 'UNKNOWN'
}

/**
 * Derives every aggregate artifact field from immutable exposure lineage and
 * policy. Stored aggregates are never inputs to this helper; callers can use
 * the returned closure to reject coordinated self-hash mutations.
 */
export function deriveAttributionArtifactClosure(
  exposures: readonly AttributionDatasetExposure[],
  policy: Pick<AttributionPolicy, 'minimumConfirmedSample' | 'requiredDimensions'>,
): AttributionArtifactClosure {
  const categories = exposures
    .map((entry) => {
      const derived = deriveAttributionLineageCategory(entry, policy.requiredDimensions)
      return {
        exposureId: entry.exposureId,
        ledgerCategory: derived.category,
        criticalHistoricalStale: derived.criticalHistoricalStale,
      }
    })
    .sort((left, right) => left.exposureId < right.exposureId ? -1 : left.exposureId > right.exposureId ? 1 : 0)
  const categoryByExposureId = new Map(categories.map((entry) => [entry.exposureId, entry]))

  const ledger: AttributionLedger = {
    totalExposures: exposures.length,
    confirmedIncluded: 0,
    unattributed: 0,
    missingOutcome: 0,
    unknownOutcome: 0,
    pendingReview: 0,
    rejectedReview: 0,
    historicallyStale: 0,
  }
  for (const category of categories) {
    if (category.ledgerCategory === 'CONFIRMED_INCLUDED') ledger.confirmedIncluded += 1
    else if (category.ledgerCategory === 'UNATTRIBUTED') ledger.unattributed += 1
    else if (category.ledgerCategory === 'MISSING_OUTCOME') ledger.missingOutcome += 1
    else if (category.ledgerCategory === 'UNKNOWN_OUTCOME') ledger.unknownOutcome += 1
    else if (category.ledgerCategory === 'PENDING_REVIEW') ledger.pendingReview += 1
    else if (category.ledgerCategory === 'REJECTED_REVIEW') ledger.rejectedReview += 1
    else ledger.historicallyStale += 1
  }
  for (const entry of exposures) {
    const category = categoryByExposureId.get(entry.exposureId)?.ledgerCategory
    if (entry.outcomes.some((outcome) => outcome.reviewResolution === 'PENDING')
      && category !== 'PENDING_REVIEW') {
      ledger.pendingReview += 1
    }
    if (entry.outcomes.some((outcome) =>
      outcome.outcomeType === 'UNKNOWN' && outcome.reviewResolution !== 'REJECTED')
      && category !== 'UNKNOWN_OUTCOME') {
      ledger.unknownOutcome += 1
    }
    if (entry.outcomes.some((outcome) => outcome.reviewResolution === 'REJECTED')
      && category !== 'REJECTED_REVIEW') {
      ledger.rejectedReview += 1
    }
  }
  const outcomeCounts = [...CLASSIFIED_OUTCOME_TYPES]
    .map((outcomeType) => ({
      outcomeType,
      count: exposures.reduce((sum, entry) =>
        sum + entry.outcomes.filter((outcome) => outcome.outcomeType === outcomeType).length, 0),
    }))
    .sort((left, right) => left.outcomeType < right.outcomeType ? -1 : left.outcomeType > right.outcomeType ? 1 : 0)
  const confirmed = exposures.filter((entry) =>
    categoryByExposureId.get(entry.exposureId)?.ledgerCategory === 'CONFIRMED_INCLUDED')
  const observations: OutcomeAttribution['observations'] = []
  for (const dimension of [...ATTRIBUTION_DIMENSION_KEYS].sort()) {
    const withDimension = confirmed.filter((entry) => entry.dimensions[dimension] !== undefined)
    const missingDimension = confirmed.length - withDimension.length
    const byLevel = new Map<string, AttributionDatasetExposure[]>()
    for (const entry of withDimension) {
      const level = entry.dimensions[dimension]?.value as string
      const group = byLevel.get(level) ?? []
      group.push(entry)
      byLevel.set(level, group)
    }
    for (const level of [...byLevel.keys()].sort()) {
      const group = byLevel.get(level) as AttributionDatasetExposure[]
      const outcomeTypes = [...new Set(group.flatMap((entry) =>
        entry.outcomes.filter(attributionOutcomeIsEligible).map((outcome) => outcome.outcomeType)))].sort()
      const uncertaintyReasons: string[] = []
      if (group.length < policy.minimumConfirmedSample) uncertaintyReasons.push('BELOW_POLICY_SAMPLE')
      if (missingDimension > 0) uncertaintyReasons.push('DIMENSION_MISSINGNESS')
      for (const outcomeType of outcomeTypes) {
        const numerator = group.filter((entry) =>
          entry.outcomes.some((outcome) =>
            attributionOutcomeIsEligible(outcome) && outcome.outcomeType === outcomeType)).length
        observations.push({
          dimension,
          level,
          outcomeType,
          denominator: group.length,
          numerator,
          observedRate: group.length === 0 ? 0 : numerator / group.length,
          coverage: ledger.confirmedIncluded === 0 ? 0 : group.length / ledger.confirmedIncluded,
          uncertaintyReasons,
        })
      }
    }
  }

  const missingnessByField = [...ATTRIBUTION_DIMENSION_KEYS].sort().map((field) => ({
    field,
    missingCount: exposures.filter((entry) => entry.dimensions[field] === undefined).length,
    totalCount: exposures.length,
  }))

  const reviewReasonCodes = [...new Set([
    ...(ledger.pendingReview > 0 ? ['PENDING_REVIEW_OUTCOMES'] : []),
    ...(ledger.unknownOutcome > 0 ? ['UNKNOWN_OUTCOMES_PRESENT'] : []),
    ...(ledger.unattributed > 0 ? ['UNATTRIBUTED_EXPOSURES'] : []),
    ...(ledger.missingOutcome > 0 ? ['MISSING_OUTCOME_DATA'] : []),
    ...(ledger.historicallyStale > 0 ? ['NON_CRITICAL_HISTORICAL_STALE'] : []),
    ...(observations.some((observation) => observation.uncertaintyReasons.length > 0)
      ? ['UNCERTAIN_OBSERVATIONS']
      : []),
    ...(exposures.some((entry) => {
      const hasEligible = entry.outcomes.some(attributionOutcomeIsEligible)
      const hasUnresolvedSibling = entry.outcomes.some((outcome) =>
        outcome.reviewResolution === 'PENDING'
        || (outcome.outcomeType === 'UNKNOWN' && outcome.reviewResolution !== 'REJECTED'))
      return hasEligible && hasUnresolvedSibling
    }) ? ['MIXED_UNRESOLVED_OUTCOMES'] : []),
    ...(ATTRIBUTION_DIMENSION_KEYS.some((dimension) =>
      !policy.requiredDimensions.includes(dimension)
      && exposures.some((entry) => entry.dimensions[dimension] === undefined))
      ? ['NON_CRITICAL_MISSINGNESS']
      : []),
  ])].sort()

  return {
    ledger,
    outcomeCounts,
    observations,
    missingnessByField,
    reviewRequired: reviewReasonCodes.length > 0,
    reviewReasonCodes,
    categories,
  }
}

function collectAttributionSemanticTexts(artifact: OutcomeAttribution): string[] {
  const texts: string[] = [
    ...artifact.reviewReasonCodes,
    ...artifact.observations.flatMap((observation) => [observation.level, ...observation.uncertaintyReasons]),
  ]
  for (const entry of artifact.exposureLineage) {
    texts.push(...Object.values(entry.dimensions)
      .filter((dimension): dimension is NonNullable<typeof dimension> => dimension !== undefined)
      .map((dimension) => dimension.value))
    texts.push(...entry.evidenceRefs.map((ref) => ref.claim))
    for (const outcome of entry.outcomes) {
      texts.push(...outcome.classifiedOutcome.reviewReasonCodes)
    }
  }
  return texts
}

function resultArtifact(data: Record<string, unknown>): OutcomeAttribution | undefined {
  const artifact = data.outcomeAttribution
  if (artifact === undefined) return undefined
  const parsed = outcomeAttributionSchema.safeParse(artifact)
  return parsed.success ? parsed.data : undefined
}

export const fupanAttributeOutcomesResultSchema = agentSkillResultSchema.superRefine((result, context) => {
  if (result.skillId !== FUPAN_ATTRIBUTION_SKILL_ID) {
    context.addIssue({ code: 'custom', path: ['skillId'], message: `skillId must be ${FUPAN_ATTRIBUTION_SKILL_ID}` })
  }
  if (result.nextHandoffs.length > 0) {
    context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'attribute-outcomes does not dispatch handoffs' })
  }

  const data = result.data
  const artifact = resultArtifact(data)
  const hasArtifactKey = Object.prototype.hasOwnProperty.call(data, 'outcomeAttribution')
  Object.keys(data).filter((key) => key !== 'outcomeAttribution').forEach((key) => {
    context.addIssue({ code: 'custom', path: ['data', key], message: 'unexpected attribute-outcomes data field' })
  })

  if (result.status !== 'failed' && result.error !== undefined) {
    context.addIssue({ code: 'custom', path: ['error'], message: `${result.status} results cannot contain an error` })
  }

  if ((result.status === 'stopped' || result.status === 'failed') && result.evidenceRefs.length > 0) {
    context.addIssue({
      code: 'custom',
      path: ['evidenceRefs'],
      message: `${result.status} results must not carry evidence refs`,
    })
  }

  if (result.status === 'completed' || result.status === 'needs_review') {
    if (!hasArtifactKey || !artifact) {
      context.addIssue({ code: 'custom', path: ['data', 'outcomeAttribution'], message: 'successful results require one valid outcome attribution' })
      return
    }
    const expectedReview = result.status === 'needs_review'
    if (artifact.reviewRequired !== expectedReview) {
      context.addIssue({ code: 'custom', path: ['data', 'outcomeAttribution', 'reviewRequired'], message: `${result.status} reviewRequired mismatch` })
    }
    const lineageEvidenceById = new Map<string, string>()
    let lineageEvidenceConflict = false
    artifact.exposureLineage.forEach((entry) => entry.evidenceRefs.forEach((ref) => {
      const serialized = agentStableStringify(ref)
      const previous = lineageEvidenceById.get(ref.id)
      if (previous !== undefined && previous !== serialized) lineageEvidenceConflict = true
      lineageEvidenceById.set(ref.id, serialized)
    }))
    const resultEvidenceById = new Map(result.evidenceRefs.map((ref) => [ref.id, agentStableStringify(ref)]))
    const lineageIds = [...lineageEvidenceById.keys()].sort()
    const resultEvidenceIds = [...resultEvidenceById.keys()].sort()
    if (lineageEvidenceConflict
      || resultEvidenceIds.length !== lineageIds.length
      || resultEvidenceIds.some((id, index) => id !== lineageIds[index])
      || lineageIds.some((id) => lineageEvidenceById.get(id) !== resultEvidenceById.get(id))) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceRefs'],
        message: 'result evidence must exactly close per-exposure lineage evidence content',
      })
    }
    result.evidenceRefs.forEach((ref, index) => {
      if (ref.tenantId !== artifact.tenantId) {
        context.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'tenantId'], message: 'cross-tenant result evidence' })
      }
    })
  } else if (hasArtifactKey) {
    context.addIssue({ code: 'custom', path: ['data', 'outcomeAttribution'], message: `${result.status} results cannot contain attribution artifacts` })
  }
})

export type FupanAttributeOutcomesResult = z.infer<typeof fupanAttributeOutcomesResultSchema>

// ---------------------------------------------------------------------------
// Strict public snake_case manifests. The public wire contract is snake_case
// while runtime contracts are camelCase; all adapters parse both boundaries.
// ---------------------------------------------------------------------------

const manifestRunContextSchema = z.object({
  tenant_id: z.string().uuid(),
  actor_id: z.string().uuid(),
  agent_id: z.literal('fupan'),
  workflow_run_id: z.string().uuid(),
  skill_run_id: z.string().uuid(),
  product_profile_version: z.string().trim().min(1).max(128),
  product_profile_fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  idempotency_key: z.string().trim().min(1).max(128),
  as_of: agentDateTimeSchema,
  parent_skill_run_id: z.string().uuid().optional(),
}).strict()

const manifestEvidenceRefSchema = z.object({
  id: z.string().trim().min(1).max(256),
  tenant_id: z.string().trim().min(1).max(128),
  reference_kind: agentReferenceKindSchema,
  source_type: z.enum([
    'trade',
    'public_business',
    'public_web',
    'contact_provider',
    'email_verifier',
    'tenant_document',
    'human',
    'interaction_event',
  ]),
  source_id: z.string().trim().min(1).max(256),
  claim: z.string().trim().min(1).max(10_000),
  captured_at: agentDateTimeSchema,
  observed_at: agentDateTimeSchema.optional(),
  expires_at: agentDateTimeSchema.optional(),
  confidence: z.number().finite().min(0).max(1),
  critical: z.boolean().optional(),
}).strict()

const manifestIdSchema = z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
const manifestSha256Schema = z.string().regex(/^[0-9a-f]{64}$/)
const manifestArtifactVersionSchema = z.string().trim().min(1).max(128).regex(/^[\x21-\x7E]+$/)
const manifestDimensionKeySchema = z.enum(ATTRIBUTION_DIMENSION_KEYS)
const manifestReviewResolutionSchema = z.enum(ATTRIBUTION_REVIEW_RESOLUTIONS)
const manifestOutcomeTypeSchema = z.enum(CLASSIFIED_OUTCOME_TYPES)
const manifestSourceOutcomeTypeSchema = z.enum([
  'DELIVERED', 'OPENED', 'CLICKED', 'REPLIED', 'MEETING', 'QUOTE', 'WIN',
  'REJECTION', 'BOUNCE', 'UNSUBSCRIBE', 'COMPLAINT', 'NO_RESPONSE', 'UNKNOWN',
])

const manifestPolicySchema = z.object({
  version: manifestArtifactVersionSchema,
  fingerprint: manifestSha256Schema,
  minimum_confirmed_sample: z.number().int().min(1).max(1_000_000),
  required_dimensions: z.array(manifestDimensionKeySchema).max(ATTRIBUTION_DIMENSION_KEYS.length),
  uncertainty_method: z.enum(ATTRIBUTION_UNCERTAINTY_METHODS),
}).strict()

const manifestLineageSchema = z.object({
  id: manifestIdSchema,
  version: manifestArtifactVersionSchema,
  fingerprint: manifestSha256Schema,
}).strict()

const manifestDimensionValueSchema = z.object({
  value: z.string().min(1).max(128).regex(/^[\x21-\x7E]+$/),
  version: manifestArtifactVersionSchema,
  fingerprint: manifestSha256Schema,
}).strict()

const manifestChannelDimensionValueSchema = z.object({
  value: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
  version: manifestArtifactVersionSchema,
  fingerprint: manifestSha256Schema,
}).strict()

const manifestDimensionsSchema = z.object({
  product_profile: manifestDimensionValueSchema.optional(),
  buyer_segment: manifestDimensionValueSchema.optional(),
  score_band: manifestDimensionValueSchema.optional(),
  evidence_quality_band: manifestDimensionValueSchema.optional(),
  offer: manifestDimensionValueSchema.optional(),
  content_variant: manifestDimensionValueSchema.optional(),
  sequence_step: manifestDimensionValueSchema.optional(),
  channel: manifestChannelDimensionValueSchema.optional(),
  schedule_bucket: manifestDimensionValueSchema.optional(),
}).strict()

const manifestClassifiedOutcomeSchema = z.object({
  schema_version: z.literal('classified-outcome/v1'),
  version: manifestArtifactVersionSchema,
  fingerprint: manifestSha256Schema,
  tenant_id: z.string().uuid(),
  source_event_id: manifestIdSchema,
  source_event_fingerprint: manifestSha256Schema,
  lead_id: z.string().uuid().nullable(),
  contact_id: z.string().uuid().nullable().optional(),
  campaign_id: z.string().uuid().nullable().optional(),
  message_id: z.string().uuid().nullable().optional(),
  sequence_step_id: z.string().uuid().nullable().optional(),
  channel: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
  source_outcome_type: manifestSourceOutcomeTypeSchema,
  outcome_type: manifestOutcomeTypeSchema,
  intent_signal: z.enum(['POSITIVE', 'NEGATIVE', 'NEUTRAL', 'UNKNOWN', 'NOT_APPLICABLE']),
  language: z.string().regex(/^(?:und|[a-z]{2}(?:-[A-Z]{2})?)$/),
  stop_sequence_signal: z.enum(['REQUIRED', 'NOT_REQUIRED', 'UNKNOWN']),
  confidence: z.number().finite().min(0).max(1),
  observed_at: agentDateTimeSchema,
  manual_override_evidence_id: manifestIdSchema.nullable().optional(),
  evidence_ids: z.array(manifestIdSchema).min(1).max(100),
  review_required: z.boolean(),
  review_reason_codes: z.array(reviewReasonCodeSchema).max(32).superRefine((codes, context) => {
    codes.forEach((code, index) => {
      if (containsForbiddenAttributionLanguage(code)) {
        context.addIssue({ code: 'custom', path: [index], message: 'descriptive attribution reason must not carry causal or decision language' })
      }
    })
  }),
}).strict()

const manifestOutcomeBindingSchema = z.object({
  classified_outcome: manifestClassifiedOutcomeSchema,
  schema_version: z.literal('classified-outcome/v1'),
  version: manifestArtifactVersionSchema,
  fingerprint: manifestSha256Schema,
  outcome_type: manifestOutcomeTypeSchema,
  observed_at: agentDateTimeSchema,
  review_resolution: manifestReviewResolutionSchema,
  review_evidence_id: manifestIdSchema.nullable().optional(),
}).strict().superRefine((outcome, context) => {
  const canonical = outcome.classified_outcome
  if (outcome.schema_version !== canonical.schema_version
    || outcome.version !== canonical.version
    || outcome.fingerprint !== canonical.fingerprint
    || outcome.outcome_type !== canonical.outcome_type
    || outcome.observed_at !== canonical.observed_at) {
    context.addIssue({ code: 'custom', path: ['classified_outcome'], message: 'outcome summary must bind complete classified identity' })
  }
})

const manifestExposureSchema = z.object({
  exposure_id: manifestIdSchema,
  lead_id: z.string().uuid().nullable(),
  contact_id: z.string().uuid().nullable().optional(),
  exposed_at: agentDateTimeSchema,
  outcomes: z.array(manifestOutcomeBindingSchema).max(100),
  dimensions: manifestDimensionsSchema,
  approval: manifestLineageSchema.nullable(),
  send: manifestLineageSchema.nullable(),
  evidence_ids: z.array(manifestIdSchema).min(1).max(100),
  evidence_refs: z.array(manifestEvidenceRefSchema).min(1).max(100),
}).strict()

const manifestRequestSchema = z.object({
  schema_version: z.literal(OUTCOME_ATTRIBUTION_REQUEST_SCHEMA_VERSION),
  tenant_id: z.string().uuid(),
  evaluated_at: agentDateTimeSchema,
  window: z.object({
    start: agentDateTimeSchema,
    end: agentDateTimeSchema,
  }).strict(),
  dataset_kind: z.literal(ATTRIBUTION_DATASET_KIND),
  policy: manifestPolicySchema,
  exposures: z.array(manifestExposureSchema).min(1).max(10_000),
}).strict()

export const fupanAttributeOutcomesInputManifestSchema = z.object({
  context: manifestRunContextSchema,
  data: manifestRequestSchema,
  evidence_refs: z.array(manifestEvidenceRefSchema).max(100),
}).strict()

const manifestSampleLedgerSchema = z.object({
  total_exposures: countSchema,
  confirmed_included: countSchema,
  unattributed: countSchema,
  missing_outcome: countSchema,
  unknown_outcome: countSchema,
  pending_review: countSchema,
  rejected_review: countSchema,
  historically_stale: countSchema,
}).strict()

const manifestObservationSchema = z.object({
  dimension: manifestDimensionKeySchema,
  level: z.string().min(1).max(128).regex(/^[\x21-\x7E]+$/).refine(
    (value) => !containsForbiddenAttributionLanguage(value),
    'descriptive attribution levels must not carry causal or decision language',
  ),
  outcome_type: manifestOutcomeTypeSchema,
  denominator: countSchema,
  numerator: countSchema,
  observed_rate: z.number().finite().min(0).max(1),
  coverage: z.number().finite().min(0).max(1),
  uncertainty_reasons: z.array(reviewReasonCodeSchema).max(32).superRefine((codes, context) => {
    codes.forEach((code, index) => {
      if (containsForbiddenAttributionLanguage(code)) {
        context.addIssue({ code: 'custom', path: [index], message: 'descriptive attribution reason must not carry causal or decision language' })
      }
    })
  }),
}).strict()

const manifestMissingnessSchema = z.object({
  field: manifestDimensionKeySchema,
  missing_count: countSchema,
  total_count: countSchema,
}).strict()

const manifestLineageOutcomeSchema = manifestOutcomeBindingSchema

const manifestDimensionBindingSchema = z.object({
  dimension: manifestDimensionKeySchema,
  version: manifestArtifactVersionSchema,
  fingerprint: manifestSha256Schema,
}).strict()

const manifestExposureLineageSchema = z.object({
  exposure_id: manifestIdSchema,
  lead_id: z.string().uuid().nullable(),
  contact_id: z.string().uuid().nullable().optional(),
  exposed_at: agentDateTimeSchema,
  ledger_category: z.enum(ATTRIBUTION_LEDGER_CATEGORIES),
  outcomes: z.array(manifestLineageOutcomeSchema).max(100),
  dimensions: manifestDimensionsSchema,
  dimension_bindings: z.array(manifestDimensionBindingSchema).max(ATTRIBUTION_DIMENSION_KEYS.length),
  approval: manifestLineageSchema.nullable(),
  send: manifestLineageSchema.nullable(),
  evidence_ids: z.array(manifestIdSchema).min(1).max(100),
  evidence_refs: z.array(manifestEvidenceRefSchema).min(1).max(100),
}).strict().superRefine((lineage, context) => {
  const ids = lineage.evidence_refs.map((ref) => ref.id)
  if (new Set(ids).size !== ids.length || !sortedUniqueStrings(ids)) {
    context.addIssue({ code: 'custom', path: ['evidence_refs'], message: 'lineage evidence refs must be unique and sorted' })
  }
  if (ids.length !== lineage.evidence_ids.length || ids.some((id, index) => id !== lineage.evidence_ids[index])) {
    context.addIssue({ code: 'custom', path: ['evidence_refs'], message: 'lineage evidence refs must exactly close evidence_ids' })
  }
})

const manifestArtifactSchema = z.object({
  schema_version: z.literal(OUTCOME_ATTRIBUTION_SCHEMA_VERSION),
  version: manifestArtifactVersionSchema,
  fingerprint: manifestSha256Schema,
  tenant_id: z.string().uuid(),
  evaluated_at: agentDateTimeSchema,
  window: z.object({
    start: agentDateTimeSchema,
    end: agentDateTimeSchema,
  }).strict(),
  analysis_mode: z.literal(ATTRIBUTION_ANALYSIS_MODE),
  causal_claim_allowed: z.literal(false),
  dataset: z.object({
    dataset_kind: z.literal(ATTRIBUTION_DATASET_KIND),
    exposure_count: countSchema,
    dataset_fingerprint: manifestSha256Schema,
  }).strict(),
  policy: manifestPolicySchema,
  sample_ledger: manifestSampleLedgerSchema,
  outcome_counts: z.array(z.object({
    outcome_type: manifestOutcomeTypeSchema,
    count: countSchema,
  }).strict()).length(CLASSIFIED_OUTCOME_TYPES.length),
  observations: z.array(manifestObservationSchema).max(100_000),
  missingness_by_field: z.array(manifestMissingnessSchema).length(ATTRIBUTION_DIMENSION_KEYS.length),
  exposure_lineage: z.array(manifestExposureLineageSchema).max(10_000),
  review_required: z.boolean(),
  review_reason_codes: z.array(reviewReasonCodeSchema).max(32).superRefine((codes, context) => {
    codes.forEach((code, index) => {
      if (containsForbiddenAttributionLanguage(code)) {
        context.addIssue({ code: 'custom', path: [index], message: 'descriptive attribution reason must not carry causal or decision language' })
      }
    })
  }),
}).strict()

const manifestErrorSchema = z.object({
  code: z.string().trim().min(1).max(64),
  message: z.string().min(1).max(2_000),
  retryable: z.boolean(),
  retry_after_seconds: z.number().int().min(1).optional(),
}).strict()

const manifestResultBaseSchema = z.object({
  status: z.enum(['completed', 'needs_review', 'stopped', 'failed']),
  skill_id: z.literal(FUPAN_ATTRIBUTION_SKILL_ID),
  data: z.record(z.string(), z.unknown()),
  evidence_refs: z.array(manifestEvidenceRefSchema).max(100),
  telemetry: z.object({
    duration_ms: z.number().int().min(0),
    tool_calls: z.number().int().min(0),
    model_version: z.string().min(1),
    prompt_version: z.string().min(1),
  }).strict(),
  next_handoffs: z.array(z.never()).max(0),
  error: manifestErrorSchema.optional(),
}).strict()

type ManifestEvidenceRef = z.infer<typeof manifestEvidenceRefSchema>
type ManifestClassifiedOutcome = z.infer<typeof manifestClassifiedOutcomeSchema>
type ManifestLineage = z.infer<typeof manifestLineageSchema>
type ManifestOutcomeBinding = z.infer<typeof manifestOutcomeBindingSchema>
type ManifestDimensions = z.infer<typeof manifestDimensionsSchema>
type ManifestExposure = z.infer<typeof manifestExposureSchema>
type ManifestRequest = z.infer<typeof manifestRequestSchema>
type ManifestInput = z.infer<typeof fupanAttributeOutcomesInputManifestSchema>
type ManifestObservation = z.infer<typeof manifestObservationSchema>
type ManifestLineageOutcome = z.infer<typeof manifestLineageOutcomeSchema>
type ManifestExposureLineage = z.infer<typeof manifestExposureLineageSchema>
type ManifestArtifact = z.infer<typeof manifestArtifactSchema>
type ManifestResultBase = z.infer<typeof manifestResultBaseSchema>

const DIMENSION_KEY_MAP = Object.freeze([
  ['productProfile', 'product_profile'],
  ['buyerSegment', 'buyer_segment'],
  ['scoreBand', 'score_band'],
  ['evidenceQualityBand', 'evidence_quality_band'],
  ['offer', 'offer'],
  ['contentVariant', 'content_variant'],
  ['sequenceStep', 'sequence_step'],
  ['channel', 'channel'],
  ['scheduleBucket', 'schedule_bucket'],
] as const)

function toRuntimeContext(raw: ManifestInput['context']): AgentRunContext {
  return agentRunContextSchema.parse({
    tenantId: raw.tenant_id,
    actorId: raw.actor_id,
    agentId: raw.agent_id,
    agentRunId: raw.workflow_run_id,
    skillRunId: raw.skill_run_id,
    productProfileVersion: raw.product_profile_version,
    productProfileFingerprint: raw.product_profile_fingerprint,
    idempotencyKey: raw.idempotency_key,
    asOf: raw.as_of,
    ...(raw.parent_skill_run_id ? { parentSkillRunId: raw.parent_skill_run_id } : {}),
  })
}

function toPublicContext(context: AgentRunContext): ManifestInput['context'] {
  const parsed = agentRunContextSchema.parse(context)
  return manifestRunContextSchema.parse({
    tenant_id: parsed.tenantId,
    actor_id: parsed.actorId,
    agent_id: parsed.agentId,
    workflow_run_id: parsed.agentRunId,
    skill_run_id: parsed.skillRunId,
    product_profile_version: parsed.productProfileVersion,
    product_profile_fingerprint: parsed.productProfileFingerprint,
    idempotency_key: parsed.idempotencyKey,
    as_of: parsed.asOf,
    ...(parsed.parentSkillRunId ? { parent_skill_run_id: parsed.parentSkillRunId } : {}),
  })
}

function toRuntimeEvidenceRef(raw: ManifestEvidenceRef): AgentEvidenceRef {
  return agentEvidenceRefSchema.parse({
    id: raw.id,
    tenantId: raw.tenant_id,
    referenceKind: raw.reference_kind,
    sourceType: raw.source_type,
    sourceId: raw.source_id,
    claim: raw.claim,
    capturedAt: raw.captured_at,
    ...(raw.observed_at ? { observedAt: raw.observed_at } : {}),
    ...(raw.expires_at ? { expiresAt: raw.expires_at } : {}),
    confidence: raw.confidence,
    ...(raw.critical === undefined ? {} : { critical: raw.critical }),
  })
}

function toPublicEvidenceRef(ref: AgentEvidenceRef): ManifestEvidenceRef {
  const parsed = agentEvidenceRefSchema.parse(ref)
  return manifestEvidenceRefSchema.parse({
    id: parsed.id,
    tenant_id: parsed.tenantId,
    reference_kind: parsed.referenceKind,
    source_type: parsed.sourceType,
    source_id: parsed.sourceId,
    claim: parsed.claim,
    captured_at: parsed.capturedAt,
    ...(parsed.observedAt ? { observed_at: parsed.observedAt } : {}),
    ...(parsed.expiresAt ? { expires_at: parsed.expiresAt } : {}),
    confidence: parsed.confidence,
    ...(parsed.critical === undefined ? {} : { critical: parsed.critical }),
  })
}

function toRuntimeLineage(raw: ManifestLineage | null): { id: string; version: string; fingerprint: string } | null {
  if (raw === null) return null
  return { id: raw.id, version: raw.version, fingerprint: raw.fingerprint }
}

function toPublicLineage(lineage: { id: string; version: string; fingerprint: string } | null): ManifestLineage | null {
  if (lineage === null) return null
  return manifestLineageSchema.parse({
    id: lineage.id,
    version: lineage.version,
    fingerprint: lineage.fingerprint,
  })
}

function toRuntimeDimensions(raw: ManifestDimensions): AttributionDimensions {
  const dimensions: Record<string, unknown> = {}
  for (const [runtimeKey, publicKey] of DIMENSION_KEY_MAP) {
    const value = raw[publicKey as keyof ManifestDimensions]
    if (value !== undefined) dimensions[runtimeKey] = value
  }
  return attributionDimensionsSchema.parse(dimensions)
}

function toPublicDimensions(dimensions: AttributionDimensions): ManifestDimensions {
  const parsed = attributionDimensionsSchema.parse(dimensions)
  const raw: Record<string, unknown> = {}
  for (const [runtimeKey, publicKey] of DIMENSION_KEY_MAP) {
    const value = parsed[runtimeKey as keyof AttributionDimensions]
    if (value !== undefined) raw[publicKey] = value
  }
  return manifestDimensionsSchema.parse(raw)
}

function toRuntimeClassifiedOutcome(raw: ManifestClassifiedOutcome): ClassifiedOutcome {
  return classifiedOutcomeSchema.parse({
    schemaVersion: raw.schema_version,
    version: raw.version,
    fingerprint: raw.fingerprint,
    tenantId: raw.tenant_id,
    sourceEventId: raw.source_event_id,
    sourceEventFingerprint: raw.source_event_fingerprint,
    leadId: raw.lead_id,
    ...(raw.contact_id === undefined ? {} : { contactId: raw.contact_id }),
    ...(raw.campaign_id === undefined ? {} : { campaignId: raw.campaign_id }),
    ...(raw.message_id === undefined ? {} : { messageId: raw.message_id }),
    ...(raw.sequence_step_id === undefined ? {} : { sequenceStepId: raw.sequence_step_id }),
    channel: raw.channel,
    sourceOutcomeType: raw.source_outcome_type,
    outcomeType: raw.outcome_type,
    intentSignal: raw.intent_signal,
    language: raw.language,
    stopSequenceSignal: raw.stop_sequence_signal,
    confidence: raw.confidence,
    observedAt: raw.observed_at,
    ...(raw.manual_override_evidence_id === undefined
      ? {}
      : { manualOverrideEvidenceId: raw.manual_override_evidence_id }),
    evidenceIds: raw.evidence_ids,
    reviewRequired: raw.review_required,
    reviewReasonCodes: raw.review_reason_codes,
  })
}

function toPublicClassifiedOutcome(outcome: ClassifiedOutcome): ManifestClassifiedOutcome {
  const parsed = classifiedOutcomeSchema.parse(outcome)
  return manifestClassifiedOutcomeSchema.parse({
    schema_version: parsed.schemaVersion,
    version: parsed.version,
    fingerprint: parsed.fingerprint,
    tenant_id: parsed.tenantId,
    source_event_id: parsed.sourceEventId,
    source_event_fingerprint: parsed.sourceEventFingerprint,
    lead_id: parsed.leadId,
    ...(parsed.contactId === undefined ? {} : { contact_id: parsed.contactId }),
    ...(parsed.campaignId === undefined ? {} : { campaign_id: parsed.campaignId }),
    ...(parsed.messageId === undefined ? {} : { message_id: parsed.messageId }),
    ...(parsed.sequenceStepId === undefined ? {} : { sequence_step_id: parsed.sequenceStepId }),
    channel: parsed.channel,
    source_outcome_type: parsed.sourceOutcomeType,
    outcome_type: parsed.outcomeType,
    intent_signal: parsed.intentSignal,
    language: parsed.language,
    stop_sequence_signal: parsed.stopSequenceSignal,
    confidence: parsed.confidence,
    observed_at: parsed.observedAt,
    ...(parsed.manualOverrideEvidenceId === undefined
      ? {}
      : { manual_override_evidence_id: parsed.manualOverrideEvidenceId }),
    evidence_ids: parsed.evidenceIds,
    review_required: parsed.reviewRequired,
    review_reason_codes: parsed.reviewReasonCodes,
  })
}

function toRuntimeOutcomeBinding(raw: ManifestOutcomeBinding): AttributionOutcomeBinding {
  return attributionOutcomeBindingSchema.parse({
    classifiedOutcome: toRuntimeClassifiedOutcome(raw.classified_outcome),
    schemaVersion: raw.schema_version,
    version: raw.version,
    fingerprint: raw.fingerprint,
    outcomeType: raw.outcome_type,
    observedAt: raw.observed_at,
    reviewResolution: raw.review_resolution,
    ...(raw.review_evidence_id === undefined ? {} : { reviewEvidenceId: raw.review_evidence_id }),
  })
}

function toPublicOutcomeBinding(outcome: AttributionOutcomeBinding): ManifestOutcomeBinding {
  const parsed = attributionOutcomeBindingSchema.parse(outcome)
  return manifestOutcomeBindingSchema.parse({
    classified_outcome: toPublicClassifiedOutcome(parsed.classifiedOutcome),
    schema_version: parsed.schemaVersion,
    version: parsed.version,
    fingerprint: parsed.fingerprint,
    outcome_type: parsed.outcomeType,
    observed_at: parsed.observedAt,
    review_resolution: parsed.reviewResolution,
    ...(parsed.reviewEvidenceId === undefined ? {} : { review_evidence_id: parsed.reviewEvidenceId }),
  })
}

function toRuntimeExposure(raw: ManifestExposure): AttributionExposure {
  return attributionExposureSchema.parse({
    exposureId: raw.exposure_id,
    leadId: raw.lead_id,
    ...(raw.contact_id === undefined ? {} : { contactId: raw.contact_id }),
    exposedAt: raw.exposed_at,
    outcomes: raw.outcomes.map(toRuntimeOutcomeBinding),
    dimensions: toRuntimeDimensions(raw.dimensions),
    approval: toRuntimeLineage(raw.approval),
    send: toRuntimeLineage(raw.send),
    evidenceIds: raw.evidence_ids,
    evidenceRefs: raw.evidence_refs.map(toRuntimeEvidenceRef),
  })
}

function toPublicExposure(exposure: AttributionExposure): ManifestExposure {
  const parsed = attributionExposureSchema.parse(exposure)
  return manifestExposureSchema.parse({
    exposure_id: parsed.exposureId,
    lead_id: parsed.leadId,
    ...(parsed.contactId === undefined ? {} : { contact_id: parsed.contactId }),
    exposed_at: parsed.exposedAt,
    outcomes: parsed.outcomes.map(toPublicOutcomeBinding),
    dimensions: toPublicDimensions(parsed.dimensions),
    approval: toPublicLineage(parsed.approval),
    send: toPublicLineage(parsed.send),
    evidence_ids: parsed.evidenceIds,
    evidence_refs: parsed.evidenceRefs.map(toPublicEvidenceRef),
  })
}

function toRuntimePolicy(raw: ManifestRequest['policy']): AttributionPolicy {
  return attributionPolicySchema.parse({
    version: raw.version,
    fingerprint: raw.fingerprint,
    minimumConfirmedSample: raw.minimum_confirmed_sample,
    requiredDimensions: raw.required_dimensions,
    uncertaintyMethod: raw.uncertainty_method,
  })
}

function toPublicPolicy(policy: AttributionPolicy): ManifestRequest['policy'] {
  const parsed = attributionPolicySchema.parse(policy)
  return manifestPolicySchema.parse({
    version: parsed.version,
    fingerprint: parsed.fingerprint,
    minimum_confirmed_sample: parsed.minimumConfirmedSample,
    required_dimensions: parsed.requiredDimensions,
    uncertainty_method: parsed.uncertaintyMethod,
  })
}

function toRuntimeRequest(raw: ManifestRequest): OutcomeAttributionRequest {
  return outcomeAttributionRequestSchema.parse({
    schemaVersion: raw.schema_version,
    tenantId: raw.tenant_id,
    evaluatedAt: raw.evaluated_at,
    window: raw.window,
    datasetKind: raw.dataset_kind,
    policy: toRuntimePolicy(raw.policy),
    exposures: raw.exposures.map(toRuntimeExposure),
  })
}

function toPublicRequest(request: OutcomeAttributionRequest): ManifestRequest {
  const parsed = outcomeAttributionRequestSchema.parse(request)
  return manifestRequestSchema.parse({
    schema_version: parsed.schemaVersion,
    tenant_id: parsed.tenantId,
    evaluated_at: parsed.evaluatedAt,
    window: parsed.window,
    dataset_kind: parsed.datasetKind,
    policy: toPublicPolicy(parsed.policy),
    exposures: parsed.exposures.map(toPublicExposure),
  })
}

function assertFupanAttributionInputClosure(
  context: AgentRunContext,
  request: OutcomeAttributionRequest,
  evidenceRefs: readonly AgentEvidenceRef[],
): void {
  if (context.agentId !== 'fupan') throw new Error('Fupan attribution context agentId must be fupan')
  if (request.tenantId !== context.tenantId) throw new Error('Fupan attribution tenant must match run context')
  for (const exposure of request.exposures) {
    const profile = exposure.dimensions.productProfile
    if (profile !== undefined
      && (profile.version !== context.productProfileVersion
        || profile.fingerprint !== context.productProfileFingerprint)) {
      throw new Error('Fupan attribution product profile must match run context')
    }
  }
  const unionById = new Map<string, string>()
  for (const exposure of request.exposures) {
    for (const ref of exposure.evidenceRefs) {
      const serialized = agentStableStringify(ref)
      const existing = unionById.get(ref.id)
      if (existing !== undefined && existing !== serialized) {
        throw new Error('Fupan attribution evidence ids must not conflict across exposures')
      }
      unionById.set(ref.id, serialized)
    }
  }
  if (unionById.size !== evidenceRefs.length) {
    throw new Error('Fupan attribution envelope evidence must close exposure evidence')
  }
  for (const ref of evidenceRefs) {
    if (ref.tenantId !== context.tenantId) throw new Error('Fupan attribution evidence refs must match run tenant')
    if (unionById.get(ref.id) !== agentStableStringify(ref)) {
      throw new Error('Fupan attribution envelope evidence must close exposure evidence')
    }
  }
}

export function fromFupanAttributeOutcomesInputManifest(manifest: unknown): AgentSkillInput {
  const raw = fupanAttributeOutcomesInputManifestSchema.parse(manifest)
  const input = agentSkillInputSchema.parse({
    context: toRuntimeContext(raw.context),
    data: toRuntimeRequest(raw.data),
    evidenceRefs: raw.evidence_refs.map(toRuntimeEvidenceRef),
  })
  assertFupanAttributionInputClosure(
    input.context,
    input.data as unknown as OutcomeAttributionRequest,
    input.evidenceRefs,
  )
  return input
}

export function toFupanAttributeOutcomesInputManifest(input: AgentSkillInput): ManifestInput {
  const parsed = agentSkillInputSchema.parse(input)
  const request = outcomeAttributionRequestSchema.parse(parsed.data)
  assertFupanAttributionInputClosure(parsed.context, request, parsed.evidenceRefs)
  return fupanAttributeOutcomesInputManifestSchema.parse({
    context: toPublicContext(parsed.context),
    data: toPublicRequest(request),
    evidence_refs: parsed.evidenceRefs.map(toPublicEvidenceRef),
  })
}

function toRuntimeObservation(raw: ManifestObservation): OutcomeAttribution['observations'][number] {
  return attributionObservationSchema.parse({
    dimension: raw.dimension,
    level: raw.level,
    outcomeType: raw.outcome_type,
    denominator: raw.denominator,
    numerator: raw.numerator,
    observedRate: raw.observed_rate,
    coverage: raw.coverage,
    uncertaintyReasons: raw.uncertainty_reasons,
  })
}

function toPublicObservation(observation: OutcomeAttribution['observations'][number]): ManifestObservation {
  return manifestObservationSchema.parse({
    dimension: observation.dimension,
    level: observation.level,
    outcome_type: observation.outcomeType,
    denominator: observation.denominator,
    numerator: observation.numerator,
    observed_rate: observation.observedRate,
    coverage: observation.coverage,
    uncertainty_reasons: observation.uncertaintyReasons,
  })
}

function toRuntimeLineageOutcome(raw: ManifestLineageOutcome): z.infer<typeof attributionLineageOutcomeSchema> {
  return toRuntimeOutcomeBinding(raw)
}

function toPublicLineageOutcome(outcome: z.infer<typeof attributionLineageOutcomeSchema>): ManifestLineageOutcome {
  return toPublicOutcomeBinding(outcome)
}

function toRuntimeExposureLineage(raw: ManifestExposureLineage): OutcomeAttribution['exposureLineage'][number] {
  return attributionExposureLineageSchema.parse({
    exposureId: raw.exposure_id,
    leadId: raw.lead_id,
    ...(raw.contact_id === undefined ? {} : { contactId: raw.contact_id }),
    exposedAt: raw.exposed_at,
    ledgerCategory: raw.ledger_category,
    outcomes: raw.outcomes.map(toRuntimeLineageOutcome),
    dimensions: toRuntimeDimensions(raw.dimensions),
    dimensionBindings: raw.dimension_bindings,
    approval: toRuntimeLineage(raw.approval),
    send: toRuntimeLineage(raw.send),
    evidenceIds: raw.evidence_ids,
    evidenceRefs: raw.evidence_refs.map(toRuntimeEvidenceRef),
  })
}

function toPublicExposureLineage(entry: OutcomeAttribution['exposureLineage'][number]): ManifestExposureLineage {
  return manifestExposureLineageSchema.parse({
    exposure_id: entry.exposureId,
    lead_id: entry.leadId,
    ...(entry.contactId === undefined ? {} : { contact_id: entry.contactId }),
    exposed_at: entry.exposedAt,
    ledger_category: entry.ledgerCategory,
    outcomes: entry.outcomes.map(toPublicLineageOutcome),
    dimensions: toPublicDimensions(entry.dimensions),
    dimension_bindings: entry.dimensionBindings,
    approval: toPublicLineage(entry.approval),
    send: toPublicLineage(entry.send),
    evidence_ids: entry.evidenceIds,
    evidence_refs: entry.evidenceRefs.map(toPublicEvidenceRef),
  })
}

function toRuntimeArtifact(raw: ManifestArtifact): OutcomeAttribution {
  return outcomeAttributionSchema.parse({
    schemaVersion: raw.schema_version,
    version: raw.version,
    fingerprint: raw.fingerprint,
    tenantId: raw.tenant_id,
    evaluatedAt: raw.evaluated_at,
    window: raw.window,
    analysisMode: raw.analysis_mode,
    causalClaimAllowed: raw.causal_claim_allowed,
    dataset: {
      datasetKind: raw.dataset.dataset_kind,
      exposureCount: raw.dataset.exposure_count,
      datasetFingerprint: raw.dataset.dataset_fingerprint,
    },
    policy: toRuntimePolicy(raw.policy),
    sampleLedger: {
      totalExposures: raw.sample_ledger.total_exposures,
      confirmedIncluded: raw.sample_ledger.confirmed_included,
      unattributed: raw.sample_ledger.unattributed,
      missingOutcome: raw.sample_ledger.missing_outcome,
      unknownOutcome: raw.sample_ledger.unknown_outcome,
      pendingReview: raw.sample_ledger.pending_review,
      rejectedReview: raw.sample_ledger.rejected_review,
      historicallyStale: raw.sample_ledger.historically_stale,
    },
    outcomeCounts: raw.outcome_counts.map((count) => ({
      outcomeType: count.outcome_type,
      count: count.count,
    })),
    observations: raw.observations.map(toRuntimeObservation),
    missingnessByField: raw.missingness_by_field.map((entry) => ({
      field: entry.field,
      missingCount: entry.missing_count,
      totalCount: entry.total_count,
    })),
    exposureLineage: raw.exposure_lineage.map(toRuntimeExposureLineage),
    reviewRequired: raw.review_required,
    reviewReasonCodes: raw.review_reason_codes,
  })
}

function toPublicArtifact(artifact: OutcomeAttribution): ManifestArtifact {
  const parsed = outcomeAttributionSchema.parse(artifact)
  return manifestArtifactSchema.parse({
    schema_version: parsed.schemaVersion,
    version: parsed.version,
    fingerprint: parsed.fingerprint,
    tenant_id: parsed.tenantId,
    evaluated_at: parsed.evaluatedAt,
    window: parsed.window,
    analysis_mode: parsed.analysisMode,
    causal_claim_allowed: parsed.causalClaimAllowed,
    dataset: {
      dataset_kind: parsed.dataset.datasetKind,
      exposure_count: parsed.dataset.exposureCount,
      dataset_fingerprint: parsed.dataset.datasetFingerprint,
    },
    policy: toPublicPolicy(parsed.policy),
    sample_ledger: {
      total_exposures: parsed.sampleLedger.totalExposures,
      confirmed_included: parsed.sampleLedger.confirmedIncluded,
      unattributed: parsed.sampleLedger.unattributed,
      missing_outcome: parsed.sampleLedger.missingOutcome,
      unknown_outcome: parsed.sampleLedger.unknownOutcome,
      pending_review: parsed.sampleLedger.pendingReview,
      rejected_review: parsed.sampleLedger.rejectedReview,
      historically_stale: parsed.sampleLedger.historicallyStale,
    },
    outcome_counts: parsed.outcomeCounts.map((count) => ({
      outcome_type: count.outcomeType,
      count: count.count,
    })),
    observations: parsed.observations.map(toPublicObservation),
    missingness_by_field: parsed.missingnessByField.map((entry) => ({
      field: entry.field,
      missing_count: entry.missingCount,
      total_count: entry.totalCount,
    })),
    exposure_lineage: parsed.exposureLineage.map(toPublicExposureLineage),
    review_required: parsed.reviewRequired,
    review_reason_codes: parsed.reviewReasonCodes,
  })
}

function toRuntimeResultRaw(raw: ManifestResultBase): FupanAttributeOutcomesResult {
  const { outcome_attribution: outcomeAttribution, ...unmappedData } = raw.data
  const data = outcomeAttribution === undefined
    ? unmappedData
    : {
      ...unmappedData,
      outcomeAttribution: toRuntimeArtifact(outcomeAttribution as ManifestArtifact),
    }
  return fupanAttributeOutcomesResultSchema.parse({
    status: raw.status,
    skillId: raw.skill_id,
    data,
    evidenceRefs: raw.evidence_refs.map(toRuntimeEvidenceRef),
    telemetry: {
      durationMs: raw.telemetry.duration_ms,
      toolCalls: raw.telemetry.tool_calls,
      modelVersion: raw.telemetry.model_version,
      promptVersion: raw.telemetry.prompt_version,
    },
    nextHandoffs: raw.next_handoffs,
    ...(raw.error
      ? {
        error: {
          code: raw.error.code,
          message: raw.error.message,
          retryable: raw.error.retryable,
          ...(raw.error.retry_after_seconds === undefined
            ? {}
            : { retryAfterSeconds: raw.error.retry_after_seconds }),
        },
      }
      : {}),
  })
}

export const fupanAttributeOutcomesResultManifestSchema = manifestResultBaseSchema.superRefine((raw, context) => {
  if (raw.evidence_refs.some((ref, index) => {
    const previous = raw.evidence_refs[index - 1]
    return previous !== undefined && previous.id >= ref.id
  })) {
    context.addIssue({ code: 'custom', path: ['evidence_refs'], message: 'evidence refs must be sorted by id' })
  }
  try {
    toRuntimeResultRaw(raw)
  } catch (error) {
    context.addIssue({
      code: 'custom',
      path: [],
      message: error instanceof Error ? error.message : 'invalid Fupan attribution result closure',
    })
  }
})

type ManifestResult = z.infer<typeof fupanAttributeOutcomesResultManifestSchema>

export function fromFupanAttributeOutcomesResultManifest(manifest: unknown): FupanAttributeOutcomesResult {
  return toRuntimeResultRaw(fupanAttributeOutcomesResultManifestSchema.parse(manifest))
}

export function toFupanAttributeOutcomesResultManifest(result: FupanAttributeOutcomesResult): ManifestResult {
  const parsed = fupanAttributeOutcomesResultSchema.parse(result)
  return fupanAttributeOutcomesResultManifestSchema.parse({
    status: parsed.status,
    skill_id: parsed.skillId,
    data: parsed.status === 'completed' || parsed.status === 'needs_review'
      ? { outcome_attribution: toPublicArtifact(parsed.data.outcomeAttribution as OutcomeAttribution) }
      : {},
    evidence_refs: parsed.evidenceRefs.map(toPublicEvidenceRef),
    telemetry: {
      duration_ms: parsed.telemetry.durationMs,
      tool_calls: parsed.telemetry.toolCalls,
      model_version: parsed.telemetry.modelVersion,
      prompt_version: parsed.telemetry.promptVersion,
    },
    next_handoffs: [],
    ...(parsed.error
      ? {
        error: {
          code: parsed.error.code,
          message: parsed.error.message,
          retryable: parsed.error.retryable,
          ...(parsed.error.retryAfterSeconds === undefined
            ? {}
            : { retry_after_seconds: parsed.error.retryAfterSeconds }),
        },
      }
      : {}),
  })
}

// Explicit aliases make the provider-neutral boundary discoverable without changing the shared index.
export const fupanOutcomeAttributionRequestSchema = outcomeAttributionRequestSchema
export const fupanOutcomeAttributionSchema = outcomeAttributionSchema
