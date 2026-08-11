import { z } from 'zod'

import { qualificationFactStateSchema } from './qualification-v2-1.js'

export const COMPETITIVE_DISPLACEMENT_COMPARISON_RULES = [
  'BOOLEAN_TRUE_IS_BETTER',
  'HIGHER_IS_BETTER',
  'LOWER_IS_BETTER',
  'SET_COVERAGE',
  'RANGE_COVERAGE',
] as const

export const COMPETITIVE_DISPLACEMENT_FINDING_KINDS = [
  'ADVANTAGE',
  'DISADVANTAGE',
  'PARITY',
  'GAP',
  'CONSTRAINT',
] as const

export const COMPETITIVE_DISPLACEMENT_STABILITY_FACTORS = [
  'incumbentDetected',
  'incumbentEvidenceFresh',
  'incumbentSwitchingFriction',
  'incumbentRelationshipStrength',
] as const

const idSchema = z.string().trim().min(1).max(256)
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/)
const dateTimeSchema = z.string().datetime({ offset: true })
const evidenceRefsSchema = z.array(idSchema).max(200)

const derivationSchema = z.object({
  ruleId: idSchema,
  inputEvidenceRefs: z.array(idSchema).min(1).max(200),
}).strict()

const contradictionSchema = z.object({
  reason: z.string().trim().min(1).max(1_000),
  evidenceRefs: z.array(idSchema).min(2).max(200),
}).strict()

const rangeValueSchema = z.object({
  lowerBound: z.number().finite(),
  upperBound: z.number().finite(),
}).strict().superRefine((range, context) => {
  if (range.lowerBound > range.upperBound) {
    context.addIssue({ code: 'custom', path: ['lowerBound'], message: 'lowerBound cannot exceed upperBound' })
  }
})

const factShape = {
  key: idSchema,
  state: qualificationFactStateSchema,
  evidenceRefs: evidenceRefsSchema,
  reason: z.string().trim().min(1).max(1_000),
  derivation: derivationSchema.optional(),
  contradiction: contradictionSchema.optional(),
}

type FactForValidation = {
  state: z.infer<typeof qualificationFactStateSchema>
  value?: unknown
  evidenceRefs: string[]
  derivation?: unknown
  contradiction?: unknown
}

function validateFactState(fact: FactForValidation, context: z.RefinementCtx): void {
  const resolved = fact.state === 'OBSERVED' || fact.state === 'INFERRED' || fact.state === 'STALE'

  if (resolved && fact.value === undefined) {
    context.addIssue({ code: 'custom', path: ['value'], message: `${fact.state} facts require a value` })
  }
  if (!resolved && fact.value !== undefined) {
    context.addIssue({ code: 'custom', path: ['value'], message: `${fact.state} facts cannot expose a value` })
  }
  if ((fact.state === 'OBSERVED' || fact.state === 'STALE') && fact.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: `${fact.state} facts require evidence` })
  }
  if (fact.state === 'INFERRED' && !fact.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'INFERRED facts require deterministic derivation metadata' })
  }
  if (fact.state !== 'INFERRED' && fact.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'Only INFERRED facts may carry derivation metadata' })
  }
  if (fact.state === 'CONTRADICTED' && !fact.contradiction) {
    context.addIssue({ code: 'custom', path: ['contradiction'], message: 'CONTRADICTED facts require contradiction metadata' })
  }
  if (fact.state !== 'CONTRADICTED' && fact.contradiction) {
    context.addIssue({ code: 'custom', path: ['contradiction'], message: 'Only CONTRADICTED facts may carry contradiction metadata' })
  }
}

const booleanFactSchema = z.object({
  ...factShape,
  kind: z.literal('BOOLEAN'),
  value: z.boolean().optional(),
}).strict().superRefine(validateFactState)

const numberFactSchema = z.object({
  ...factShape,
  kind: z.literal('NUMBER'),
  value: z.number().finite().optional(),
  unit: idSchema,
}).strict().superRefine(validateFactState)

const setFactSchema = z.object({
  ...factShape,
  kind: z.literal('SET'),
  value: z.array(idSchema).max(200).optional(),
}).strict().superRefine(validateFactState)

const rangeFactSchema = z.object({
  ...factShape,
  kind: z.literal('RANGE'),
  value: rangeValueSchema.optional(),
  unit: idSchema,
}).strict().superRefine(validateFactState)

export const competitiveDisplacementFactSchema = z.discriminatedUnion('kind', [
  booleanFactSchema,
  numberFactSchema,
  setFactSchema,
  rangeFactSchema,
])

export const competitiveDisplacementCriterionSchema = z.object({
  key: idSchema,
  sellerFact: competitiveDisplacementFactSchema,
  incumbentFact: competitiveDisplacementFactSchema,
  rule: z.enum(COMPETITIVE_DISPLACEMENT_COMPARISON_RULES),
}).strict().superRefine((criterion, context) => {
  const expectedKind = criterion.rule === 'BOOLEAN_TRUE_IS_BETTER'
    ? 'BOOLEAN'
    : criterion.rule === 'HIGHER_IS_BETTER' || criterion.rule === 'LOWER_IS_BETTER'
      ? 'NUMBER'
      : criterion.rule === 'SET_COVERAGE'
        ? 'SET'
        : 'RANGE'

  if (criterion.sellerFact.kind !== expectedKind) {
    context.addIssue({ code: 'custom', path: ['sellerFact', 'kind'], message: `${criterion.rule} requires ${expectedKind} facts` })
  }
  if (criterion.incumbentFact.kind !== expectedKind) {
    context.addIssue({ code: 'custom', path: ['incumbentFact', 'kind'], message: `${criterion.rule} requires ${expectedKind} facts` })
  }
})

const findingValueSchema = z.union([
  z.boolean(),
  z.number().finite(),
  z.array(idSchema).max(200),
  rangeValueSchema,
])

const gapSchema = z.object({
  reason: z.string().trim().min(1).max(1_000),
  affectedSide: z.enum(['SELLER', 'INCUMBENT', 'BOTH', 'INCOMPATIBLE']),
}).strict()

const constraintSchema = z.object({
  sellerFactKey: idSchema,
  reason: z.string().trim().min(1).max(1_000),
}).strict()

export const competitiveDisplacementFindingSchema = z.object({
  kind: z.enum(COMPETITIVE_DISPLACEMENT_FINDING_KINDS),
  criterionKey: idSchema,
  rule: z.enum(COMPETITIVE_DISPLACEMENT_COMPARISON_RULES),
  sellerState: qualificationFactStateSchema,
  incumbentState: qualificationFactStateSchema,
  sellerValue: findingValueSchema.optional(),
  incumbentValue: findingValueSchema.optional(),
  evidenceRefs: evidenceRefsSchema,
  explanation: z.string().trim().min(1).max(1_000),
  gap: gapSchema.optional(),
  constraint: constraintSchema.optional(),
}).strict().superRefine((finding, context) => {
  const confirmed = finding.kind === 'ADVANTAGE'
    || finding.kind === 'DISADVANTAGE'
    || finding.kind === 'PARITY'
    || finding.kind === 'CONSTRAINT'

  if (confirmed && finding.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: `${finding.kind} findings require evidence` })
  }
  if (finding.kind === 'GAP' && !finding.gap) {
    context.addIssue({ code: 'custom', path: ['gap'], message: 'GAP findings require gap metadata' })
  }
  if (finding.kind !== 'GAP' && finding.gap) {
    context.addIssue({ code: 'custom', path: ['gap'], message: 'Only GAP findings may carry gap metadata' })
  }
  if (finding.kind === 'CONSTRAINT' && !finding.constraint) {
    context.addIssue({ code: 'custom', path: ['constraint'], message: 'CONSTRAINT findings require constraint metadata' })
  }
  if (finding.kind !== 'CONSTRAINT' && finding.constraint) {
    context.addIssue({ code: 'custom', path: ['constraint'], message: 'Only CONSTRAINT findings may carry constraint metadata' })
  }
})

const stabilityFactorSchema = z.object({
  value: z.boolean().optional(),
  evidenceRefs: evidenceRefsSchema,
  explanation: z.string().trim().min(1).max(1_000),
}).strict().superRefine((factor, context) => {
  if (factor.value !== undefined && factor.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'Known stability factors require evidence' })
  }
})

const stabilityFactorsSchema = z.object({
  incumbentDetected: stabilityFactorSchema,
  incumbentEvidenceFresh: stabilityFactorSchema,
  incumbentSwitchingFriction: stabilityFactorSchema,
  incumbentRelationshipStrength: stabilityFactorSchema,
}).strict()

export const competitiveDisplacementStabilitySchema = z.object({
  factors: stabilityFactorsSchema,
  state: z.enum(['STABLE', 'NOT_STABLE', 'UNKNOWN']),
  evidenceRefs: evidenceRefsSchema,
  explanation: z.string().trim().min(1).max(1_000),
}).strict().superRefine((stability, context) => {
  const factors = Object.values(stability.factors)
  const hasUnknownFactor = factors.some((factor) => factor.value === undefined)
  const allTrue = factors.every((factor) => factor.value === true)

  if (stability.state === 'UNKNOWN' && !hasUnknownFactor) {
    context.addIssue({ code: 'custom', path: ['state'], message: 'UNKNOWN stability requires an unresolved factor' })
  }
  if (stability.state !== 'UNKNOWN' && hasUnknownFactor) {
    context.addIssue({ code: 'custom', path: ['state'], message: 'Resolved stability requires every factor' })
  }
  if (stability.state === 'STABLE' && !allTrue) {
    context.addIssue({ code: 'custom', path: ['state'], message: 'STABLE requires every factor to be true' })
  }
  if (stability.state === 'NOT_STABLE' && allTrue) {
    context.addIssue({ code: 'custom', path: ['state'], message: 'NOT_STABLE requires at least one false factor' })
  }
  if (stability.state !== 'UNKNOWN' && stability.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'Resolved stability requires evidence' })
  }
})

const evidenceGapSchema = z.object({
  criterionKey: idSchema,
  rule: z.enum(COMPETITIVE_DISPLACEMENT_COMPARISON_RULES),
  sellerState: qualificationFactStateSchema,
  incumbentState: qualificationFactStateSchema,
  reason: z.string().trim().min(1).max(1_000),
  evidenceRefs: evidenceRefsSchema,
  suggestedEvidenceType: idSchema.optional(),
}).strict()

export const competitiveDisplacementResultSchema = z.object({
  modelVersion: z.literal('competitive-displacement/v1'),
  modelFingerprint: sha256Schema,
  inputFingerprint: sha256Schema,
  tenantId: idSchema,
  buyerCompanyId: idSchema,
  productProfile: z.object({
    productId: idSchema,
    profileVersion: idSchema,
    profileFingerprint: sha256Schema,
  }).strict(),
  evaluatedAt: dateTimeSchema,
  findings: z.array(competitiveDisplacementFindingSchema).max(500),
  stability: competitiveDisplacementStabilitySchema,
  evidenceGaps: z.array(evidenceGapSchema).max(500),
  warnings: z.array(z.string().trim().min(1).max(1_000)).max(200),
}).strict()

export type CompetitiveDisplacementFact = z.infer<typeof competitiveDisplacementFactSchema>
export type CompetitiveDisplacementCriterion = z.infer<typeof competitiveDisplacementCriterionSchema>
export type CompetitiveDisplacementFinding = z.infer<typeof competitiveDisplacementFindingSchema>
export type CompetitiveDisplacementStability = z.infer<typeof competitiveDisplacementStabilitySchema>
export type CompetitiveDisplacementResult = z.infer<typeof competitiveDisplacementResultSchema>
