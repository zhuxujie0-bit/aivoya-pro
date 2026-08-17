import { z } from 'zod'

import {
  agentDateTimeSchema,
  agentOpaqueVersionSchema,
  agentRunContextSchema,
  agentSha256Schema,
  agentSkillInputSchema,
  agentSkillResultSchema,
  computeAgentCanonicalFingerprint,
  fromAgentSkillInputManifest,
  fromAgentSkillResultManifest,
  toAgentSkillInputManifest,
  toAgentSkillResultManifest,
  type AgentEvidenceRef,
} from './agent-runtime.js'
import {
  lieyingVerifiedCompanyIdentityArtifactSchema,
} from './lieying-runtime.js'
import { qualificationV2EvidenceSchema } from './qualification-v2.js'
import {
  canonicalizeQualificationV21Input,
  qualificationV21InputSchema,
  qualificationV21ResultSchema,
  type QualificationV21Result,
} from './qualification-v2-1.js'

export const ZHIYIN_AGENT_ID = 'zhiyin' as const
export const ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID = 'zhiyin/score-buyer-opportunity' as const
export const ZHIYIN_QUALIFY_BUYER_SKILL_ID = 'zhiyin/qualify-buyer' as const
export const ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID = 'zhiyin/form-value-hypothesis' as const
export const ZHIYIN_RUNTIME_CONTRACT_VERSION = 'zhiyin-runtime/1' as const
export const ZHIYIN_SCORE_MODULE_VERSION = 'zhiyin-score-buyer-opportunity/2' as const
export const ZHIYIN_QUALIFY_MODULE_VERSION = 'zhiyin-qualify-buyer/1' as const
export const ZHIYIN_VALUE_HYPOTHESIS_MODULE_VERSION = 'zhiyin-form-value-hypothesis/1' as const

/** The only scoring model Zhiyin artifacts may bind to; V2 is historical-only. */
export const ZHIYIN_QUALIFICATION_MODEL_VERSION = 'qualification-v2.1/2.1.0' as const

export const BUYER_OPPORTUNITY_SCORE_ARTIFACT_TYPE = 'buyer_opportunity_score' as const
export const BUYER_OPPORTUNITY_SCORE_SCHEMA_VERSION = 'buyer-opportunity-score/v1' as const
export const BUYER_QUALIFICATION_ARTIFACT_TYPE = 'buyer_qualification' as const
export const BUYER_QUALIFICATION_SCHEMA_VERSION = 'buyer-qualification/v1' as const
export const VALUE_HYPOTHESIS_ARTIFACT_TYPE = 'value_hypothesis' as const
export const VALUE_HYPOTHESIS_SCHEMA_VERSION = 'value-hypothesis/v1' as const
export const VALUE_HYPOTHESIS_REVIEW_ARTIFACT_TYPE = 'value_hypothesis_review' as const
export const VALUE_HYPOTHESIS_REVIEW_SCHEMA_VERSION = 'value-hypothesis-review/v1' as const

export const ZHIYIN_PROFILE_REF_ARTIFACT_TYPE = 'product_qualification_profile_ref' as const
export const ZHIYIN_PROFILE_REF_SCHEMA_VERSION = 'product-qualification-profile-v2-2/1' as const
export const ZHIYIN_COMPANY_IDENTITY_ARTIFACT_TYPE = 'verified_company_identity' as const
export const ZHIYIN_COMPANY_IDENTITY_SCHEMA_VERSION = 'verified-company-identity/v1' as const
export const ZHIYIN_EVALUATOR_DECISION_BINDING_SCHEMA_VERSION = 'qualification-v2.1/decision-binding/v1' as const
export const ZHIYIN_SCORE_BINDING_RECEIPT_SCHEMA_VERSION = 'zhiyin-score-binding-receipt/v1' as const

export const ZHIYIN_SCORE_STOPPED_REASON_CODES = Object.freeze([
  'no_usable_current_evidence',
  'critical_evidence_stale',
] as const)

export const ZHIYIN_QUALIFY_STOPPED_REASON_CODES = Object.freeze([
  'score_as_of_not_applicable',
  'score_profile_not_applicable',
] as const)

/** Persisted handoff intents; nothing here is ever dispatched by the contracts. */
export const ZHIYIN_SCORE_COMPLETED_HANDOFFS = Object.freeze(['zhiyin/qualify-buyer'] as const)
export const ZHIYIN_ENRICHMENT_HANDOFFS = Object.freeze([
  'lieying/enrich-buyer-contacts',
  'lieying/verify-company-identity',
] as const)

const portableIdentifierSchema = z.string().trim().min(1).max(256)
const summarySchema = z.string().trim().min(1).max(1_000)

function assertSortedUniqueIds(ids: readonly string[], ctx: z.RefinementCtx, path: (string | number)[]): void {
  ids.forEach((id, index) => {
    if (index > 0 && ids[index - 1]! >= id) {
      ctx.addIssue({ code: 'custom', path: [...path, index], message: 'evidence IDs must be strictly sorted by UTF-16 code units' })
    }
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

function normalizeInstant(value: string): string {
  return new Date(value).toISOString()
}

function compareUtf16CodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16CodeUnits)
}

function refineNoFutureEvidence(
  evidence: readonly { capturedAt: string; observedAt?: string | undefined }[],
  asOf: string,
  ctx: z.RefinementCtx,
  path: (string | number)[],
): void {
  const asOfMs = Date.parse(asOf)
  evidence.forEach((entry, index) => {
    for (const field of ['capturedAt', 'observedAt'] as const) {
      const value = entry[field]
      if (value !== undefined && Date.parse(value) > asOfMs) {
        ctx.addIssue({
          code: 'custom',
          path: [...path, index, field],
          message: `${field} must not be later than the caller as-of`,
        })
      }
    }
  })
}

/**
 * Deterministic enrichment routing shared by both skills: unresolved company
 * identity facts route to Lieying identity verification, unresolved contact
 * facts route to Lieying contact enrichment, and any other gap routes nowhere.
 */
export function zhiyinEnrichmentHandoffs(source: {
  evidenceGaps: readonly { pillar: string }[]
  conflicts: readonly { resolution: string }[]
}): string[] {
  const identityGap = source.evidenceGaps.some((gap) => gap.pillar === 'companyIdentity')
    || source.conflicts.some((conflict) => conflict.resolution !== 'visible')
  const contactGap = source.evidenceGaps.some((gap) => gap.pillar === 'contactConfidence')
  return uniqueSorted([
    ...(identityGap ? ['lieying/verify-company-identity'] : []),
    ...(contactGap ? ['lieying/enrich-buyer-contacts'] : []),
  ])
}

/** Completed qualification handoff intent is owned by the adopted evaluator decision. */
export function zhiyinQualificationHandoffs(decision: string): string[] {
  switch (decision) {
    case 'REJECTED':
      return []
    case 'QUALIFIED_COMPANY':
      return ['lieying/enrich-buyer-contacts', 'zhiyin/form-value-hypothesis']
    case 'NURTURE':
    case 'OUTREACH_READY':
    case 'PRIORITY':
      return ['zhiyin/form-value-hypothesis']
    default:
      return []
  }
}

// --- Upstream artifact identities ---

export const zhiyinProfileRefIdentitySchema = z.object({
  artifactId: portableIdentifierSchema,
  artifactType: z.literal(ZHIYIN_PROFILE_REF_ARTIFACT_TYPE),
  schemaVersion: z.literal(ZHIYIN_PROFILE_REF_SCHEMA_VERSION),
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
  /** Snapshot of Xiwei profile validity used by the evaluator invocation. */
  effectiveAt: agentDateTimeSchema,
}).strict()

export type ZhiyinProfileRefIdentity = z.infer<typeof zhiyinProfileRefIdentitySchema>

export const zhiyinCompanyIdentityRefSchema = z.object({
  artifactId: portableIdentifierSchema,
  artifactType: z.literal(ZHIYIN_COMPANY_IDENTITY_ARTIFACT_TYPE),
  schemaVersion: z.literal(ZHIYIN_COMPANY_IDENTITY_SCHEMA_VERSION),
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
  /** Snapshot of Lieying identity evaluation used by the evaluator invocation. */
  evaluatedAt: agentDateTimeSchema,
}).strict()

export type ZhiyinCompanyIdentityRef = z.infer<typeof zhiyinCompanyIdentityRefSchema>

/**
 * Binding view over the Xiwei profile store payload. Only the lineage fields
 * are constrained; the full payload is hashed verbatim for the content
 * fingerprint, so unknown extensions neither pass silently nor break binding.
 */
export const zhiyinProfileArtifactPayloadSchema = z.looseObject({
  tenantId: z.string().uuid(),
  productId: portableIdentifierSchema,
  profileVersion: agentOpaqueVersionSchema,
  profileFingerprint: agentSha256Schema,
  semanticFingerprint: agentSha256Schema,
  effectiveAt: agentDateTimeSchema,
})

export type ZhiyinProfileArtifactPayload = z.infer<typeof zhiyinProfileArtifactPayloadSchema>

const ARTIFACT_IDENTITY_FIELDS = [
  'artifactId',
  'artifactType',
  'schemaVersion',
  'version',
  'fingerprint',
  'contentFingerprint',
  'tenantId',
  'entityId',
] as const

function artifactContentPayload(artifact: Record<string, unknown>): Record<string, unknown> {
  const payload = { ...artifact }
  for (const field of ARTIFACT_IDENTITY_FIELDS) delete payload[field]
  return payload
}

function refineSelfBoundArtifact(
  artifact: { artifactId: string; fingerprint: string; contentFingerprint: string },
  idPrefix: string,
  ctx: z.RefinementCtx,
): void {
  const recomputed = computeAgentCanonicalFingerprint(artifactContentPayload(artifact as unknown as Record<string, unknown>))
  if (artifact.fingerprint !== recomputed || artifact.contentFingerprint !== recomputed) {
    ctx.addIssue({ code: 'custom', path: ['fingerprint'], message: 'artifact fingerprints do not match the canonical content' })
  }
  if (artifact.artifactId !== `${idPrefix}:${recomputed}`) {
    ctx.addIssue({ code: 'custom', path: ['artifactId'], message: 'artifact id does not bind the semantic fingerprint' })
  }
}

const SCORE_BINDING_RECEIPT_IDENTITY_FIELDS = ['receiptId', 'schemaVersion', 'fingerprint'] as const

function scoreBindingReceiptContentPayload(receipt: Record<string, unknown>): Record<string, unknown> {
  const payload = { ...receipt }
  for (const field of SCORE_BINDING_RECEIPT_IDENTITY_FIELDS) delete payload[field]
  return payload
}

function refineSelfBoundScoreBindingReceipt(
  receipt: { receiptId: string; fingerprint: string },
  ctx: z.RefinementCtx,
): void {
  const recomputed = computeAgentCanonicalFingerprint(scoreBindingReceiptContentPayload(receipt as unknown as Record<string, unknown>))
  if (receipt.fingerprint !== recomputed) {
    ctx.addIssue({ code: 'custom', path: ['fingerprint'], message: 'score binding receipt fingerprint does not match canonical content' })
  }
  if (receipt.receiptId !== `zhiyin-score-binding-receipt:${recomputed}`) {
    ctx.addIssue({ code: 'custom', path: ['receiptId'], message: 'score binding receipt id does not bind canonical content' })
  }
}

function scoreArtifactFingerprintFromBindingReceipt(receipt: {
  canonicalInput: unknown
  scoreProjection: Record<string, unknown>
  evaluatorDecisionBinding: unknown
  upstream: unknown
  evidenceIds: readonly string[]
}): string {
  return computeAgentCanonicalFingerprint({
    ...receipt.scoreProjection,
    evaluatorDecisionBinding: receipt.evaluatorDecisionBinding,
    canonicalInput: receipt.canonicalInput,
    upstream: receipt.upstream,
    evidenceIds: receipt.evidenceIds,
  })
}

/**
 * Recompute the evaluator-owned input fingerprint from the shared V2.1 input
 * schema.  The schema applies the historical `critical: false` default before
 * hashing; the Zhiyin raw boundary may still omit that property in its frozen
 * snapshot.  This calls the shared V2.1 canonicalizer (including stable
 * evidence and signal ordering), so it does not duplicate evaluator scoring or
 * alter the shared V2.1 fingerprint.
 */
function authoritativeQualificationInputFingerprint(input: unknown): string {
  return computeAgentCanonicalFingerprint(canonicalizeQualificationV21Input(input as Parameters<typeof canonicalizeQualificationV21Input>[0]))
}

// --- Score artifact ---

/**
 * The score projection is the evaluator result minus every decision-bearing
 * field. It is derived from the public V2.1 result schema so the projection
 * can never drift from the evaluator, and no threshold or gate is copied here.
 */
type ScoreProjectionShape = Omit<
  typeof qualificationV21ResultSchema.shape,
  'decision' | 'decisionConfidence' | 'hardGates' | 'reasons' | 'warnings'
>

const FORBIDDEN_PROJECTION_KEYS = ['decision', 'decisionConfidence', 'hardGates', 'reasons', 'warnings']

const projectionShape = Object.fromEntries(
  Object.entries(qualificationV21ResultSchema.shape)
    .filter(([key]) => !FORBIDDEN_PROJECTION_KEYS.includes(key)),
) as ScoreProjectionShape

export const zhiyinScoreProjectionSchema = z.strictObject(projectionShape)

export type ZhiyinScoreProjection = z.infer<typeof zhiyinScoreProjectionSchema>

/**
 * A score artifact deliberately does not expose the evaluator decision. This
 * binding preserves the decision-bearing evaluator state without copying a
 * second decision tree into the score contract. The fingerprint is computed
 * from the authoritative V2.1 result and is checked again during qualification
 * replay.
 */
export const zhiyinEvaluatorDecisionBindingSchema = z.object({
  schemaVersion: z.literal(ZHIYIN_EVALUATOR_DECISION_BINDING_SCHEMA_VERSION),
  status: z.enum(['completed', 'needs_review']),
  evaluatorInputFingerprint: agentSha256Schema,
  fingerprint: agentSha256Schema,
}).strict()

export type ZhiyinEvaluatorDecisionBinding = z.infer<typeof zhiyinEvaluatorDecisionBindingSchema>

export function computeZhiyinEvaluatorDecisionBinding(
  result: Pick<QualificationV21Result, 'decision' | 'decisionConfidence' | 'hardGates' | 'scoringModelVersion' | 'scoringModelFingerprint' | 'inputFingerprint'>,
): ZhiyinEvaluatorDecisionBinding {
  const payload = {
    schemaVersion: ZHIYIN_EVALUATOR_DECISION_BINDING_SCHEMA_VERSION,
    evaluatorInputFingerprint: result.inputFingerprint,
    scoringModelVersion: result.scoringModelVersion,
    scoringModelFingerprint: result.scoringModelFingerprint,
    decision: result.decision,
    decisionConfidence: result.decisionConfidence,
    hardGates: result.hardGates,
  }
  return {
    schemaVersion: ZHIYIN_EVALUATOR_DECISION_BINDING_SCHEMA_VERSION,
    status: result.decision === 'NEEDS_ENRICHMENT' ? 'needs_review' : 'completed',
    evaluatorInputFingerprint: result.inputFingerprint,
    fingerprint: computeAgentCanonicalFingerprint(payload),
  }
}

const zhiyinScoreUpstreamRefsSchema = z.object({
  profileRef: zhiyinProfileRefIdentitySchema,
  companyIdentityRef: zhiyinCompanyIdentityRefSchema,
}).strict()

/**
 * Foundation evidence carries optional `critical` presence.  The shared V2
 * evaluator schema intentionally defaults that field to false for historical
 * model semantics, so Zhiyin's raw contract boundary restores the original
 * presence after validating with that authority.  This keeps omitted and
 * explicit false distinct for Foundation closure/fingerprints without
 * changing the shared V2/V2.1 evaluator schema.
 */
const zhiyinQualificationV21InputSchema = z.unknown().transform((raw, ctx) => {
  const parsed = qualificationV21InputSchema.safeParse(raw)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message })
    }
    return z.NEVER
  }
  const rawEvidence = raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).evidence)
    ? (raw as { evidence: unknown[] }).evidence
    : []
  const evidence = parsed.data.evidence.map((entry, index) => {
    const rawEntry = rawEvidence[index]
    if (rawEntry && typeof rawEntry === 'object' && !Object.hasOwn(rawEntry, 'critical')) {
      const restored = { ...entry } as Record<string, unknown>
      delete restored.critical
      return restored as typeof entry
    }
    return entry
  })
  return { ...parsed.data, evidence }
})

const zhiyinQualificationDerivationInputBaseSchema = qualificationV21InputSchema
  .omit({ signals: true })
  .extend({ signals: qualificationV21InputSchema.shape.signals.optional() })
  .strict()

/**
 * Score callers may still send the historical judgement binder during a
 * migration window, but it is optional and never authoritative. Zhiyin
 * derives a fresh canonical input from the bound profile, buyer facts, and
 * source evidence. Preserving `critical` presence keeps Foundation evidence
 * byte semantics intact before that derivation.
 */
const zhiyinQualificationDerivationInputSchema = z.unknown().transform((raw, ctx) => {
  const parsed = zhiyinQualificationDerivationInputBaseSchema.safeParse(raw)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message })
    }
    return z.NEVER
  }
  const rawEvidence = raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).evidence)
    ? (raw as { evidence: unknown[] }).evidence
    : []
  const evidence = parsed.data.evidence.map((entry, index) => {
    const rawEntry = rawEvidence[index]
    if (rawEntry && typeof rawEntry === 'object' && !Object.hasOwn(rawEntry, 'critical')) {
      const restored = { ...entry } as Record<string, unknown>
      delete restored.critical
      return restored as typeof entry
    }
    return entry
  })
  return { ...parsed.data, evidence }
})

const evidenceKeySchema = portableIdentifierSchema

function provenancedValueSchema<T extends z.ZodTypeAny>(value: T) {
  return z.object({
    value,
    evidenceKeys: z.array(evidenceKeySchema).min(1).max(100),
  }).strict()
}

const zhiyinCanonicalCompanySourceSchema = z.object({
  id: portableIdentifierSchema,
  name: provenancedValueSchema(z.string()).optional(),
  aliases: provenancedValueSchema(z.array(z.string()).max(200)).optional(),
  domain: provenancedValueSchema(z.string()).optional(),
  phone: provenancedValueSchema(z.string()).optional(),
  address: provenancedValueSchema(z.string()).optional(),
  geography: provenancedValueSchema(z.string()).optional(),
  category: provenancedValueSchema(z.string()).optional(),
  buyerType: provenancedValueSchema(z.string()).optional(),
  operatingStatus: provenancedValueSchema(z.string()).optional(),
  websiteOwned: provenancedValueSchema(z.boolean()).optional(),
  providerIdentifiers: provenancedValueSchema(z.array(z.string()).max(200)).optional(),
  parentCompanyId: provenancedValueSchema(z.string()).optional(),
  conflicts: z.array(z.object({
    field: portableIdentifierSchema,
    severity: z.enum(['low', 'medium', 'high']),
    resolution: z.enum(['visible', 'needs_enrichment', 'irreconcilable']),
    evidenceKeys: z.array(evidenceKeySchema).min(2).max(100),
    explanation: z.string().trim().min(1).max(1_000),
  }).strict()).max(50),
}).strict()

const zhiyinCanonicalTradeSourceSchema = z.object({
  matchedProductNames: provenancedValueSchema(z.array(z.string()).max(200)).optional(),
  matchedHsCodes: provenancedValueSchema(z.array(z.string()).max(200)).optional(),
  keywordOnlyMatch: provenancedValueSchema(z.boolean()).optional(),
  applications: provenancedValueSchema(z.array(z.string()).max(200)).optional(),
  technicalRequirements: provenancedValueSchema(z.array(z.string()).max(200)).optional(),
  requiredCertifications: provenancedValueSchema(z.array(z.string()).max(200)).optional(),
  requiredMinimumOrderQuantity: provenancedValueSchema(z.number().finite().min(0)).optional(),
  requiredAnnualVolume: provenancedValueSchema(z.number().finite().min(0)).optional(),
  destinationGeography: provenancedValueSchema(z.string()).optional(),
  latestImportAt: provenancedValueSchema(agentDateTimeSchema).optional(),
  currentShipmentCount: provenancedValueSchema(z.number().finite().min(0)).optional(),
  previousShipmentCount: provenancedValueSchema(z.number().finite().min(0)).optional(),
  replenishmentCadenceDays: provenancedValueSchema(z.number().finite().min(0)).optional(),
  sourcingTrigger: provenancedValueSchema(z.boolean()).optional(),
  supplierAdditions: provenancedValueSchema(z.number().finite().min(0)).optional(),
  supplierRemovals: provenancedValueSchema(z.number().finite().min(0)).optional(),
}).strict()

const zhiyinCanonicalContactSourceSchema = z.object({
  id: portableIdentifierSchema,
  fullName: provenancedValueSchema(z.string()).optional(),
  title: provenancedValueSchema(z.string()).optional(),
  employmentDomainMatch: provenancedValueSchema(z.boolean()).optional(),
  email: provenancedValueSchema(z.string()).optional(),
  phone: provenancedValueSchema(z.string()).optional(),
  linkedinUrl: provenancedValueSchema(z.string()).optional(),
  emailVerification: provenancedValueSchema(z.enum(['verified', 'risky', 'undeliverable', 'unknown'])).optional(),
  verifiedAt: provenancedValueSchema(agentDateTimeSchema).optional(),
  sourceCount: provenancedValueSchema(z.number().int().min(0)).optional(),
}).strict()

export const zhiyinCanonicalBuyerSourceSchema = z.object({
  tenantId: z.string().uuid(),
  buyerId: portableIdentifierSchema,
  leadId: portableIdentifierSchema.optional(),
  company: zhiyinCanonicalCompanySourceSchema,
  trade: zhiyinCanonicalTradeSourceSchema.optional(),
  contact: zhiyinCanonicalContactSourceSchema.optional(),
  suppression: z.array(z.object({
    kind: z.enum(['unsubscribe', 'hard_bounce', 'complaint', 'manual_suppression', 'channel_block']),
    channel: portableIdentifierSchema,
    evidenceKey: evidenceKeySchema,
  }).strict()).max(100),
}).strict()

export type ZhiyinCanonicalBuyerSource = z.infer<typeof zhiyinCanonicalBuyerSourceSchema>

export const zhiyinCanonicalSourceEvidenceSchema = z.object({
  key: evidenceKeySchema,
  tenantId: z.string().uuid(),
  canonicalId: portableIdentifierSchema.optional(),
  legacyId: portableIdentifierSchema.optional(),
  providerId: portableIdentifierSchema,
  sourceId: portableIdentifierSchema,
  claim: z.string().trim().min(1).max(10_000),
  capturedAt: agentDateTimeSchema,
  observedAt: agentDateTimeSchema.optional(),
  expiresAt: agentDateTimeSchema.optional(),
  confidence: z.number().finite().min(0).max(1),
  critical: z.boolean().optional(),
  freshnessRequired: z.boolean().optional(),
}).strict().refine(
  (evidence) => evidence.canonicalId !== undefined || evidence.legacyId !== undefined,
  { message: 'source evidence requires a canonical or legacy identity' },
)

export type ZhiyinCanonicalSourceEvidence = z.infer<typeof zhiyinCanonicalSourceEvidenceSchema>

/**
 * The qualification artifact keeps the exact identity of the upstream score
 * artifact.  It is intentionally only an identity view: the replayable
 * canonical input/projection live in scoreBindingReceipt below and must not
 * be disguised as another buyer_opportunity_score artifact.
 */
export const zhiyinScoreArtifactIdentitySchema = z.object({
  artifactId: z.string().regex(/^zhiyin-score:[a-f0-9]{64}$/, 'source score id must bind the score artifact identity'),
  artifactType: z.literal(BUYER_OPPORTUNITY_SCORE_ARTIFACT_TYPE),
  schemaVersion: z.literal(BUYER_OPPORTUNITY_SCORE_SCHEMA_VERSION),
  version: z.literal(ZHIYIN_QUALIFICATION_MODEL_VERSION),
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
}).strict()

export type ZhiyinScoreArtifactIdentity = z.infer<typeof zhiyinScoreArtifactIdentitySchema>

/** Identity-only view of a qualification snapshot consumed by value formation. */
export const zhiyinQualificationArtifactIdentitySchema = z.object({
  artifactId: z.string().regex(/^zhiyin-qualification:[a-f0-9]{64}$/, 'source qualification id must bind the qualification artifact identity'),
  artifactType: z.literal(BUYER_QUALIFICATION_ARTIFACT_TYPE),
  schemaVersion: z.literal(BUYER_QUALIFICATION_SCHEMA_VERSION),
  version: z.literal(ZHIYIN_QUALIFICATION_MODEL_VERSION),
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
}).strict()

export type ZhiyinQualificationArtifactIdentity = z.infer<typeof zhiyinQualificationArtifactIdentitySchema>

/**
 * A non-artifact binding receipt for the score snapshot consumed by
 * qualification.  Its namespace/schema are deliberately distinct from the
 * score artifact so a receipt cannot be mistaken for a score artifact.
 */
export const zhiyinScoreBindingReceiptSchema = z.object({
  receiptId: z.string().regex(/^zhiyin-score-binding-receipt:[a-f0-9]{64}$/, 'score binding receipt id must bind its content'),
  schemaVersion: z.literal(ZHIYIN_SCORE_BINDING_RECEIPT_SCHEMA_VERSION),
  fingerprint: agentSha256Schema,
  sourceScore: zhiyinScoreArtifactIdentitySchema,
  canonicalInput: zhiyinQualificationV21InputSchema,
  scoreProjection: zhiyinScoreProjectionSchema,
  evaluatorDecisionBinding: zhiyinEvaluatorDecisionBindingSchema,
  upstream: zhiyinScoreUpstreamRefsSchema,
  evidenceIds: z.array(portableIdentifierSchema).min(1).max(100),
}).strict().superRefine((receipt, ctx) => {
  refineSelfBoundScoreBindingReceipt(receipt, ctx)
  assertSortedUniqueIds(receipt.evidenceIds, ctx, ['evidenceIds'])
})

export type ZhiyinScoreBindingReceipt = z.infer<typeof zhiyinScoreBindingReceiptSchema>

export const zhiyinBuyerOpportunityScoreArtifactSchema = z.object({
  artifactId: z.string().regex(/^zhiyin-score:[a-f0-9]{64}$/, 'artifact id must bind the semantic fingerprint'),
  artifactType: z.literal(BUYER_OPPORTUNITY_SCORE_ARTIFACT_TYPE),
  schemaVersion: z.literal(BUYER_OPPORTUNITY_SCORE_SCHEMA_VERSION),
  version: z.literal(ZHIYIN_QUALIFICATION_MODEL_VERSION),
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
  ...projectionShape,
  evaluatorDecisionBinding: zhiyinEvaluatorDecisionBindingSchema,
  canonicalInput: zhiyinQualificationV21InputSchema,
  upstream: zhiyinScoreUpstreamRefsSchema,
  evidenceIds: z.array(portableIdentifierSchema).min(1).max(100),
},).strict().superRefine((artifact, ctx) => {
  refineSelfBoundArtifact(artifact, 'zhiyin-score', ctx)
  assertSortedUniqueIds(artifact.evidenceIds, ctx, ['evidenceIds'])
  const input = artifact.canonicalInput
  if (artifact.entityId !== input.companyId) {
    ctx.addIssue({ code: 'custom', path: ['entityId'], message: 'artifact entity must be the evaluated company' })
  }
  if (artifact.tenantId !== input.tenantId) {
    ctx.addIssue({ code: 'custom', path: ['tenantId'], message: 'artifact tenant must match the evaluator input tenant' })
  }
  if (artifact.evaluatedAt !== input.evaluatedAt) {
    ctx.addIssue({ code: 'custom', path: ['evaluatedAt'], message: 'artifact as-of must match the canonical input evaluatedAt' })
  }
  if (artifact.productQualificationProfileVersion !== input.productQualificationProfileVersion
    || artifact.productQualificationProfileFingerprint !== input.productQualificationProfileFingerprint) {
    ctx.addIssue({ code: 'custom', path: ['productQualificationProfileVersion'], message: 'artifact profile binding must match the canonical input' })
  }
  if (artifact.evaluatorDecisionBinding.evaluatorInputFingerprint !== artifact.inputFingerprint) {
    ctx.addIssue({ code: 'custom', path: ['evaluatorDecisionBinding', 'evaluatorInputFingerprint'], message: 'evaluator decision binding must bind the score input fingerprint' })
  }
  if (artifact.inputFingerprint !== authoritativeQualificationInputFingerprint(input)) {
    ctx.addIssue({ code: 'custom', path: ['inputFingerprint'], message: 'score input fingerprint must match the shared V2.1 evaluator input' })
  }
  refineNoFutureEvidence(input.evidence, input.evaluatedAt, ctx, ['canonicalInput', 'evidence'])
  const profileRef = artifact.upstream.profileRef
  if (profileRef.tenantId !== input.tenantId
    || profileRef.entityId !== input.productId
    || profileRef.version !== input.productQualificationProfileVersion
    || profileRef.fingerprint !== input.productQualificationProfileFingerprint) {
    ctx.addIssue({ code: 'custom', path: ['upstream', 'profileRef'], message: 'profile reference does not bind the canonical input' })
  }
  if (Date.parse(profileRef.effectiveAt) > Date.parse(input.evaluatedAt)) {
    ctx.addIssue({ code: 'custom', path: ['upstream', 'profileRef', 'effectiveAt'], message: 'profile effectiveAt must not be later than the canonical input as-of' })
  }
  const identityRef = artifact.upstream.companyIdentityRef
  if (identityRef.tenantId !== input.tenantId || identityRef.entityId !== input.companyId) {
    ctx.addIssue({ code: 'custom', path: ['upstream', 'companyIdentityRef'], message: 'company identity reference does not bind the canonical input' })
  }
  if (Date.parse(identityRef.evaluatedAt) > Date.parse(input.evaluatedAt)) {
    ctx.addIssue({ code: 'custom', path: ['upstream', 'companyIdentityRef', 'evaluatedAt'], message: 'company identity evaluatedAt must not be later than the canonical input as-of' })
  }
  const inputEvidenceIds = uniqueSorted(input.evidence.map(({ id }) => id))
  if (!sameIdSet(artifact.evidenceIds, inputEvidenceIds)) {
    ctx.addIssue({ code: 'custom', path: ['evidenceIds'], message: 'artifact evidence must exactly close the canonical input evidence' })
  }
  const closed = new Set(artifact.evidenceIds)
  artifact.supportingEvidenceRefs.forEach((id, index) => {
    if (!closed.has(id)) {
      ctx.addIssue({ code: 'custom', path: ['supportingEvidenceRefs', index], message: 'supporting evidence is not closed over the artifact' })
    }
  })
  artifact.ignoredEvidence.forEach((entry, index) => {
    if (entry.reason !== 'MISSING_REFERENCE' && !closed.has(entry.id)) {
      ctx.addIssue({ code: 'custom', path: ['ignoredEvidence', index], message: 'ignored evidence is not closed over the artifact' })
    }
  })
})

export type ZhiyinBuyerOpportunityScoreArtifact = z.infer<typeof zhiyinBuyerOpportunityScoreArtifactSchema>

// --- Score skill input ---

export const zhiyinScoreDataSchema = z.object({
  profileRef: zhiyinProfileRefIdentitySchema,
  profileArtifact: zhiyinProfileArtifactPayloadSchema,
  companyIdentityRef: zhiyinCompanyIdentityRefSchema,
  companyIdentityArtifact: lieyingVerifiedCompanyIdentityArtifactSchema,
  qualificationInput: zhiyinQualificationDerivationInputSchema,
  buyer: zhiyinCanonicalBuyerSourceSchema,
  sourceEvidence: z.array(zhiyinCanonicalSourceEvidenceSchema).min(1).max(5_000),
}).strict().superRefine((data, ctx) => {
  const input = data.qualificationInput
  const profileRef = data.profileRef
  if (profileRef.tenantId !== input.tenantId) {
    ctx.addIssue({ code: 'custom', path: ['profileRef', 'tenantId'], message: 'profile tenant mismatch' })
  }
  if (profileRef.entityId !== input.productId) {
    ctx.addIssue({ code: 'custom', path: ['profileRef', 'entityId'], message: 'profile product mismatch' })
  }
  if (profileRef.version !== input.productQualificationProfileVersion) {
    ctx.addIssue({ code: 'custom', path: ['profileRef', 'version'], message: 'profile version mismatch' })
  }
  if (profileRef.fingerprint !== input.productQualificationProfileFingerprint) {
    ctx.addIssue({ code: 'custom', path: ['profileRef', 'fingerprint'], message: 'profile native fingerprint mismatch' })
  }
  const payload = data.profileArtifact
  if (payload.tenantId !== profileRef.tenantId
    || payload.productId !== profileRef.entityId
    || payload.profileVersion !== profileRef.version
    || payload.profileFingerprint !== profileRef.fingerprint) {
    ctx.addIssue({ code: 'custom', path: ['profileArtifact'], message: 'profile payload lineage mismatch' })
  }
  if (profileRef.contentFingerprint !== computeAgentCanonicalFingerprint(payload)) {
    ctx.addIssue({ code: 'custom', path: ['profileRef', 'contentFingerprint'], message: 'profile content fingerprint mismatch' })
  }
  if (normalizeInstant(profileRef.effectiveAt) !== normalizeInstant(payload.effectiveAt)) {
    ctx.addIssue({ code: 'custom', path: ['profileRef', 'effectiveAt'], message: 'profile reference effectiveAt must match the profile artifact' })
  }
  if (Date.parse(payload.effectiveAt) > Date.parse(input.evaluatedAt)) {
    ctx.addIssue({ code: 'custom', path: ['profileArtifact', 'effectiveAt'], message: 'profile effectiveAt must not be later than the evaluator as-of' })
  }

  const identityRef = data.companyIdentityRef
  const identityArtifact = data.companyIdentityArtifact
  if (identityRef.tenantId !== input.tenantId || identityArtifact.tenantId !== input.tenantId) {
    ctx.addIssue({ code: 'custom', path: ['companyIdentityRef', 'tenantId'], message: 'company identity tenant mismatch' })
  }
  if (identityRef.entityId !== input.companyId || identityArtifact.resolvedCompanyId !== input.companyId) {
    ctx.addIssue({ code: 'custom', path: ['companyIdentityRef', 'entityId'], message: 'company identity does not resolve to the evaluated company' })
  }
  for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId'] as const) {
    if (identityRef[field] !== identityArtifact[field]) {
      ctx.addIssue({ code: 'custom', path: ['companyIdentityRef', field], message: 'company identity reference does not match its artifact' })
    }
  }
  const recomputedIdentity = computeAgentCanonicalFingerprint(artifactContentPayload(identityArtifact as unknown as Record<string, unknown>))
  if (identityArtifact.fingerprint !== recomputedIdentity || identityArtifact.contentFingerprint !== recomputedIdentity) {
    ctx.addIssue({ code: 'custom', path: ['companyIdentityArtifact', 'fingerprint'], message: 'company identity native fingerprint mismatch' })
  }

  const evaluatorEvidenceIds = new Set(input.evidence.map(({ id }) => id))
  const envelopeEvidenceIds = new Set(data.qualificationInput.evidence.map(({ id }) => id))
  for (const id of identityArtifact.evidenceIds) {
    if (!evaluatorEvidenceIds.has(id) || !envelopeEvidenceIds.has(id)) {
      ctx.addIssue({ code: 'custom', path: ['companyIdentityArtifact', 'evidenceIds'], message: 'company identity evidence must be a closed subset of evaluator evidence' })
    }
  }
  const identityEvaluation = identityArtifact.evaluation
  const referencedIdentityEvidenceIds = [
    ...identityEvaluation.components.flatMap(({ evidenceRefs, ignoredEvidence }) => [
      ...evidenceRefs,
      ...ignoredEvidence.map(({ id }) => id),
    ]),
    ...identityEvaluation.conflicts.flatMap(({ evidenceIds }) => evidenceIds),
    ...identityEvaluation.evidenceGaps.flatMap(({ evidenceRefs }) => evidenceRefs),
    ...identityEvaluation.supportingEvidenceIds,
    ...identityEvaluation.ignoredEvidenceIds,
    ...identityEvaluation.unmappedFacts.flatMap(({ evidenceRefs }) => evidenceRefs),
  ]
  for (const id of uniqueSorted(referencedIdentityEvidenceIds)) {
    if (!identityArtifact.evidenceIds.includes(id)) {
      ctx.addIssue({ code: 'custom', path: ['companyIdentityArtifact', 'evaluation'], message: 'company identity evaluation evidence must close over artifact evidence' })
    }
  }
  if (identityRef.contentFingerprint !== recomputedIdentity) {
    ctx.addIssue({ code: 'custom', path: ['companyIdentityRef', 'contentFingerprint'], message: 'company identity content fingerprint mismatch' })
  }
  if (normalizeInstant(identityRef.evaluatedAt) !== normalizeInstant(identityArtifact.evaluatedAt)) {
    ctx.addIssue({ code: 'custom', path: ['companyIdentityRef', 'evaluatedAt'], message: 'company identity reference evaluatedAt must match the identity artifact' })
  }
  if (Date.parse(identityArtifact.evaluatedAt) > Date.parse(input.evaluatedAt)) {
    ctx.addIssue({ code: 'custom', path: ['companyIdentityArtifact', 'evaluatedAt'], message: 'company identity evaluatedAt must not be later than the evaluator as-of' })
  }
  if (data.buyer.tenantId !== input.tenantId || data.buyer.company.id !== input.companyId) {
    ctx.addIssue({ code: 'custom', path: ['buyer'], message: 'buyer source does not bind the evaluator tenant/company' })
  }
  const evidenceKeys = new Set<string>()
  data.sourceEvidence.forEach((evidence, index) => {
    if (evidence.tenantId !== input.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['sourceEvidence', index, 'tenantId'], message: 'source evidence tenant mismatch' })
    }
    if (evidenceKeys.has(evidence.key)) {
      ctx.addIssue({ code: 'custom', path: ['sourceEvidence', index, 'key'], message: 'source evidence keys must be unique' })
    }
    evidenceKeys.add(evidence.key)
  })
})

export type ZhiyinScoreData = z.infer<typeof zhiyinScoreDataSchema>

function refineEvidenceClosure(
  evidence: readonly z.infer<typeof qualificationV2EvidenceSchema>[],
  evidenceRefs: readonly AgentEvidenceRef[],
  ctx: z.RefinementCtx,
): void {
  const expectedIds = uniqueSorted(evidence.map(({ id }) => id))
  const declaredIds = uniqueSorted(evidenceRefs.map(({ id }) => id))
  if (!sameIdSet(declaredIds, expectedIds)) {
    ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'declared evidence must exactly close the evaluator input evidence' })
    return
  }
  const declaredById = new Map(evidenceRefs.map((ref) => [ref.id, ref]))
  evidence.forEach((entry, index) => {
    const declared = declaredById.get(entry.id)
    if (!declared) return
    const expected = foundationEvidenceRefForEvaluatorEvidence(entry)
    if (!deeplyEqual(declared, expected)) {
      ctx.addIssue({ code: 'custom', path: ['data', 'qualificationInput', 'evidence', index], message: 'declared evidence content differs from the evaluator input evidence' })
    }
  })
}

/**
 * The evaluator input intentionally has a smaller evidence descriptor than
 * Foundation's AgentEvidenceRef.  This is an explicit, one-way descriptor
 * for evaluator replay only.  Receipt/evidence equality never uses it and
 * therefore never aliases canonical_external with knowledge_evidence.
 */
function foundationEvidenceRefForEvaluatorEvidence(
  entry: z.infer<typeof qualificationV2EvidenceSchema>,
): AgentEvidenceRef {
  const referenceKind = entry.referenceKind === 'canonical' ? 'canonical_external' : 'legacy_scoped'
  const expected: AgentEvidenceRef = {
    id: entry.id,
    tenantId: entry.tenantId,
    referenceKind,
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    claim: entry.claim,
    capturedAt: entry.capturedAt,
    ...(entry.observedAt !== undefined ? { observedAt: entry.observedAt } : {}),
    ...(entry.expiresAt !== undefined ? { expiresAt: entry.expiresAt } : {}),
    confidence: entry.confidence,
  }
  if (Object.hasOwn(entry, 'critical')) {
    expected.critical = (entry as unknown as { critical?: boolean }).critical
  }
  return expected
}

export const zhiyinScoreBuyerOpportunityInputSchema = agentSkillInputSchema.safeExtend({
  context: agentRunContextSchema,
  data: zhiyinScoreDataSchema,
}).superRefine((input, ctx) => {
  if (input.context.agentId !== ZHIYIN_AGENT_ID) {
    ctx.addIssue({ code: 'custom', path: ['context', 'agentId'], message: 'score input must belong to zhiyin' })
  }
  const data = input.data as ZhiyinScoreData
  if (data.qualificationInput.tenantId !== input.context.tenantId) {
    ctx.addIssue({ code: 'custom', path: ['data', 'qualificationInput', 'tenantId'], message: 'evaluator input tenant mismatch' })
  }
  if (input.context.productProfileVersion !== data.profileRef.version
    || input.context.productProfileFingerprint !== data.profileRef.fingerprint) {
    ctx.addIssue({ code: 'custom', path: ['context', 'productProfileVersion'], message: 'run context is not bound to the declared profile' })
  }
  if (normalizeInstant(input.context.asOf) !== normalizeInstant(data.qualificationInput.evaluatedAt)) {
    ctx.addIssue({ code: 'custom', path: ['context', 'asOf'], message: 'context as-of must equal the normalized evaluator evaluatedAt' })
  }
  refineNoFutureEvidence(data.qualificationInput.evidence, data.qualificationInput.evaluatedAt, ctx, ['data', 'qualificationInput', 'evidence'])
  refineEvidenceClosure(data.qualificationInput.evidence, input.evidenceRefs, ctx)
})

export type ZhiyinScoreBuyerOpportunityInput = z.infer<typeof zhiyinScoreBuyerOpportunityInputSchema>

// --- Score skill result ---

const zhiyinScoreArtifactDataSchema = z.object({
  artifact: zhiyinBuyerOpportunityScoreArtifactSchema,
  summary: summarySchema,
}).strict()

const zhiyinScoreStoppedDataSchema = z.object({
  reasonCode: z.enum(ZHIYIN_SCORE_STOPPED_REASON_CODES),
  summary: summarySchema,
}).strict()

const zhiyinScoreFailedDataSchema = z.object({
  reasonCode: portableIdentifierSchema,
  summary: summarySchema,
}).strict()

function refineClosedResultEvidence(
  result: { evidenceRefs: readonly { id: string }[] },
  artifactEvidenceIds: readonly string[],
  ctx: z.RefinementCtx,
  expectedEvidence?: readonly z.infer<typeof qualificationV2EvidenceSchema>[],
): void {
  const declaredIds = uniqueSorted(result.evidenceRefs.map(({ id }) => id))
  if (!sameIdSet(declaredIds, [...artifactEvidenceIds])) {
    ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'result evidence must exactly close the artifact evidence' })
  }
  if (expectedEvidence) {
    const expectedById = new Map(expectedEvidence.map((entry) => [entry.id, entry]))
    result.evidenceRefs.forEach((declared, index) => {
      const expected = expectedById.get(declared.id)
      if (!expected) return
      const expectedFoundationRef = foundationEvidenceRefForEvaluatorEvidence(expected)
      if (!deeplyEqual(declared, expectedFoundationRef)) {
        ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index], message: 'result evidence must byte-match the canonical evaluator evidence' })
      }
    })
  }
}

export const zhiyinScoreBuyerOpportunityResultSchema = agentSkillResultSchema.safeExtend({
  skillId: z.literal(ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID),
  data: z.union([zhiyinScoreArtifactDataSchema, zhiyinScoreStoppedDataSchema, zhiyinScoreFailedDataSchema]),
}).superRefine((result, ctx) => {
  const data = result.data as { artifact?: ZhiyinBuyerOpportunityScoreArtifact; reasonCode?: string }
  if (result.status !== 'failed' && result.error) {
    ctx.addIssue({ code: 'custom', path: ['error'], message: 'only failed results may carry an error' })
  }
  if (result.status === 'completed') {
    if (!data.artifact) {
      ctx.addIssue({ code: 'custom', path: ['data', 'artifact'], message: 'completed scoring requires exactly one score artifact' })
      return
    }
    if (!sameIdSet(result.nextHandoffs, [...ZHIYIN_SCORE_COMPLETED_HANDOFFS])) {
      ctx.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'completed scoring records only the qualify-buyer intent' })
    }
    if (data.artifact.evaluatorDecisionBinding.status !== 'completed') {
      ctx.addIssue({ code: 'custom', path: ['data', 'artifact', 'evaluatorDecisionBinding', 'status'], message: 'completed scoring status must match evaluator decision binding' })
    }
    refineClosedResultEvidence(result, data.artifact.evidenceIds, ctx, data.artifact.canonicalInput.evidence)
    return
  }
  if (result.status === 'needs_review') {
    if (!data.artifact) {
      ctx.addIssue({ code: 'custom', path: ['data', 'artifact'], message: 'needs_review scoring requires exactly one score artifact' })
      return
    }
    if (data.artifact.evaluatorDecisionBinding.status !== 'needs_review') {
      ctx.addIssue({ code: 'custom', path: ['data', 'artifact', 'evaluatorDecisionBinding', 'status'], message: 'needs_review scoring status must match evaluator decision binding' })
    }
    const expected = zhiyinEnrichmentHandoffs(data.artifact)
    if (!sameIdSet(result.nextHandoffs, expected)) {
      ctx.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'needs_review scoring records only deterministic enrichment intents' })
    }
    refineClosedResultEvidence(result, data.artifact.evidenceIds, ctx, data.artifact.canonicalInput.evidence)
    return
  }
  if (result.status === 'stopped' && !ZHIYIN_SCORE_STOPPED_REASON_CODES.includes(data.reasonCode as never)) {
    ctx.addIssue({ code: 'custom', path: ['data', 'reasonCode'], message: 'stopped reasonCode must match the public stopped contract' })
  }
  if ((result.status === 'stopped' || result.status === 'failed') && 'artifact' in data) {
    ctx.addIssue({ code: 'custom', path: ['data', 'artifact'], message: 'stopped and failed scoring cannot carry an artifact' })
  }
  if ((result.status === 'stopped' || result.status === 'failed')
    && (result.evidenceRefs.length > 0 || result.nextHandoffs.length > 0)) {
    ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'stopped and failed scoring cannot project evidence or handoffs' })
  }
})

export type ZhiyinScoreBuyerOpportunityResult = z.infer<typeof zhiyinScoreBuyerOpportunityResultSchema>

// --- Qualify skill input ---

export const zhiyinQualifyDataSchema = z.object({
  scoreArtifact: zhiyinBuyerOpportunityScoreArtifactSchema,
}).strict()

export type ZhiyinQualifyData = z.infer<typeof zhiyinQualifyDataSchema>

export const zhiyinQualifyBuyerInputSchema = agentSkillInputSchema.safeExtend({
  context: agentRunContextSchema,
  data: zhiyinQualifyDataSchema,
}).superRefine((input, ctx) => {
  if (input.context.agentId !== ZHIYIN_AGENT_ID) {
    ctx.addIssue({ code: 'custom', path: ['context', 'agentId'], message: 'qualify input must belong to zhiyin' })
  }
  const data = input.data as ZhiyinQualifyData
  if (data.scoreArtifact.tenantId !== input.context.tenantId) {
    ctx.addIssue({ code: 'custom', path: ['data', 'scoreArtifact', 'tenantId'], message: 'score tenant mismatch' })
  }
  refineEvidenceClosure(data.scoreArtifact.canonicalInput.evidence, input.evidenceRefs, ctx)
})

export type ZhiyinQualifyBuyerInput = z.infer<typeof zhiyinQualifyBuyerInputSchema>

// --- Qualification artifact ---

export const zhiyinScoreSourceRefSchema = zhiyinScoreArtifactIdentitySchema

export type ZhiyinScoreSourceRef = z.infer<typeof zhiyinScoreSourceRefSchema>

export const zhiyinBuyerQualificationArtifactSchema = z.object({
  artifactId: z.string().regex(/^zhiyin-qualification:[a-f0-9]{64}$/, 'artifact id must bind the semantic fingerprint'),
  artifactType: z.literal(BUYER_QUALIFICATION_ARTIFACT_TYPE),
  schemaVersion: z.literal(BUYER_QUALIFICATION_SCHEMA_VERSION),
  version: z.literal(ZHIYIN_QUALIFICATION_MODEL_VERSION),
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
  sourceScore: zhiyinScoreSourceRefSchema,
  scoreBindingReceipt: zhiyinScoreBindingReceiptSchema,
  /** Frozen canonical input required for provider-neutral public replay. */
  canonicalInput: zhiyinQualificationV21InputSchema,
  /** Non-decision projection of the same authoritative evaluator result. */
  scoreProjection: zhiyinScoreProjectionSchema,
  evaluatorDecisionBinding: zhiyinEvaluatorDecisionBindingSchema,
  result: qualificationV21ResultSchema,
  evidenceIds: z.array(portableIdentifierSchema).min(1).max(100),
}).strict().superRefine((artifact, ctx) => {
  refineSelfBoundArtifact(artifact, 'zhiyin-qualification', ctx)
  assertSortedUniqueIds(artifact.evidenceIds, ctx, ['evidenceIds'])
  const source = artifact.sourceScore
  const receipt = artifact.scoreBindingReceipt
  if (source.tenantId !== artifact.tenantId || source.entityId !== artifact.entityId) {
    ctx.addIssue({ code: 'custom', path: ['sourceScore'], message: 'source score identity must bind qualification tenant/entity' })
  }
  if (!deeplyEqual(receipt.sourceScore, source)) {
    ctx.addIssue({ code: 'custom', path: ['scoreBindingReceipt', 'sourceScore'], message: 'score binding receipt must preserve the original score artifact identity' })
  }
  const expectedSourceScoreFingerprint = scoreArtifactFingerprintFromBindingReceipt(receipt)
  if (source.fingerprint !== expectedSourceScoreFingerprint
    || source.contentFingerprint !== expectedSourceScoreFingerprint
    || source.artifactId !== `zhiyin-score:${expectedSourceScoreFingerprint}`) {
    ctx.addIssue({ code: 'custom', path: ['sourceScore'], message: 'source score identity must bind the canonical score receipt content' })
  }
  if (!deeplyEqual(receipt.canonicalInput, artifact.canonicalInput)) {
    ctx.addIssue({ code: 'custom', path: ['scoreBindingReceipt', 'canonicalInput'], message: 'score binding receipt canonical input must match qualification input' })
  }
  if (!deeplyEqual(receipt.scoreProjection, artifact.scoreProjection)) {
    ctx.addIssue({ code: 'custom', path: ['scoreBindingReceipt', 'scoreProjection'], message: 'score binding receipt projection must match qualification projection' })
  }
  if (!deeplyEqual(receipt.evaluatorDecisionBinding, artifact.evaluatorDecisionBinding)) {
    ctx.addIssue({ code: 'custom', path: ['scoreBindingReceipt', 'evaluatorDecisionBinding'], message: 'score binding receipt decision binding must match qualification binding' })
  }
  if (!sameIdSet(receipt.evidenceIds, artifact.evidenceIds)) {
    ctx.addIssue({ code: 'custom', path: ['scoreBindingReceipt', 'evidenceIds'], message: 'score binding receipt evidence closure must match qualification evidence' })
  }
  if (artifact.tenantId !== artifact.canonicalInput.tenantId || artifact.entityId !== artifact.canonicalInput.companyId) {
    ctx.addIssue({ code: 'custom', path: ['canonicalInput'], message: 'qualification canonical input must bind artifact tenant/entity' })
  }
  const authoritativeInputFingerprint = authoritativeQualificationInputFingerprint(artifact.canonicalInput)
  if (artifact.result.inputFingerprint !== authoritativeInputFingerprint
    || artifact.scoreProjection.inputFingerprint !== authoritativeInputFingerprint
    || receipt.scoreProjection.inputFingerprint !== artifact.result.inputFingerprint
    || receipt.evaluatorDecisionBinding.evaluatorInputFingerprint !== authoritativeInputFingerprint
    || artifact.evaluatorDecisionBinding.evaluatorInputFingerprint !== authoritativeInputFingerprint) {
    ctx.addIssue({ code: 'custom', path: ['result', 'inputFingerprint'], message: 'qualification input fingerprint must match the shared V2.1 evaluator' })
  }
  if (artifact.result.productQualificationProfileVersion !== artifact.canonicalInput.productQualificationProfileVersion
    || artifact.result.productQualificationProfileFingerprint !== artifact.canonicalInput.productQualificationProfileFingerprint
    || artifact.result.evaluatedAt !== artifact.canonicalInput.evaluatedAt) {
    ctx.addIssue({ code: 'custom', path: ['result'], message: 'qualification result metadata must bind canonical input' })
  }
  if (artifact.evaluatorDecisionBinding.evaluatorInputFingerprint !== artifact.result.inputFingerprint) {
    ctx.addIssue({ code: 'custom', path: ['evaluatorDecisionBinding', 'evaluatorInputFingerprint'], message: 'qualification evaluator decision binding must bind canonical input' })
  }
  const expectedBinding = computeZhiyinEvaluatorDecisionBinding(artifact.result)
  if (!deeplyEqual(artifact.evaluatorDecisionBinding, expectedBinding)) {
    ctx.addIssue({ code: 'custom', path: ['evaluatorDecisionBinding'], message: 'qualification evaluator decision binding must match the evaluator result' })
  }
  if (!deeplyEqual(artifact.scoreProjection, {
    scoringModelVersion: artifact.result.scoringModelVersion,
    scoringModelFingerprint: artifact.result.scoringModelFingerprint,
    productQualificationProfileVersion: artifact.result.productQualificationProfileVersion,
    productQualificationProfileFingerprint: artifact.result.productQualificationProfileFingerprint,
    evaluatedAt: artifact.result.evaluatedAt,
    inputFingerprint: artifact.result.inputFingerprint,
    dimensions: artifact.result.dimensions,
    overall: artifact.result.overall,
    hardFailureFacts: artifact.result.hardFailureFacts,
    conflicts: artifact.result.conflicts,
    evidenceGaps: artifact.result.evidenceGaps,
    supportingEvidenceRefs: artifact.result.supportingEvidenceRefs,
    ignoredEvidence: artifact.result.ignoredEvidence,
  })) {
    ctx.addIssue({ code: 'custom', path: ['scoreProjection'], message: 'qualification score projection must match evaluator result' })
  }
  const profileRef = receipt.upstream.profileRef
  const identityRef = receipt.upstream.companyIdentityRef
  if (profileRef.tenantId !== artifact.canonicalInput.tenantId
    || profileRef.entityId !== artifact.canonicalInput.productId
    || profileRef.version !== artifact.canonicalInput.productQualificationProfileVersion
    || profileRef.fingerprint !== artifact.canonicalInput.productQualificationProfileFingerprint) {
    ctx.addIssue({ code: 'custom', path: ['scoreBindingReceipt', 'upstream', 'profileRef'], message: 'qualification profile reference does not bind canonical input' })
  }
  if (identityRef.tenantId !== artifact.canonicalInput.tenantId || identityRef.entityId !== artifact.canonicalInput.companyId) {
    ctx.addIssue({ code: 'custom', path: ['scoreBindingReceipt', 'upstream', 'companyIdentityRef'], message: 'qualification company identity reference does not bind canonical input' })
  }
  if (Date.parse(profileRef.effectiveAt) > Date.parse(artifact.canonicalInput.evaluatedAt)) {
    ctx.addIssue({ code: 'custom', path: ['scoreBindingReceipt', 'upstream', 'profileRef', 'effectiveAt'], message: 'profile effectiveAt must not be later than qualification as-of' })
  }
  if (Date.parse(identityRef.evaluatedAt) > Date.parse(artifact.canonicalInput.evaluatedAt)) {
    ctx.addIssue({ code: 'custom', path: ['scoreBindingReceipt', 'upstream', 'companyIdentityRef', 'evaluatedAt'], message: 'company identity evaluatedAt must not be later than qualification as-of' })
  }
  const closed = new Set(artifact.evidenceIds)
  artifact.result.supportingEvidenceRefs.forEach((id, index) => {
    if (!closed.has(id)) {
      ctx.addIssue({ code: 'custom', path: ['result', 'supportingEvidenceRefs', index], message: 'supporting evidence is not closed over the artifact' })
    }
  })
  artifact.result.ignoredEvidence.forEach((entry, index) => {
    if (entry.reason !== 'MISSING_REFERENCE' && !closed.has(entry.id)) {
      ctx.addIssue({ code: 'custom', path: ['result', 'ignoredEvidence', index], message: 'ignored evidence is not closed over the artifact' })
    }
  })
})

export type ZhiyinBuyerQualificationArtifact = z.infer<typeof zhiyinBuyerQualificationArtifactSchema>

// --- Qualify skill result ---

const zhiyinQualificationArtifactDataSchema = z.object({
  artifact: zhiyinBuyerQualificationArtifactSchema,
  summary: summarySchema,
}).strict()

const zhiyinQualifyStoppedDataSchema = z.object({
  reasonCode: z.enum(ZHIYIN_QUALIFY_STOPPED_REASON_CODES),
  summary: summarySchema,
}).strict()

const zhiyinQualifyFailedDataSchema = z.object({
  reasonCode: portableIdentifierSchema,
  summary: summarySchema,
}).strict()

export const zhiyinQualifyBuyerResultSchema = agentSkillResultSchema.safeExtend({
  skillId: z.literal(ZHIYIN_QUALIFY_BUYER_SKILL_ID),
  data: z.union([zhiyinQualificationArtifactDataSchema, zhiyinQualifyStoppedDataSchema, zhiyinQualifyFailedDataSchema]),
}).superRefine((result, ctx) => {
  const data = result.data as { artifact?: ZhiyinBuyerQualificationArtifact; reasonCode?: string }
  if (result.status !== 'failed' && result.error) {
    ctx.addIssue({ code: 'custom', path: ['error'], message: 'only failed results may carry an error' })
  }
  if (result.status === 'completed') {
    if (!data.artifact) {
      ctx.addIssue({ code: 'custom', path: ['data', 'artifact'], message: 'completed qualification requires exactly one qualification artifact' })
      return
    }
    if (data.artifact.result.decision === 'NEEDS_ENRICHMENT') {
      ctx.addIssue({ code: 'custom', path: ['data', 'artifact', 'result', 'decision'], message: 'completed qualification cannot carry NEEDS_ENRICHMENT' })
    }
    const expected = zhiyinQualificationHandoffs(data.artifact.result.decision)
    if (!sameIdSet(result.nextHandoffs, expected)) {
      ctx.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'completed qualification handoffs must follow the adopted decision' })
    }
    refineClosedResultEvidence(result, data.artifact.evidenceIds, ctx, data.artifact.canonicalInput.evidence)
    return
  }
  if (result.status === 'needs_review') {
    if (!data.artifact) {
      ctx.addIssue({ code: 'custom', path: ['data', 'artifact'], message: 'needs_review qualification requires exactly one qualification artifact' })
      return
    }
    if (data.artifact.result.decision !== 'NEEDS_ENRICHMENT') {
      ctx.addIssue({ code: 'custom', path: ['data', 'artifact', 'result', 'decision'], message: 'needs_review qualification requires NEEDS_ENRICHMENT' })
    }
    const expected = zhiyinEnrichmentHandoffs(data.artifact.result)
    if (!sameIdSet(result.nextHandoffs, expected)) {
      ctx.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'needs_review qualification records only deterministic enrichment intents' })
    }
    refineClosedResultEvidence(result, data.artifact.evidenceIds, ctx, data.artifact.canonicalInput.evidence)
    return
  }
  if (result.status === 'stopped' && !ZHIYIN_QUALIFY_STOPPED_REASON_CODES.includes(data.reasonCode as never)) {
    ctx.addIssue({ code: 'custom', path: ['data', 'reasonCode'], message: 'stopped reasonCode must match the public stopped contract' })
  }
  if ((result.status === 'stopped' || result.status === 'failed') && 'artifact' in data) {
    ctx.addIssue({ code: 'custom', path: ['data', 'artifact'], message: 'stopped and failed qualification cannot carry an artifact' })
  }
  if ((result.status === 'stopped' || result.status === 'failed')
    && (result.evidenceRefs.length > 0 || result.nextHandoffs.length > 0)) {
    ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'stopped and failed qualification cannot project evidence or handoffs' })
  }
})

export type ZhiyinQualifyBuyerResult = z.infer<typeof zhiyinQualifyBuyerResultSchema>

// --- Public snake_case manifest adapters ---

const manifestRefSchema = z.object({
  artifact_id: portableIdentifierSchema,
  artifact_type: z.string().trim().min(1).max(256),
  schema_version: z.string().trim().min(1).max(128),
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  content_fingerprint: agentSha256Schema,
  tenant_id: z.string().uuid(),
  entity_id: portableIdentifierSchema,
  effective_at: agentDateTimeSchema.optional(),
  evaluated_at: agentDateTimeSchema.optional(),
}).strict()

type ManifestRef = z.infer<typeof manifestRefSchema>

function toManifestRef(ref: ZhiyinProfileRefIdentity | ZhiyinCompanyIdentityRef): ManifestRef {
  return {
    artifact_id: ref.artifactId,
    artifact_type: ref.artifactType,
    schema_version: ref.schemaVersion,
    version: ref.version,
    fingerprint: ref.fingerprint,
    content_fingerprint: ref.contentFingerprint,
    tenant_id: ref.tenantId,
    entity_id: ref.entityId,
    ...('effectiveAt' in ref ? { effective_at: ref.effectiveAt } : {}),
    ...('evaluatedAt' in ref ? { evaluated_at: ref.evaluatedAt } : {}),
  }
}

function fromManifestRef(raw: ManifestRef) {
  return {
    artifactId: raw.artifact_id,
    artifactType: raw.artifact_type,
    schemaVersion: raw.schema_version,
    version: raw.version,
    fingerprint: raw.fingerprint,
    contentFingerprint: raw.content_fingerprint,
    tenantId: raw.tenant_id,
    entityId: raw.entity_id,
    ...('effective_at' in raw ? { effectiveAt: raw.effective_at } : {}),
    ...('evaluated_at' in raw ? { evaluatedAt: raw.evaluated_at } : {}),
  }
}

/** Convert the nested Zhiyin score input to its public snake_case manifest. */
export function toZhiyinScoreBuyerOpportunityInputManifest(input: ZhiyinScoreBuyerOpportunityInput) {
  const parsed = zhiyinScoreBuyerOpportunityInputSchema.parse(input)
  const manifest = toAgentSkillInputManifest(parsed)
  return {
    ...manifest,
    data: {
      profile_ref: toManifestRef(parsed.data.profileRef),
      profile_artifact: parsed.data.profileArtifact,
      company_identity_ref: toManifestRef(parsed.data.companyIdentityRef),
      company_identity_artifact: parsed.data.companyIdentityArtifact,
      qualification_input: parsed.data.qualificationInput,
      buyer: parsed.data.buyer,
      source_evidence: parsed.data.sourceEvidence,
    },
  }
}

/** Parse a public snake_case Zhiyin score input and restore the exact runtime shape. */
export function fromZhiyinScoreBuyerOpportunityInputManifest(manifest: unknown): ZhiyinScoreBuyerOpportunityInput {
  const raw = z.object({
    data: z.object({
      profile_ref: manifestRefSchema,
      profile_artifact: z.looseObject({}),
      company_identity_ref: manifestRefSchema,
      company_identity_artifact: z.looseObject({}),
      qualification_input: z.looseObject({}),
      buyer: z.looseObject({}),
      source_evidence: z.array(z.looseObject({})),
    }).strict(),
  }).loose().parse(manifest)
  const runtimeManifest = {
    ...(manifest as Record<string, unknown>),
    data: {
      profileRef: fromManifestRef(raw.data.profile_ref),
      profileArtifact: raw.data.profile_artifact,
      companyIdentityRef: fromManifestRef(raw.data.company_identity_ref),
      companyIdentityArtifact: raw.data.company_identity_artifact,
      qualificationInput: raw.data.qualification_input,
      buyer: raw.data.buyer,
      sourceEvidence: raw.data.source_evidence,
    },
  }
  return zhiyinScoreBuyerOpportunityInputSchema.parse(fromAgentSkillInputManifest(runtimeManifest))
}

/** Convert the nested Zhiyin qualify input to its public snake_case manifest. */
export function toZhiyinQualifyBuyerInputManifest(input: ZhiyinQualifyBuyerInput) {
  const parsed = zhiyinQualifyBuyerInputSchema.parse(input)
  const manifest = toAgentSkillInputManifest(parsed)
  return { ...manifest, data: { score_artifact: parsed.data.scoreArtifact } }
}

/** Parse a public snake_case Zhiyin qualify input and restore the exact runtime shape. */
export function fromZhiyinQualifyBuyerInputManifest(manifest: unknown): ZhiyinQualifyBuyerInput {
  const raw = z.object({
    data: z.object({ score_artifact: z.looseObject({}) }).strict(),
  }).loose().parse(manifest)
  const runtimeManifest = {
    ...(manifest as Record<string, unknown>),
    data: { scoreArtifact: raw.data.score_artifact },
  }
  return zhiyinQualifyBuyerInputSchema.parse(fromAgentSkillInputManifest(runtimeManifest))
}

/** Preserve the exact Zhiyin score result shape while applying the public envelope adapter. */
export function toZhiyinScoreBuyerOpportunityResultManifest(result: ZhiyinScoreBuyerOpportunityResult) {
  return toAgentSkillResultManifest(zhiyinScoreBuyerOpportunityResultSchema.parse(result))
}

/** Parse all four public Zhiyin score result states back to the exact runtime shape. */
export function fromZhiyinScoreBuyerOpportunityResultManifest(manifest: unknown): ZhiyinScoreBuyerOpportunityResult {
  return zhiyinScoreBuyerOpportunityResultSchema.parse(fromAgentSkillResultManifest(manifest))
}

/** Preserve the exact Zhiyin qualify result shape while applying the public envelope adapter. */
export function toZhiyinQualifyBuyerResultManifest(result: ZhiyinQualifyBuyerResult) {
  return toAgentSkillResultManifest(zhiyinQualifyBuyerResultSchema.parse(result))
}

/** Parse all four public Zhiyin qualify result states back to the exact runtime shape. */
export function fromZhiyinQualifyBuyerResultManifest(manifest: unknown): ZhiyinQualifyBuyerResult {
  return zhiyinQualifyBuyerResultSchema.parse(fromAgentSkillResultManifest(manifest))
}
