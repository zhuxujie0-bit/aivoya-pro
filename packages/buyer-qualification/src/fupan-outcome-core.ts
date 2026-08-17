import {
  agentEvidenceRefSchema,
  agentRunContextSchema,
  classifiedOutcomeSchema,
  computeClassifiedOutcomeFingerprint,
  fupanClassifyOutcomeResultSchema,
  normalizedOutcomeSourceSchema,
  fupanClassifyOutcomeInputManifestSchema,
  fupanClassifyOutcomeResultManifestSchema,
  fromFupanClassifyOutcomeInputManifest,
  fromFupanClassifyOutcomeResultManifest,
  toFupanClassifyOutcomeInputManifest,
  toFupanClassifyOutcomeResultManifest,
  type AgentEvidenceRef,
  type AgentRunContext,
  type AgentSkillInput,
  type ClassifiedOutcome,
  type FupanClassifyOutcomeResult,
  type NormalizedOutcomeSource,
} from '@aivoya/contracts'

/** Stable version of the local, dependency-free Fupan Portable implementation. */
export const FUPAN_OUTCOME_MODULE_VERSION = 'fupan-runtime/1' as const
export const FUPAN_OUTCOME_ARTIFACT_TYPE = 'classified_outcome' as const
export const FUPAN_OUTCOME_ARTIFACT_SCHEMA_VERSION = 'classified-outcome/v1' as const
export const FUPAN_OUTCOME_ARTIFACT_VERSION = 'outcome/1' as const
export const FUPAN_OUTCOME_MODEL_VERSION = 'deterministic' as const
export const FUPAN_OUTCOME_PROMPT_VERSION = 'fupan/classify-outcome/v1' as const

const SKILL_ID = 'fupan/classify-outcome' as const
const TELEMETRY = Object.freeze({
  durationMs: 0,
  toolCalls: 0,
  modelVersion: FUPAN_OUTCOME_MODEL_VERSION,
  promptVersion: FUPAN_OUTCOME_PROMPT_VERSION,
})

// Preserve the buyer-qualification public adapter surface while keeping its
// strict manifest implementation in @aivoya/contracts for standalone tools.
export {
  fupanClassifyOutcomeInputManifestSchema,
  fupanClassifyOutcomeResultManifestSchema,
  fromFupanClassifyOutcomeInputManifest,
  fromFupanClassifyOutcomeResultManifest,
  toFupanClassifyOutcomeInputManifest,
  toFupanClassifyOutcomeResultManifest,
}

type StopCode =
  | 'INVALID_CONTEXT'
  | 'TENANT_MISMATCH'
  | 'MISSING_EVIDENCE'
  | 'WRONG_SOURCE_EVENT_LINEAGE'
  | 'INVALID_MANUAL_OVERRIDE_PROVENANCE'
  | 'INVALID_EVIDENCE_PROVENANCE'

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16)
}

function resultEnvelope(
  status: FupanClassifyOutcomeResult['status'],
  data: Record<string, unknown>,
  evidenceRefs: readonly AgentEvidenceRef[],
  error?: { code: string; message: string; retryable: boolean },
): FupanClassifyOutcomeResult {
  return fupanClassifyOutcomeResultSchema.parse({
    status,
    skillId: SKILL_ID,
    data,
    evidenceRefs: [...evidenceRefs],
    telemetry: { ...TELEMETRY },
    nextHandoffs: [],
    ...(error ? { error } : {}),
  })
}

function stopped(code: StopCode): FupanClassifyOutcomeResult {
  // Stop codes intentionally do not enter the shared result data envelope: the
  // frozen contract requires stopped results to be side-effect-free data={}
  // values. The caller can classify the stop from its validated inputs.
  void code
  return resultEnvelope('stopped', {}, [])
}

function failed(code: string): FupanClassifyOutcomeResult {
  return resultEnvelope('failed', {}, [], {
    code,
    message: 'normalized outcome source is invalid',
    retryable: false,
  })
}

function reviewFor(source: NormalizedOutcomeSource): {
  status: 'completed' | 'needs_review'
  reviewRequired: boolean
  reviewReasonCodes: string[]
  outcomeType: ClassifiedOutcome['outcomeType']
} {
  const outcomeType = source.sourceOutcomeType === 'REPLIED' && source.intentSignal === 'POSITIVE'
    ? 'POSITIVE_REPLY'
    : source.sourceOutcomeType
  const reviewReasonCodes = source.sourceOutcomeType === 'UNKNOWN'
    ? ['UNKNOWN_OUTCOME']
    : source.sourceOutcomeType === 'WIN'
      ? ['WIN_REQUIRES_HUMAN_REVIEW']
      : source.sourceOutcomeType === 'REPLIED' && source.intentSignal === 'UNKNOWN'
        ? ['AMBIGUOUS_INTENT']
        : []
  return {
    status: reviewReasonCodes.length > 0 ? 'needs_review' : 'completed',
    reviewRequired: reviewReasonCodes.length > 0,
    reviewReasonCodes,
    outcomeType,
  }
}

function classifyValidatedSource(
  context: AgentRunContext,
  source: NormalizedOutcomeSource,
  evidenceRefs: readonly AgentEvidenceRef[],
): FupanClassifyOutcomeResult {
  if (context.agentId !== 'fupan' || source.tenantId !== context.tenantId) {
    return stopped('TENANT_MISMATCH')
  }

  const parsedRefs = evidenceRefs.map((ref) => agentEvidenceRefSchema.safeParse(ref))
  if (parsedRefs.some((parsed) => !parsed.success)) return stopped('INVALID_EVIDENCE_PROVENANCE')
  const refs = parsedRefs.map((parsed) => parsed.data) as AgentEvidenceRef[]
  const refById = new Map(refs.map((ref) => [ref.id, ref]))
  const declaredIds = sortedUnique(source.evidenceIds)
  if (declaredIds.length !== refs.length || refs.some((ref) => !declaredIds.includes(ref.id))) {
    return stopped('MISSING_EVIDENCE')
  }
  if (refs.some((ref) => ref.tenantId !== context.tenantId || ref.tenantId !== source.tenantId)) {
    return stopped('TENANT_MISMATCH')
  }

  const manualOverrideEvidenceId = source.manualOverrideEvidenceId
  if (manualOverrideEvidenceId !== null && manualOverrideEvidenceId !== undefined) {
    const manualOverride = refById.get(manualOverrideEvidenceId)
    if (!manualOverride
      || manualOverride.referenceKind !== 'human_review'
      || manualOverride.sourceType !== 'human') {
      return stopped('INVALID_MANUAL_OVERRIDE_PROVENANCE')
    }
  }

  for (const ref of refs) {
    if (ref.id === manualOverrideEvidenceId) continue
    if (ref.referenceKind !== 'interaction_event'
      || ref.sourceType !== 'interaction_event'
      || ref.sourceId !== source.sourceEventId) {
      return stopped('WRONG_SOURCE_EVENT_LINEAGE')
    }
  }
  if (!refs.some((ref) => ref.id !== manualOverrideEvidenceId
    && ref.referenceKind === 'interaction_event'
    && ref.sourceType === 'interaction_event'
    && ref.sourceId === source.sourceEventId)) {
    return stopped('WRONG_SOURCE_EVENT_LINEAGE')
  }

  const mapped = reviewFor(source)
  const artifactWithoutFingerprint = {
    schemaVersion: FUPAN_OUTCOME_ARTIFACT_SCHEMA_VERSION,
    version: FUPAN_OUTCOME_ARTIFACT_VERSION,
    tenantId: source.tenantId,
    sourceEventId: source.sourceEventId,
    sourceEventFingerprint: source.sourceEventFingerprint,
    leadId: source.leadId,
    ...(source.contactId === undefined ? {} : { contactId: source.contactId }),
    ...(source.campaignId === undefined ? {} : { campaignId: source.campaignId }),
    ...(source.messageId === undefined ? {} : { messageId: source.messageId }),
    ...(source.sequenceStepId === undefined ? {} : { sequenceStepId: source.sequenceStepId }),
    channel: source.channel,
    sourceOutcomeType: source.sourceOutcomeType,
    outcomeType: mapped.outcomeType,
    intentSignal: source.intentSignal,
    language: source.language,
    stopSequenceSignal: source.stopSequenceSignal,
    confidence: source.confidence,
    observedAt: source.observedAt,
    ...(source.manualOverrideEvidenceId === undefined
      ? {}
      : { manualOverrideEvidenceId: source.manualOverrideEvidenceId }),
    evidenceIds: declaredIds,
    reviewRequired: mapped.reviewRequired,
    reviewReasonCodes: mapped.reviewReasonCodes,
  }
  const artifact = classifiedOutcomeSchema.parse({
    ...artifactWithoutFingerprint,
    fingerprint: computeClassifiedOutcomeFingerprint(artifactWithoutFingerprint),
  })
  const orderedRefs = [...refs].sort((left, right) => compareUtf16(left.id, right.id))
  return resultEnvelope(mapped.status, { classifiedOutcome: artifact }, orderedRefs)
}

/**
 * Deterministic Fupan classifier. It accepts either a Foundation input envelope
 * or the explicit `(context, source, evidenceRefs)` form used by Portable.
 * No message text, provider payload, wall-clock, random source, or external
 * read port is consulted.
 */
export function classifyFupanOutcome(input: AgentSkillInput): FupanClassifyOutcomeResult
export function classifyFupanOutcome(
  context: AgentRunContext,
  source: unknown,
  evidenceRefs: readonly AgentEvidenceRef[],
): FupanClassifyOutcomeResult
export function classifyFupanOutcome(
  first: AgentSkillInput | AgentRunContext,
  rawSource?: unknown,
  rawEvidenceRefs?: readonly AgentEvidenceRef[],
): FupanClassifyOutcomeResult {
  const envelope = rawSource === undefined && rawEvidenceRefs === undefined
  const context = envelope ? (first as AgentSkillInput).context : first as AgentRunContext
  const source = envelope ? (first as AgentSkillInput).data : rawSource
  const evidenceRefs = envelope ? (first as AgentSkillInput).evidenceRefs : (rawEvidenceRefs ?? [])

  const parsedContext = agentRunContextSchema.safeParse(context)
  if (!parsedContext.success || parsedContext.data.agentId !== 'fupan') return stopped('INVALID_CONTEXT')
  const parsedSource = normalizedOutcomeSourceSchema.safeParse(source)
  if (!parsedSource.success) return failed('INVALID_NORMALIZED_OUTCOME_SOURCE')
  return classifyValidatedSource(parsedContext.data, parsedSource.data, evidenceRefs)
}

export const evaluateFupanOutcome = classifyFupanOutcome
export const runFupanClassifyOutcome = classifyFupanOutcome

export type FupanOutcomeCoreResult = FupanClassifyOutcomeResult
