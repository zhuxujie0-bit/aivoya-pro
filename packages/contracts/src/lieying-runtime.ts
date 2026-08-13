import { z } from 'zod'

import {
  agentRunContextSchema,
  agentSha256Schema,
  agentSkillInputSchema,
  agentSkillResultSchema,
  agentOpaqueVersionSchema,
  fromAgentSkillInputManifest,
  fromAgentSkillResultManifest,
  toAgentSkillInputManifest,
  toAgentSkillResultManifest,
} from './agent-runtime.js'

export const LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID = 'lieying/verify-company-identity' as const
export const LIEYING_RUNTIME_CONTRACT_VERSION = 'lieying-runtime/1' as const
export const LIEYING_VERIFY_MODULE_VERSION = 'lieying-verify-company-identity/1' as const
export const VERIFIED_COMPANY_IDENTITY_SCHEMA_VERSION = 'verified-company-identity/v1' as const
export const COMPANY_IDENTITY_REVIEW_SCHEMA_VERSION = 'company-identity-review/v1' as const

const boundedScoreSchema = z.number().finite().min(0).max(100)
const portableIdentifierSchema = z.string().trim().min(1).max(256)

function assertSortedUniqueIds(ids: readonly string[], ctx: z.RefinementCtx): void {
  ids.forEach((id, index) => {
    if (index > 0 && ids[index - 1]! >= id) {
      ctx.addIssue({ code: 'custom', path: [index], message: 'rawEvidenceIds must be strictly sorted by UTF-16 code units' })
    }
  })
}

function assertUniqueIds(ids: readonly string[], ctx: z.RefinementCtx, message = 'evidence IDs must be unique'): void {
  const seen = new Set<string>()
  ids.forEach((id, index) => {
    if (seen.has(id)) ctx.addIssue({ code: 'custom', path: [index], message })
    seen.add(id)
  })
}

function uniqueEvidenceIdsSchema(maxItems = 100, minItems = 0) {
  return z.array(portableIdentifierSchema).min(minItems).max(maxItems).superRefine((ids, ctx) => {
    assertUniqueIds(ids, ctx)
  })
}

function deeplyEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => deeplyEqual(value, right[index]))
  }
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const leftKeys = Object.keys(leftRecord)
  const rightKeys = Object.keys(rightRecord)
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key) => Object.hasOwn(rightRecord, key) && deeplyEqual(leftRecord[key], rightRecord[key]))
}

/** The exact artifact identity required at the public Candidate boundary. */
export const lieyingCandidateArtifactIdentitySchema = z.object({
  artifactId: portableIdentifierSchema,
  artifactType: z.literal('candidate_company'),
  schemaVersion: z.literal('candidate-company/v1'),
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
  rawEvidenceIds: z.array(portableIdentifierSchema).min(1).max(100),
}).strict().superRefine((identity, ctx) => {
  assertSortedUniqueIds(identity.rawEvidenceIds, ctx)
})

export type LieyingCandidateArtifactIdentity = z.infer<typeof lieyingCandidateArtifactIdentitySchema>

export const lieyingVerifyCompanyIdentityDataSchema = z.object({
  candidateArtifact: lieyingCandidateArtifactIdentitySchema,
}).strict()

const identityComponentSchema = z.object({
  key: z.string().trim().min(1).max(128),
  state: z.enum(['OBSERVED', 'INFERRED', 'UNKNOWN', 'CONTRADICTED', 'STALE', 'NOT_APPLICABLE']),
  score: boundedScoreSchema.nullable(),
  maxScore: boundedScoreSchema,
  coverage: boundedScoreSchema,
  confidence: boundedScoreSchema,
  evidenceRefs: uniqueEvidenceIdsSchema(),
  ignoredEvidence: z.array(z.object({
    id: portableIdentifierSchema,
    reason: z.enum(['MISSING_REFERENCE', 'EXPIRED', 'CONTRADICTED', 'NOT_APPLICABLE']),
  }).strict()).max(100).superRefine((items, ctx) => {
    assertUniqueIds(items.map(({ id }) => id), ctx, 'ignored evidence IDs must be unique')
  }),
  explanation: z.string().trim().min(1).max(1_000),
}).strict()

const identityComponentsSchema = z.tuple([
  identityComponentSchema.extend({ key: z.literal('provider_identifiers') }),
  identityComponentSchema.extend({ key: z.literal('name_agreement') }),
  identityComponentSchema.extend({ key: z.literal('domain_agreement') }),
  identityComponentSchema.extend({ key: z.literal('phone_agreement') }),
  identityComponentSchema.extend({ key: z.literal('address_agreement') }),
  identityComponentSchema.extend({ key: z.literal('geography_agreement') }),
  identityComponentSchema.extend({ key: z.literal('operating_status') }),
  identityComponentSchema.extend({ key: z.literal('website_ownership') }),
  identityComponentSchema.extend({ key: z.literal('business_category') }),
])

const conflictSchema = z.object({
  field: z.string().trim().min(1).max(128),
  severity: z.enum(['low', 'medium', 'high']),
  resolution: z.enum(['visible', 'needs_enrichment', 'irreconcilable']),
  evidenceIds: uniqueEvidenceIdsSchema(),
  explanation: z.string().trim().min(1).max(1_000),
}).strict()

const artifactIdentitySchema = z.object({
  artifactId: portableIdentifierSchema,
  artifactType: z.string().trim().min(1).max(256),
  schemaVersion: z.string().trim().min(1).max(128),
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
}).strict()

export const lieyingVerificationEvaluationSchema = z.object({
  identityStrength: boundedScoreSchema.nullable(),
  evidenceCoverage: boundedScoreSchema,
  evidenceConfidence: boundedScoreSchema,
  components: identityComponentsSchema,
  conflicts: z.array(conflictSchema).max(50),
  evidenceGaps: z.array(z.object({
    criterion: z.string().trim().min(1).max(128),
    state: z.enum(['UNKNOWN', 'CONTRADICTED', 'STALE']),
    impact: z.enum(['HIGH', 'MEDIUM', 'LOW']),
    reason: z.string().trim().min(1).max(1_000),
    evidenceRefs: uniqueEvidenceIdsSchema(),
  }).strict()).max(100),
  supportingEvidenceIds: uniqueEvidenceIdsSchema(),
  ignoredEvidenceIds: uniqueEvidenceIdsSchema(),
  unmappedFacts: z.array(z.object({
    key: z.string().trim().min(1).max(128),
    state: z.string().trim().min(1).max(64),
    evidenceRefs: uniqueEvidenceIdsSchema(),
    explanation: z.string().trim().min(1).max(1_000),
  }).strict()).max(1_000),
  warnings: z.array(z.string().trim().min(1).max(1_000)).max(1_000),
}).strict()

export type LieyingVerificationEvaluation = z.infer<typeof lieyingVerificationEvaluationSchema>

export const lieyingVerifiedCompanyIdentityArtifactSchema = artifactIdentitySchema.extend({
  artifactType: z.literal('verified_company_identity'),
  schemaVersion: z.literal(VERIFIED_COMPANY_IDENTITY_SCHEMA_VERSION),
  candidateId: portableIdentifierSchema,
  candidateFingerprint: agentSha256Schema,
  discoveryRunId: z.string().trim().min(1).max(256),
  resolvedCompanyId: portableIdentifierSchema,
  evaluatedAt: z.string().datetime({ offset: true }),
  scoringModelVersion: z.literal('qualification-v2.1/2.1.0'),
  scoringModelFingerprint: agentSha256Schema,
  evaluation: lieyingVerificationEvaluationSchema,
  verificationState: z.literal('VERIFIED'),
  evidenceIds: uniqueEvidenceIdsSchema(100, 1),
}).strict()

export const lieyingCompanyIdentityReviewArtifactSchema = artifactIdentitySchema.extend({
  artifactType: z.literal('company_identity_review'),
  schemaVersion: z.literal(COMPANY_IDENTITY_REVIEW_SCHEMA_VERSION),
  candidateId: portableIdentifierSchema,
  candidateFingerprint: agentSha256Schema,
  discoveryRunId: z.string().trim().min(1).max(256),
  evaluatedAt: z.string().datetime({ offset: true }),
  scoringModelVersion: z.literal('qualification-v2.1/2.1.0'),
  scoringModelFingerprint: agentSha256Schema,
  evaluation: lieyingVerificationEvaluationSchema,
  reviewReasons: z.array(z.string().trim().min(1).max(1_000)).min(1).max(100),
  verificationState: z.literal('REVIEW_REQUIRED'),
  evidenceIds: uniqueEvidenceIdsSchema(100, 1),
}).strict()

export type LieyingVerifiedCompanyIdentityArtifact = z.infer<typeof lieyingVerifiedCompanyIdentityArtifactSchema>
export type LieyingCompanyIdentityReviewArtifact = z.infer<typeof lieyingCompanyIdentityReviewArtifactSchema>

const verificationDataBase = z.object({
  candidateId: portableIdentifierSchema,
  candidateFingerprint: agentSha256Schema,
  discoveryRunId: z.string().trim().min(1).max(256),
  identityStrength: boundedScoreSchema.nullable(),
  evidenceCoverage: boundedScoreSchema,
  evidenceConfidence: boundedScoreSchema,
  evaluation: lieyingVerificationEvaluationSchema,
  warnings: z.array(z.string().trim().min(1).max(1_000)).max(1_000),
}).strict()

const lieyingVerificationIdentityDataSchema = z.discriminatedUnion('verificationState', [
  verificationDataBase.extend({
    verificationState: z.literal('VERIFIED'),
    resolvedCompanyId: portableIdentifierSchema,
    artifact: lieyingVerifiedCompanyIdentityArtifactSchema,
    reviewReasons: z.array(z.never()).max(0),
  }),
  verificationDataBase.extend({
    verificationState: z.literal('REVIEW_REQUIRED'),
    resolvedCompanyId: portableIdentifierSchema.optional(),
    reviewArtifact: lieyingCompanyIdentityReviewArtifactSchema,
    reviewReasons: z.array(z.string().trim().min(1).max(1_000)).min(1).max(100),
  }),
]).superRefine((data, context) => {
  const artifact = data.verificationState === 'VERIFIED' ? data.artifact : data.reviewArtifact
  const artifactPath = data.verificationState === 'VERIFIED' ? ['artifact'] : ['reviewArtifact']
  if (!deeplyEqual(artifact.evaluation, data.evaluation)) {
    context.addIssue({ code: 'custom', path: [...artifactPath, 'evaluation'], message: 'artifact evaluation must match top-level evaluation' })
  }
  if (data.identityStrength !== data.evaluation.identityStrength) {
    context.addIssue({ code: 'custom', path: ['identityStrength'], message: 'top-level identityStrength must match evaluation' })
  }
  if (data.evidenceCoverage !== data.evaluation.evidenceCoverage) {
    context.addIssue({ code: 'custom', path: ['evidenceCoverage'], message: 'top-level evidenceCoverage must match evaluation' })
  }
  if (data.evidenceConfidence !== data.evaluation.evidenceConfidence) {
    context.addIssue({ code: 'custom', path: ['evidenceConfidence'], message: 'top-level evidenceConfidence must match evaluation' })
  }
  if (artifact.candidateId !== data.candidateId) {
    context.addIssue({ code: 'custom', path: [...artifactPath, 'candidateId'], message: 'artifact candidateId must match result data' })
  }
  if (artifact.candidateFingerprint !== data.candidateFingerprint) {
    context.addIssue({ code: 'custom', path: [...artifactPath, 'candidateFingerprint'], message: 'artifact candidateFingerprint must match result data' })
  }
  const expectedEntityId = data.verificationState === 'VERIFIED' ? data.resolvedCompanyId : data.candidateId
  if (artifact.entityId !== expectedEntityId) {
    context.addIssue({ code: 'custom', path: [...artifactPath, 'entityId'], message: 'artifact entityId must match its result identity' })
  }
  if (data.verificationState === 'VERIFIED' && data.artifact.resolvedCompanyId !== data.resolvedCompanyId) {
    context.addIssue({ code: 'custom', path: [...artifactPath, 'resolvedCompanyId'], message: 'artifact resolvedCompanyId must match result data' })
  }
})

/**
 * Stopped/failed are safe terminal outcomes, not identity artifacts. Keeping
 * them as a separate branch prevents callers from fabricating a VERIFIED or
 * REVIEW_REQUIRED payload just to satisfy the result union.
 */
const lieyingTerminalResultDataSchema = z.object({
  reasonCode: portableIdentifierSchema,
  summary: z.string().trim().min(1).max(1_000),
}).strict()

const lieyingStoppedReasonCodeSchema = z.enum([
  'insufficient_or_stale_evidence',
  'no_usable_identity_evidence',
])

export const lieyingVerifyCompanyIdentityResultDataSchema = z.union([
  lieyingVerificationIdentityDataSchema,
  lieyingTerminalResultDataSchema,
])

export type LieyingVerifyCompanyIdentityResultData = z.infer<typeof lieyingVerifyCompanyIdentityResultDataSchema>

export const lieyingVerifyCompanyIdentityInputSchema = agentSkillInputSchema.safeExtend({
  context: agentRunContextSchema,
  data: lieyingVerifyCompanyIdentityDataSchema,
}).superRefine((input, context) => {
  if (input.context.agentId !== 'lieying') {
    context.addIssue({ code: 'custom', path: ['context', 'agentId'], message: 'Lieying verify requires lieying Agent context' })
  }
  if (input.evidenceRefs.some((ref) => ref.tenantId !== input.context.tenantId)) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'cross-tenant evidence' })
  }
  if (input.data.candidateArtifact.tenantId !== input.context.tenantId) {
    context.addIssue({ code: 'custom', path: ['data', 'candidateArtifact', 'tenantId'], message: 'candidate artifact tenant mismatch' })
  }
})

export const lieyingVerifyCompanyIdentityResultSchema = agentSkillResultSchema.safeExtend({
  skillId: z.literal(LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID),
  data: lieyingVerifyCompanyIdentityResultDataSchema,
}).superRefine((result, context) => {
  const data = result.data as { verificationState?: string; reasonCode?: string }
  if (result.status === 'completed' && data.verificationState !== 'VERIFIED') {
    context.addIssue({ code: 'custom', path: ['data', 'verificationState'], message: 'completed verification requires VERIFIED data' })
  }
  if (result.status === 'needs_review' && data.verificationState !== 'REVIEW_REQUIRED') {
    context.addIssue({ code: 'custom', path: ['data', 'verificationState'], message: 'needs_review verification requires REVIEW_REQUIRED data' })
  }
  if ((result.status === 'stopped' || result.status === 'failed') && !data.reasonCode) {
    context.addIssue({ code: 'custom', path: ['data', 'reasonCode'], message: 'terminal verification requires a safe reason code' })
  }
  if (result.status === 'stopped' && !lieyingStoppedReasonCodeSchema.safeParse(data.reasonCode).success) {
    context.addIssue({ code: 'custom', path: ['data', 'reasonCode'], message: 'stopped reasonCode must match the public stopped contract' })
  }
  if (result.status === 'completed' && result.nextHandoffs.join(',') !== 'lieying/enrich-buyer-contacts') {
    context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'completed verification requires the enrich-buyer-contacts output intent' })
  }
  if (result.status !== 'completed' && result.nextHandoffs.length > 0) {
    context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'non-completed verification cannot hand off' })
  }
  if ((result.status === 'stopped' || result.status === 'failed') && result.evidenceRefs.length > 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'stopped and failed verification cannot project evidence' })
  }
})

export type LieyingVerifyCompanyIdentityInput = z.infer<typeof lieyingVerifyCompanyIdentityInputSchema>
export type LieyingVerifyCompanyIdentityResult = z.infer<typeof lieyingVerifyCompanyIdentityResultSchema>

const lieyingCandidateArtifactManifestSchema = z.object({
  artifact_id: portableIdentifierSchema,
  artifact_type: z.literal('candidate_company'),
  schema_version: z.literal('candidate-company/v1'),
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  content_fingerprint: agentSha256Schema,
  tenant_id: z.string().uuid(),
  entity_id: portableIdentifierSchema,
  raw_evidence_ids: z.array(portableIdentifierSchema).min(1).max(100),
}).strict().superRefine((identity, ctx) => {
  assertSortedUniqueIds(identity.raw_evidence_ids, ctx)
})

type LieyingCandidateArtifactManifest = z.infer<typeof lieyingCandidateArtifactManifestSchema>

function toLieyingCandidateArtifactManifest(identity: LieyingCandidateArtifactIdentity): LieyingCandidateArtifactManifest {
  return {
    artifact_id: identity.artifactId,
    artifact_type: identity.artifactType,
    schema_version: identity.schemaVersion,
    version: identity.version,
    fingerprint: identity.fingerprint,
    content_fingerprint: identity.contentFingerprint,
    tenant_id: identity.tenantId,
    entity_id: identity.entityId,
    raw_evidence_ids: [...identity.rawEvidenceIds],
  }
}

function fromLieyingCandidateArtifactManifest(raw: LieyingCandidateArtifactManifest): LieyingCandidateArtifactIdentity {
  return {
    artifactId: raw.artifact_id,
    artifactType: raw.artifact_type,
    schemaVersion: raw.schema_version,
    version: raw.version,
    fingerprint: raw.fingerprint,
    contentFingerprint: raw.content_fingerprint,
    tenantId: raw.tenant_id,
    entityId: raw.entity_id,
    rawEvidenceIds: [...raw.raw_evidence_ids],
  }
}

/** Convert the nested Lieying runtime Candidate identity to its public snake_case manifest. */
export function toLieyingVerifyCompanyIdentityInputManifest(input: LieyingVerifyCompanyIdentityInput) {
  const parsed = lieyingVerifyCompanyIdentityInputSchema.parse(input)
  const manifest = toAgentSkillInputManifest(parsed)
  return {
    ...manifest,
    data: {
      candidate_artifact: toLieyingCandidateArtifactManifest(parsed.data.candidateArtifact),
    },
  }
}

/** Parse a public snake_case Lieying input and restore the exact runtime nested shape. */
export function fromLieyingVerifyCompanyIdentityInputManifest(manifest: unknown): LieyingVerifyCompanyIdentityInput {
  const raw = z.object({
    data: z.object({
      candidate_artifact: lieyingCandidateArtifactManifestSchema,
    }).strict(),
  }).passthrough().parse(manifest)
  const runtimeManifest = {
    ...(manifest as Record<string, unknown>),
    data: {
      candidateArtifact: fromLieyingCandidateArtifactManifest(raw.data.candidate_artifact),
    },
  }
  return lieyingVerifyCompanyIdentityInputSchema.parse(fromAgentSkillInputManifest(runtimeManifest))
}

/** Preserve the exact Lieying nested result shape while applying the public envelope adapter. */
export function toLieyingVerifyCompanyIdentityResultManifest(result: LieyingVerifyCompanyIdentityResult) {
  return toAgentSkillResultManifest(lieyingVerifyCompanyIdentityResultSchema.parse(result))
}

/** Parse all four public Lieying result states back to the exact runtime result shape. */
export function fromLieyingVerifyCompanyIdentityResultManifest(manifest: unknown): LieyingVerifyCompanyIdentityResult {
  return lieyingVerifyCompanyIdentityResultSchema.parse(fromAgentSkillResultManifest(manifest))
}
