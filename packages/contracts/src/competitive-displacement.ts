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
const dateTimeSchema = z.string().datetime({ offset: true }).regex(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/,
  'Timestamp must have zero to three fractional-second digits',
)
const incompatibleGapReason = 'Seller and incumbent units or bases are incompatible; no conversion is performed.'
const canonicalStringArraySchema = (minimumLength = 0) => z.array(idSchema).min(minimumLength).max(200).superRefine((values, context) => {
  validateCanonicalStrings(values, context)
})
const evidenceRefsSchema = canonicalStringArraySchema()

const derivationSchema = z.object({
  ruleId: idSchema,
  inputEvidenceRefs: canonicalStringArraySchema(1),
}).strict()

const contradictionSchema = z.object({
  reason: z.string().trim().min(1).max(1_000),
  evidenceRefs: canonicalStringArraySchema(2),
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
  basis: idSchema,
}).strict().superRefine(validateFactState)

const setFactSchema = z.object({
  ...factShape,
  kind: z.literal('SET'),
  value: canonicalStringArraySchema().optional(),
}).strict().superRefine(validateFactState)

const rangeFactSchema = z.object({
  ...factShape,
  kind: z.literal('RANGE'),
  value: rangeValueSchema.optional(),
  unit: idSchema,
  basis: idSchema,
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
  canonicalStringArraySchema(),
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
  const sellerValueBearing = finding.sellerState === 'OBSERVED'
    || finding.sellerState === 'INFERRED'
    || finding.sellerState === 'STALE'
  const incumbentValueBearing = finding.incumbentState === 'OBSERVED'
    || finding.incumbentState === 'INFERRED'
    || finding.incumbentState === 'STALE'
  const sellerComparisonResolved = finding.sellerState === 'OBSERVED' || finding.sellerState === 'INFERRED'
  const incumbentComparisonResolved = finding.incumbentState === 'OBSERVED' || finding.incumbentState === 'INFERRED'
  if (sellerValueBearing !== (finding.sellerValue !== undefined)) {
    context.addIssue({ code: 'custom', path: ['sellerValue'], message: `${finding.sellerState} seller facts require a value` })
  }
  if (incumbentValueBearing !== (finding.incumbentValue !== undefined)) {
    context.addIssue({ code: 'custom', path: ['incumbentValue'], message: `${finding.incumbentState} incumbent facts require a value` })
  }
  if (finding.kind !== 'GAP' && (!sellerComparisonResolved || !incumbentComparisonResolved)) {
    context.addIssue({ code: 'custom', path: ['kind'], message: 'Unresolved fact states may only produce GAP findings' })
  }
  if (finding.kind === 'GAP' && finding.gap) {
    const expectedAffectedSide = !sellerComparisonResolved && !incumbentComparisonResolved
      ? 'BOTH'
      : !sellerComparisonResolved
        ? 'SELLER'
        : !incumbentComparisonResolved
          ? 'INCUMBENT'
          : 'INCOMPATIBLE'
    const incompatibleRule = finding.rule === 'HIGHER_IS_BETTER'
      || finding.rule === 'LOWER_IS_BETTER'
      || finding.rule === 'RANGE_COVERAGE'
    const validIncompatibleGap = expectedAffectedSide === 'INCOMPATIBLE'
      && incompatibleRule
      && finding.gap.reason === incompatibleGapReason
    if (finding.gap.affectedSide !== expectedAffectedSide || (finding.gap.affectedSide === 'INCOMPATIBLE' && !validIncompatibleGap)) {
      context.addIssue({
        code: 'custom',
        path: ['gap', 'affectedSide'],
        message: expectedAffectedSide === 'INCOMPATIBLE'
          ? 'INCOMPATIBLE GAPs require a numeric or range mismatch reason'
          : `GAP affectedSide must be ${expectedAffectedSide} for these fact states`,
      })
    }
  }
  if (finding.kind === 'CONSTRAINT') {
    if (finding.rule !== 'BOOLEAN_TRUE_IS_BETTER') {
      context.addIssue({ code: 'custom', path: ['rule'], message: 'CONSTRAINT findings require BOOLEAN_TRUE_IS_BETTER' })
    }
    if (finding.sellerValue !== false) {
      context.addIssue({ code: 'custom', path: ['sellerValue'], message: 'CONSTRAINT findings require an explicit seller false value' })
    }
    if (finding.incumbentValue !== true) {
      context.addIssue({ code: 'custom', path: ['incumbentValue'], message: 'CONSTRAINT findings require an explicit incumbent true value' })
    }
  }
  validateFindingValue(finding.rule, finding.sellerValue, 'sellerValue', context)
  validateFindingValue(finding.rule, finding.incumbentValue, 'incumbentValue', context)
  validateFindingOutcome(finding, context)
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
  const factorEvidenceRefs = canonicalStrings(factors.flatMap((factor) => factor.evidenceRefs))
  if (!sameStrings(stability.evidenceRefs, factorEvidenceRefs)) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'Stability evidenceRefs must equal the canonical factor evidence union' })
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

const findingsSchema = z.array(competitiveDisplacementFindingSchema).max(500).superRefine((findings, context) => {
  validateCanonicalOrder(findings, (finding) => finding.criterionKey, 'findings', context)
})

const evidenceGapsSchema = z.array(evidenceGapSchema).max(500).superRefine((evidenceGaps, context) => {
  validateCanonicalOrder(evidenceGaps, (evidenceGap) => evidenceGap.criterionKey, 'evidenceGaps', context)
})

const warningsSchema = z.array(z.string().trim().min(1).max(1_000)).max(200).superRefine((warnings, context) => {
  validateCanonicalStrings(warnings, context)
})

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
  findings: findingsSchema,
  stability: competitiveDisplacementStabilitySchema,
  evidenceGaps: evidenceGapsSchema,
  warnings: warningsSchema,
}).strict().superRefine((result, context) => {
  const canonicalEvidenceGaps: z.infer<typeof evidenceGapSchema>[] = []
  for (const finding of result.findings) {
    if (finding.kind !== 'GAP' || !finding.gap) continue
    canonicalEvidenceGaps.push({
      criterionKey: finding.criterionKey,
      rule: finding.rule,
      sellerState: finding.sellerState,
      incumbentState: finding.incumbentState,
      reason: finding.gap.reason,
      evidenceRefs: [...finding.evidenceRefs],
      suggestedEvidenceType: 'structured-comparison-evidence',
    })
  }

  if (result.evidenceGaps.length !== canonicalEvidenceGaps.length) {
    context.addIssue({
      code: 'custom',
      path: ['evidenceGaps'],
      message: 'evidenceGaps must equal the canonical projection of GAP findings',
    })
    return
  }

  for (let index = 0; index < result.evidenceGaps.length; index += 1) {
    const actual = result.evidenceGaps[index]!
    const expected = canonicalEvidenceGaps[index]!
    if (actual.criterionKey !== expected.criterionKey
      || actual.rule !== expected.rule
      || actual.sellerState !== expected.sellerState
      || actual.incumbentState !== expected.incumbentState
      || actual.reason !== expected.reason
      || !sameStrings(actual.evidenceRefs, expected.evidenceRefs)
      || actual.suggestedEvidenceType !== expected.suggestedEvidenceType) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceGaps', index],
        message: 'evidenceGaps must equal the canonical projection of GAP findings',
      })
    }
  }
})

function validateCanonicalStrings(values: readonly string[], context: z.RefinementCtx): void {
  validateCanonicalOrder(values, (value) => value, 'values', context)
}

function validateCanonicalOrder<Value>(
  values: readonly Value[],
  keyFor: (value: Value) => string,
  label: string,
  context: z.RefinementCtx,
): void {
  for (let index = 1; index < values.length; index += 1) {
    if (keyFor(values[index - 1]!) >= keyFor(values[index]!)) {
      context.addIssue({
        code: 'custom',
        path: [index],
        message: `${label} must be unique and sorted in ascending order`,
      })
    }
  }
}

function validateFindingValue(
  rule: (typeof COMPETITIVE_DISPLACEMENT_COMPARISON_RULES)[number],
  value: z.infer<typeof findingValueSchema> | undefined,
  path: 'sellerValue' | 'incumbentValue',
  context: z.RefinementCtx,
): void {
  if (value === undefined) return

  const valid = rule === 'BOOLEAN_TRUE_IS_BETTER'
    ? typeof value === 'boolean'
    : rule === 'HIGHER_IS_BETTER' || rule === 'LOWER_IS_BETTER'
      ? typeof value === 'number'
      : rule === 'SET_COVERAGE'
        ? Array.isArray(value)
        : typeof value === 'object' && !Array.isArray(value) && value !== null

  if (!valid) {
    context.addIssue({ code: 'custom', path: [path], message: `${rule} requires a compatible ${path}` })
  }
}

function validateFindingOutcome(
  finding: z.infer<typeof competitiveDisplacementFindingSchema> extends infer Finding ? Finding : never,
  context: z.RefinementCtx,
): void {
  if (finding.kind !== 'ADVANTAGE' && finding.kind !== 'DISADVANTAGE' && finding.kind !== 'PARITY') return
  if (finding.sellerValue === undefined || finding.incumbentValue === undefined) return

  const comparison = compareFindingValues(finding.rule, finding.sellerValue, finding.incumbentValue)
  if (comparison === undefined) return
  const expectedKind = comparison === 0 ? 'PARITY' : comparison > 0 ? 'ADVANTAGE' : 'DISADVANTAGE'
  if (finding.kind !== expectedKind) {
    context.addIssue({ code: 'custom', path: ['kind'], message: `${finding.rule} values require a ${expectedKind} finding` })
  }
}

function compareFindingValues(
  rule: (typeof COMPETITIVE_DISPLACEMENT_COMPARISON_RULES)[number],
  sellerValue: z.infer<typeof findingValueSchema>,
  incumbentValue: z.infer<typeof findingValueSchema>,
): number | undefined {
  if (rule === 'BOOLEAN_TRUE_IS_BETTER' && typeof sellerValue === 'boolean' && typeof incumbentValue === 'boolean') {
    return Number(sellerValue) - Number(incumbentValue)
  }
  if ((rule === 'HIGHER_IS_BETTER' || rule === 'LOWER_IS_BETTER')
    && typeof sellerValue === 'number' && typeof incumbentValue === 'number') {
    return rule === 'HIGHER_IS_BETTER' ? sellerValue - incumbentValue : incumbentValue - sellerValue
  }
  if (rule === 'SET_COVERAGE' && Array.isArray(sellerValue) && Array.isArray(incumbentValue)) {
    const sellerSet = new Set(sellerValue)
    const incumbentSet = new Set(incumbentValue)
    const covers = [...incumbentSet].every((item) => sellerSet.has(item))
    return covers ? sellerSet.size === incumbentSet.size ? 0 : 1 : -1
  }
  if (rule === 'RANGE_COVERAGE' && isRangeValue(sellerValue) && isRangeValue(incumbentValue)) {
    const covers = sellerValue.lowerBound <= incumbentValue.lowerBound && sellerValue.upperBound >= incumbentValue.upperBound
    return covers
      ? sellerValue.lowerBound === incumbentValue.lowerBound && sellerValue.upperBound === incumbentValue.upperBound ? 0 : 1
      : -1
  }
  return undefined
}

function isRangeValue(value: z.infer<typeof findingValueSchema>): value is { lowerBound: number; upperBound: number } {
  return typeof value === 'object' && !Array.isArray(value) && value !== null && 'lowerBound' in value && 'upperBound' in value
}

function canonicalStrings(values: readonly string[]): string[] {
  return [...new Set(values)].sort()
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

export type CompetitiveDisplacementFact = z.infer<typeof competitiveDisplacementFactSchema>
export type CompetitiveDisplacementCriterion = z.infer<typeof competitiveDisplacementCriterionSchema>
export type CompetitiveDisplacementFinding = z.infer<typeof competitiveDisplacementFindingSchema>
export type CompetitiveDisplacementStability = z.infer<typeof competitiveDisplacementStabilitySchema>
export type CompetitiveDisplacementResult = z.infer<typeof competitiveDisplacementResultSchema>
