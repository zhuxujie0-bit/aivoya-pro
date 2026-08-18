import { z } from 'zod'

import {
  agentEvidenceRefSchema,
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
  opportunityValueBasisSchema,
  opportunityValueResultSchema,
  type OpportunityValueResult,
} from './opportunity-value.js'
import { qualificationV2DecisionSchema } from './qualification-v2.js'
import {
  BUYER_QUALIFICATION_ARTIFACT_TYPE,
  BUYER_QUALIFICATION_SCHEMA_VERSION,
  VALUE_HYPOTHESIS_ARTIFACT_TYPE,
  VALUE_HYPOTHESIS_REVIEW_ARTIFACT_TYPE,
  VALUE_HYPOTHESIS_REVIEW_SCHEMA_VERSION,
  VALUE_HYPOTHESIS_SCHEMA_VERSION,
  ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID,
  ZHIYIN_QUALIFICATION_MODEL_VERSION,
  ZHIYIN_VALUE_HYPOTHESIS_MODULE_VERSION,
  zhiyinQualificationArtifactIdentitySchema,
  type ZhiyinQualificationArtifactIdentity,
} from './zhiyin-runtime.js'

export {
  VALUE_HYPOTHESIS_ARTIFACT_TYPE,
  VALUE_HYPOTHESIS_REVIEW_ARTIFACT_TYPE,
  VALUE_HYPOTHESIS_REVIEW_SCHEMA_VERSION,
  VALUE_HYPOTHESIS_SCHEMA_VERSION,
  ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID,
  ZHIYIN_VALUE_HYPOTHESIS_MODULE_VERSION,
}

const portableIdentifierSchema = z.string().trim().min(1).max(256)
const exactTextSchema = (max: number) => z.string().min(1).max(max).refine(
  (value) => value === value.trim(),
  { message: 'text must not be implicitly rewritten by trimming' },
)

const ZHIYIN_CANONICAL_UTC_MILLISECONDS_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/** Zhiyin value timestamps are persisted as one canonical UTC millisecond text form. */
export const zhiyinCanonicalUtcMillisecondsSchema = z.string()
  .regex(ZHIYIN_CANONICAL_UTC_MILLISECONDS_PATTERN, 'must be canonical UTC with millisecond precision')
  .refine((value) => Number.isFinite(Date.parse(value)), 'must be a valid UTC timestamp')

const zhiyinValueAgentEvidenceRefSchema = agentEvidenceRefSchema.safeExtend({
  capturedAt: zhiyinCanonicalUtcMillisecondsSchema,
  observedAt: zhiyinCanonicalUtcMillisecondsSchema.optional(),
  expiresAt: zhiyinCanonicalUtcMillisecondsSchema.optional(),
})

const zhiyinValueContextSchema = agentRunContextSchema.safeExtend({
  asOf: zhiyinCanonicalUtcMillisecondsSchema,
})

const zhiyinOpportunityValueResultSchema = opportunityValueResultSchema.safeExtend({
  evaluatedAt: zhiyinCanonicalUtcMillisecondsSchema,
})

const zhiyinValueSkillEvidenceRefsSchema = z.array(zhiyinValueAgentEvidenceRefSchema).max(100)

const sortedIdsSchema = (minimum = 0, maximum = 200) => z.array(portableIdentifierSchema)
  .min(minimum)
  .max(maximum)
  .superRefine((ids, ctx) => {
    for (let index = 1; index < ids.length; index += 1) {
      if (ids[index - 1]! >= ids[index]!) {
        ctx.addIssue({
          code: 'custom',
          path: [index],
          message: 'set-like ids must be unique and strictly sorted by UTF-16 code units',
        })
      }
    }
  })

const valueEvidenceIdSchema = portableIdentifierSchema

const valueAssertionSchema = z.object({
  state: z.enum(['OBSERVED', 'INFERRED', 'NOT_APPLICABLE']),
  basis: opportunityValueBasisSchema.optional(),
  lowerBound: z.number().finite().nonnegative().optional(),
  upperBound: z.number().finite().nonnegative().optional(),
  evidenceRefs: sortedIdsSchema(0),
  reason: exactTextSchema(1_000),
  derivation: z.object({
    ruleId: portableIdentifierSchema,
    inputEvidenceRefs: sortedIdsSchema(1),
  }).strict().optional(),
}).strict()

const valueEvidenceSchema = z.object({
  id: valueEvidenceIdSchema,
  tenantId: z.string().uuid(),
  structured: z.literal(true),
  confidence: z.number().finite().min(0).max(1),
  observedAt: zhiyinCanonicalUtcMillisecondsSchema,
  expiresAt: zhiyinCanonicalUtcMillisecondsSchema.optional(),
}).strict()

const opportunityValueInputSchema = z.object({
  evidence: z.array(valueEvidenceSchema).max(1_000),
  assertions: z.object({
    ANNUAL_CATEGORY_DEMAND: z.array(valueAssertionSchema).max(100),
    PROBABLE_ORDER_SIZE: z.array(valueAssertionSchema).max(100),
    REPEAT_PURCHASE_FREQUENCY: z.array(valueAssertionSchema).max(100),
    SELLER_ADDRESSABLE_SHARE: z.array(valueAssertionSchema).max(100),
  }).strict(),
}).strict()

const citedStatementSchema = z.object({
  text: exactTextSchema(2_000),
  evidenceIds: sortedIdsSchema(1),
}).strict()

const approvedTextSchema = z.object({
  text: exactTextSchema(2_000),
  evidenceIds: sortedIdsSchema(1),
  approvalEvidenceIds: sortedIdsSchema(1),
}).strict()

const invalidationConditionSchema = z.object({
  condition: exactTextSchema(1_000),
  evidenceIds: sortedIdsSchema(1),
}).strict()

const channelSchema = z.enum(['email', 'linkedin', 'whatsapp', 'unknown'])

export const zhiyinValueHypothesisDataSchema = z.object({
  qualificationArtifact: zhiyinQualificationArtifactIdentitySchema,
  qualificationEvidenceIds: sortedIdsSchema(1),
  opportunityValue: opportunityValueInputSchema,
  hypothesis: citedStatementSchema,
  buyerNeed: citedStatementSchema,
  sellerCapability: citedStatementSchema,
  outcome: citedStatementSchema,
  approvedProof: approvedTextSchema,
  approvedCta: approvedTextSchema,
  language: exactTextSchema(64),
  channel: channelSchema,
  channelContext: exactTextSchema(512),
  invalidationConditions: z.array(invalidationConditionSchema).min(1).max(100),
}).strict()

export type ZhiyinValueHypothesisData = z.infer<typeof zhiyinValueHypothesisDataSchema>

export const zhiyinValueHypothesisInputSchema = agentSkillInputSchema.safeExtend({
  context: zhiyinValueContextSchema,
  data: zhiyinValueHypothesisDataSchema,
  evidenceRefs: zhiyinValueSkillEvidenceRefsSchema,
}).superRefine((input, ctx) => {
  const { context, data } = input
  if (context.agentId !== 'zhiyin') {
    ctx.addIssue({ code: 'custom', path: ['context', 'agentId'], message: 'value hypothesis input must belong to zhiyin' })
  }
  if (data.qualificationArtifact.tenantId !== context.tenantId) {
    ctx.addIssue({ code: 'custom', path: ['data', 'qualificationArtifact', 'tenantId'], message: 'qualification tenant mismatch' })
  }
  if (data.opportunityValue.evidence.some((entry) => entry.tenantId !== context.tenantId)) {
    ctx.addIssue({ code: 'custom', path: ['data', 'opportunityValue', 'evidence'], message: 'opportunity evidence tenant mismatch' })
  }
  for (let index = 1; index < input.evidenceRefs.length; index += 1) {
    if (input.evidenceRefs[index - 1]!.id >= input.evidenceRefs[index]!.id) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index], message: 'input evidence refs must be strictly sorted by UTF-16 code units' })
    }
  }
  const opportunityEvidenceIds = data.opportunityValue.evidence.map(({ id }) => id)
  for (let index = 1; index < opportunityEvidenceIds.length; index += 1) {
    if (opportunityEvidenceIds[index - 1]! >= opportunityEvidenceIds[index]!) {
      ctx.addIssue({ code: 'custom', path: ['data', 'opportunityValue', 'evidence', index], message: 'opportunity evidence must be strictly sorted by UTF-16 code units' })
    }
  }
  const referencedIds = new Set<string>([
    ...data.qualificationEvidenceIds,
    ...opportunityEvidenceIds,
    ...data.opportunityValue.assertions.ANNUAL_CATEGORY_DEMAND.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...data.opportunityValue.assertions.PROBABLE_ORDER_SIZE.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...data.opportunityValue.assertions.REPEAT_PURCHASE_FREQUENCY.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...data.opportunityValue.assertions.SELLER_ADDRESSABLE_SHARE.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...data.hypothesis.evidenceIds,
    ...data.buyerNeed.evidenceIds,
    ...data.sellerCapability.evidenceIds,
    ...data.outcome.evidenceIds,
    ...data.approvedProof.evidenceIds,
    ...data.approvedProof.approvalEvidenceIds,
    ...data.approvedCta.evidenceIds,
    ...data.approvedCta.approvalEvidenceIds,
    ...data.invalidationConditions.flatMap(({ evidenceIds }) => evidenceIds),
  ])
  const declaredIds = new Set(input.evidenceRefs.map(({ id }) => id))
  if (declaredIds.size !== input.evidenceRefs.length) {
    ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'value hypothesis evidence ids must be unique' })
  }
  if (declaredIds.size !== referencedIds.size || [...declaredIds].some((id) => !referencedIds.has(id))) {
    ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'value hypothesis evidence must exactly close all cited evidence' })
  }
  const evidenceById = new Map(input.evidenceRefs.map((entry) => [entry.id, entry]))
  for (const [index, ref] of input.evidenceRefs.entries()) {
    if (ref.tenantId !== context.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'tenantId'], message: 'cross-tenant evidence' })
    }
  }
  const usedValueEvidenceIds = new Set<string>([
    ...data.opportunityValue.assertions.ANNUAL_CATEGORY_DEMAND.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...data.opportunityValue.assertions.PROBABLE_ORDER_SIZE.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...data.opportunityValue.assertions.REPEAT_PURCHASE_FREQUENCY.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...data.opportunityValue.assertions.SELLER_ADDRESSABLE_SHARE.flatMap((entry) => [
      ...entry.evidenceRefs,
      ...(entry.derivation?.inputEvidenceRefs ?? []),
    ]),
    ...data.hypothesis.evidenceIds,
    ...data.buyerNeed.evidenceIds,
    ...data.sellerCapability.evidenceIds,
    ...data.outcome.evidenceIds,
    ...data.approvedProof.evidenceIds,
    ...data.approvedProof.approvalEvidenceIds,
    ...data.approvedCta.evidenceIds,
    ...data.approvedCta.approvalEvidenceIds,
    ...data.invalidationConditions.flatMap(({ evidenceIds }) => evidenceIds),
  ])
  if (opportunityEvidenceIds.length !== usedValueEvidenceIds.size
    || opportunityEvidenceIds.some((id) => !usedValueEvidenceIds.has(id))) {
    ctx.addIssue({ code: 'custom', path: ['data', 'opportunityValue', 'evidence'], message: 'opportunity evidence must exactly close cited value evidence' })
  }
  for (const entry of data.opportunityValue.evidence) {
    const ref = evidenceById.get(entry.id)
    const expectedObservedAt = ref?.observedAt ?? ref?.capturedAt
    if (!ref || ref.confidence !== entry.confidence
      || entry.observedAt !== expectedObservedAt
      || entry.expiresAt !== ref.expiresAt) {
      ctx.addIssue({ code: 'custom', path: ['data', 'opportunityValue', 'evidence'], message: `opportunity evidence ${entry.id} does not byte-bind its full AgentEvidenceRef` })
    }
  }
  for (const id of [...data.approvedProof.approvalEvidenceIds, ...data.approvedCta.approvalEvidenceIds]) {
    const ref = evidenceById.get(id)
    if (ref && (ref.referenceKind !== 'human_review' || ref.sourceType !== 'human')) {
      ctx.addIssue({ code: 'custom', path: ['data'], message: 'approved proof and CTA require human approval evidence' })
    }
  }
})

export type ZhiyinValueHypothesisInput = z.infer<typeof zhiyinValueHypothesisInputSchema>

const qualificationBindingSchema = z.object({
  artifactId: z.string().regex(/^zhiyin-qualification:[a-f0-9]{64}$/),
  artifactType: z.literal(BUYER_QUALIFICATION_ARTIFACT_TYPE),
  schemaVersion: z.literal(BUYER_QUALIFICATION_SCHEMA_VERSION),
  version: z.literal(ZHIYIN_QUALIFICATION_MODEL_VERSION),
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
  decision: qualificationV2DecisionSchema,
  inputFingerprint: agentSha256Schema,
}).strict()

const productProfileBindingSchema = z.object({
  productId: portableIdentifierSchema,
  profileVersion: agentOpaqueVersionSchema,
  profileFingerprint: agentSha256Schema,
}).strict()

const hypothesisContentSchema = z.object({
  qualification: qualificationBindingSchema,
  qualificationEvidenceIds: sortedIdsSchema(1),
  productProfile: productProfileBindingSchema,
  evaluatedAt: zhiyinCanonicalUtcMillisecondsSchema,
  opportunityValue: zhiyinOpportunityValueResultSchema,
  hypothesis: citedStatementSchema,
  buyerNeed: citedStatementSchema,
  sellerCapability: citedStatementSchema,
  outcome: citedStatementSchema,
  approvedProof: approvedTextSchema,
  approvedCta: approvedTextSchema,
  language: exactTextSchema(64),
  channel: channelSchema,
  channelContext: exactTextSchema(512),
  invalidationConditions: z.array(invalidationConditionSchema).min(1).max(100),
  evidenceIds: sortedIdsSchema(1),
}).strict()

function artifactIdentityRefine(
  artifact: { artifactId: string; fingerprint: string; contentFingerprint: string },
  prefix: string,
  ctx: z.RefinementCtx,
): void {
  const content = { ...artifact } as Record<string, unknown>
  for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) {
    delete content[field]
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  if (artifact.fingerprint !== fingerprint || artifact.contentFingerprint !== fingerprint) {
    ctx.addIssue({ code: 'custom', path: ['fingerprint'], message: 'value artifact fingerprints do not match canonical content' })
  }
  if (artifact.artifactId !== `${prefix}:${fingerprint}`) {
    ctx.addIssue({ code: 'custom', path: ['artifactId'], message: 'value artifact id does not bind canonical content' })
  }
}

function refineValueContentBinding(content: z.infer<typeof hypothesisContentSchema>, ctx: z.RefinementCtx): void {
  if (content.qualification.tenantId !== content.opportunityValue.tenantId
    || content.qualification.entityId !== content.opportunityValue.buyerCompanyId) {
    ctx.addIssue({ code: 'custom', path: ['opportunityValue'], message: 'value ranges must bind qualification tenant and company' })
  }
  if (content.productProfile.productId !== content.opportunityValue.productProfile.productId
    || content.productProfile.profileVersion !== content.opportunityValue.productProfile.profileVersion
    || content.productProfile.profileFingerprint !== content.opportunityValue.productProfile.profileFingerprint
    || content.evaluatedAt !== content.opportunityValue.evaluatedAt) {
    ctx.addIssue({ code: 'custom', path: ['opportunityValue'], message: 'value ranges must bind profile and as-of' })
  }
  const citedIds = new Set<string>([
    ...content.qualificationEvidenceIds,
    ...content.opportunityValue.evidenceGaps.flatMap(() => []),
    ...content.opportunityValue.ranges.annualCategoryDemand.evidenceRefs,
    ...content.opportunityValue.ranges.probableOrderSize.evidenceRefs,
    ...content.opportunityValue.ranges.repeatPurchaseFrequency.evidenceRefs,
    ...content.opportunityValue.ranges.sellerAddressableShare.evidenceRefs,
    ...content.hypothesis.evidenceIds,
    ...content.buyerNeed.evidenceIds,
    ...content.sellerCapability.evidenceIds,
    ...content.outcome.evidenceIds,
    ...content.approvedProof.evidenceIds,
    ...content.approvedProof.approvalEvidenceIds,
    ...content.approvedCta.evidenceIds,
    ...content.approvedCta.approvalEvidenceIds,
    ...content.invalidationConditions.flatMap(({ evidenceIds }) => evidenceIds),
  ])
  if (citedIds.size !== content.evidenceIds.length || content.evidenceIds.some((id, index) => !citedIds.has(id) || (index > 0 && content.evidenceIds[index - 1]! >= id))) {
    ctx.addIssue({ code: 'custom', path: ['evidenceIds'], message: 'value artifact evidence must exactly close cited evidence' })
  }
}

export const zhiyinValueHypothesisArtifactSchema = z.object({
  artifactId: z.string().regex(/^zhiyin-value-hypothesis:[a-f0-9]{64}$/),
  artifactType: z.literal(VALUE_HYPOTHESIS_ARTIFACT_TYPE),
  schemaVersion: z.literal(VALUE_HYPOTHESIS_SCHEMA_VERSION),
  version: z.literal(ZHIYIN_VALUE_HYPOTHESIS_MODULE_VERSION),
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
  ...hypothesisContentSchema.shape,
}).strict().superRefine((artifact, ctx) => {
  artifactIdentityRefine(artifact, 'zhiyin-value-hypothesis', ctx)
  if (artifact.tenantId !== artifact.qualification.tenantId || artifact.entityId !== artifact.qualification.entityId) {
    ctx.addIssue({ code: 'custom', path: ['qualification'], message: 'value artifact identity must bind qualification identity' })
  }
  if (artifact.qualification.decision === 'REJECTED' || artifact.qualification.decision === 'NEEDS_ENRICHMENT') {
    ctx.addIssue({ code: 'custom', path: ['qualification', 'decision'], message: 'only qualified or nurture decisions may form a completed value hypothesis' })
  }
  refineValueContentBinding(artifact, ctx)
})

export type ZhiyinValueHypothesisArtifact = z.infer<typeof zhiyinValueHypothesisArtifactSchema>

const reviewContentSchema = z.object({
  qualification: qualificationBindingSchema,
  qualificationEvidenceIds: sortedIdsSchema(1),
  productProfile: productProfileBindingSchema,
  evaluatedAt: zhiyinCanonicalUtcMillisecondsSchema,
  reviewReasons: z.array(exactTextSchema(1_000)).min(1).max(100),
  evidenceIds: sortedIdsSchema(1),
}).strict()

export const zhiyinValueHypothesisReviewArtifactSchema = z.object({
  artifactId: z.string().regex(/^zhiyin-value-hypothesis-review:[a-f0-9]{64}$/),
  artifactType: z.literal(VALUE_HYPOTHESIS_REVIEW_ARTIFACT_TYPE),
  schemaVersion: z.literal(VALUE_HYPOTHESIS_REVIEW_SCHEMA_VERSION),
  version: z.literal(ZHIYIN_VALUE_HYPOTHESIS_MODULE_VERSION),
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
  ...reviewContentSchema.shape,
}).strict().superRefine((artifact, ctx) => {
  artifactIdentityRefine(artifact, 'zhiyin-value-hypothesis-review', ctx)
  if (artifact.tenantId !== artifact.qualification.tenantId || artifact.entityId !== artifact.qualification.entityId) {
    ctx.addIssue({ code: 'custom', path: ['qualification'], message: 'review artifact identity must bind qualification identity' })
  }
  if (artifact.qualification.decision === 'REJECTED') {
    ctx.addIssue({ code: 'custom', path: ['qualification', 'decision'], message: 'rejected qualification cannot emit a review artifact' })
  }
  if (artifact.evidenceIds.some((id, index) => index > 0 && artifact.evidenceIds[index - 1]! >= id)) {
    ctx.addIssue({ code: 'custom', path: ['evidenceIds'], message: 'review evidence must be sorted by UTF-16 code units' })
  }
})

export type ZhiyinValueHypothesisReviewArtifact = z.infer<typeof zhiyinValueHypothesisReviewArtifactSchema>

const completedDataSchema = z.object({
  artifact: zhiyinValueHypothesisArtifactSchema,
  summary: exactTextSchema(1_000),
}).strict()

const reviewDataSchema = z.object({
  reviewArtifact: zhiyinValueHypothesisReviewArtifactSchema,
  summary: exactTextSchema(1_000),
}).strict()

const terminalDataSchema = z.object({
  reasonCode: portableIdentifierSchema,
  summary: exactTextSchema(1_000),
}).strict()

export const zhiyinValueHypothesisResultSchema = agentSkillResultSchema.safeExtend({
  skillId: z.literal(ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID),
  data: z.union([completedDataSchema, reviewDataSchema, terminalDataSchema]),
  evidenceRefs: zhiyinValueSkillEvidenceRefsSchema,
}).superRefine((result, ctx) => {
  if (result.nextHandoffs.length > 0) {
    ctx.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'value hypothesis never emits a handoff' })
  }
  if (result.status !== 'failed' && result.error) {
    ctx.addIssue({ code: 'custom', path: ['error'], message: 'only failed value hypothesis results may carry an error' })
  }
  const data = result.data as { artifact?: ZhiyinValueHypothesisArtifact; reviewArtifact?: ZhiyinValueHypothesisReviewArtifact }
  if (result.status === 'completed') {
    if (!data.artifact) {
      ctx.addIssue({ code: 'custom', path: ['data'], message: 'completed value hypothesis requires one value_hypothesis artifact' })
      return
    }
    if (result.evidenceRefs.some((ref, index) => index > 0 && result.evidenceRefs[index - 1]!.id >= ref.id)
      || result.evidenceRefs.length !== data.artifact.evidenceIds.length
      || result.evidenceRefs.some((ref, index) => ref.id !== data.artifact!.evidenceIds[index])) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'completed value evidence must exactly close the artifact' })
    }
    return
  }
  if (result.status === 'needs_review') {
    if (!data.reviewArtifact) {
      ctx.addIssue({ code: 'custom', path: ['data'], message: 'needs_review value hypothesis requires one independent review artifact' })
      return
    }
    if (result.evidenceRefs.some((ref, index) => index > 0 && result.evidenceRefs[index - 1]!.id >= ref.id)
      || result.evidenceRefs.length !== data.reviewArtifact.evidenceIds.length
      || result.evidenceRefs.some((ref, index) => ref.id !== data.reviewArtifact!.evidenceIds[index])) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'review evidence must exactly close the review artifact' })
    }
    return
  }
  if ('artifact' in data || 'reviewArtifact' in data) {
    ctx.addIssue({ code: 'custom', path: ['data'], message: 'stopped and failed value hypothesis results cannot carry secondary artifacts' })
  }
  if (result.evidenceRefs.length !== 0) {
    ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'stopped and failed value hypothesis results cannot project evidence' })
  }
})

export type ZhiyinValueHypothesisResult = z.infer<typeof zhiyinValueHypothesisResultSchema>

const manifestQualificationRefSchema = z.object({
  artifact_id: portableIdentifierSchema,
  artifact_type: z.string().min(1),
  schema_version: z.string().min(1),
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  content_fingerprint: agentSha256Schema,
  tenant_id: z.string().uuid(),
  entity_id: portableIdentifierSchema,
}).strict()

function fromManifestQualificationRef(ref: z.infer<typeof manifestQualificationRefSchema>): ZhiyinQualificationArtifactIdentity {
  return {
    artifactId: ref.artifact_id,
    artifactType: ref.artifact_type as typeof BUYER_QUALIFICATION_ARTIFACT_TYPE,
    schemaVersion: ref.schema_version as typeof BUYER_QUALIFICATION_SCHEMA_VERSION,
    version: ref.version as typeof ZHIYIN_QUALIFICATION_MODEL_VERSION,
    fingerprint: ref.fingerprint,
    contentFingerprint: ref.content_fingerprint,
    tenantId: ref.tenant_id,
    entityId: ref.entity_id,
  }
}

function toSnakeCaseKey(key: string): string {
  if (/^[A-Z0-9_]+$/.test(key)) return key
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}

function fromSnakeCaseKey(key: string): string {
  if (/^[A-Z0-9_]+$/.test(key)) return key
  return key.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase())
}

function mapManifestKeys(value: unknown, mapKey: (key: string) => string): unknown {
  if (Array.isArray(value)) return value.map((entry) => mapManifestKeys(entry, mapKey))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
      mapKey(key),
      mapManifestKeys(entry, mapKey),
    ]),
  )
}

export function toZhiyinValueHypothesisInputManifest(input: ZhiyinValueHypothesisInput) {
  const parsed = zhiyinValueHypothesisInputSchema.parse(input)
  const manifest = toAgentSkillInputManifest(parsed)
  return {
    ...manifest,
    data: mapManifestKeys(parsed.data, toSnakeCaseKey),
  }
}

export function fromZhiyinValueHypothesisInputManifest(manifest: unknown): ZhiyinValueHypothesisInput {
  const source = manifest as Record<string, unknown>
  const rawData = z.record(z.string(), z.unknown()).parse(source.data)
  const qualificationArtifact = manifestQualificationRefSchema.parse(rawData.qualification_artifact)
  return zhiyinValueHypothesisInputSchema.parse(fromAgentSkillInputManifest({
    ...source,
    data: {
      ...mapManifestKeys(rawData, fromSnakeCaseKey) as Record<string, unknown>,
      qualificationArtifact: fromManifestQualificationRef(qualificationArtifact),
    },
  }))
}

export function toZhiyinValueHypothesisResultManifest(result: ZhiyinValueHypothesisResult) {
  const manifest = toAgentSkillResultManifest(zhiyinValueHypothesisResultSchema.parse(result))
  return {
    ...manifest,
    data: mapManifestKeys(manifest.data, toSnakeCaseKey),
  }
}

export function fromZhiyinValueHypothesisResultManifest(manifest: unknown): ZhiyinValueHypothesisResult {
  const source = manifest as Record<string, unknown>
  return zhiyinValueHypothesisResultSchema.parse(fromAgentSkillResultManifest({
    ...source,
    data: mapManifestKeys(source.data, fromSnakeCaseKey),
  }))
}

export type ZhiyinValueHypothesisOpportunityValue = OpportunityValueResult
export type ZhiyinValueHypothesisEvidence = z.infer<typeof valueEvidenceSchema>
export type ZhiyinValueHypothesisAssertion = z.infer<typeof valueAssertionSchema>
export type ZhiyinValueHypothesisAgentEvidence = z.infer<typeof agentEvidenceRefSchema>
export type ZhiyinValueHypothesisEvidenceRef = AgentEvidenceRef
