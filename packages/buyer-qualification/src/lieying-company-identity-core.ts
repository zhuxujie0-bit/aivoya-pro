import type {
  CanonicalCandidateCompany,
  QualificationV2Evidence,
  QualificationV21Result,
} from '@aivoya/contracts'

import {
  QUALIFICATION_V21_MODEL_FINGERPRINT,
  QUALIFICATION_V21_MODEL_VERSION,
} from './qualification-v2-1.js'
import {
  evaluateCompanyIdentityV21,
} from './company-identity-evaluator.js'
import type { CandidateCompanyIdentityMapping } from './candidate-company-identity-mapper.js'

export const LIEYING_IDENTITY_STRENGTH_THRESHOLD = 75
export const LIEYING_HIGH_IMPACT_COMPONENT_KEYS = Object.freeze([
  'provider_identifiers',
  'name_agreement',
  'domain_agreement',
  'operating_status',
] as const)

export type LieyingVerificationState = 'completed' | 'needs_review' | 'stopped'

export interface ExplicitBusinessClosedBlocker {
  readonly state: 'OBSERVED' | 'INFERRED' | 'UNKNOWN' | 'CONTRADICTED' | 'STALE'
  readonly evidenceIds: readonly string[]
  readonly explanation?: string
}

export interface LieyingCompanyIdentityEvaluation {
  readonly candidateId: string
  readonly candidateFingerprint: string
  readonly discoveryRunId: string
  readonly evaluatedAt: string
  readonly resolvedCompanyId?: string
  readonly scoringModelVersion: typeof QUALIFICATION_V21_MODEL_VERSION
  readonly scoringModelFingerprint: string
  readonly identityStrength: number | null
  readonly evidenceCoverage: number
  readonly evidenceConfidence: number
  /** Exact current evidence index built from the evaluated evidence records. */
  readonly activeEvidenceIds?: string[]
  readonly components: QualificationV21Result['dimensions']['companyIdentity']['components']
  readonly conflicts: QualificationV21Result['conflicts']
  readonly evidenceGaps: Array<{
    criterion: string
    state: 'UNKNOWN' | 'CONTRADICTED' | 'STALE'
    impact: 'HIGH' | 'MEDIUM' | 'LOW'
    reason: string
    evidenceRefs: string[]
  }>
  readonly supportingEvidenceIds: string[]
  readonly ignoredEvidenceIds: string[]
  readonly unmappedFacts: Array<{
    key: string
    state: CandidateCompanyIdentityMapping['unmappedFacts'][number]['state']
    evidenceRefs: string[]
    explanation: string
  }>
  readonly warnings: string[]
  readonly explicitBusinessClosed?: ExplicitBusinessClosedBlocker
}

export interface LieyingCompanyIdentityDecision {
  readonly status: LieyingVerificationState
  readonly evaluation: LieyingCompanyIdentityEvaluation
  readonly reviewReasons: string[]
}

export interface EvaluateLieyingCompanyIdentityInput {
  readonly candidate: CanonicalCandidateCompany
  readonly mapping: CandidateCompanyIdentityMapping
  readonly evidence: readonly QualificationV2Evidence[]
  readonly evaluatedAt: string
  readonly explicitBusinessClosed?: ExplicitBusinessClosedBlocker
}

/**
 * Compose the accepted Candidate mapper with the shared V2.1 evaluator. This
 * function contains no persistence, Provider, handoff, or Company mutation.
 */
export function evaluateLieyingCompanyIdentity(
  input: EvaluateLieyingCompanyIdentityInput,
): LieyingCompanyIdentityEvaluation {
  const dimension = evaluateCompanyIdentityV21({
    tenantId: input.mapping.tenantId,
    evaluatedAt: input.evaluatedAt,
    evidence: input.evidence,
    signals: input.mapping.signals,
  })
  const evidenceGaps = dimension.components
    .filter(({ state }) => state === 'UNKNOWN' || state === 'CONTRADICTED' || state === 'STALE')
    .map((component) => ({
      criterion: component.key,
      state: component.state as 'UNKNOWN' | 'CONTRADICTED' | 'STALE',
      impact: highImpact(component.key) ? 'HIGH' as const : component.maxScore >= 10 ? 'MEDIUM' as const : 'LOW' as const,
      reason: component.state === 'STALE'
        ? 'Identity evidence is stale or expired.'
        : component.state === 'CONTRADICTED'
          ? 'Identity evidence contains an active contradiction.'
          : 'Identity evidence is missing or unresolved.',
      evidenceRefs: [...component.evidenceRefs],
    }))
  const ignoredEvidenceIds = uniqueSorted(dimension.ignoredEvidence.map(({ id }) => id))
  const supportingEvidenceIds = uniqueSorted(dimension.components
    .filter(({ state }) => state === 'OBSERVED' || state === 'INFERRED')
    .flatMap(({ evidenceRefs }) => evidenceRefs))
  const evaluatedAtMs = Date.parse(input.evaluatedAt)
  const activeEvidenceIds = uniqueSorted(input.evidence
    .filter(({ expiresAt }) => {
      if (!expiresAt) return true
      const expiresAtMs = Date.parse(expiresAt)
      return Number.isFinite(expiresAtMs) && expiresAtMs >= evaluatedAtMs
    })
    .map(({ id }) => id))
  return {
    candidateId: input.candidate.id,
    candidateFingerprint: input.candidate.fingerprint,
    discoveryRunId: input.candidate.discoveryRunId,
    evaluatedAt: input.evaluatedAt,
    ...(input.candidate.resolvedCompanyId ? { resolvedCompanyId: input.candidate.resolvedCompanyId } : {}),
    scoringModelVersion: QUALIFICATION_V21_MODEL_VERSION,
    scoringModelFingerprint: QUALIFICATION_V21_MODEL_FINGERPRINT,
    identityStrength: dimension.score,
    evidenceCoverage: dimension.coverage,
    evidenceConfidence: dimension.confidence,
    activeEvidenceIds,
    components: dimension.components,
    conflicts: [...input.mapping.signals.conflicts],
    evidenceGaps,
    supportingEvidenceIds,
    ignoredEvidenceIds,
    unmappedFacts: input.mapping.unmappedFacts.map((fact) => ({
      key: fact.key,
      state: fact.state,
      evidenceRefs: uniqueSorted(fact.evidenceRefs.map(({ rawEvidenceId }) => rawEvidenceId)),
      explanation: fact.explanation,
    })),
    warnings: [...input.mapping.warnings],
    ...(input.explicitBusinessClosed ? { explicitBusinessClosed: input.explicitBusinessClosed } : {}),
  }
}

/** Apply the frozen four-state boundary to one pure identity evaluation. */
export function routeLieyingCompanyIdentity(
  evaluation: LieyingCompanyIdentityEvaluation,
): LieyingCompanyIdentityDecision {
  const reasons: string[] = []
  const activeComponentEvidenceIds = new Set(evaluation.components.flatMap(({ evidenceRefs }) => evidenceRefs))
  // Freshness is only established by evaluateLieyingCompanyIdentity from the
  // actual evidence records. A manually assembled evaluation without that
  // index must fail closed rather than treating component references as fresh.
  const activeEvidenceIds = new Set(evaluation.activeEvidenceIds ?? [])
  const activeBoundaryEvidence = (ids: readonly string[]) => ids.some((id) =>
    activeEvidenceIds.has(id))
  const activeIdentityEvidence = [...activeComponentEvidenceIds].some((id) => activeEvidenceIds.has(id))
  const hasEvidenceBackedConflict = evaluation.conflicts.some(({ evidenceIds }) => activeBoundaryEvidence(evidenceIds))
  const hasEvidenceBackedClosedBlocker = evaluation.explicitBusinessClosed !== undefined
    && activeBoundaryEvidence(evaluation.explicitBusinessClosed.evidenceIds)
  const hasUsableBoundaryEvidence = activeIdentityEvidence || hasEvidenceBackedConflict || hasEvidenceBackedClosedBlocker
  const allEvidenceIgnored = !hasUsableBoundaryEvidence && evaluation.ignoredEvidenceIds.length > 0
  const noUsableIdentityFacts = !hasUsableBoundaryEvidence
  if (allEvidenceIgnored || noUsableIdentityFacts) {
    return { status: 'stopped', evaluation, reviewReasons: [] }
  }

  if (evaluation.identityStrength === null || evaluation.identityStrength < LIEYING_IDENTITY_STRENGTH_THRESHOLD) {
    reasons.push(`identityStrength_below_${LIEYING_IDENTITY_STRENGTH_THRESHOLD}`)
  }
  if (!evaluation.resolvedCompanyId) reasons.push('resolved_company_id_missing')
  if (evaluation.conflicts.some(({ evidenceIds, resolution, severity }) =>
    activeBoundaryEvidence(evidenceIds)
      && (resolution === 'irreconcilable' || (severity === 'high' && resolution !== 'visible')))) {
    reasons.push('blocking_identity_conflict')
  }
  if (evaluation.explicitBusinessClosed
    && activeBoundaryEvidence(evaluation.explicitBusinessClosed.evidenceIds)
    && (evaluation.explicitBusinessClosed.state === 'OBSERVED' || evaluation.explicitBusinessClosed.state === 'INFERRED')) {
    reasons.push('business_closed_assertion')
  }
  if (evaluation.evidenceGaps.some(({ impact }) => impact === 'HIGH')) reasons.push('high_impact_identity_gap')
  if (reasons.length > 0) return { status: 'needs_review', evaluation, reviewReasons: uniqueSorted(reasons) }
  return { status: 'completed', evaluation, reviewReasons: [] }
}

function highImpact(key: string): boolean {
  return (LIEYING_HIGH_IMPACT_COMPONENT_KEYS as readonly string[]).includes(key)
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16CodeUnits)
}

function compareUtf16CodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
