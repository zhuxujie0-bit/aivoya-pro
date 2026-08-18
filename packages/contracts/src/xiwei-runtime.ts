import { z } from 'zod'

import {
  agentEvidenceRefSchema,
  agentRunContextSchema,
  agentSkillInputSchema,
  agentSkillResultSchema,
  type AgentEvidenceRef,
} from './agent-runtime.js'

export const XIWEI_AGENT_ID = 'xiwei' as const

export const XIWEI_SKILL_IDS = Object.freeze([
  'xiwei/extract-product-evidence',
  'xiwei/build-product-profile',
  'xiwei/refresh-product-profile',
] as const)

export type XiweiSkillId = (typeof XIWEI_SKILL_IDS)[number]

export const XIWEI_PRODUCT_CRITERIA = Object.freeze([
  'identity.canonicalName',
  'identity.aliases',
  'identity.productFamilies',
  'identity.hsCodes',
  'identity.applications',
  'identity.industries',
  'capabilities.certifications',
  'capabilities.materials',
  'capabilities.specifications',
  'capabilities.oem',
  'capabilities.odm',
  'capabilities.privateLabel',
  'capabilities.customization',
  'commercial.minimumOrderQuantity',
  'commercial.viableOrderSize',
  'commercial.annualCapacity',
  'commercial.leadTimeDays',
  'markets.targetCountries',
  'markets.excludedCountries',
  'markets.targetRegions',
  'buyerTargeting.preferredArchetypes',
  'buyerTargeting.acceptableArchetypes',
  'buyerTargeting.excludedArchetypes',
  'disqualifiers.mandatoryCertifications',
  'disqualifiers.unsupportedMarkets',
  'disqualifiers.incompatibleBuyerTypes',
  'disqualifiers.other',
] as const)

export type XiweiProductCriterion = (typeof XIWEI_PRODUCT_CRITERIA)[number]

export const xiweiProductCriterionSchema = z.enum(XIWEI_PRODUCT_CRITERIA)

// Reuse the Foundation RFC 3339 timestamp validator instead of re-implementing it.
const agentDateTimeSchema = agentRunContextSchema.shape.asOf

const opaqueVersionSchema = z.string().trim().min(1).max(128)
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, 'must be a lowercase SHA-256 hex digest')
const summarySchema = z.string().trim().min(1).max(2_000)
const reasonSchema = z.string().trim().min(1).max(10_000)
const evidenceIdSchema = z.string().trim().min(1).max(256)

// --- Criterion value shapes (V2.2 criterion-typed) ---

const stringValueSchema = z.string().trim().min(1).max(1_024)
const stringListValueSchema = z.array(z.string().trim().min(1).max(512)).max(200)

export const xiweiProductSpecificationSchema = z.object({
  key: z.string().trim().min(1).max(256),
  value: z.string().trim().min(1).max(1_024),
  unit: z.string().trim().min(1).max(64).optional(),
}).strict()

export const xiweiOrderRangeSchema = z.object({
  minimum: z.number().finite().min(0).optional(),
  maximum: z.number().finite().min(0).optional(),
}).strict().refine(
  (value) => value.minimum !== undefined || value.maximum !== undefined,
  { message: 'a range value needs at least one bound' },
).refine(
  (value) => value.minimum === undefined || value.maximum === undefined || value.minimum <= value.maximum,
  { message: 'minimum must not exceed maximum' },
)

const numberValueSchema = z.number().finite().min(0)
const booleanValueSchema = z.boolean()

const CRITERION_VALUE_SCHEMAS: Record<XiweiProductCriterion, z.ZodTypeAny> = {
  'identity.canonicalName': stringValueSchema,
  'identity.aliases': stringListValueSchema,
  'identity.productFamilies': stringListValueSchema,
  'identity.hsCodes': stringListValueSchema,
  'identity.applications': stringListValueSchema,
  'identity.industries': stringListValueSchema,
  'capabilities.certifications': stringListValueSchema,
  'capabilities.materials': stringListValueSchema,
  'capabilities.specifications': z.array(xiweiProductSpecificationSchema).max(500),
  'capabilities.oem': booleanValueSchema,
  'capabilities.odm': booleanValueSchema,
  'capabilities.privateLabel': booleanValueSchema,
  'capabilities.customization': booleanValueSchema,
  'commercial.minimumOrderQuantity': numberValueSchema,
  'commercial.viableOrderSize': xiweiOrderRangeSchema,
  'commercial.annualCapacity': numberValueSchema,
  'commercial.leadTimeDays': xiweiOrderRangeSchema,
  'markets.targetCountries': stringListValueSchema,
  'markets.excludedCountries': stringListValueSchema,
  'markets.targetRegions': stringListValueSchema,
  'buyerTargeting.preferredArchetypes': stringListValueSchema,
  'buyerTargeting.acceptableArchetypes': stringListValueSchema,
  'buyerTargeting.excludedArchetypes': stringListValueSchema,
  'disqualifiers.mandatoryCertifications': stringListValueSchema,
  'disqualifiers.unsupportedMarkets': stringListValueSchema,
  'disqualifiers.incompatibleBuyerTypes': stringListValueSchema,
  'disqualifiers.other': stringListValueSchema,
}

// --- LLM observations (non-authoritative) ---

export const xiweiAssertionKindSchema = z.enum(['VALUE', 'NOT_APPLICABLE'])

export const xiweiProductObservationSchema = z.object({
  criterion: xiweiProductCriterionSchema,
  assertionKind: xiweiAssertionKindSchema,
  value: z.unknown().optional(),
  reason: reasonSchema,
  confidence: z.number().finite().min(0).max(1),
  segmentIds: z.array(z.string().trim().min(1).max(256)).min(1).max(100),
  observedAt: agentDateTimeSchema.optional(),
  expiresAt: agentDateTimeSchema.optional(),
}).strict().superRefine((observation, ctx) => {
  if (new Set(observation.segmentIds).size !== observation.segmentIds.length) {
    ctx.addIssue({ code: 'custom', path: ['segmentIds'], message: 'duplicate segment ids' })
  }
  if (observation.assertionKind === 'VALUE') {
    if (observation.value === undefined) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'VALUE observations require a value' })
    } else {
      const valueSchema = CRITERION_VALUE_SCHEMAS[observation.criterion]
      const parsed = valueSchema.safeParse(observation.value)
      if (!parsed.success) {
        ctx.addIssue({ code: 'custom', path: ['value'], message: 'value does not match the criterion type' })
      }
    }
  } else if (observation.value !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: 'NOT_APPLICABLE observations must not carry a value' })
  }
  if (observation.observedAt && observation.expiresAt
    && Date.parse(observation.expiresAt) <= Date.parse(observation.observedAt)) {
    ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'expiresAt must be after observedAt' })
  }
})

export type XiweiProductObservation = z.infer<typeof xiweiProductObservationSchema>

// --- V2.2 facts ---

export const xiweiFactStateSchema = z.enum([
  'OBSERVED',
  'INFERRED',
  'UNKNOWN',
  'CONTRADICTED',
  'STALE',
  'NOT_APPLICABLE',
])

const deterministicDerivationSchema = z.object({
  ruleId: z.string().trim().min(1).max(256),
  inputEvidenceRefs: z.array(evidenceIdSchema).min(1).max(100),
}).strict()

const contradictionSchema = z.object({
  evidenceRefs: z.array(evidenceIdSchema).min(1).max(100),
  reason: reasonSchema,
}).strict()

function factSchemaFor(criterion: XiweiProductCriterion) {
  const valueSchema = CRITERION_VALUE_SCHEMAS[criterion]
  return z.object({
    state: xiweiFactStateSchema,
    value: valueSchema.optional(),
    evidenceRefs: z.array(evidenceIdSchema).max(100),
    reason: reasonSchema,
    confidence: z.number().finite().min(0).max(1).optional(),
    derivation: deterministicDerivationSchema.optional(),
    contradiction: contradictionSchema.optional(),
    suggestedEvidenceType: z.string().trim().min(1).max(256).optional(),
    observedAt: agentDateTimeSchema.optional(),
    expiresAt: agentDateTimeSchema.optional(),
  }).strict().superRefine((fact, ctx) => {
    const carriesValue = fact.value !== undefined
    if ((fact.state === 'OBSERVED' || fact.state === 'INFERRED') && !carriesValue) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: `${fact.state} facts require a value` })
    }
    if (fact.state !== 'OBSERVED' && fact.state !== 'INFERRED' && carriesValue) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: `${fact.state} facts must not carry a value` })
    }
    if (fact.state === 'OBSERVED' && fact.evidenceRefs.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'OBSERVED facts require cited evidence' })
    }
    if (fact.state === 'NOT_APPLICABLE') {
      // Xiwei-produced NOT_APPLICABLE must be explicitly cited; absence never suffices.
      if (fact.evidenceRefs.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'NOT_APPLICABLE facts require cited evidence' })
      }
      if (fact.derivation || fact.contradiction) {
        ctx.addIssue({ code: 'custom', path: [], message: 'NOT_APPLICABLE facts forbid derivation and contradiction' })
      }
    }
    if (fact.state === 'INFERRED' && !fact.derivation) {
      ctx.addIssue({ code: 'custom', path: ['derivation'], message: 'INFERRED facts require a deterministic derivation' })
    }
    if (fact.state !== 'INFERRED' && fact.derivation) {
      ctx.addIssue({ code: 'custom', path: ['derivation'], message: 'only INFERRED facts carry a derivation' })
    }
    if (fact.state === 'CONTRADICTED' && !fact.contradiction) {
      ctx.addIssue({ code: 'custom', path: ['contradiction'], message: 'CONTRADICTED facts require contradiction evidence' })
    }
    if (fact.suggestedEvidenceType && fact.state !== 'UNKNOWN') {
      ctx.addIssue({ code: 'custom', path: ['suggestedEvidenceType'], message: 'only UNKNOWN facts suggest evidence types' })
    }
    if (fact.observedAt && fact.expiresAt && Date.parse(fact.expiresAt) <= Date.parse(fact.observedAt)) {
      ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'expiresAt must be after observedAt' })
    }
  })
}

export const xiweiProductFactsSchema = z.object(
  Object.fromEntries(
    XIWEI_PRODUCT_CRITERIA.map((criterion) => [criterion, factSchemaFor(criterion)]),
  ) as Record<XiweiProductCriterion, ReturnType<typeof factSchemaFor>>,
).strict()

export type XiweiProductFacts = z.infer<typeof xiweiProductFactsSchema>

// --- Artifact references ---

export const XIWEI_ARTIFACT_TYPES = Object.freeze([
  'product_evidence_bundle',
  'product_qualification_profile_ref',
  'product_profile_proposal',
  'product_profile_diff',
  'approved_recalibration',
] as const)

export const xiweiArtifactRefSchema = z.object({
  artifactId: z.string().trim().min(1).max(256),
  artifactType: z.enum(XIWEI_ARTIFACT_TYPES),
  schemaVersion: z.string().trim().min(1).max(128),
  version: opaqueVersionSchema,
  fingerprint: sha256Schema,
}).strict()

export type XiweiArtifactRef = z.infer<typeof xiweiArtifactRefSchema>

/**
 * Exact PostgreSQL provenance required when Xiwei consumes a persisted
 * upstream artifact. The portable artifact identity remains provider-neutral;
 * this input-only extension prevents the database adapter from guessing a
 * producer from a logical artifact tuple.
 */
export const xiweiArtifactProducerSchema = z.object({
  artifactRowId: z.string().uuid(),
  agentRunId: z.string().uuid(),
  agentSkillRunId: z.string().uuid(),
  contentFingerprint: sha256Schema,
}).strict()

export type XiweiArtifactProducer = z.infer<typeof xiweiArtifactProducerSchema>

export const xiweiPersistedEvidenceBundleArtifactRefSchema = xiweiArtifactRefSchema.extend({
  producer: xiweiArtifactProducerSchema,
}).strict()

export type XiweiPersistedEvidenceBundleArtifactRef = z.infer<
  typeof xiweiPersistedEvidenceBundleArtifactRefSchema
>

function exactArtifactRef<A extends string, S extends string>(artifactType: A, schemaVersion: S) {
  return xiweiArtifactRefSchema.extend({
    artifactType: z.literal(artifactType),
    schemaVersion: z.literal(schemaVersion),
  })
}

export const XIWEI_EVIDENCE_BUNDLE_SCHEMA_VERSION = 'xiwei-product-evidence-bundle/1'
export const XIWEI_PROFILE_REF_SCHEMA_VERSION = 'product-qualification-profile-v2-2/1'
export const XIWEI_PROFILE_PROPOSAL_SCHEMA_VERSION = 'xiwei-product-profile-proposal/1'
export const XIWEI_PROFILE_DIFF_SCHEMA_VERSION = 'xiwei-product-profile-diff/1'
export const XIWEI_APPROVED_RECALIBRATION_SCHEMA_VERSION = 'xiwei-approved-recalibration/1'

export const xiweiEvidenceBundleArtifactRefSchema = exactArtifactRef(
  'product_evidence_bundle',
  XIWEI_EVIDENCE_BUNDLE_SCHEMA_VERSION,
)
export const xiweiProfileRefArtifactRefSchema = exactArtifactRef(
  'product_qualification_profile_ref',
  XIWEI_PROFILE_REF_SCHEMA_VERSION,
).extend({ profileVersionId: z.string().uuid() }).strict()
export const xiweiProfileProposalArtifactRefSchema = exactArtifactRef(
  'product_profile_proposal',
  XIWEI_PROFILE_PROPOSAL_SCHEMA_VERSION,
)
export const xiweiProfileDiffArtifactRefSchema = exactArtifactRef(
  'product_profile_diff',
  XIWEI_PROFILE_DIFF_SCHEMA_VERSION,
)
export const xiweiApprovedRecalibrationArtifactRefSchema = exactArtifactRef(
  'approved_recalibration',
  XIWEI_APPROVED_RECALIBRATION_SCHEMA_VERSION,
)

/**
 * Input-only PostgreSQL binding for a persisted approved recalibration,
 * mirroring the persisted evidence bundle reference: the producer pins the
 * exact artifact row while the portable artifact identity stays
 * provider-neutral for proposals and replay.
 */
export const xiweiPersistedApprovedRecalibrationArtifactRefSchema =
  xiweiApprovedRecalibrationArtifactRefSchema.extend({
    producer: xiweiArtifactProducerSchema,
  }).strict()

export type XiweiPersistedApprovedRecalibrationArtifactRef = z.infer<
  typeof xiweiPersistedApprovedRecalibrationArtifactRefSchema
>

export const xiweiProfileVersionRefSchema = z.object({
  profileVersionId: z.string().uuid(),
  profileVersion: opaqueVersionSchema,
  profileFingerprint: sha256Schema,
  semanticFingerprint: sha256Schema,
}).strict()

export type XiweiProfileVersionRef = z.infer<typeof xiweiProfileVersionRefSchema>

export const xiweiSourceLineageSchema = z.object({
  productFileId: z.string().uuid(),
  parseJobId: z.string().uuid(),
  sourceFileSha256: sha256Schema,
  knowledgeVersionIds: z.array(z.string().uuid()).max(1_000),
}).strict().superRefine((lineage, ctx) => {
  if (new Set(lineage.knowledgeVersionIds).size !== lineage.knowledgeVersionIds.length) {
    ctx.addIssue({ code: 'custom', path: ['knowledgeVersionIds'], message: 'duplicate knowledge version id' })
  }
})

export type XiweiSourceLineage = z.infer<typeof xiweiSourceLineageSchema>

// --- Product evidence bundle artifact payload ---

export const XIWEI_EXTRACTION_SCHEMA_VERSION = 'xiwei-product-observations/1'

export const xiweiProductEvidenceBundleSchema = z.object({
  bundleVersion: opaqueVersionSchema,
  fingerprint: sha256Schema,
  tenantId: z.string().uuid(),
  productId: z.string().uuid(),
  productFileId: z.string().uuid(),
  parseJobId: z.string().uuid(),
  extractionSchemaVersion: z.literal(XIWEI_EXTRACTION_SCHEMA_VERSION),
  sourceFileSha256: sha256Schema,
  capturedAt: agentDateTimeSchema,
  evaluatedAt: agentDateTimeSchema,
  knowledgeVersionIds: z.array(z.string().uuid()).max(1_000),
  facts: xiweiProductFactsSchema,
  evidenceRefs: z.array(agentEvidenceRefSchema).max(1_000),
  unstructuredEvidenceRefs: z.array(evidenceIdSchema).max(200),
  warnings: z.array(z.string().trim().min(1).max(1_000)).max(200),
}).strict().superRefine((bundle, ctx) => {
  const evidenceIds = new Set<string>()
  bundle.evidenceRefs.forEach((ref, index) => {
    if (evidenceIds.has(ref.id)) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'id'], message: 'duplicate evidence id' })
    }
    evidenceIds.add(ref.id)
    if (ref.tenantId !== bundle.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'tenantId'], message: 'cross-tenant evidence' })
    }
  })
  const requireClosure = (id: string, path: (string | number)[]) => {
    if (!evidenceIds.has(id)) {
      ctx.addIssue({ code: 'custom', path, message: `evidence reference "${id}" is not closed over the bundle` })
    }
  }
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    const fact = bundle.facts[criterion]
    fact.evidenceRefs.forEach((id, index) => requireClosure(id, ['facts', criterion, 'evidenceRefs', index]))
    fact.derivation?.inputEvidenceRefs.forEach((id, index) =>
      requireClosure(id, ['facts', criterion, 'derivation', 'inputEvidenceRefs', index]))
    fact.contradiction?.evidenceRefs.forEach((id, index) =>
      requireClosure(id, ['facts', criterion, 'contradiction', 'evidenceRefs', index]))
  }
  bundle.unstructuredEvidenceRefs.forEach((id, index) =>
    requireClosure(id, ['unstructuredEvidenceRefs', index]))
})

export type XiweiProductEvidenceBundle = z.infer<typeof xiweiProductEvidenceBundleSchema>

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}

/**
 * Parses the bundle and returns a deterministic canonical form: every
 * ordering-sensitive collection (fact keys, evidence references, id lists,
 * warnings) is normalized, so reordered-but-identical bundles produce the
 * same fingerprint input. The bundle fingerprint itself is excluded because
 * it is computed over this canonical form.
 */
export function canonicalizeXiweiProductEvidenceBundle(bundle: unknown) {
  const parsed = xiweiProductEvidenceBundleSchema.parse(bundle)
  const facts = Object.fromEntries(XIWEI_PRODUCT_CRITERIA.map((criterion) => {
    const fact = parsed.facts[criterion]
    return [criterion, {
      state: fact.state,
      ...(fact.value === undefined ? {} : { value: fact.value }),
      evidenceRefs: uniqueSorted(fact.evidenceRefs),
      reason: fact.reason,
      ...(fact.confidence === undefined ? {} : { confidence: fact.confidence }),
      ...(fact.derivation
        ? {
          derivation: {
            ruleId: fact.derivation.ruleId,
            inputEvidenceRefs: uniqueSorted(fact.derivation.inputEvidenceRefs),
          },
        }
        : {}),
      ...(fact.contradiction
        ? {
          contradiction: {
            evidenceRefs: uniqueSorted(fact.contradiction.evidenceRefs),
            reason: fact.contradiction.reason,
          },
        }
        : {}),
      ...(fact.suggestedEvidenceType ? { suggestedEvidenceType: fact.suggestedEvidenceType } : {}),
      ...(fact.observedAt ? { observedAt: fact.observedAt } : {}),
      ...(fact.expiresAt ? { expiresAt: fact.expiresAt } : {}),
    }]
  }))
  return {
    bundleVersion: parsed.bundleVersion,
    tenantId: parsed.tenantId,
    productId: parsed.productId,
    productFileId: parsed.productFileId,
    parseJobId: parsed.parseJobId,
    extractionSchemaVersion: parsed.extractionSchemaVersion,
    sourceFileSha256: parsed.sourceFileSha256,
    capturedAt: parsed.capturedAt,
    evaluatedAt: parsed.evaluatedAt,
    knowledgeVersionIds: uniqueSorted(parsed.knowledgeVersionIds),
    facts,
    evidenceRefs: [...parsed.evidenceRefs].sort((left, right) => left.id.localeCompare(right.id)),
    unstructuredEvidenceRefs: uniqueSorted(parsed.unstructuredEvidenceRefs),
    warnings: uniqueSorted(parsed.warnings),
  }
}

export function xiweiEvidenceBundleFingerprintInput(bundle: unknown): string {
  return JSON.stringify(canonicalizeXiweiProductEvidenceBundle(bundle))
}

// --- Profile draft / proposal / diff ---

const CRITERION_BY_GROUP = {
  identity: {
    canonicalName: 'identity.canonicalName',
    aliases: 'identity.aliases',
    productFamilies: 'identity.productFamilies',
    hsCodes: 'identity.hsCodes',
    applications: 'identity.applications',
    industries: 'identity.industries',
  },
  capabilities: {
    certifications: 'capabilities.certifications',
    materials: 'capabilities.materials',
    specifications: 'capabilities.specifications',
    oem: 'capabilities.oem',
    odm: 'capabilities.odm',
    privateLabel: 'capabilities.privateLabel',
    customization: 'capabilities.customization',
  },
  commercial: {
    minimumOrderQuantity: 'commercial.minimumOrderQuantity',
    viableOrderSize: 'commercial.viableOrderSize',
    annualCapacity: 'commercial.annualCapacity',
    leadTimeDays: 'commercial.leadTimeDays',
  },
  markets: {
    targetCountries: 'markets.targetCountries',
    excludedCountries: 'markets.excludedCountries',
    targetRegions: 'markets.targetRegions',
  },
  buyerTargeting: {
    preferredArchetypes: 'buyerTargeting.preferredArchetypes',
    acceptableArchetypes: 'buyerTargeting.acceptableArchetypes',
    excludedArchetypes: 'buyerTargeting.excludedArchetypes',
  },
  disqualifiers: {
    mandatoryCertifications: 'disqualifiers.mandatoryCertifications',
    unsupportedMarkets: 'disqualifiers.unsupportedMarkets',
    incompatibleBuyerTypes: 'disqualifiers.incompatibleBuyerTypes',
    other: 'disqualifiers.other',
  },
} as const

export const xiweiProfileDraftSchema = z.object(
  Object.fromEntries([
    ['tenantId', z.string().uuid()],
    ['productId', z.string().uuid()],
    ['profileVersion', opaqueVersionSchema],
    ...Object.entries(CRITERION_BY_GROUP).map(([group, mapping]) => [
      group,
      z.object(
        Object.fromEntries(
          Object.entries(mapping).map(([field, criterion]) => [field, factSchemaFor(criterion)]),
        ),
      ).strict(),
    ]),
    ['evidenceRefs', z.array(evidenceIdSchema).max(1_000)],
    ['unstructuredEvidenceRefs', z.array(evidenceIdSchema).max(200)],
  ]),
).strict()

export type XiweiProfileDraft = z.infer<typeof xiweiProfileDraftSchema>

export const xiweiEvidenceDescriptorSchema = z.object({
  id: evidenceIdSchema,
  tenantId: z.string().trim().min(1).max(128),
  referenceKind: z.enum(['KNOWLEDGE_EVIDENCE', 'CANONICAL_EXTERNAL', 'LEGACY_SCOPED']),
}).strict()

type ProposalClosureSubject = {
  draft: XiweiProfileDraft
  evidenceDescriptors: Array<z.infer<typeof xiweiEvidenceDescriptorSchema>>
}

function refineProposalClosure(proposal: ProposalClosureSubject, ctx: z.RefinementCtx) {
  const ids = new Set<string>()
  proposal.evidenceDescriptors.forEach((descriptor, index) => {
    if (ids.has(descriptor.id)) {
      ctx.addIssue({ code: 'custom', path: ['evidenceDescriptors', index, 'id'], message: 'duplicate evidence descriptor' })
    }
    ids.add(descriptor.id)
    if (descriptor.tenantId !== proposal.draft.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['evidenceDescriptors', index, 'tenantId'], message: 'cross-tenant evidence' })
    }
  })
  const requireDescriptor = (id: string, path: (string | number)[]) => {
    if (!ids.has(id)) {
      ctx.addIssue({ code: 'custom', path, message: `evidence reference "${id}" is not closed over the proposal` })
    }
  }
  const draftEvidenceRefs = proposal.draft.evidenceRefs as string[]
  const unstructuredEvidenceRefs = proposal.draft.unstructuredEvidenceRefs as string[]
  const draftEvidenceIds = new Set(draftEvidenceRefs)
  draftEvidenceRefs.forEach((id, index) =>
    requireDescriptor(id, ['draft', 'evidenceRefs', index]))
  unstructuredEvidenceRefs.forEach((id, index) =>
    requireDescriptor(id, ['draft', 'unstructuredEvidenceRefs', index]))

  type FactReferences = {
    evidenceRefs: string[]
    derivation?: { inputEvidenceRefs: string[] }
    contradiction?: { evidenceRefs: string[] }
  }
  const draftGroups = proposal.draft as unknown as Record<string, Record<string, FactReferences>>
  for (const [group, mapping] of Object.entries(CRITERION_BY_GROUP)) {
    const facts = draftGroups[group]
    for (const field of Object.keys(mapping)) {
      const fact = facts?.[field]
      if (!fact) continue
      const requireFactClosure = (id: string, path: (string | number)[]) => {
        if (!draftEvidenceIds.has(id)) {
          ctx.addIssue({ code: 'custom', path, message: `fact evidence reference "${id}" is not closed over draft.evidenceRefs` })
        }
        requireDescriptor(id, path)
      }
      fact.evidenceRefs.forEach((id, index) =>
        requireFactClosure(id, ['draft', group, field, 'evidenceRefs', index]))
      fact.derivation?.inputEvidenceRefs.forEach((id, index) =>
        requireFactClosure(id, ['draft', group, field, 'derivation', 'inputEvidenceRefs', index]))
      fact.contradiction?.evidenceRefs.forEach((id, index) =>
        requireFactClosure(id, ['draft', group, field, 'contradiction', 'evidenceRefs', index]))
    }
  }
}

function refineUniqueArtifactIdentities(refs: readonly { artifactId: string }[], path: string, ctx: z.RefinementCtx) {
  const seen = new Set<string>()
  refs.forEach((ref, index) => {
    if (seen.has(ref.artifactId)) {
      ctx.addIssue({ code: 'custom', path: [path, index, 'artifactId'], message: 'duplicate source artifact identity' })
    }
    seen.add(ref.artifactId)
  })
}

const proposalCommonShape = {
  targetProfileVersion: opaqueVersionSchema,
  effectiveAt: agentDateTimeSchema,
  draft: xiweiProfileDraftSchema,
  evidenceDescriptors: z.array(xiweiEvidenceDescriptorSchema).min(1).max(1_000),
  reviewReasons: z.array(z.string().trim().min(1).max(512)).min(1).max(50),
}

export const xiweiBuildProfileProposalSchema = z.object({
  operation: z.literal('build-product-profile'),
  ...proposalCommonShape,
  sourceBundles: z.tuple([xiweiEvidenceBundleArtifactRefSchema]),
}).strict().superRefine(refineProposalClosure)

export type XiweiBuildProfileProposal = z.infer<typeof xiweiBuildProfileProposalSchema>

export const xiweiRefreshProfileProposalSchema = z.object({
  operation: z.literal('refresh-product-profile'),
  ...proposalCommonShape,
  predecessor: xiweiProfileVersionRefSchema,
  sourceBundles: z.array(xiweiEvidenceBundleArtifactRefSchema).min(1).max(20),
  approvedRecalibration: xiweiApprovedRecalibrationArtifactRefSchema.optional(),
}).strict().superRefine((proposal, ctx) => {
  refineProposalClosure(proposal, ctx)
  refineUniqueArtifactIdentities(proposal.sourceBundles, 'sourceBundles', ctx)
})

export type XiweiRefreshProfileProposal = z.infer<typeof xiweiRefreshProfileProposalSchema>

export const xiweiProfileProposalSchema = z.discriminatedUnion('operation', [
  xiweiBuildProfileProposalSchema,
  xiweiRefreshProfileProposalSchema,
])

export type XiweiProfileProposal = z.infer<typeof xiweiProfileProposalSchema>

export const xiweiProfileDiffChangeSchema = z.enum([
  'ADDED',
  'REMOVED',
  'CHANGED',
  'CONTRADICTED',
  'STALE',
  'UNCHANGED',
])

export const xiweiProfileDiffSchema = z.object({
  predecessor: xiweiProfileVersionRefSchema,
  targetProfileVersion: opaqueVersionSchema,
  entries: z.array(z.object({
    criterion: xiweiProductCriterionSchema,
    change: xiweiProfileDiffChangeSchema,
    previous: z.unknown().optional(),
    next: z.unknown().optional(),
    summary: summarySchema,
  }).strict().superRefine((entry, ctx) => {
    for (const [key, fact] of [['previous', entry.previous], ['next', entry.next]] as const) {
      if (fact === undefined) continue
      const parsed = factSchemaFor(entry.criterion).safeParse(fact)
      if (!parsed.success) {
        ctx.addIssue({ code: 'custom', path: [key], message: `${key} is not a valid fact for the criterion` })
      }
    }
  })).max(500),
}).strict()

export type XiweiProfileDiff = z.infer<typeof xiweiProfileDiffSchema>

// --- Completed profile artifact payload (shared downstream contract) ---

/**
 * Adapter identity stamped into every completed profile store payload written
 * by the Xiwei portable module.
 */
export const XIWEI_PROFILE_STORE_ADAPTER_ID = 'xiwei.profile-store/1'

/**
 * Stable prefix carried by wrapper/profile native-binding issues. Portable
 * modules map issues with this prefix to their own scope-binding failure codes
 * instead of re-implementing the contract.
 */
export const XIWEI_COMPLETED_PROFILE_BINDING_ISSUE_PREFIX = 'xiwei completed profile binding:'

/**
 * The strict nested profile carried by a completed profile artifact: the full
 * V2.2 draft plus its native profile fingerprint — never z.unknown().
 */
export const xiweiCompletedProfileSchema = xiweiProfileDraftSchema.extend({
  profileFingerprint: sha256Schema,
})

export type XiweiCompletedProfile = z.infer<typeof xiweiCompletedProfileSchema>

type CompletedProfileEvidenceRefKind = AgentEvidenceRef['referenceKind']
type CompletedProfileDescriptorKind = z.infer<typeof xiweiEvidenceDescriptorSchema>['referenceKind']

// Mirrors the profile store's supported-kind mapping; full ref kinds outside
// this map cannot be preserved by the store and fail the closure check.
const COMPLETED_PROFILE_DESCRIPTOR_KIND_BY_REF_KIND: Partial<Record<
  CompletedProfileEvidenceRefKind,
  CompletedProfileDescriptorKind
>> = {
  knowledge_evidence: 'KNOWLEDGE_EVIDENCE',
  canonical_external: 'CANONICAL_EXTERNAL',
  legacy_scoped: 'LEGACY_SCOPED',
}

/**
 * The complete payload of a completed `product_qualification_profile_ref`
 * artifact as written by Xiwei and consumed downstream (e.g. by Guanlan). The
 * nested profile is validated strictly, the wrapper/profile native binding is
 * enforced, and the profile dependency ids, descriptor ids, and full
 * AgentEvidenceRef ids must form one exact closure bound to the wrapper tenant.
 * Binding issues carry XIWEI_COMPLETED_PROFILE_BINDING_ISSUE_PREFIX; closure
 * issues are reported under the evidence/evidenceRefs paths so portable modules
 * can map both classes deterministically.
 */
export const xiweiCompletedProfileArtifactPayloadSchema = z.object({
  adapterId: z.literal(XIWEI_PROFILE_STORE_ADAPTER_ID),
  tenantId: z.string().uuid(),
  productId: z.string().uuid(),
  profileVersionId: z.string().uuid(),
  profileVersion: opaqueVersionSchema,
  profileFingerprint: sha256Schema,
  semanticFingerprint: sha256Schema,
  effectiveAt: agentDateTimeSchema,
  profile: xiweiCompletedProfileSchema,
  evidence: z.array(xiweiEvidenceDescriptorSchema).min(1).max(1_000),
  evidenceRefs: z.array(agentEvidenceRefSchema).max(1_000),
  // Accepted PostgreSQL Xiwei receipts expose the exact merged source graph,
  // while the earlier File contract exposes the contributing bundle refs.
  // Preserve both versioned lineage forms during the stacked Guanlan compose.
  sourceLineage: xiweiSourceLineageSchema.optional(),
  sourceBundles: z.array(xiweiEvidenceBundleArtifactRefSchema).min(1).max(20).optional(),
  predecessor: xiweiProfileVersionRefSchema.optional(),
}).strict().superRefine((payload, ctx) => {
  const binding = (path: (string | number)[], message: string) => {
    ctx.addIssue({
      code: 'custom',
      path,
      message: `${XIWEI_COMPLETED_PROFILE_BINDING_ISSUE_PREFIX} ${message}`,
    })
  }
  if (payload.profile.tenantId !== payload.tenantId) {
    binding(['tenantId'], 'nested profile tenant does not match the wrapper tenant')
  }
  if (payload.profile.productId !== payload.productId) {
    binding(['productId'], 'nested profile product does not match the wrapper product')
  }
  if (payload.profile.profileVersion !== payload.profileVersion) {
    binding(['profileVersion'], 'nested profile version does not match the wrapper version')
  }
  if (payload.profile.profileFingerprint !== payload.profileFingerprint) {
    binding(['profileFingerprint'], 'nested profile fingerprint does not match the wrapper fingerprint')
  }
  payload.evidence.forEach((descriptor, index) => {
    if (descriptor.tenantId !== payload.tenantId) {
      binding(['evidence', index, 'tenantId'], 'evidence descriptor tenant does not match the wrapper tenant')
    }
  })
  payload.evidenceRefs.forEach((ref, index) => {
    if (ref.tenantId !== payload.tenantId) {
      binding(['evidenceRefs', index, 'tenantId'], 'evidence ref tenant does not match the wrapper tenant')
    }
  })

  const closure = (path: (string | number)[], message: string) => {
    ctx.addIssue({ code: 'custom', path, message })
  }
  const profileEvidence = payload.profile as unknown as {
    evidenceRefs: string[]
    unstructuredEvidenceRefs: string[]
  }
  const dependencyIds = new Set<string>([
    ...profileEvidence.evidenceRefs,
    ...profileEvidence.unstructuredEvidenceRefs,
  ])
  const profileGroups = payload.profile as unknown as Record<string, Record<string, {
    evidenceRefs: string[]
    derivation?: { inputEvidenceRefs: string[] }
    contradiction?: { evidenceRefs: string[] }
  }>>
  for (const [group, mapping] of Object.entries(CRITERION_BY_GROUP)) {
    const facts = profileGroups[group]
    for (const field of Object.keys(mapping)) {
      const fact = facts?.[field]
      if (!fact) continue
      for (const id of fact.evidenceRefs) dependencyIds.add(id)
      for (const id of fact.derivation?.inputEvidenceRefs ?? []) dependencyIds.add(id)
      for (const id of fact.contradiction?.evidenceRefs ?? []) dependencyIds.add(id)
    }
  }
  const descriptorIds = new Set<string>()
  payload.evidence.forEach((descriptor, index) => {
    if (descriptorIds.has(descriptor.id)) {
      closure(['evidence', index, 'id'], 'duplicate evidence descriptor identity')
    }
    descriptorIds.add(descriptor.id)
  })
  const fullRefIds = new Set<string>()
  payload.evidenceRefs.forEach((ref, index) => {
    if (fullRefIds.has(ref.id)) {
      closure(['evidenceRefs', index, 'id'], 'duplicate evidence ref identity')
    }
    fullRefIds.add(ref.id)
  })
  const sameIds = (left: Set<string>, right: Set<string>) =>
    left.size === right.size && [...left].every((id) => right.has(id))
  if (!sameIds(dependencyIds, descriptorIds) || !sameIds(dependencyIds, fullRefIds)) {
    closure(['evidenceRefs'], 'profile dependency, descriptor, and full ref identity sets differ')
  }
  const refById = new Map(payload.evidenceRefs.map((ref) => [ref.id, ref]))
  payload.evidence.forEach((descriptor, index) => {
    const ref = refById.get(descriptor.id)
    if (ref && descriptor.referenceKind !== COMPLETED_PROFILE_DESCRIPTOR_KIND_BY_REF_KIND[ref.referenceKind]) {
      closure(['evidence', index, 'referenceKind'], 'descriptor referenceKind does not map to its full ref kind')
    }
  })
})

export type XiweiCompletedProfileArtifactPayload = z.infer<typeof xiweiCompletedProfileArtifactPayloadSchema>

// --- Skill input data ---

export const xiweiReviewPolicySchema = z.enum(['AUTO_COMMIT_IF_UNAMBIGUOUS', 'PROPOSE_ONLY'])

export const xiweiExtractDataSchema = z.object({
  operation: z.literal('extract-product-evidence'),
  productId: z.string().uuid(),
  productFileId: z.string().uuid(),
  parseJobId: z.string().uuid(),
  bundleVersion: opaqueVersionSchema,
  extractionSchemaVersion: z.literal(XIWEI_EXTRACTION_SCHEMA_VERSION),
}).strict()
export type XiweiExtractData = z.infer<typeof xiweiExtractDataSchema>

export const xiweiBuildDataSchema = z.object({
  operation: z.literal('build-product-profile'),
  productId: z.string().uuid(),
  evidenceBundle: xiweiPersistedEvidenceBundleArtifactRefSchema,
  targetProfileVersion: opaqueVersionSchema,
  effectiveAt: agentDateTimeSchema,
  reviewPolicy: xiweiReviewPolicySchema,
}).strict()
export type XiweiBuildData = z.infer<typeof xiweiBuildDataSchema>

export const xiweiRefreshDataSchema = z.object({
  operation: z.literal('refresh-product-profile'),
  productId: z.string().uuid(),
  predecessor: xiweiProfileVersionRefSchema,
  evidenceBundles: z.array(xiweiPersistedEvidenceBundleArtifactRefSchema).min(1).max(20),
  targetProfileVersion: opaqueVersionSchema,
  effectiveAt: agentDateTimeSchema,
  reviewPolicy: xiweiReviewPolicySchema,
  approvedRecalibration: xiweiPersistedApprovedRecalibrationArtifactRefSchema.optional(),
}).strict().superRefine((data, ctx) => {
  refineUniqueArtifactIdentities(data.evidenceBundles, 'evidenceBundles', ctx)
})
export type XiweiRefreshData = z.infer<typeof xiweiRefreshDataSchema>

export const xiweiSkillDataSchema = z.discriminatedUnion('operation', [
  xiweiExtractDataSchema,
  xiweiBuildDataSchema,
  xiweiRefreshDataSchema,
])

// --- Envelope-first input/result schemas ---

export const xiweiSkillInputSchema = agentSkillInputSchema.superRefine((input, ctx) => {
  if (input.context.agentId !== XIWEI_AGENT_ID) {
    ctx.addIssue({ code: 'custom', path: ['context', 'agentId'], message: 'skill input must belong to xiwei' })
    return
  }
  const parsed = xiweiSkillDataSchema.safeParse(input.data)
  if (!parsed.success) {
    ctx.addIssue({ code: 'custom', path: ['data'], message: 'data does not match an exact xiwei skill input' })
  }
})

export type XiweiSkillInput = z.infer<typeof xiweiSkillInputSchema>

const stoppedDataSchema = z.object({
  reasonCode: z.string().trim().min(1).max(128),
  summary: summarySchema,
}).strict()

const emptyDataSchema = z.object({}).strict()

const COMPLETED_DATA_SCHEMAS: Record<XiweiSkillId, z.ZodTypeAny> = {
  'xiwei/extract-product-evidence': z.object({
    artifact: xiweiEvidenceBundleArtifactRefSchema,
    summary: summarySchema,
  }).strict(),
  'xiwei/build-product-profile': z.object({
    artifact: xiweiProfileRefArtifactRefSchema,
    summary: summarySchema,
  }).strict(),
  'xiwei/refresh-product-profile': z.object({
    artifact: xiweiProfileRefArtifactRefSchema,
    diff: xiweiProfileDiffArtifactRefSchema,
    summary: summarySchema,
  }).strict(),
}

const NEEDS_REVIEW_DATA_SCHEMAS: Record<XiweiSkillId, z.ZodTypeAny> = {
  'xiwei/extract-product-evidence': z.object({
    proposal: xiweiProfileProposalArtifactRefSchema,
    reviewReasons: z.array(z.string().trim().min(1).max(512)).min(1).max(50),
    summary: summarySchema,
  }).strict(),
  'xiwei/build-product-profile': z.object({
    proposal: xiweiProfileProposalArtifactRefSchema,
    reviewReasons: z.array(z.string().trim().min(1).max(512)).min(1).max(50),
    summary: summarySchema,
  }).strict(),
  'xiwei/refresh-product-profile': z.object({
    proposal: xiweiProfileProposalArtifactRefSchema,
    diff: xiweiProfileDiffArtifactRefSchema.optional(),
    reviewReasons: z.array(z.string().trim().min(1).max(512)).min(1).max(50),
    summary: summarySchema,
  }).strict(),
}

// Completed results may record handoff intent only; it is never dispatched here.
const COMPLETED_HANDOFF_INTENT: Record<XiweiSkillId, readonly string[]> = {
  'xiwei/extract-product-evidence': ['xiwei/build-product-profile'],
  'xiwei/build-product-profile': ['guanlan/research-target-market'],
  'xiwei/refresh-product-profile': ['xiwei/build-product-profile'],
}

export const xiweiSkillResultSchema = agentSkillResultSchema.superRefine((result, ctx) => {
  if (!XIWEI_SKILL_IDS.includes(result.skillId as XiweiSkillId)) {
    ctx.addIssue({ code: 'custom', path: ['skillId'], message: 'skill result must belong to a xiwei skill' })
    return
  }
  const skillId = result.skillId as XiweiSkillId
  const dataSchema = result.status === 'completed'
    ? COMPLETED_DATA_SCHEMAS[skillId]
    : result.status === 'needs_review'
      ? NEEDS_REVIEW_DATA_SCHEMAS[skillId]
      : result.status === 'stopped'
        ? stoppedDataSchema
        : emptyDataSchema
  const parsed = dataSchema.safeParse(result.data)
  if (!parsed.success) {
    ctx.addIssue({
      code: 'custom',
      path: ['data'],
      message: `data does not match the exact ${skillId} ${result.status} contract`,
    })
  }
  if (result.status === 'completed') {
    const allowed = new Set(COMPLETED_HANDOFF_INTENT[skillId])
    result.nextHandoffs.forEach((handoff, index) => {
      if (!allowed.has(handoff)) {
        ctx.addIssue({ code: 'custom', path: ['nextHandoffs', index], message: 'handoff is not declared xiwei intent' })
      }
    })
  } else if (result.nextHandoffs.length > 0) {
    ctx.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'non-completed results must not record handoffs' })
  }
})

export type XiweiSkillResult = z.infer<typeof xiweiSkillResultSchema>
