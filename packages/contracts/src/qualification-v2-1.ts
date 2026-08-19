import { z } from 'zod'

import {
  qualificationV2DecisionSchema,
  qualificationV2EvidenceSchema,
} from './qualification-v2.js'

const boundedScoreSchema = z.number().finite().min(0).max(100)
const ratioSchema = z.number().finite().min(0).max(1)
const evidenceIdSchema = z.string().trim().min(1).max(256)
const dateTimeSchema = z.string().datetime({ offset: true })

export const qualificationFactStateSchema = z.enum([
  'OBSERVED',
  'INFERRED',
  'UNKNOWN',
  'CONTRADICTED',
  'STALE',
  'NOT_APPLICABLE',
])

export const qualificationEvidenceGapImpactSchema = z.enum(['HIGH', 'MEDIUM', 'LOW'])

export const qualificationV21SignalSchema = z.object({
  state: qualificationFactStateSchema,
  value: ratioSchema.optional(),
  evidenceIds: z.array(evidenceIdSchema).max(100),
  explanation: z.string().trim().min(1).max(1_000),
  impact: qualificationEvidenceGapImpactSchema,
  suggestedEvidenceType: z.string().trim().min(1).max(128).optional(),
  derivation: z.object({
    ruleId: z.string().trim().min(1).max(128),
    inputEvidenceIds: z.array(evidenceIdSchema).max(100),
  }).strict().optional(),
  contradiction: z.object({
    evidenceIds: z.array(evidenceIdSchema).min(2).max(100),
    reason: z.string().trim().min(1).max(1_000),
  }).strict().optional(),
}).strict().superRefine((signal, context) => {
  if ((signal.state === 'OBSERVED' || signal.state === 'INFERRED') && signal.value === undefined) {
    context.addIssue({ code: 'custom', path: ['value'], message: `${signal.state} facts require a value` })
  }
  if (signal.state === 'OBSERVED' && signal.evidenceIds.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceIds'], message: 'OBSERVED facts require evidence' })
  }
  if (signal.state === 'CONTRADICTED' && !signal.contradiction) {
    context.addIssue({ code: 'custom', path: ['contradiction'], message: 'CONTRADICTED facts require contradiction metadata' })
  }
})

const conflictSchema = z.object({
  field: z.string().trim().min(1).max(128),
  severity: z.enum(['low', 'medium', 'high']),
  resolution: z.enum(['visible', 'needs_enrichment', 'irreconcilable']),
  evidenceIds: z.array(evidenceIdSchema).min(2).max(100),
  explanation: z.string().trim().min(1).max(1_000),
}).strict()

const productSignalsSchema = z.object({
  productIdentity: qualificationV21SignalSchema,
  technicalCompatibility: qualificationV21SignalSchema,
  applicationCompatibility: qualificationV21SignalSchema,
  buyerArchetype: qualificationV21SignalSchema,
  commercialCompatibility: qualificationV21SignalSchema,
  operationalCompatibility: qualificationV21SignalSchema,
  missingRequiredCapability: qualificationV21SignalSchema,
  excludedBuyerType: qualificationV21SignalSchema,
  unsupportedMarket: qualificationV21SignalSchema,
  explicitProductMismatch: qualificationV21SignalSchema,
}).strict()

const timingSignalsSchema = z.object({
  shipmentRecency: qualificationV21SignalSchema,
  frequencyTrend: qualificationV21SignalSchema,
  replenishmentCadence: qualificationV21SignalSchema,
  sourcingTrigger: qualificationV21SignalSchema,
  supplierChangePotential: qualificationV21SignalSchema,
}).strict()

const identitySignalsSchema = z.object({
  providerIdentifiers: qualificationV21SignalSchema,
  nameAgreement: qualificationV21SignalSchema,
  domainAgreement: qualificationV21SignalSchema,
  phoneAgreement: qualificationV21SignalSchema,
  addressAgreement: qualificationV21SignalSchema,
  geographyAgreement: qualificationV21SignalSchema,
  operatingStatus: qualificationV21SignalSchema,
  websiteOwnership: qualificationV21SignalSchema,
  businessCategory: qualificationV21SignalSchema,
  businessClosed: qualificationV21SignalSchema,
  conflicts: z.array(conflictSchema).max(50),
}).strict()

const contactSignalsSchema = z.object({
  present: z.boolean(),
  purchasingInfluence: qualificationV21SignalSchema,
  seniority: qualificationV21SignalSchema,
  employmentDomainMatch: qualificationV21SignalSchema,
  verifiedReachableChannels: qualificationV21SignalSchema,
  freshness: qualificationV21SignalSchema,
  corroboration: qualificationV21SignalSchema,
}).strict()

const complianceSignalsSchema = z.object({
  suppressed: qualificationV21SignalSchema,
  hardBounce: qualificationV21SignalSchema,
  complaint: qualificationV21SignalSchema,
  prohibitedOutreach: qualificationV21SignalSchema,
}).strict()

export const qualificationV21InputSchema = z.object({
  tenantId: z.string().trim().min(1).max(128),
  companyId: z.string().trim().min(1).max(256),
  productId: z.string().trim().min(1).max(256),
  productQualificationProfileVersion: z.string().trim().min(1).max(128),
  productQualificationProfileFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  evaluatedAt: dateTimeSchema,
  evidence: z.array(qualificationV2EvidenceSchema).max(5_000),
  signals: z.object({
    buyerProductFit: productSignalsSchema,
    purchaseTiming: timingSignalsSchema,
    companyIdentity: identitySignalsSchema,
    contactConfidence: contactSignalsSchema,
    compliance: complianceSignalsSchema,
  }).strict(),
}).strict()

const ignoredEvidenceSchema = z.object({
  id: evidenceIdSchema,
  reason: z.enum(['MISSING_REFERENCE', 'EXPIRED', 'CONTRADICTED', 'NOT_APPLICABLE']),
}).strict()

const componentResultSchema = z.object({
  key: z.string().trim().min(1).max(128),
  state: qualificationFactStateSchema,
  score: boundedScoreSchema.nullable(),
  maxScore: boundedScoreSchema,
  coverage: boundedScoreSchema,
  confidence: boundedScoreSchema,
  evidenceRefs: z.array(evidenceIdSchema),
  ignoredEvidence: z.array(ignoredEvidenceSchema),
  explanation: z.string().trim().min(1).max(1_000),
}).strict()

const dimensionResultSchema = z.object({
  score: boundedScoreSchema.nullable(),
  coverage: boundedScoreSchema,
  confidence: boundedScoreSchema,
  components: z.array(componentResultSchema).min(1),
  evidenceRefs: z.array(evidenceIdSchema),
  ignoredEvidence: z.array(ignoredEvidenceSchema),
}).strict()

const evidenceGapSchema = z.object({
  criterion: z.string().trim().min(1).max(128),
  pillar: z.enum(['buyerProductFit', 'purchaseTiming', 'companyIdentity', 'contactConfidence']),
  state: z.enum(['UNKNOWN', 'CONTRADICTED', 'STALE']),
  impact: qualificationEvidenceGapImpactSchema,
  reason: z.string().trim().min(1).max(1_000),
  suggestedEvidenceType: z.string().trim().min(1).max(128).optional(),
  evidenceRefs: z.array(evidenceIdSchema),
}).strict()

const hardGateSchema = z.object({
  key: z.string().trim().min(1).max(128),
  passed: z.boolean(),
  required: z.number().finite().nullable(),
  actual: z.number().finite().nullable(),
  explanation: z.string().trim().min(1).max(1_000),
}).strict()

export const qualificationV21ResultSchema = z.object({
  decision: qualificationV2DecisionSchema,
  decisionConfidence: z.enum(['HIGH', 'MEDIUM', 'LOW']),
  scoringModelVersion: z.literal('qualification-v2.1/2.1.0'),
  scoringModelFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  productQualificationProfileVersion: z.string().trim().min(1).max(128),
  productQualificationProfileFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  evaluatedAt: dateTimeSchema,
  inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  dimensions: z.object({
    buyerProductFit: dimensionResultSchema,
    purchaseTiming: dimensionResultSchema,
    companyIdentity: dimensionResultSchema,
    contactConfidence: dimensionResultSchema,
  }).strict(),
  overall: z.object({
    qualificationStrength: boundedScoreSchema.nullable(),
    evidenceCoverage: boundedScoreSchema,
    evidenceConfidence: boundedScoreSchema,
  }).strict(),
  hardGates: z.array(hardGateSchema),
  hardFailureFacts: z.array(z.string().trim().min(1).max(128)),
  conflicts: z.array(conflictSchema),
  evidenceGaps: z.array(evidenceGapSchema),
  supportingEvidenceRefs: z.array(evidenceIdSchema),
  ignoredEvidence: z.array(ignoredEvidenceSchema),
  reasons: z.array(z.string().trim().min(1).max(1_000)),
  warnings: z.array(z.string().trim().min(1).max(1_000)),
}).strict()

export type QualificationFactState = z.infer<typeof qualificationFactStateSchema>
export type QualificationV21Signal = z.infer<typeof qualificationV21SignalSchema>
export type QualificationV21Input = z.infer<typeof qualificationV21InputSchema>
export type QualificationV21Result = z.infer<typeof qualificationV21ResultSchema>
export type QualificationV21EvidenceGap = QualificationV21Result['evidenceGaps'][number]

/**
 * The canonical V2.1 input normalizer is shared by the evaluator and runtime
 * contract boundary.  Keeping this function beside the authoritative input
 * schema prevents a consumer from hashing an uncanonical raw snapshot while
 * avoiding a second implementation of the model's ordering semantics.
 */
export function canonicalizeQualificationV21Input(rawInput: QualificationV21Input): QualificationV21Input {
  const parsed = qualificationV21InputSchema.safeParse(rawInput)
  if (!parsed.success) throw new Error('QUALIFICATION_V21_INVALID_INPUT')
  const input = parsed.data
  const signal = (value: QualificationV21Signal): QualificationV21Signal => ({
    ...value,
    evidenceIds: uniqueSorted(value.evidenceIds),
    ...(value.derivation ? { derivation: { ...value.derivation, inputEvidenceIds: uniqueSorted(value.derivation.inputEvidenceIds) } } : {}),
    ...(value.contradiction ? { contradiction: { ...value.contradiction, evidenceIds: uniqueSorted(value.contradiction.evidenceIds) } } : {}),
  })
  const mapSignals = <T extends Record<string, unknown>>(values: T): T => Object.fromEntries(Object.entries(values).map(([key, value]) => [
    key,
    isSignal(value) ? signal(value) : value,
  ])) as T
  return {
    ...input,
    evidence: [...input.evidence].sort((left, right) => compareUtf16CodeUnits(left.id, right.id)),
    signals: {
      buyerProductFit: mapSignals(input.signals.buyerProductFit),
      purchaseTiming: mapSignals(input.signals.purchaseTiming),
      companyIdentity: {
        ...mapSignals(input.signals.companyIdentity),
        conflicts: [...input.signals.companyIdentity.conflicts]
          .map((conflict) => ({ ...conflict, evidenceIds: uniqueSorted(conflict.evidenceIds) }))
          .sort((left, right) => compareUtf16CodeUnits(left.field, right.field) || compareUtf16CodeUnits(left.explanation, right.explanation)),
      },
      contactConfidence: mapSignals(input.signals.contactConfidence),
      compliance: mapSignals(input.signals.compliance),
    },
  }
}

function isSignal(value: unknown): value is QualificationV21Signal {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && 'state' in value && 'evidenceIds' in value)
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16CodeUnits)
}

/** Explicit UTF-16 code-unit ordering for every fingerprint-affecting path. */
function compareUtf16CodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
