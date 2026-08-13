import {
  qualificationV2EvidenceSchema,
  type QualificationFactState,
  type QualificationV21Input,
  type QualificationV21Result,
  type QualificationV21Signal,
  type QualificationV2Evidence,
} from '@aivoya/contracts'

/**
 * The V2.1 company-identity component order and weights are a versioned
 * semantic boundary. Keep this tuple byte-for-byte compatible with the
 * historical evaluator; consumers must not re-declare a second table.
 */
export const QUALIFICATION_V21_COMPANY_IDENTITY_COMPONENTS = Object.freeze([
  ['provider_identifiers', 15, 'providerIdentifiers'],
  ['name_agreement', 10, 'nameAgreement'],
  ['domain_agreement', 20, 'domainAgreement'],
  ['phone_agreement', 10, 'phoneAgreement'],
  ['address_agreement', 10, 'addressAgreement'],
  ['geography_agreement', 5, 'geographyAgreement'],
  ['operating_status', 15, 'operatingStatus'],
  ['website_ownership', 10, 'websiteOwnership'],
  ['business_category', 5, 'businessCategory'],
] as const)

type CompanyIdentitySignals = QualificationV21Input['signals']['companyIdentity']
type CompanyIdentityDimension = QualificationV21Result['dimensions']['companyIdentity']
type ComponentResult = CompanyIdentityDimension['components'][number]
type IgnoredEvidence = ComponentResult['ignoredEvidence'][number]

export interface CompanyIdentityEvaluationInput {
  tenantId: string
  evaluatedAt: string
  evidence: readonly QualificationV2Evidence[]
  signals: CompanyIdentitySignals
}

/**
 * Evaluate only the V2.1 company-identity pillar.
 *
 * The complete Qualification V2.1 evaluator supplies already-validated
 * evidence and calls `scoreCompanyIdentityV21` below. This public wrapper is
 * intentionally small and read-only so discovery/verification can reuse the
 * exact same state, expiry, confidence, and component semantics without
 * constructing unrelated product/contact pillars.
 */
export function evaluateCompanyIdentityV21(input: CompanyIdentityEvaluationInput): CompanyIdentityDimension {
  const tenantId = input.tenantId.trim()
  const evidence = input.evidence.map((record) => qualificationV2EvidenceSchema.parse(record))
  const mismatches = evidence.filter(({ tenantId: evidenceTenant }) => evidenceTenant !== tenantId).map(({ id }) => id)
  if (mismatches.length > 0) throw new CompanyIdentityEvaluationError('TENANT_EVIDENCE_MISMATCH', mismatches)
  const duplicateIds = duplicates(evidence.map(({ id }) => id))
  if (duplicateIds.length > 0) throw new CompanyIdentityEvaluationError('DUPLICATE_EVIDENCE_ID', duplicateIds)
  const evaluatedAt = Date.parse(input.evaluatedAt)
  if (!Number.isFinite(evaluatedAt)) throw new CompanyIdentityEvaluationError('INVALID_EVALUATED_AT')
  const evidenceById = new Map(evidence.map((record) => [record.id, record]))
  const expiredIds = new Set(evidence
    .filter(({ expiresAt }) => expiresAt !== undefined && Date.parse(expiresAt) < evaluatedAt)
    .map(({ id }) => id))
  return scoreCompanyIdentityV21(input.signals, evidenceById, expiredIds)
}

/** Alias used by qualification adapters that name the full model explicitly. */
export const evaluateQualificationV21CompanyIdentity = evaluateCompanyIdentityV21

/**
 * Score a parsed identity signal set against the exact evidence index used by
 * Qualification V2.1. This is exported for the full evaluator delegation and
 * deliberately accepts the caller's expiry set to avoid changing its input
 * validation or canonicalization order.
 */
export function scoreCompanyIdentityV21(
  signals: CompanyIdentitySignals,
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>,
  expiredIds: ReadonlySet<string>,
): CompanyIdentityDimension {
  const components = QUALIFICATION_V21_COMPANY_IDENTITY_COMPONENTS.map(([key, maxScore, property]) =>
    scoreComponent(key, maxScore, signals[property as keyof CompanyIdentitySignals] as QualificationV21Signal, evidenceById, expiredIds))
  const applicable = components.filter(({ state }) => state !== 'NOT_APPLICABLE')
  const known = applicable.filter(({ state }) => state === 'OBSERVED' || state === 'INFERRED')
  const covered = applicable.filter(({ coverage }) => coverage === 100)
  const knownMax = sum(known.map(({ maxScore }) => maxScore))
  const applicableMax = sum(applicable.map(({ maxScore }) => maxScore))
  const coveredMax = sum(covered.map(({ maxScore }) => maxScore))
  return {
    score: knownMax ? round(sum(known.map(({ score }) => score ?? 0)) / knownMax * 100) : null,
    coverage: applicableMax ? round(coveredMax / applicableMax * 100) : 100,
    confidence: coveredMax ? round(sum(covered.map(({ confidence, maxScore }) => confidence * maxScore)) / coveredMax) : 0,
    components,
    evidenceRefs: uniqueSorted(components.flatMap(({ evidenceRefs }) => evidenceRefs)),
    ignoredEvidence: uniqueIgnored(components.flatMap(({ ignoredEvidence }) => ignoredEvidence)),
  }
}

export class CompanyIdentityEvaluationError extends Error {
  constructor(
    readonly code: 'TENANT_EVIDENCE_MISMATCH' | 'DUPLICATE_EVIDENCE_ID' | 'INVALID_EVALUATED_AT',
    readonly evidenceIds: readonly string[] = [],
  ) {
    super(`${code}${evidenceIds.length > 0 ? `: ${[...evidenceIds].sort().join(',')}` : ''}`)
    this.name = 'CompanyIdentityEvaluationError'
  }
}

function scoreComponent(
  key: string,
  maxScore: number,
  signal: QualificationV21Signal,
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>,
  expiredIds: ReadonlySet<string>,
): ComponentResult {
  const refs = resolveEvidence(signal.evidenceIds, evidenceById, expiredIds)
  const state = effectiveState(signal.state, refs)
  const known = state === 'OBSERVED' || state === 'INFERRED'
  const covered = known || state === 'CONTRADICTED'
  const baseConfidence = refs.active.length
    ? average(refs.active.map((id) => evidenceById.get(id)!.confidence)) * 100
    : 0
  return {
    key,
    state,
    score: known ? round((signal.value ?? 0) * maxScore) : null,
    maxScore,
    coverage: covered ? 100 : state === 'NOT_APPLICABLE' ? 100 : 0,
    confidence: state === 'INFERRED' ? round(baseConfidence * 0.85) : state === 'OBSERVED' ? round(baseConfidence) : 0,
    evidenceRefs: refs.active,
    ignoredEvidence: state === 'NOT_APPLICABLE'
      ? uniqueIgnored([...refs.ignored, ...refs.active.map((id) => ({ id, reason: 'NOT_APPLICABLE' as const }))])
      : state === 'CONTRADICTED'
        ? uniqueIgnored([...refs.ignored, ...refs.active.map((id) => ({ id, reason: 'CONTRADICTED' as const }))])
        : state === 'STALE'
          ? uniqueIgnored([...refs.ignored, ...refs.active.map((id) => ({ id, reason: 'EXPIRED' as const }))])
        : refs.ignored,
    explanation: signal.explanation,
  }
}

function resolveEvidence(
  ids: readonly string[],
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>,
  expiredIds: ReadonlySet<string>,
): { active: string[]; ignored: IgnoredEvidence[] } {
  const active: string[] = []
  const ignored: IgnoredEvidence[] = []
  for (const id of uniqueSorted(ids)) {
    if (!evidenceById.has(id)) ignored.push({ id, reason: 'MISSING_REFERENCE' })
    else if (expiredIds.has(id)) ignored.push({ id, reason: 'EXPIRED' })
    else active.push(id)
  }
  return { active, ignored }
}

function effectiveState(
  declared: QualificationFactState,
  refs: ReturnType<typeof resolveEvidence>,
): QualificationFactState {
  if (declared === 'UNKNOWN' || declared === 'CONTRADICTED' || declared === 'STALE' || declared === 'NOT_APPLICABLE') return declared
  if (refs.active.length) return declared
  if (refs.ignored.some(({ reason }) => reason === 'EXPIRED')) return 'STALE'
  return 'UNKNOWN'
}

function uniqueIgnored(values: readonly IgnoredEvidence[]): IgnoredEvidence[] {
  return [...new Map(values.map((value) => [`${value.id}:${value.reason}`, value])).values()]
    .sort((left, right) => left.id.localeCompare(right.id) || left.reason.localeCompare(right.reason))
}

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const duplicate = new Set<string>()
  for (const value of values) {
    if (seen.has(value)) duplicate.add(value)
    seen.add(value)
  }
  return uniqueSorted([...duplicate])
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}

function average(values: readonly number[]): number {
  return values.length ? sum(values) / values.length : 0
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0)
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}
