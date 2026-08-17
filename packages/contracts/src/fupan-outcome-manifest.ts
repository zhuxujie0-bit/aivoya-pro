import {
  agentDateTimeSchema,
  agentEvidenceRefSchema,
  agentReferenceKindSchema,
  agentRunContextSchema,
  agentSkillInputSchema,
  type AgentEvidenceRef,
  type AgentRunContext,
  type AgentSkillInput,
} from './agent-runtime.js'
import {
  classifiedOutcomeSchema,
  fupanClassifyOutcomeResultSchema,
  normalizedOutcomeSourceSchema,
  type ClassifiedOutcome,
  type FupanClassifyOutcomeResult,
  type NormalizedOutcomeSource,
} from './fupan-outcome.js'
import { z } from 'zod'

const FUPAN_SKILL_ID = 'fupan/classify-outcome' as const

/**
 * Strict public Fupan manifests. The public wire contract is snake_case while
 * runtime contracts are camelCase; all adapters below parse both boundaries.
 * This module lives with the shared contracts so validators do not depend on
 * a buyer-qualification build artifact.
 */
const fupanManifestRunContextSchema = z.object({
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

const fupanManifestEvidenceRefSchema = z.object({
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

const fupanManifestNormalizedOutcomeSourceSchema = z.object({
  schema_version: z.literal('normalized-outcome-source/v1'),
  tenant_id: z.string().uuid(),
  source_event_id: z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
  source_event_fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  lead_id: z.string().uuid().nullable(),
  contact_id: z.string().uuid().nullable().optional(),
  campaign_id: z.string().uuid().nullable().optional(),
  message_id: z.string().uuid().nullable().optional(),
  sequence_step_id: z.string().uuid().nullable().optional(),
  channel: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
  source_outcome_type: z.enum([
    'DELIVERED', 'OPENED', 'CLICKED', 'REPLIED', 'MEETING', 'QUOTE', 'WIN',
    'REJECTION', 'BOUNCE', 'UNSUBSCRIBE', 'COMPLAINT', 'NO_RESPONSE', 'UNKNOWN',
  ]),
  intent_signal: z.enum(['POSITIVE', 'NEGATIVE', 'NEUTRAL', 'UNKNOWN', 'NOT_APPLICABLE']),
  language: z.string().regex(/^(?:und|[a-z]{2}(?:-[A-Z]{2})?)$/),
  stop_sequence_signal: z.enum(['REQUIRED', 'NOT_REQUIRED', 'UNKNOWN']),
  confidence: z.number().finite().min(0).max(1),
  observed_at: agentDateTimeSchema,
  manual_override_evidence_id: z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/).nullable().optional(),
  evidence_ids: z.array(z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)).min(1).max(100),
}).strict()

export const fupanClassifyOutcomeInputManifestSchema = z.object({
  context: fupanManifestRunContextSchema,
  data: fupanManifestNormalizedOutcomeSourceSchema,
  evidence_refs: z.array(fupanManifestEvidenceRefSchema).max(100),
}).strict()

const fupanManifestClassifiedOutcomeSchema = z.object({
  schema_version: z.literal('classified-outcome/v1'),
  version: z.string().trim().min(1).max(128),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  tenant_id: z.string().uuid(),
  source_event_id: z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
  source_event_fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  lead_id: z.string().uuid().nullable(),
  contact_id: z.string().uuid().nullable().optional(),
  campaign_id: z.string().uuid().nullable().optional(),
  message_id: z.string().uuid().nullable().optional(),
  sequence_step_id: z.string().uuid().nullable().optional(),
  channel: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
  source_outcome_type: z.enum([
    'DELIVERED', 'OPENED', 'CLICKED', 'REPLIED', 'MEETING', 'QUOTE', 'WIN',
    'REJECTION', 'BOUNCE', 'UNSUBSCRIBE', 'COMPLAINT', 'NO_RESPONSE', 'UNKNOWN',
  ]),
  outcome_type: z.enum([
    'DELIVERED', 'OPENED', 'CLICKED', 'REPLIED', 'MEETING', 'QUOTE', 'WIN',
    'REJECTION', 'BOUNCE', 'UNSUBSCRIBE', 'COMPLAINT', 'NO_RESPONSE', 'UNKNOWN',
    'POSITIVE_REPLY',
  ]),
  intent_signal: z.enum(['POSITIVE', 'NEGATIVE', 'NEUTRAL', 'UNKNOWN', 'NOT_APPLICABLE']),
  language: z.string().regex(/^(?:und|[a-z]{2}(?:-[A-Z]{2})?)$/),
  stop_sequence_signal: z.enum(['REQUIRED', 'NOT_REQUIRED', 'UNKNOWN']),
  confidence: z.number().finite().min(0).max(1),
  observed_at: agentDateTimeSchema,
  manual_override_evidence_id: z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/).nullable().optional(),
  evidence_ids: z.array(z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)).min(1).max(100),
  review_required: z.boolean(),
  review_reason_codes: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/)).max(32),
}).strict()

const fupanManifestErrorSchema = z.object({
  code: z.string().trim().min(1).max(64),
  message: z.string().min(1).max(2_000),
  retryable: z.boolean(),
  retry_after_seconds: z.number().int().min(1).optional(),
}).strict()

const fupanManifestResultBaseSchema = z.object({
  status: z.enum(['completed', 'needs_review', 'stopped', 'failed']),
  skill_id: z.literal(FUPAN_SKILL_ID),
  data: z.record(z.string(), z.unknown()),
  evidence_refs: z.array(fupanManifestEvidenceRefSchema).max(100),
  telemetry: z.object({
    duration_ms: z.number().int().min(0),
    tool_calls: z.number().int().min(0),
    model_version: z.string().min(1),
    prompt_version: z.string().min(1),
  }).strict(),
  next_handoffs: z.array(z.never()).max(0),
  error: fupanManifestErrorSchema.optional(),
}).strict()

type FupanInputManifest = z.infer<typeof fupanClassifyOutcomeInputManifestSchema>
type FupanClassifiedOutcomeManifest = z.infer<typeof fupanManifestClassifiedOutcomeSchema>
type FupanResultManifestBase = z.infer<typeof fupanManifestResultBaseSchema>

function toRuntimeContext(raw: FupanInputManifest['context']): AgentRunContext {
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

function toRuntimeEvidenceRef(raw: z.infer<typeof fupanManifestEvidenceRefSchema>): AgentEvidenceRef {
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

function toRuntimeSource(raw: FupanInputManifest['data']): NormalizedOutcomeSource {
  return normalizedOutcomeSourceSchema.parse({
    schemaVersion: raw.schema_version,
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
    intentSignal: raw.intent_signal,
    language: raw.language,
    stopSequenceSignal: raw.stop_sequence_signal,
    confidence: raw.confidence,
    observedAt: raw.observed_at,
    ...(raw.manual_override_evidence_id === undefined
      ? {}
      : { manualOverrideEvidenceId: raw.manual_override_evidence_id }),
    evidenceIds: raw.evidence_ids,
  })
}

function toPublicContext(context: AgentRunContext): FupanInputManifest['context'] {
  const parsed = agentRunContextSchema.parse(context)
  return fupanManifestRunContextSchema.parse({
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

function toPublicEvidenceRef(ref: AgentEvidenceRef): z.infer<typeof fupanManifestEvidenceRefSchema> {
  const parsed = agentEvidenceRefSchema.parse(ref)
  return fupanManifestEvidenceRefSchema.parse({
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

function toPublicSource(source: NormalizedOutcomeSource): FupanInputManifest['data'] {
  const parsed = normalizedOutcomeSourceSchema.parse(source)
  return fupanManifestNormalizedOutcomeSourceSchema.parse({
    schema_version: parsed.schemaVersion,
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
    intent_signal: parsed.intentSignal,
    language: parsed.language,
    stop_sequence_signal: parsed.stopSequenceSignal,
    confidence: parsed.confidence,
    observed_at: parsed.observedAt,
    ...(parsed.manualOverrideEvidenceId === undefined
      ? {}
      : { manual_override_evidence_id: parsed.manualOverrideEvidenceId }),
    evidence_ids: parsed.evidenceIds,
  })
}

function assertFupanInputClosure(
  context: AgentRunContext,
  source: NormalizedOutcomeSource,
  evidenceRefs: readonly AgentEvidenceRef[],
): void {
  if (context.agentId !== 'fupan') throw new Error('Fupan input context agentId must be fupan')
  if (source.tenantId !== context.tenantId) throw new Error('Fupan source tenant must match run context')
  const declaredIds = new Set(source.evidenceIds)
  const refsById = new Map(evidenceRefs.map((ref) => [ref.id, ref]))
  if (declaredIds.size !== evidenceRefs.length || refsById.size !== evidenceRefs.length
    || evidenceRefs.some((ref) => !declaredIds.has(ref.id))) {
    throw new Error('Fupan evidence refs must exactly close source evidenceIds')
  }
  if (evidenceRefs.some((ref) => ref.tenantId !== context.tenantId)) {
    throw new Error('Fupan evidence refs must match run tenant')
  }
  const manualOverrideEvidenceId = source.manualOverrideEvidenceId
  if (manualOverrideEvidenceId !== null && manualOverrideEvidenceId !== undefined) {
    const manualOverride = refsById.get(manualOverrideEvidenceId)
    if (!manualOverride
      || manualOverride.referenceKind !== 'human_review'
      || manualOverride.sourceType !== 'human') {
      throw new Error('Fupan manual override evidence must be human-review provenance')
    }
  }
  const interactionRefs = evidenceRefs.filter((ref) => ref.id !== manualOverrideEvidenceId)
  if (interactionRefs.length === 0 || interactionRefs.some((ref) =>
    ref.referenceKind !== 'interaction_event'
    || ref.sourceType !== 'interaction_event'
    || ref.sourceId !== source.sourceEventId)) {
    throw new Error('Fupan evidence refs must bind the source interaction event')
  }
}

export function fromFupanClassifyOutcomeInputManifest(manifest: unknown): AgentSkillInput {
  const raw = fupanClassifyOutcomeInputManifestSchema.parse(manifest)
  const input = agentSkillInputSchema.parse({
    context: toRuntimeContext(raw.context),
    data: toRuntimeSource(raw.data),
    evidenceRefs: raw.evidence_refs.map(toRuntimeEvidenceRef),
  })
  assertFupanInputClosure(input.context, input.data as NormalizedOutcomeSource, input.evidenceRefs)
  return input
}

export function toFupanClassifyOutcomeInputManifest(input: AgentSkillInput): FupanInputManifest {
  const parsed = agentSkillInputSchema.parse(input)
  const source = normalizedOutcomeSourceSchema.parse(parsed.data)
  assertFupanInputClosure(parsed.context, source, parsed.evidenceRefs)
  return fupanClassifyOutcomeInputManifestSchema.parse({
    context: toPublicContext(parsed.context),
    data: toPublicSource(source),
    evidence_refs: parsed.evidenceRefs.map(toPublicEvidenceRef),
  })
}

function toRuntimeClassifiedOutcome(raw: FupanClassifiedOutcomeManifest): ClassifiedOutcome {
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

function toPublicClassifiedOutcome(artifact: ClassifiedOutcome): FupanClassifiedOutcomeManifest {
  const parsed = classifiedOutcomeSchema.parse(artifact)
  return fupanManifestClassifiedOutcomeSchema.parse({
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

function toRuntimeResultRaw(raw: FupanResultManifestBase): FupanClassifyOutcomeResult {
  const { classified_outcome: classifiedOutcome, ...unmappedData } = raw.data
  const data = classifiedOutcome === undefined
    ? unmappedData
    : {
      ...unmappedData,
      classifiedOutcome: toRuntimeClassifiedOutcome(classifiedOutcome as FupanClassifiedOutcomeManifest),
    }
  return fupanClassifyOutcomeResultSchema.parse({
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

export const fupanClassifyOutcomeResultManifestSchema = fupanManifestResultBaseSchema.superRefine((raw, context) => {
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
      message: error instanceof Error ? error.message : 'invalid Fupan result closure',
    })
  }
})

type FupanResultManifest = z.infer<typeof fupanClassifyOutcomeResultManifestSchema>

export function fromFupanClassifyOutcomeResultManifest(manifest: unknown): FupanClassifyOutcomeResult {
  return toRuntimeResultRaw(fupanClassifyOutcomeResultManifestSchema.parse(manifest))
}

export function toFupanClassifyOutcomeResultManifest(result: FupanClassifyOutcomeResult): FupanResultManifest {
  const parsed = fupanClassifyOutcomeResultSchema.parse(result)
  return fupanClassifyOutcomeResultManifestSchema.parse({
    status: parsed.status,
    skill_id: parsed.skillId,
    data: parsed.status === 'completed' || parsed.status === 'needs_review'
      ? { classified_outcome: toPublicClassifiedOutcome(parsed.data.classifiedOutcome as ClassifiedOutcome) }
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
