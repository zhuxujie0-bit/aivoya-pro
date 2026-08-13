import {
  ATTRIBUTION_DIMENSION_KEYS,
  agentSerializedSizeWithin,
  agentDateTimeSchema,
  agentEvidenceRefSchema,
  agentRunContextSchema,
  agentStableStringify,
  compareAgentDateTimes,
  computeAttributionDatasetFingerprint,
  computeAttributionPolicyFingerprint,
  computeOutcomeAttributionFingerprint,
  deriveAttributionArtifactClosure,
  fupanAttributeOutcomesInputManifestSchema,
  fupanAttributeOutcomesResultManifestSchema,
  fupanAttributeOutcomesResultSchema,
  fromFupanAttributeOutcomesInputManifest,
  fromFupanAttributeOutcomesResultManifest,
  outcomeAttributionRequestSchema,
  outcomeAttributionSchema,
  toFupanAttributeOutcomesInputManifest,
  toFupanAttributeOutcomesResultManifest,
  type AgentEvidenceRef,
  type AgentRunContext,
  type AgentSkillInput,
  type AttributionDatasetExposure,
  type FupanAttributeOutcomesResult,
  type OutcomeAttribution,
  type OutcomeAttributionRequest,
} from '@aivoya/contracts'

/** Stable version of the local, dependency-free Fupan Portable implementation. */
export const FUPAN_ATTRIBUTION_MODULE_VERSION = 'fupan-runtime/1' as const
export const FUPAN_ATTRIBUTION_ARTIFACT_TYPE = 'outcome_attribution' as const
export const FUPAN_ATTRIBUTION_ARTIFACT_SCHEMA_VERSION = 'outcome-attribution/v1' as const
export const FUPAN_ATTRIBUTION_ARTIFACT_VERSION = 'attribution/1' as const
export const FUPAN_ATTRIBUTION_MODEL_VERSION = 'deterministic' as const
export const FUPAN_ATTRIBUTION_PROMPT_VERSION = 'fupan/attribute-outcomes/v1' as const

const SKILL_ID = 'fupan/attribute-outcomes' as const
const TELEMETRY = Object.freeze({
  durationMs: 0,
  toolCalls: 0,
  modelVersion: FUPAN_ATTRIBUTION_MODEL_VERSION,
  promptVersion: FUPAN_ATTRIBUTION_PROMPT_VERSION,
})

// Preserve the buyer-qualification public adapter surface while keeping its
// strict manifest implementation in @aivoya/contracts for standalone tools.
export {
  fupanAttributeOutcomesInputManifestSchema,
  fupanAttributeOutcomesResultManifestSchema,
  fromFupanAttributeOutcomesInputManifest,
  fromFupanAttributeOutcomesResultManifest,
  toFupanAttributeOutcomesInputManifest,
  toFupanAttributeOutcomesResultManifest,
}

type StopCode =
  | 'INVALID_CONTEXT'
  | 'TENANT_MISMATCH'
  | 'VERSION_CONFLICT'
  | 'POLICY_FINGERPRINT_CONFLICT'
  | 'FUTURE_EVENT'
  | 'OUT_OF_WINDOW_SCOPE'
  | 'EVIDENCE_CLOSURE_FAILURE'
  | 'REVIEW_PROVENANCE_FAILURE'
  | 'CRITICAL_HISTORICAL_STALE'
  | 'INSUFFICIENT_CONFIRMED_SAMPLE'

type LedgerCategory = OutcomeAttribution['exposureLineage'][number]['ledgerCategory']

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16)
}

function resultEnvelope(
  status: FupanAttributeOutcomesResult['status'],
  data: Record<string, unknown>,
  evidenceRefs: readonly AgentEvidenceRef[],
  error?: { code: string; message: string; retryable: boolean },
): FupanAttributeOutcomesResult {
  return fupanAttributeOutcomesResultSchema.parse({
    status,
    skillId: SKILL_ID,
    data,
    evidenceRefs: [...evidenceRefs],
    telemetry: { ...TELEMETRY },
    nextHandoffs: [],
    ...(error ? { error } : {}),
  })
}

function stopped(code: StopCode): FupanAttributeOutcomesResult {
  // Stop codes intentionally do not enter the shared result data envelope: the
  // frozen contract requires stopped results to be side-effect-free data={}
  // values. The caller can classify the stop from its validated inputs.
  void code
  return resultEnvelope('stopped', {}, [])
}

function failed(code: string): FupanAttributeOutcomesResult {
  return resultEnvelope('failed', {}, [], {
    code,
    message: 'outcome attribution request is invalid',
    retryable: false,
  })
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isValidInstant(value: unknown): value is string {
  return typeof value === 'string' && agentDateTimeSchema.safeParse(value).success
}

/**
 * Tolerant pre-parse stop guards. Anything too malformed to evaluate falls
 * through to the strict schema, which fails closed as a safe error instead.
 */
function detectPreParseStopCode(raw: unknown, context: AgentRunContext): StopCode | null {
  if (!isPlainObject(raw)) return null
  if (typeof raw.schemaVersion === 'string' && raw.schemaVersion !== 'outcome-attribution-request/v1') {
    return 'VERSION_CONFLICT'
  }
  if (typeof raw.tenantId === 'string' && raw.tenantId !== context.tenantId) {
    return 'TENANT_MISMATCH'
  }
  const policy = raw.policy
  if (isPlainObject(policy) && typeof policy.fingerprint === 'string'
    && /^[0-9a-f]{64}$/.test(policy.fingerprint)
    && policy.fingerprint !== computeAttributionPolicyFingerprint(policy)) {
    return 'POLICY_FINGERPRINT_CONFLICT'
  }
  const window = isPlainObject(raw.window) ? raw.window : undefined
  if (isValidInstant(raw.evaluatedAt) && isValidInstant(window?.start) && isValidInstant(window?.end)
    && Array.isArray(raw.exposures)) {
    for (const exposure of raw.exposures) {
      if (!isPlainObject(exposure)) continue
      const eventTimes: string[] = []
      if (isValidInstant(exposure.exposedAt)) eventTimes.push(exposure.exposedAt)
      if (Array.isArray(exposure.outcomes)) {
        for (const outcome of exposure.outcomes) {
          if (isPlainObject(outcome) && isValidInstant(outcome.observedAt)) eventTimes.push(outcome.observedAt)
        }
      }
      if (Array.isArray(exposure.evidenceRefs)) {
        for (const ref of exposure.evidenceRefs) {
          if (!isPlainObject(ref)) continue
          const evidenceTimes = [ref.capturedAt, ref.observedAt]
            .filter((value): value is string => isValidInstant(value))
          for (const evidenceTime of evidenceTimes) {
            if (compareAgentDateTimes(evidenceTime, raw.evaluatedAt) > 0) return 'FUTURE_EVENT'
          }
        }
      }
      for (const eventTime of eventTimes) {
        if (compareAgentDateTimes(eventTime, raw.evaluatedAt) > 0) return 'FUTURE_EVENT'
        if (compareAgentDateTimes(eventTime, window.start as string) < 0
          || compareAgentDateTimes(eventTime, window.end as string) > 0) {
          return 'OUT_OF_WINDOW_SCOPE'
        }
      }
    }
    for (const exposure of raw.exposures) {
      if (!isPlainObject(exposure) || !Array.isArray(exposure.outcomes) || !Array.isArray(exposure.evidenceRefs)) continue
      const evidenceById = new Map(exposure.evidenceRefs
        .filter(isPlainObject)
        .map((ref) => [ref.id, ref]))
      for (const outcome of exposure.outcomes) {
        if (!isPlainObject(outcome) || outcome.reviewResolution !== 'APPROVED') continue
        const reviewId = typeof outcome.reviewEvidenceId === 'string' ? outcome.reviewEvidenceId : undefined
        const reviewRef = reviewId === undefined ? undefined : evidenceById.get(reviewId)
        if (!reviewRef
          || reviewRef.referenceKind !== 'human_review'
          || reviewRef.sourceType !== 'human'
          || reviewRef.sourceId !== outcome.fingerprint) {
          return 'REVIEW_PROVENANCE_FAILURE'
        }
      }
    }
  }
  return null
}

function exposureEventTimes(exposure: AttributionDatasetExposure): string[] {
  return [exposure.exposedAt, ...exposure.outcomes.map((outcome) => outcome.observedAt)]
}

function isHistoricallyStale(ref: AgentEvidenceRef, eventTimes: readonly string[]): boolean {
  return ref.expiresAt !== undefined
    && eventTimes.some((eventTime) => compareAgentDateTimes(ref.expiresAt as string, eventTime) <= 0)
}

function attributeValidatedRequest(
  context: AgentRunContext,
  request: OutcomeAttributionRequest,
  rawEvidenceRefs: readonly AgentEvidenceRef[],
): FupanAttributeOutcomesResult {
  const parsedRefs = rawEvidenceRefs.map((ref) => agentEvidenceRefSchema.safeParse(ref))
  if (parsedRefs.some((parsed) => !parsed.success)) return stopped('EVIDENCE_CLOSURE_FAILURE')
  const refs = parsedRefs.map((parsed) => parsed.data) as AgentEvidenceRef[]

  const unionById = new Map<string, string>()
  const refById = new Map<string, AgentEvidenceRef>()
  for (const exposure of request.exposures) {
    for (const ref of exposure.evidenceRefs) {
      const serialized = agentStableStringify(ref)
      const existing = unionById.get(ref.id)
      if (existing !== undefined && existing !== serialized) return stopped('EVIDENCE_CLOSURE_FAILURE')
      unionById.set(ref.id, serialized)
      refById.set(ref.id, ref)
    }
  }
  if (unionById.size !== refs.length
    || refs.some((ref) => unionById.get(ref.id) !== agentStableStringify(ref))) {
    return stopped('EVIDENCE_CLOSURE_FAILURE')
  }
  if (refs.some((ref) => ref.tenantId !== context.tenantId)) return stopped('TENANT_MISMATCH')

  for (const exposure of request.exposures) {
    for (const outcome of exposure.outcomes) {
      let interactionEvidenceCount = 0
      for (const evidenceId of outcome.classifiedOutcome.evidenceIds) {
        const ref = refById.get(evidenceId)
        if (ref?.referenceKind === 'interaction_event' && ref.sourceType === 'interaction_event') {
          interactionEvidenceCount += 1
          if (ref.sourceId !== outcome.classifiedOutcome.sourceEventId) {
            return stopped('EVIDENCE_CLOSURE_FAILURE')
          }
        }
      }
      if (interactionEvidenceCount === 0) return stopped('EVIDENCE_CLOSURE_FAILURE')
    }
  }

  // The request contract also checks these timestamps, but keep the runtime
  // boundary defensive for callers that bypass the public manifest adapter.
  if (refs.some((ref) => compareAgentDateTimes(ref.capturedAt, request.evaluatedAt) > 0
    || (ref.observedAt !== undefined
      && compareAgentDateTimes(ref.observedAt, request.evaluatedAt) > 0))) {
    return stopped('FUTURE_EVENT')
  }

  // Product profile is an exact context join, not a descriptive label.  A
  // mismatched immutable identity stops; a missing profile is handled as
  // unattributed below so it cannot silently complete.
  for (const exposure of request.exposures) {
    const profile = exposure.dimensions.productProfile
    if (profile !== undefined
      && (profile.version !== context.productProfileVersion
        || profile.fingerprint !== context.productProfileFingerprint)) {
      return stopped('VERSION_CONFLICT')
    }
  }

  // APPROVED outcomes need exact human-review evidence bound to the outcome fingerprint.
  for (const exposure of request.exposures) {
    for (const outcome of exposure.outcomes) {
      if (outcome.reviewResolution !== 'APPROVED') continue
      const reviewRef = outcome.reviewEvidenceId === null || outcome.reviewEvidenceId === undefined
        ? undefined
        : refById.get(outcome.reviewEvidenceId)
      if (!reviewRef
        || reviewRef.referenceKind !== 'human_review'
        || reviewRef.sourceType !== 'human'
        || reviewRef.sourceId !== outcome.fingerprint) {
        return stopped('REVIEW_PROVENANCE_FAILURE')
      }
    }
  }

  // Evidence is historically stale only when already expired at the event time.
  for (const exposure of request.exposures) {
    const eventTimes = exposureEventTimes(exposure)
    for (const ref of exposure.evidenceRefs) {
      if (isHistoricallyStale(ref, eventTimes)) {
        if (ref.critical === true) return stopped('CRITICAL_HISTORICAL_STALE')
      }
    }
  }

  const lineageBase: OutcomeAttribution['exposureLineage'] = [...request.exposures]
    .sort((left, right) => compareUtf16(left.exposureId, right.exposureId))
    .map((exposure) => ({
      exposureId: exposure.exposureId,
      leadId: exposure.leadId,
      ...(exposure.contactId === undefined ? {} : { contactId: exposure.contactId }),
      exposedAt: exposure.exposedAt,
      // The shared closure helper ignores this transient placeholder and
      // derives the authoritative category from the immutable lineage.
      ledgerCategory: 'UNATTRIBUTED' as LedgerCategory,
      outcomes: [...exposure.outcomes]
        .sort((left, right) => compareUtf16(left.fingerprint, right.fingerprint))
        .map((outcome) => outcome),
      dimensions: exposure.dimensions,
      dimensionBindings: ATTRIBUTION_DIMENSION_KEYS
        .filter((dimension) => exposure.dimensions[dimension] !== undefined)
        .sort(compareUtf16)
        .map((dimension) => ({
          dimension,
          version: (exposure.dimensions[dimension] as { version: string }).version,
          fingerprint: (exposure.dimensions[dimension] as { fingerprint: string }).fingerprint,
        })),
      approval: exposure.approval,
      send: exposure.send,
      evidenceIds: sortedUnique(exposure.evidenceIds),
      evidenceRefs: [...exposure.evidenceRefs].sort((left, right) => compareUtf16(left.id, right.id)),
    }))

  const closure = deriveAttributionArtifactClosure(lineageBase, request.policy)
  if (closure.ledger.confirmedIncluded < request.policy.minimumConfirmedSample) {
    return stopped('INSUFFICIENT_CONFIRMED_SAMPLE')
  }
  const categoryByExposureId = new Map(closure.categories.map((entry) => [entry.exposureId, entry.ledgerCategory]))
  const exposureLineage: OutcomeAttribution['exposureLineage'] = lineageBase.map((entry) => ({
    ...entry,
    ledgerCategory: categoryByExposureId.get(entry.exposureId) as LedgerCategory,
  }))

  const artifactWithoutFingerprint = {
    schemaVersion: FUPAN_ATTRIBUTION_ARTIFACT_SCHEMA_VERSION,
    version: FUPAN_ATTRIBUTION_ARTIFACT_VERSION,
    tenantId: request.tenantId,
    evaluatedAt: request.evaluatedAt,
    window: request.window,
    analysisMode: 'DESCRIPTIVE_ASSOCIATION',
    causalClaimAllowed: false,
    dataset: {
      datasetKind: request.datasetKind,
      exposureCount: request.exposures.length,
      datasetFingerprint: computeAttributionDatasetFingerprint(exposureLineage),
    },
    policy: request.policy,
    sampleLedger: closure.ledger,
    outcomeCounts: closure.outcomeCounts,
    observations: closure.observations,
    missingnessByField: closure.missingnessByField,
    exposureLineage,
    reviewRequired: closure.reviewRequired,
    reviewReasonCodes: closure.reviewReasonCodes,
  }
  const artifact = outcomeAttributionSchema.parse({
    ...artifactWithoutFingerprint,
    fingerprint: computeOutcomeAttributionFingerprint(artifactWithoutFingerprint),
  })
  const orderedRefs = [...refById.values()].sort((left, right) => compareUtf16(left.id, right.id))
  return resultEnvelope(
    artifact.reviewRequired ? 'needs_review' : 'completed',
    { outcomeAttribution: artifact },
    orderedRefs,
  )
}

/**
 * Deterministic descriptive Fupan attribution. It accepts either a Foundation
 * input envelope or the explicit `(context, request, evidenceRefs)` form. No
 * message bodies, wall-clock, random source, or external read port is
 * consulted; the result never claims causality, lift, winners, or
 * production recommendations.
 */
export function attributeFupanOutcomes(input: AgentSkillInput): FupanAttributeOutcomesResult
export function attributeFupanOutcomes(
  context: AgentRunContext,
  request: unknown,
  evidenceRefs: readonly AgentEvidenceRef[],
): FupanAttributeOutcomesResult
export function attributeFupanOutcomes(
  first: AgentSkillInput | AgentRunContext,
  rawRequest?: unknown,
  rawEvidenceRefs?: readonly AgentEvidenceRef[],
): FupanAttributeOutcomesResult {
  const envelope = rawRequest === undefined && rawEvidenceRefs === undefined
  const context = envelope ? (first as AgentSkillInput).context : first as AgentRunContext
  const request = envelope ? (first as AgentSkillInput).data : rawRequest
  const evidenceRefs = envelope ? (first as AgentSkillInput).evidenceRefs : (rawEvidenceRefs ?? [])

  const parsedContext = agentRunContextSchema.safeParse(context)
  if (!parsedContext.success || parsedContext.data.agentId !== 'fupan') return stopped('INVALID_CONTEXT')
  const preParseStop = detectPreParseStopCode(request, parsedContext.data)
  if (preParseStop !== null) return stopped(preParseStop)
  const parsedRequest = outcomeAttributionRequestSchema.safeParse(request)
  if (!parsedRequest.success) return failed('INVALID_OUTCOME_ATTRIBUTION_REQUEST')
  try {
    const result = attributeValidatedRequest(parsedContext.data, parsedRequest.data, evidenceRefs)
    // The Foundation envelope owns the 1 MiB serialized result limit.  Keep
    // the adapter failure-safe when a legal bounded request expands during
    // lineage closure and never leak the input or Zod path in the error.
    if (!agentSerializedSizeWithin(result)) return failed('OUTPUT_LIMIT_EXCEEDED')
    return result
  } catch {
    return failed('INVALID_OUTCOME_ATTRIBUTION_RESULT')
  }
}

export const evaluateFupanOutcomeAttribution = attributeFupanOutcomes
export const runFupanAttributeOutcomes = attributeFupanOutcomes

export type FupanAttributionCoreResult = FupanAttributeOutcomesResult
