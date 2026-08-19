import { createHash } from 'node:crypto'

import {
  OPPORTUNITY_VALUE_METRICS,
  opportunityValueBasisSchema,
  opportunityValueRangeSchema,
  opportunityValueResultSchema,
  type OpportunityValueBasis,
  type OpportunityValueRange,
  type OpportunityValueResult,
} from '@aivoya/contracts'

type OpportunityValueMetric = (typeof OPPORTUNITY_VALUE_METRICS)[number]
type AssertionState = 'OBSERVED' | 'INFERRED' | 'NOT_APPLICABLE'

export interface OpportunityValueEvidence {
  id: string
  tenantId: string
  structured: boolean
  confidence: number
  observedAt: string
  expiresAt?: string
}

export interface OpportunityValueAssertion {
  state: AssertionState
  basis?: OpportunityValueBasis
  lowerBound?: number
  upperBound?: number
  evidenceRefs: string[]
  reason: string
  derivation?: {
    ruleId: string
    inputEvidenceRefs: string[]
  }
}

export interface ResolveOpportunityValueRangesInput {
  tenantId: string
  buyerCompanyId: string
  productProfile: {
    productId: string
    profileVersion: string
    profileFingerprint: string
  }
  evaluatedAt: string
  evidence: OpportunityValueEvidence[]
  assertions: Partial<Record<OpportunityValueMetric, OpportunityValueAssertion[]>>
}

interface NormalizedAssertion {
  state: AssertionState
  basis?: OpportunityValueBasis
  lowerBound?: number
  upperBound?: number
  evidenceRefs: string[]
  reason: string
  derivation?: {
    ruleId: string
    inputEvidenceRefs: string[]
  }
  confidence?: number
  stale: boolean
}

const MODEL_VERSION = 'opportunity-value/evidence-ranges-v1' as const
const INTERSECTION_RULE = 'opportunity-value/intersect-compatible-ranges-v1'
const METRIC_TO_KEY = {
  ANNUAL_CATEGORY_DEMAND: 'annualCategoryDemand',
  PROBABLE_ORDER_SIZE: 'probableOrderSize',
  REPEAT_PURCHASE_FREQUENCY: 'repeatPurchaseFrequency',
  SELLER_ADDRESSABLE_SHARE: 'sellerAddressableShare',
} as const satisfies Record<OpportunityValueMetric, keyof OpportunityValueResult['ranges']>
const IMPACT = {
  ANNUAL_CATEGORY_DEMAND: 'HIGH',
  PROBABLE_ORDER_SIZE: 'HIGH',
  REPEAT_PURCHASE_FREQUENCY: 'MEDIUM',
  SELLER_ADDRESSABLE_SHARE: 'HIGH',
} as const satisfies Record<OpportunityValueMetric, 'HIGH' | 'MEDIUM' | 'LOW'>
const SUGGESTED_EVIDENCE = {
  ANNUAL_CATEGORY_DEMAND: 'structured_annual_category_demand_range',
  PROBABLE_ORDER_SIZE: 'structured_order_size_range',
  REPEAT_PURCHASE_FREQUENCY: 'structured_completed_order_cadence',
  SELLER_ADDRESSABLE_SHARE: 'structured_capacity_and_demand_bounds',
} as const satisfies Record<OpportunityValueMetric, string>
const DEFAULT_LIMITATIONS = {
  ANNUAL_CATEGORY_DEMAND: 'The range covers evidenced category demand only; provider coverage may be incomplete.',
  PROBABLE_ORDER_SIZE: 'The range does not guarantee the size of a future order.',
  REPEAT_PURCHASE_FREQUENCY: 'The range describes evidenced cadence and is not a purchase probability.',
  SELLER_ADDRESSABLE_SHARE: 'The range is not a committed allocation or won share.',
} as const satisfies Record<OpportunityValueMetric, string>
const MODEL_FINGERPRINT = sha256(canonicalJson({
  modelVersion: MODEL_VERSION,
  metrics: OPPORTUNITY_VALUE_METRICS,
  resolution: 'intersection_of_compatible_active_intervals',
  confidence: 'minimum_supporting_evidence_confidence',
  incompatibleBasis: 'contradicted',
  stale: 'caller_supplied_evaluation_timestamp',
  pointEstimate: 'forbidden',
}))

export class OpportunityValueError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OpportunityValueError'
  }
}

export function resolveOpportunityValueRanges(
  input: ResolveOpportunityValueRangesInput,
): OpportunityValueResult {
  const tenantId = requiredText(input.tenantId, 'tenantId')
  const buyerCompanyId = requiredText(input.buyerCompanyId, 'buyerCompanyId')
  const productProfile = {
    productId: requiredText(input.productProfile.productId, 'productProfile.productId'),
    profileVersion: requiredText(input.productProfile.profileVersion, 'productProfile.profileVersion'),
    profileFingerprint: normalizeFingerprint(input.productProfile.profileFingerprint),
  }
  const evaluatedAt = parseDateTime(input.evaluatedAt, 'evaluatedAt')
  const normalizedEvidence = normalizeEvidence(input.evidence, tenantId, evaluatedAt)
  const evidenceById = new Map(normalizedEvidence.map((item) => [item.id, item]))
  const warnings = new Set<string>()
  const normalizedAssertions = Object.fromEntries(OPPORTUNITY_VALUE_METRICS.map((metric) => [
    metric,
    normalizeAssertions(metric, input.assertions[metric] ?? [], evidenceById, evaluatedAt, warnings),
  ])) as Record<OpportunityValueMetric, NormalizedAssertion[]>

  const resolved = Object.fromEntries(OPPORTUNITY_VALUE_METRICS.map((metric) => [
    METRIC_TO_KEY[metric],
    resolveMetric(metric, normalizedAssertions[metric], warnings),
  ])) as OpportunityValueResult['ranges']

  const evidenceGaps = OPPORTUNITY_VALUE_METRICS.flatMap((metric) => {
    const range = resolved[METRIC_TO_KEY[metric]]
    if (range.state !== 'UNKNOWN' && range.state !== 'CONTRADICTED' && range.state !== 'STALE') return []
    return [{
      metric,
      state: range.state,
      impact: IMPACT[metric],
      reason: range.reason,
      suggestedEvidenceType: SUGGESTED_EVIDENCE[metric],
    }]
  })

  const inputFingerprint = sha256(canonicalJson({
    tenantId,
    buyerCompanyId,
    productProfile,
    evaluatedAt: evaluatedAt.toISOString(),
    evidence: normalizedEvidence,
    assertions: normalizedAssertions,
  }))

  return opportunityValueResultSchema.parse({
    modelVersion: MODEL_VERSION,
    modelFingerprint: MODEL_FINGERPRINT,
    inputFingerprint,
    tenantId,
    buyerCompanyId,
    productProfile,
    evaluatedAt: evaluatedAt.toISOString(),
    ranges: resolved,
    evidenceGaps,
    warnings: uniqueSorted([...warnings]),
  })
}

function normalizeEvidence(
  evidence: readonly OpportunityValueEvidence[],
  tenantId: string,
  evaluatedAt: Date,
): OpportunityValueEvidence[] {
  const duplicateIds = duplicates(evidence.map((item) => item.id.trim()))
  if (duplicateIds.length > 0) {
    throw new OpportunityValueError(`Duplicate evidence ids are not allowed: ${duplicateIds.join(', ')}`)
  }

  return evidence.map((item) => {
    const id = requiredText(item.id, 'evidence.id')
    if (requiredText(item.tenantId, `evidence ${id} tenantId`) !== tenantId) {
      throw new OpportunityValueError(`Evidence ${id} belongs to another tenant`)
    }
    if (!item.structured) {
      throw new OpportunityValueError(`Evidence ${id} must be structured`)
    }
    if (!Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1) {
      throw new OpportunityValueError(`Evidence ${id} confidence must be between zero and one`)
    }
    const observedAt = parseDateTime(item.observedAt, `evidence ${id} observedAt`)
    if (observedAt.getTime() > evaluatedAt.getTime()) {
      throw new OpportunityValueError(`Evidence ${id} was observed after evaluation`)
    }
    const expiresAt = item.expiresAt ? parseDateTime(item.expiresAt, `evidence ${id} expiresAt`) : undefined
    if (expiresAt && expiresAt.getTime() < observedAt.getTime()) {
      throw new OpportunityValueError(`Evidence ${id} expires before it was observed`)
    }
    return {
      id,
      tenantId,
      structured: true,
      confidence: rounded(item.confidence),
      observedAt: observedAt.toISOString(),
      ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}),
    }
  }).sort((left, right) => compareUtf16CodeUnits(left.id, right.id))
}

function normalizeAssertions(
  metric: OpportunityValueMetric,
  assertions: readonly OpportunityValueAssertion[],
  evidenceById: ReadonlyMap<string, OpportunityValueEvidence>,
  evaluatedAt: Date,
  warnings: Set<string>,
): NormalizedAssertion[] {
  return assertions.map((assertion, index) => {
    const reason = requiredText(assertion.reason, `${metric}[${index}].reason`)
    const declaredRefs = uniqueSorted(assertion.evidenceRefs)
    const derivation = assertion.derivation ? {
      ruleId: requiredText(assertion.derivation.ruleId, `${metric}[${index}].derivation.ruleId`),
      inputEvidenceRefs: uniqueSorted(assertion.derivation.inputEvidenceRefs),
    } : undefined
    const evidenceRefs = uniqueSorted([
      ...declaredRefs,
      ...(derivation?.inputEvidenceRefs ?? []),
    ])

    if (assertion.state === 'NOT_APPLICABLE') {
      if (assertion.basis || assertion.lowerBound !== undefined || assertion.upperBound !== undefined || assertion.derivation) {
        throw new OpportunityValueError(`${metric}[${index}] NOT_APPLICABLE cannot carry bounds or derivation`)
      }
      validateResolvedEvidence(evidenceRefs, evidenceById, metric, index)
      return { state: 'NOT_APPLICABLE' as const, evidenceRefs, reason, stale: false }
    }

    if (!assertion.basis || assertion.lowerBound === undefined || assertion.upperBound === undefined) {
      throw new OpportunityValueError(`${metric}[${index}] requires basis and both range bounds`)
    }
    if (evidenceRefs.length === 0) {
      throw new OpportunityValueError(`${metric}[${index}] requires structured evidence`)
    }
    validateResolvedEvidence(evidenceRefs, evidenceById, metric, index)

    const basis = opportunityValueBasisSchema.parse(canonicalBasis(assertion.basis))
    const confidence = minimum(evidenceRefs.map((ref) => evidenceById.get(ref)!.confidence))
    const staleRefs = evidenceRefs.filter((ref) => {
      const expiry = evidenceById.get(ref)!.expiresAt
      return Boolean(expiry && new Date(expiry).getTime() <= evaluatedAt.getTime())
    })
    const stale = staleRefs.length === evidenceRefs.length
    if (!stale && staleRefs.length > 0) {
      warnings.add(`${metric}: assertion_ignored_stale_evidence ${staleRefs.join(',')}`)
    }

    const candidate = {
      metric,
      state: assertion.state,
      basis,
      lowerBound: assertion.lowerBound,
      upperBound: assertion.upperBound,
      confidence,
      evidenceRefs,
      reason,
      limitations: [DEFAULT_LIMITATIONS[metric]],
      ...(derivation ? { derivation } : {}),
    }
    opportunityValueRangeSchema.parse(candidate)

    return {
      state: assertion.state,
      basis,
      lowerBound: assertion.lowerBound,
      upperBound: assertion.upperBound,
      evidenceRefs,
      reason,
      ...(derivation ? { derivation } : {}),
      confidence,
      stale,
    }
  }).sort(compareAssertions)
}

function resolveMetric(
  metric: OpportunityValueMetric,
  assertions: readonly NormalizedAssertion[],
  warnings: Set<string>,
): OpportunityValueRange {
  if (assertions.length === 0) return unknownRange(metric)

  const applicable = assertions.filter((assertion) => assertion.state !== 'NOT_APPLICABLE')
  if (applicable.length === 0) {
    return opportunityValueRangeSchema.parse({
      metric,
      state: 'NOT_APPLICABLE',
      evidenceRefs: uniqueSorted(assertions.flatMap((assertion) => assertion.evidenceRefs)),
      reason: uniqueSorted(assertions.map((assertion) => assertion.reason)).join('; '),
      limitations: [DEFAULT_LIMITATIONS[metric]],
    })
  }
  if (applicable.length !== assertions.length) {
    warnings.add(`${metric}: ignored_not_applicable_assertion_because_range_evidence_exists`)
  }

  const active = applicable.filter((assertion) => !assertion.stale)
  const stale = applicable.filter((assertion) => assertion.stale)
  if (active.length > 0 && stale.length > 0) {
    warnings.add(`${metric}: ignored_stale_evidence ${uniqueSorted(stale.flatMap((item) => item.evidenceRefs)).join(',')}`)
  }
  if (active.length > 0) return resolveCompatibleRanges(metric, active, warnings, false)
  return resolveCompatibleRanges(metric, stale, warnings, true)
}

function resolveCompatibleRanges(
  metric: OpportunityValueMetric,
  assertions: readonly NormalizedAssertion[],
  warnings: Set<string>,
  stale: boolean,
): OpportunityValueRange {
  const basisKeys = uniqueSorted(assertions.map((assertion) => basisKey(assertion.basis!)))
  const lowerBound = Math.max(...assertions.map((assertion) => assertion.lowerBound!))
  const upperBound = Math.min(...assertions.map((assertion) => assertion.upperBound!))
  if (basisKeys.length !== 1 || lowerBound > upperBound) {
    const reason = basisKeys.length !== 1
      ? `${metric}: incompatible unit, currency, or basis cannot be converted automatically`
      : `${metric}: evidence-supported intervals do not overlap`
    warnings.add(reason)
    return contradictedRange(metric, assertions, reason)
  }

  const evidenceRefs = uniqueSorted(assertions.flatMap((assertion) => assertion.evidenceRefs))
  const inferred = !stale && (assertions.length > 1 || assertions.some((assertion) => assertion.state === 'INFERRED'))
  const derivation = inferred ? {
    ruleId: assertions.length > 1 ? INTERSECTION_RULE : assertions[0]!.derivation!.ruleId,
    inputEvidenceRefs: evidenceRefs,
  } : undefined
  const reason = assertions.length === 1
    ? assertions[0]!.reason
    : `Compatible evidence ranges intersect; source reasons: ${uniqueSorted(assertions.map((item) => item.reason)).join('; ')}`
  const limitations = uniqueSorted([
    DEFAULT_LIMITATIONS[metric],
    'No point estimate is produced from the interval.',
    ...(assertions.length > 1 ? ['The resolved bounds are the deterministic intersection of compatible source intervals.'] : []),
  ])

  return opportunityValueRangeSchema.parse({
    metric,
    state: stale ? 'STALE' : inferred ? 'INFERRED' : 'OBSERVED',
    basis: assertions[0]!.basis,
    lowerBound,
    upperBound,
    confidence: minimum(assertions.map((assertion) => assertion.confidence!)),
    evidenceRefs,
    reason,
    limitations,
    ...(derivation ? { derivation } : {}),
  })
}

function contradictedRange(
  metric: OpportunityValueMetric,
  assertions: readonly NormalizedAssertion[],
  reason: string,
): OpportunityValueRange {
  const evidenceRefs = uniqueSorted(assertions.flatMap((assertion) => assertion.evidenceRefs))
  if (evidenceRefs.length < 2) {
    throw new OpportunityValueError(`${metric}: contradictory ranges require at least two distinct evidence references`)
  }
  return opportunityValueRangeSchema.parse({
    metric,
    state: 'CONTRADICTED',
    evidenceRefs,
    reason,
    limitations: [DEFAULT_LIMITATIONS[metric], 'No range is resolved while evidence conflicts.'],
    contradiction: {
      reason,
      evidenceRefs,
      candidateRanges: assertions.map((assertion) => ({
        basis: assertion.basis!,
        lowerBound: assertion.lowerBound!,
        upperBound: assertion.upperBound!,
        evidenceRefs: assertion.evidenceRefs,
        reason: assertion.reason,
      })),
    },
  })
}

function unknownRange(metric: OpportunityValueMetric): OpportunityValueRange {
  return opportunityValueRangeSchema.parse({
    metric,
    state: 'UNKNOWN',
    evidenceRefs: [],
    reason: `${metric}: no structured range evidence is available`,
    limitations: [DEFAULT_LIMITATIONS[metric], 'No zero or point estimate was synthesized.'],
  })
}

function validateResolvedEvidence(
  evidenceRefs: readonly string[],
  evidenceById: ReadonlyMap<string, OpportunityValueEvidence>,
  metric: OpportunityValueMetric,
  index: number,
): void {
  for (const ref of evidenceRefs) {
    if (!evidenceById.has(ref)) {
      throw new OpportunityValueError(`${metric}[${index}] references missing evidence ${ref}`)
    }
  }
}

function canonicalBasis(basis: OpportunityValueBasis): OpportunityValueBasis {
  return {
    kind: basis.kind,
    ...(basis.unit ? { unit: basis.unit.trim() } : {}),
    ...(basis.currency ? { currency: basis.currency.trim().toUpperCase() } : {}),
  }
}

function basisKey(basis: OpportunityValueBasis): string {
  return canonicalJson(basis)
}

function compareAssertions(left: NormalizedAssertion, right: NormalizedAssertion): number {
  return compareUtf16CodeUnits(canonicalJson(left), canonicalJson(right))
}

function compareUtf16CodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function parseDateTime(value: string, label: string): Date {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) throw new OpportunityValueError(`${label} must be a valid ISO datetime`)
  return parsed
}

function normalizeFingerprint(value: string): string {
  const normalized = value.trim().toLowerCase()
  if (!/^[a-f0-9]{64}$/.test(normalized)) {
    throw new OpportunityValueError('productProfile.profileFingerprint must be a SHA-256 hex value')
  }
  return normalized
}

function requiredText(value: string, label: string): string {
  const normalized = value.trim()
  if (!normalized) throw new OpportunityValueError(`${label} is required`)
  return normalized
}

function minimum(values: readonly number[]): number {
  if (values.length === 0) throw new OpportunityValueError('Cannot calculate confidence without evidence')
  return rounded(Math.min(...values))
}

function rounded(value: number): number {
  return Number(value.toFixed(4))
}

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const value of values) {
    if (seen.has(value)) repeated.add(value)
    seen.add(value)
  }
  return [...repeated].sort(compareUtf16CodeUnits)
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort(compareUtf16CodeUnits)
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
