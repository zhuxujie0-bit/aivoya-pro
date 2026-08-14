import { z } from 'zod'

import {
  agentEvidenceRefSchema,
  agentRunContextSchema,
  agentSha256Schema,
  type AgentEvidenceRef,
  type AgentRunContext,
} from './agent-runtime.js'
import { shouhengCanonicalHash, shouhengStableStringify } from './shouheng-review.js'

/** Strict, provider-neutral claim validation contracts owned by 守衡. */
export const SHOUHENG_CLAIMS_SCHEMA_VERSION = 'claim-validation/v1' as const
export const SHOUHENG_CLAIMS_ARTIFACT_TYPE = 'claim_validation' as const
export const SHOUHENG_CLAIMS_POLICY_SCHEMA_VERSION = 'claim-policy/v1' as const
export const SHOUHENG_CONTENT_SCHEMA_VERSION = 'zhibi-content/v1' as const
export const SHOUHENG_APPROVED_CLAIMS_SCHEMA_VERSION = 'approved-product-claims/v1' as const

const canonicalUtcMs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u
const idSchema = z.string().trim().min(1).max(256)
const textSchema = z.string().trim().min(1).max(10_000)
const shortTextSchema = z.string().trim().min(1).max(1_000)

function canonicalDateSchema(label: string) {
  return z.string().datetime({ offset: true }).refine(
    (value) => canonicalUtcMs.test(value) && new Date(value).toISOString() === value,
    `${label} must use canonical UTC millisecond bytes`,
  )
}

const sortedIdsSchema = z.array(idSchema).max(100).superRefine((values, context) => {
  for (let index = 1; index < values.length; index += 1) {
    if (values[index - 1]! >= values[index]!) {
      context.addIssue({ code: 'custom', path: [index], message: 'ids must be unique and UTF-16 sorted' })
    }
  }
})

export const shouhengClaimArtifactIdentitySchema = z.object({
  artifactId: idSchema,
  artifactType: z.string().trim().min(1).max(128),
  schemaVersion: z.string().trim().min(1).max(128),
  version: z.string().trim().min(1).max(128),
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: idSchema,
}).strict()

export type ShouhengClaimArtifactIdentity = z.infer<typeof shouhengClaimArtifactIdentitySchema>

export const shouhengClaimCandidateSchema = z.object({
  id: idSchema,
  text: shortTextSchema,
  material: z.boolean(),
  approvedClaimId: idSchema.optional(),
  evidenceIds: sortedIdsSchema,
  scope: shortTextSchema.optional(),
}).strict()

export type ShouhengClaimCandidate = z.infer<typeof shouhengClaimCandidateSchema>

export const shouhengContentArtifactBodySchema = z.object({
  schemaVersion: z.literal(SHOUHENG_CONTENT_SCHEMA_VERSION),
  channel: z.enum(['email', 'linkedin', 'whatsapp']),
  subject: shortTextSchema.optional(),
  body: textSchema,
  claims: z.array(shouhengClaimCandidateSchema).max(100),
  evidenceIds: sortedIdsSchema,
}).strict().superRefine((value, context) => {
  const claimIds = value.claims.map((claim) => claim.id)
  if (new Set(claimIds).size !== claimIds.length) {
    context.addIssue({ code: 'custom', path: ['claims'], message: 'claim ids must be unique' })
  }
  const expectedEvidence = [...new Set(value.claims.flatMap((claim) => claim.evidenceIds))].sort()
  if (shouhengStableStringify(expectedEvidence) !== shouhengStableStringify(value.evidenceIds)) {
    context.addIssue({ code: 'custom', path: ['evidenceIds'], message: 'content evidence closure must equal claim evidence union' })
  }
})

export type ShouhengContentArtifactBody = z.infer<typeof shouhengContentArtifactBodySchema>

export const shouhengApprovedProductClaimSchema = z.object({
  id: idSchema,
  text: shortTextSchema,
  scope: shortTextSchema,
  status: z.enum(['APPROVED', 'REVOKED']),
  evidenceIds: sortedIdsSchema.min(1),
  effectiveAt: canonicalDateSchema('effectiveAt'),
  expiresAt: canonicalDateSchema('expiresAt').optional(),
}).strict().superRefine((claim, context) => {
  if (claim.expiresAt && Date.parse(claim.expiresAt) < Date.parse(claim.effectiveAt)) {
    context.addIssue({ code: 'custom', path: ['expiresAt'], message: 'expiresAt must not precede effectiveAt' })
  }
})

export type ShouhengApprovedProductClaim = z.infer<typeof shouhengApprovedProductClaimSchema>

export const shouhengApprovedClaimsArtifactBodySchema = z.object({
  schemaVersion: z.literal(SHOUHENG_APPROVED_CLAIMS_SCHEMA_VERSION),
  policyVersion: z.string().trim().min(1).max(128),
  claims: z.array(shouhengApprovedProductClaimSchema).max(100),
  evidenceIds: sortedIdsSchema,
}).strict().superRefine((value, context) => {
  const claimIds = value.claims.map((claim) => claim.id)
  if (new Set(claimIds).size !== claimIds.length) {
    context.addIssue({ code: 'custom', path: ['claims'], message: 'approved claim ids must be unique' })
  }
  const expectedEvidence = [...new Set(value.claims.flatMap((claim) => claim.evidenceIds))].sort()
  if (shouhengStableStringify(expectedEvidence) !== shouhengStableStringify(value.evidenceIds)) {
    context.addIssue({ code: 'custom', path: ['evidenceIds'], message: 'approved evidence closure must equal claim evidence union' })
  }
})

export type ShouhengApprovedClaimsArtifactBody = z.infer<typeof shouhengApprovedClaimsArtifactBodySchema>

export const shouhengClaimPolicySchema = z.object({
  schemaVersion: z.literal(SHOUHENG_CLAIMS_POLICY_SCHEMA_VERSION),
  version: z.string().trim().min(1).max(128),
  allowedClaimIds: sortedIdsSchema,
  maxClaims: z.number().int().min(1).max(100),
}).strict()

export type ShouhengClaimPolicy = z.infer<typeof shouhengClaimPolicySchema>

export const shouhengClaimValidationEntrySchema = z.object({
  id: idSchema,
  claim: shortTextSchema,
  material: z.boolean(),
  decision: z.enum(['PASS', 'REVIEW', 'STOP']),
  approvedClaimId: idSchema.optional(),
  evidenceIds: sortedIdsSchema,
  reasonCode: z.string().regex(/^[a-z0-9_.-]+$/u).max(128).optional(),
}).strict()

export type ShouhengClaimValidationEntry = z.infer<typeof shouhengClaimValidationEntrySchema>

export const shouhengClaimValidationArtifactBodySchema = z.object({
  schemaVersion: z.literal(SHOUHENG_CLAIMS_SCHEMA_VERSION),
  artifactType: z.literal(SHOUHENG_CLAIMS_ARTIFACT_TYPE),
  contentArtifactId: idSchema,
  contentFingerprint: agentSha256Schema,
  policyVersion: z.string().trim().min(1).max(128),
  claims: z.array(shouhengClaimValidationEntrySchema).max(100),
  evidenceIds: sortedIdsSchema,
  validationFingerprint: agentSha256Schema,
}).strict().superRefine((value, context) => {
  const expectedEvidence = [...new Set(value.claims.flatMap((claim) => claim.evidenceIds))].sort()
  if (shouhengStableStringify(expectedEvidence) !== shouhengStableStringify(value.evidenceIds)) {
    context.addIssue({ code: 'custom', path: ['evidenceIds'], message: 'validation evidence closure mismatch' })
  }
  const expected = shouhengCanonicalHash(Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'validationFingerprint')))
  if (value.validationFingerprint !== expected) {
    context.addIssue({ code: 'custom', path: ['validationFingerprint'], message: 'validationFingerprint does not match artifact' })
  }
})

export type ShouhengClaimValidationArtifactBody = z.infer<typeof shouhengClaimValidationArtifactBodySchema>

const claimsDataSchema = z.object({
  contentArtifact: shouhengClaimArtifactIdentitySchema,
  approvedClaimsArtifact: shouhengClaimArtifactIdentitySchema,
  claimPolicy: shouhengClaimPolicySchema,
}).strict()

export const shouhengClaimsInputSchema = z.object({
  context: agentRunContextSchema,
  data: claimsDataSchema,
  evidenceRefs: z.array(agentEvidenceRefSchema).max(100),
}).strict().superRefine((value, context) => {
  if (!canonicalUtcMs.test(value.context.asOf) || new Date(value.context.asOf).toISOString() !== value.context.asOf) {
    context.addIssue({ code: 'custom', path: ['context', 'asOf'], message: 'context.asOf must use canonical UTC millisecond bytes' })
  }
  value.evidenceRefs.forEach((ref, index) => {
    for (const [field, timestamp] of [['capturedAt', ref.capturedAt], ['observedAt', ref.observedAt], ['expiresAt', ref.expiresAt]] as const) {
      if (timestamp !== undefined && (!canonicalUtcMs.test(timestamp) || new Date(timestamp).toISOString() !== timestamp)) {
        context.addIssue({ code: 'custom', path: ['evidenceRefs', index, field], message: 'evidence timestamp must use canonical UTC millisecond bytes' })
      }
    }
  })
})

export type ShouhengClaimsInput = z.infer<typeof shouhengClaimsInputSchema>

const completedDataSchema = z.object({
  schemaVersion: z.literal(SHOUHENG_CLAIMS_SCHEMA_VERSION),
  artifactType: z.literal(SHOUHENG_CLAIMS_ARTIFACT_TYPE),
  artifactId: idSchema,
  contentArtifactId: idSchema,
  contentFingerprint: agentSha256Schema,
  policyVersion: z.string().trim().min(1).max(128),
  claims: z.array(shouhengClaimValidationEntrySchema).max(100),
  evidenceIds: sortedIdsSchema,
  validationFingerprint: agentSha256Schema,
}).strict()
const terminalDataSchema = z.object({
  reasonCode: z.string().regex(/^[a-z0-9_.-]+$/u).max(128),
  summary: shortTextSchema,
}).strict()

export const shouhengClaimsResultSchema = z.object({
  status: z.enum(['completed', 'needs_review', 'stopped', 'failed']),
  skillId: z.literal('shouheng/validate-claims'),
  data: z.union([completedDataSchema, terminalDataSchema]),
  evidenceRefs: z.array(agentEvidenceRefSchema).max(100),
  telemetry: z.object({
    durationMs: z.number().int().min(0),
    toolCalls: z.literal(0),
    modelVersion: z.literal('deterministic'),
    promptVersion: z.literal('none'),
  }).strict(),
  nextHandoffs: z.array(z.enum(['shouheng/preflight-action', 'zhibi/revise-content'])).max(2),
  error: z.object({ code: z.string().regex(/^[A-Z][A-Z0-9_.-]{0,63}$/u), message: shortTextSchema, retryable: z.boolean() }).strict().optional(),
}).strict().superRefine((value, context) => {
  if (value.status === 'completed' && !('artifactId' in value.data)) context.addIssue({ code: 'custom', path: ['data'], message: 'completed result requires claim artifact data' })
  if (value.status !== 'completed' && 'artifactId' in value.data) context.addIssue({ code: 'custom', path: ['data'], message: 'non-completed result cannot emit claim artifact' })
  if (value.status === 'failed' && !value.error) context.addIssue({ code: 'custom', path: ['error'], message: 'failed result requires sanitized error' })
  if (value.status === 'completed' && value.nextHandoffs.length !== 1) context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'completed result must handoff to preflight exactly once' })
  if (value.status !== 'completed' && value.nextHandoffs.length > 0) context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'review/stopped/failed claim results cannot handoff' })
})

export type ShouhengClaimsResult = z.infer<typeof shouhengClaimsResultSchema>

/** Snake-case public boundary used by manifest validators. */
export const shouhengClaimsInputManifestSchema = z.object({
  context: z.object({ tenant_id: z.string().uuid(), as_of: z.string().regex(canonicalUtcMs) }).passthrough(),
  data: z.object({
    content_artifact: z.record(z.string(), z.unknown()),
    approved_claims_artifact: z.record(z.string(), z.unknown()),
    claim_policy: z.record(z.string(), z.unknown()),
  }).strict(),
  evidence_refs: z.array(z.record(z.string(), z.unknown())).max(100),
}).strict()

export function toShouhengClaimsResultManifest(result: ShouhengClaimsResult): Record<string, unknown> {
  const parsed = shouhengClaimsResultSchema.parse(result)
  const data = 'artifactId' in parsed.data
    ? {
      schema_version: parsed.data.schemaVersion,
      artifact_type: parsed.data.artifactType,
      artifact_id: parsed.data.artifactId,
      content_artifact_id: parsed.data.contentArtifactId,
      content_fingerprint: parsed.data.contentFingerprint,
      policy_version: parsed.data.policyVersion,
      claims: parsed.data.claims.map((claim) => ({
        id: claim.id,
        claim: claim.claim,
        material: claim.material,
        decision: claim.decision,
        ...(claim.approvedClaimId !== undefined ? { approved_claim_id: claim.approvedClaimId } : {}),
        evidence_ids: claim.evidenceIds,
        ...(claim.reasonCode !== undefined ? { reason_code: claim.reasonCode } : {}),
      })),
      evidence_ids: parsed.data.evidenceIds,
      validation_fingerprint: parsed.data.validationFingerprint,
    }
    : { reason_code: parsed.data.reasonCode, summary: parsed.data.summary }
  return {
    status: parsed.status,
    skill_id: parsed.skillId,
    data,
    evidence_refs: parsed.evidenceRefs.map((ref) => ({
      id: ref.id,
      tenant_id: ref.tenantId,
      reference_kind: ref.referenceKind,
      source_type: ref.sourceType,
      source_id: ref.sourceId,
      claim: ref.claim,
      captured_at: ref.capturedAt,
      ...(ref.observedAt ? { observed_at: ref.observedAt } : {}),
      ...(ref.expiresAt ? { expires_at: ref.expiresAt } : {}),
      confidence: ref.confidence,
      ...(ref.critical !== undefined ? { critical: ref.critical } : {}),
    })),
    telemetry: {
      duration_ms: parsed.telemetry.durationMs,
      tool_calls: parsed.telemetry.toolCalls,
      model_version: parsed.telemetry.modelVersion,
      prompt_version: parsed.telemetry.promptVersion,
    },
    next_handoffs: parsed.nextHandoffs,
    ...(parsed.error ? { error: { code: parsed.error.code, message: parsed.error.message, retryable: parsed.error.retryable } } : {}),
  }
}

export function toShouhengClaimsInputManifest(input: ShouhengClaimsInput): Record<string, unknown> {
  const parsed = shouhengClaimsInputSchema.parse(input)
  return {
    context: {
      tenant_id: parsed.context.tenantId,
      actor_id: parsed.context.actorId,
      agent_id: parsed.context.agentId,
      workflow_run_id: parsed.context.agentRunId,
      skill_run_id: parsed.context.skillRunId,
      product_profile_version: parsed.context.productProfileVersion,
      product_profile_fingerprint: parsed.context.productProfileFingerprint,
      idempotency_key: parsed.context.idempotencyKey,
      as_of: parsed.context.asOf,
      ...(parsed.context.parentSkillRunId ? { parent_skill_run_id: parsed.context.parentSkillRunId } : {}),
    },
    data: {
      content_artifact: {
        artifact_id: parsed.data.contentArtifact.artifactId,
        artifact_type: parsed.data.contentArtifact.artifactType,
        schema_version: parsed.data.contentArtifact.schemaVersion,
        version: parsed.data.contentArtifact.version,
        fingerprint: parsed.data.contentArtifact.fingerprint,
        content_fingerprint: parsed.data.contentArtifact.contentFingerprint,
        tenant_id: parsed.data.contentArtifact.tenantId,
        entity_id: parsed.data.contentArtifact.entityId,
      },
      approved_claims_artifact: {
        artifact_id: parsed.data.approvedClaimsArtifact.artifactId,
        artifact_type: parsed.data.approvedClaimsArtifact.artifactType,
        schema_version: parsed.data.approvedClaimsArtifact.schemaVersion,
        version: parsed.data.approvedClaimsArtifact.version,
        fingerprint: parsed.data.approvedClaimsArtifact.fingerprint,
        content_fingerprint: parsed.data.approvedClaimsArtifact.contentFingerprint,
        tenant_id: parsed.data.approvedClaimsArtifact.tenantId,
        entity_id: parsed.data.approvedClaimsArtifact.entityId,
      },
      claim_policy: {
        schema_version: parsed.data.claimPolicy.schemaVersion,
        version: parsed.data.claimPolicy.version,
        allowed_claim_ids: parsed.data.claimPolicy.allowedClaimIds,
        max_claims: parsed.data.claimPolicy.maxClaims,
      },
    },
    evidence_refs: parsed.evidenceRefs.map((ref) => ({
      id: ref.id,
      tenant_id: ref.tenantId,
      reference_kind: ref.referenceKind,
      source_type: ref.sourceType,
      source_id: ref.sourceId,
      claim: ref.claim,
      captured_at: ref.capturedAt,
      ...(ref.observedAt ? { observed_at: ref.observedAt } : {}),
      ...(ref.expiresAt ? { expires_at: ref.expiresAt } : {}),
      confidence: ref.confidence,
      ...(ref.critical !== undefined ? { critical: ref.critical } : {}),
    })),
  }
}

export type ShouhengClaimsEvidence = AgentEvidenceRef
export type ShouhengClaimsContext = AgentRunContext
