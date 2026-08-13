import { z } from 'zod'

import { qualificationFactStateSchema } from './qualification-v2-1.js'

export const OPPORTUNITY_VALUE_METRICS = [
  'ANNUAL_CATEGORY_DEMAND',
  'PROBABLE_ORDER_SIZE',
  'REPEAT_PURCHASE_FREQUENCY',
  'SELLER_ADDRESSABLE_SHARE',
] as const

const idSchema = z.string().trim().min(1).max(256)
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/)
const dateTimeSchema = z.string().datetime({ offset: true })
const boundedConfidenceSchema = z.number().finite().min(0).max(1)
const boundSchema = z.number().finite().nonnegative()
const evidenceRefsSchema = z.array(idSchema).max(200)

export const opportunityValueBasisSchema = z.object({
  kind: z.enum(['MONETARY', 'QUANTITY', 'FREQUENCY', 'RATIO']),
  unit: z.string().trim().min(1).max(64).optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).optional(),
}).strict().superRefine((basis, context) => {
  if (basis.kind === 'MONETARY' && !basis.currency) {
    context.addIssue({ code: 'custom', path: ['currency'], message: 'Monetary ranges require an ISO currency' })
  }
  if (basis.kind === 'MONETARY' && basis.unit) {
    context.addIssue({ code: 'custom', path: ['unit'], message: 'Monetary ranges use currency, not a quantity unit' })
  }
  if ((basis.kind === 'QUANTITY' || basis.kind === 'FREQUENCY') && !basis.unit) {
    context.addIssue({ code: 'custom', path: ['unit'], message: `${basis.kind} ranges require a unit` })
  }
  if (basis.kind !== 'MONETARY' && basis.currency) {
    context.addIssue({ code: 'custom', path: ['currency'], message: 'Only monetary ranges may specify currency' })
  }
  if (basis.kind === 'RATIO' && basis.unit) {
    context.addIssue({ code: 'custom', path: ['unit'], message: 'Ratio ranges are unitless' })
  }
})

const derivationSchema = z.object({
  ruleId: idSchema,
  inputEvidenceRefs: z.array(idSchema).min(1).max(200),
}).strict()

const candidateRangeSchema = z.object({
  basis: opportunityValueBasisSchema,
  lowerBound: boundSchema,
  upperBound: boundSchema,
  evidenceRefs: z.array(idSchema).min(1).max(200),
  reason: z.string().trim().min(1).max(1_000),
}).strict().superRefine((candidate, context) => {
  validateBounds(candidate, context)
})

export const opportunityValueRangeSchema = z.object({
  metric: z.enum(OPPORTUNITY_VALUE_METRICS),
  state: qualificationFactStateSchema,
  basis: opportunityValueBasisSchema.optional(),
  lowerBound: boundSchema.optional(),
  upperBound: boundSchema.optional(),
  confidence: boundedConfidenceSchema.optional(),
  evidenceRefs: evidenceRefsSchema,
  reason: z.string().trim().min(1).max(1_000),
  limitations: z.array(z.string().trim().min(1).max(1_000)).max(100),
  derivation: derivationSchema.optional(),
  contradiction: z.object({
    reason: z.string().trim().min(1).max(1_000),
    evidenceRefs: z.array(idSchema).min(2).max(200),
    candidateRanges: z.array(candidateRangeSchema).min(2).max(100),
  }).strict().optional(),
}).strict().superRefine((range, context) => {
  const hasCompleteRange = range.basis !== undefined
    && range.lowerBound !== undefined
    && range.upperBound !== undefined
    && range.confidence !== undefined
  const rangeState = range.state === 'OBSERVED' || range.state === 'INFERRED' || range.state === 'STALE'

  if (rangeState && !hasCompleteRange) {
    context.addIssue({ code: 'custom', message: `${range.state} ranges require basis, bounds, and confidence` })
  }
  if (rangeState && range.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: `${range.state} ranges require evidence` })
  }
  if (!rangeState && (range.basis || range.lowerBound !== undefined || range.upperBound !== undefined || range.confidence !== undefined)) {
    context.addIssue({ code: 'custom', message: `${range.state} cannot expose resolved bounds` })
  }
  if (range.state === 'INFERRED' && !range.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'INFERRED ranges require deterministic derivation metadata' })
  }
  if (range.state === 'OBSERVED' && range.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'OBSERVED ranges cannot carry derivation metadata' })
  }
  if (range.state === 'CONTRADICTED' && !range.contradiction) {
    context.addIssue({ code: 'custom', path: ['contradiction'], message: 'CONTRADICTED ranges require candidate evidence' })
  }
  if (range.state !== 'CONTRADICTED' && range.contradiction) {
    context.addIssue({ code: 'custom', path: ['contradiction'], message: 'Only CONTRADICTED ranges may carry contradiction metadata' })
  }
  if (hasCompleteRange) {
    validateBounds(range as { basis: z.infer<typeof opportunityValueBasisSchema>; lowerBound: number; upperBound: number }, context)
    validateMetricBasis(range.metric, range.basis!, context)
  }
})

const rangesSchema = z.object({
  annualCategoryDemand: opportunityValueRangeSchema.refine(
    (range) => range.metric === 'ANNUAL_CATEGORY_DEMAND',
    'annualCategoryDemand must use the ANNUAL_CATEGORY_DEMAND metric',
  ),
  probableOrderSize: opportunityValueRangeSchema.refine(
    (range) => range.metric === 'PROBABLE_ORDER_SIZE',
    'probableOrderSize must use the PROBABLE_ORDER_SIZE metric',
  ),
  repeatPurchaseFrequency: opportunityValueRangeSchema.refine(
    (range) => range.metric === 'REPEAT_PURCHASE_FREQUENCY',
    'repeatPurchaseFrequency must use the REPEAT_PURCHASE_FREQUENCY metric',
  ),
  sellerAddressableShare: opportunityValueRangeSchema.refine(
    (range) => range.metric === 'SELLER_ADDRESSABLE_SHARE',
    'sellerAddressableShare must use the SELLER_ADDRESSABLE_SHARE metric',
  ),
}).strict()

export const opportunityValueResultSchema = z.object({
  modelVersion: z.literal('opportunity-value/evidence-ranges-v1'),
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
  ranges: rangesSchema,
  evidenceGaps: z.array(z.object({
    metric: z.enum(OPPORTUNITY_VALUE_METRICS),
    state: z.enum(['UNKNOWN', 'CONTRADICTED', 'STALE']),
    impact: z.enum(['HIGH', 'MEDIUM', 'LOW']),
    reason: z.string().trim().min(1).max(1_000),
    suggestedEvidenceType: idSchema,
  }).strict()).max(100),
  warnings: z.array(z.string().trim().min(1).max(1_000)).max(200),
}).strict()

function validateBounds(
  range: { basis: z.infer<typeof opportunityValueBasisSchema>; lowerBound: number; upperBound: number },
  context: z.RefinementCtx,
): void {
  if (range.lowerBound > range.upperBound) {
    context.addIssue({ code: 'custom', path: ['lowerBound'], message: 'lowerBound cannot exceed upperBound' })
  }
  if (range.basis.kind === 'RATIO' && range.upperBound > 1) {
    context.addIssue({ code: 'custom', path: ['upperBound'], message: 'Ratio bounds must be between zero and one' })
  }
}

function validateMetricBasis(
  metric: (typeof OPPORTUNITY_VALUE_METRICS)[number],
  basis: z.infer<typeof opportunityValueBasisSchema>,
  context: z.RefinementCtx,
): void {
  if ((metric === 'ANNUAL_CATEGORY_DEMAND' || metric === 'PROBABLE_ORDER_SIZE')
    && basis.kind !== 'MONETARY' && basis.kind !== 'QUANTITY') {
    context.addIssue({ code: 'custom', path: ['basis', 'kind'], message: `${metric} requires monetary or quantity bounds` })
  }
  if (metric === 'REPEAT_PURCHASE_FREQUENCY' && basis.kind !== 'FREQUENCY') {
    context.addIssue({ code: 'custom', path: ['basis', 'kind'], message: 'Repeat purchase requires an explicit frequency range' })
  }
  if (metric === 'SELLER_ADDRESSABLE_SHARE' && basis.kind !== 'RATIO') {
    context.addIssue({ code: 'custom', path: ['basis', 'kind'], message: 'Seller-addressable share requires a ratio range' })
  }
}

export type OpportunityValueBasis = z.infer<typeof opportunityValueBasisSchema>
export type OpportunityValueRange = z.infer<typeof opportunityValueRangeSchema>
export type OpportunityValueResult = z.infer<typeof opportunityValueResultSchema>
