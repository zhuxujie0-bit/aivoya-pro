import { createHash } from 'node:crypto'

import {
  qualificationV21InputSchema,
  qualificationV21ResultSchema,
  type QualificationFactState,
  type QualificationV21EvidenceGap,
  type QualificationV21Input,
  type QualificationV21Result,
  type QualificationV21Signal,
  type QualificationV2Evidence,
} from '@aivoya/contracts'

export const QUALIFICATION_V21_MODEL_VERSION = 'qualification-v2.1/2.1.0' as const

export const QUALIFICATION_V21_PILLAR_WEIGHTS = Object.freeze({
  buyerProductFit: 0.35,
  purchaseTiming: 0.25,
  companyIdentity: 0.20,
  contactConfidence: 0.20,
})

const PRODUCT_COMPONENTS = Object.freeze([
  ['product_identity', 12, 'productIdentity'],
  ['technical_compatibility', 8, 'technicalCompatibility'],
  ['application_compatibility', 5, 'applicationCompatibility'],
  ['buyer_archetype', 5, 'buyerArchetype'],
  ['commercial_compatibility', 3, 'commercialCompatibility'],
  ['operational_compatibility', 2, 'operationalCompatibility'],
] as const)

const PRODUCT_HARD_FACTS = Object.freeze([
  ['missing_required_capability', 'missingRequiredCapability'],
  ['excluded_buyer_type', 'excludedBuyerType'],
  ['unsupported_market', 'unsupportedMarket'],
  ['explicit_product_mismatch', 'explicitProductMismatch'],
] as const)

const TIMING_COMPONENTS = Object.freeze([
  ['shipment_recency', 40, 'shipmentRecency'],
  ['frequency_trend', 25, 'frequencyTrend'],
  ['replenishment_cadence', 15, 'replenishmentCadence'],
  ['sourcing_trigger', 10, 'sourcingTrigger'],
  ['supplier_change_potential', 10, 'supplierChangePotential'],
] as const)

const IDENTITY_COMPONENTS = Object.freeze([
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

const CONTACT_COMPONENTS = Object.freeze([
  ['purchasing_influence', 25, 'purchasingInfluence'],
  ['seniority', 15, 'seniority'],
  ['employment_domain_match', 25, 'employmentDomainMatch'],
  ['verified_reachable_channels', 20, 'verifiedReachableChannels'],
  ['freshness', 10, 'freshness'],
  ['corroboration', 5, 'corroboration'],
] as const)

const MODEL_CONFIGURATION = Object.freeze({
  version: QUALIFICATION_V21_MODEL_VERSION,
  pillarWeights: QUALIFICATION_V21_PILLAR_WEIGHTS,
  product: PRODUCT_COMPONENTS,
  timing: TIMING_COMPONENTS,
  identity: IDENTITY_COMPONENTS,
  contact: CONTACT_COMPONENTS,
  coverage: {
    OBSERVED: 1,
    INFERRED: 1,
    CONTRADICTED: 1,
    UNKNOWN: 0,
    STALE: 0,
    NOT_APPLICABLE: 'excluded',
  },
  inferredConfidenceMultiplier: 0.85,
  decisionConfidence: { highCoverage: 90, mediumCoverage: 60, highConfidence: 80, mediumConfidence: 70 },
})

export const QUALIFICATION_V21_MODEL_FINGERPRINT = sha256(canonicalJson(MODEL_CONFIGURATION))

type ComponentDefinition = readonly [string, number, string]
type Pillar = keyof QualificationV21Result['dimensions']
type DimensionResult = QualificationV21Result['dimensions'][Pillar]
type ComponentResult = DimensionResult['components'][number]
type IgnoredEvidence = QualificationV21Result['ignoredEvidence'][number]

export class QualificationV21InputError extends Error {
  constructor(
    readonly code: 'INVALID_INPUT' | 'TENANT_EVIDENCE_MISMATCH' | 'DUPLICATE_EVIDENCE_ID',
    readonly evidenceIds: readonly string[] = [],
  ) {
    super(`${code}${evidenceIds.length ? `: ${[...evidenceIds].sort().join(',')}` : ''}`)
    this.name = 'QualificationV21InputError'
  }
}

export function evaluateQualificationV21(rawInput: QualificationV21Input): QualificationV21Result {
  const parsed = qualificationV21InputSchema.safeParse(rawInput)
  if (!parsed.success) throw new QualificationV21InputError('INVALID_INPUT')
  const input = canonicalizeQualificationV21Input(parsed.data)
  const tenantMismatches = input.evidence.filter(({ tenantId }) => tenantId !== input.tenantId).map(({ id }) => id)
  if (tenantMismatches.length) throw new QualificationV21InputError('TENANT_EVIDENCE_MISMATCH', tenantMismatches)
  const duplicateIds = duplicates(input.evidence.map(({ id }) => id))
  if (duplicateIds.length) throw new QualificationV21InputError('DUPLICATE_EVIDENCE_ID', duplicateIds)

  const evaluatedAt = Date.parse(input.evaluatedAt)
  const evidenceById = new Map(input.evidence.map((evidence) => [evidence.id, evidence]))
  const expiredIds = new Set(input.evidence
    .filter(({ expiresAt }) => expiresAt !== undefined && Date.parse(expiresAt) < evaluatedAt)
    .map(({ id }) => id))

  const dimensions = {
    buyerProductFit: scoreDimension('buyerProductFit', PRODUCT_COMPONENTS, input.signals.buyerProductFit, evidenceById, expiredIds),
    purchaseTiming: scoreDimension('purchaseTiming', TIMING_COMPONENTS, input.signals.purchaseTiming, evidenceById, expiredIds),
    companyIdentity: scoreDimension('companyIdentity', IDENTITY_COMPONENTS, input.signals.companyIdentity, evidenceById, expiredIds),
    contactConfidence: scoreDimension('contactConfidence', CONTACT_COMPONENTS, input.signals.contactConfidence, evidenceById, expiredIds),
  }
  const auxiliaryGaps = [
    ...PRODUCT_HARD_FACTS.flatMap(([criterion, property]) => gapForSignal('buyerProductFit', criterion, input.signals.buyerProductFit[property], evidenceById, expiredIds)),
    ...gapForSignal('companyIdentity', 'business_closed', input.signals.companyIdentity.businessClosed, evidenceById, expiredIds),
  ]
  const evidenceGaps = [...Object.entries(dimensions).flatMap(([pillar, dimension]) =>
    dimension.components.flatMap((component) => componentGap(pillar as Pillar, component, signalForComponent(input, pillar as Pillar, component.key)))), ...auxiliaryGaps]
    .sort((left, right) => left.pillar.localeCompare(right.pillar) || left.criterion.localeCompare(right.criterion))
  const conflicts = [...input.signals.companyIdentity.conflicts]
  const hardFailureFacts = hardFailures(input, evidenceById, expiredIds, conflicts)
  const overall = {
    qualificationStrength: weightedDimensionMetric(dimensions, 'score'),
    evidenceCoverage: weightedDimensionMetric(dimensions, 'coverage') ?? 0,
    evidenceConfidence: weightedKnownDimensionMetric(dimensions, 'confidence'),
  }
  const blockingConflicts = conflicts.filter(({ resolution }) => resolution !== 'visible')
  const highImpactGaps = evidenceGaps.filter(({ impact }) => impact === 'HIGH')
  const decision = decisionFor({ input, dimensions, overall, hardFailureFacts, blockingConflicts, highImpactGaps })
  const allComponents = Object.values(dimensions).flatMap(({ components }) => components)
  const supportingEvidenceRefs = uniqueSorted([
    ...allComponents
      .filter(({ state }) => state === 'OBSERVED' || state === 'INFERRED')
      .flatMap(({ evidenceRefs }) => evidenceRefs),
    ...activeRefsForAuxiliaryFacts(input, evidenceById, expiredIds),
  ])
  const ignoredEvidence = uniqueIgnored([
    ...allComponents.flatMap(({ ignoredEvidence }) => ignoredEvidence),
    ...ignoredRefsForAuxiliaryFacts(input, evidenceById, expiredIds),
    ...input.evidence.filter(({ id, critical }) => critical && expiredIds.has(id)).map(({ id }) => ({ id, reason: 'EXPIRED' as const })),
  ])
  const hardGates = gatesFor({ dimensions, overall, hardFailureFacts, blockingConflicts, highImpactGaps })
  const result: QualificationV21Result = {
    decision,
    decisionConfidence: decisionConfidence(overall.evidenceCoverage, overall.evidenceConfidence),
    scoringModelVersion: QUALIFICATION_V21_MODEL_VERSION,
    scoringModelFingerprint: QUALIFICATION_V21_MODEL_FINGERPRINT,
    productQualificationProfileVersion: input.productQualificationProfileVersion,
    productQualificationProfileFingerprint: input.productQualificationProfileFingerprint,
    evaluatedAt: input.evaluatedAt,
    inputFingerprint: sha256(canonicalJson(input)),
    dimensions,
    overall,
    hardGates,
    hardFailureFacts,
    conflicts,
    evidenceGaps,
    supportingEvidenceRefs,
    ignoredEvidence,
    reasons: [decisionReason(decision)],
    warnings: uniqueSorted([
      ...(evidenceGaps.length ? [`evidence_gaps:${evidenceGaps.length}`] : []),
      ...(expiredIds.size ? [`expired_evidence:${uniqueSorted([...expiredIds]).join(',')}`] : []),
      ...(blockingConflicts.length ? ['identity_conflicts_require_resolution'] : []),
    ]),
  }
  return qualificationV21ResultSchema.parse(result)
}

export function canonicalizeQualificationV21Input(rawInput: QualificationV21Input): QualificationV21Input {
  const parsed = qualificationV21InputSchema.safeParse(rawInput)
  if (!parsed.success) throw new QualificationV21InputError('INVALID_INPUT')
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
    evidence: [...input.evidence].sort((left, right) => left.id.localeCompare(right.id)),
    signals: {
      buyerProductFit: mapSignals(input.signals.buyerProductFit),
      purchaseTiming: mapSignals(input.signals.purchaseTiming),
      companyIdentity: {
        ...mapSignals(input.signals.companyIdentity),
        conflicts: [...input.signals.companyIdentity.conflicts]
          .map((conflict) => ({ ...conflict, evidenceIds: uniqueSorted(conflict.evidenceIds) }))
          .sort((left, right) => left.field.localeCompare(right.field) || left.explanation.localeCompare(right.explanation)),
      },
      contactConfidence: mapSignals(input.signals.contactConfidence),
      compliance: mapSignals(input.signals.compliance),
    },
  }
}

function scoreDimension<T extends Record<string, unknown>>(
  pillar: Pillar,
  definitions: readonly ComponentDefinition[],
  signals: T,
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>,
  expiredIds: ReadonlySet<string>,
): DimensionResult {
  const components = definitions.map(([key, maxScore, property]) =>
    scoreComponent(key, maxScore, signals[property] as QualificationV21Signal, evidenceById, expiredIds))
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

function componentGap(pillar: Pillar, component: ComponentResult, signal: QualificationV21Signal): QualificationV21EvidenceGap[] {
  if (component.state !== 'UNKNOWN' && component.state !== 'CONTRADICTED' && component.state !== 'STALE') return []
  return [{
    criterion: component.key,
    pillar,
    state: component.state,
    impact: signal.impact,
    reason: signal.explanation,
    ...(signal.suggestedEvidenceType ? { suggestedEvidenceType: signal.suggestedEvidenceType } : {}),
    evidenceRefs: uniqueSorted([...component.evidenceRefs, ...component.ignoredEvidence.map(({ id }) => id)]),
  }]
}

function gapForSignal(
  pillar: Pillar,
  criterion: string,
  signal: QualificationV21Signal,
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>,
  expiredIds: ReadonlySet<string>,
): QualificationV21EvidenceGap[] {
  const refs = resolveEvidence(signal.evidenceIds, evidenceById, expiredIds)
  const state = effectiveState(signal.state, refs)
  if (state !== 'UNKNOWN' && state !== 'CONTRADICTED' && state !== 'STALE') return []
  return [{
    criterion,
    pillar,
    state,
    impact: signal.impact,
    reason: signal.explanation,
    ...(signal.suggestedEvidenceType ? { suggestedEvidenceType: signal.suggestedEvidenceType } : {}),
    evidenceRefs: uniqueSorted([...refs.active, ...refs.ignored.map(({ id }) => id)]),
  }]
}

function hardFailures(
  input: QualificationV21Input,
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>,
  expiredIds: ReadonlySet<string>,
  conflicts: QualificationV21Result['conflicts'],
): string[] {
  const facts: string[] = []
  for (const [name, property] of PRODUCT_HARD_FACTS) {
    if (confirmedTrue(input.signals.buyerProductFit[property], evidenceById, expiredIds)) facts.push(name)
  }
  if (confirmedTrue(input.signals.companyIdentity.businessClosed, evidenceById, expiredIds)) facts.push('business_closed')
  for (const [name, signal] of Object.entries(input.signals.compliance)) {
    if (confirmedTrue(signal, evidenceById, expiredIds)) facts.push(complianceName(name))
  }
  if (conflicts.some(({ resolution }) => resolution === 'irreconcilable')) facts.push('irreconcilable_identity')
  if (input.evidence.some(({ id, critical }) => critical && expiredIds.has(id))) facts.push('expired_critical_evidence')
  return uniqueSorted(facts)
}

function confirmedTrue(
  signal: QualificationV21Signal,
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>,
  expiredIds: ReadonlySet<string>,
): boolean {
  const state = effectiveState(signal.state, resolveEvidence(signal.evidenceIds, evidenceById, expiredIds))
  return (state === 'OBSERVED' || state === 'INFERRED') && signal.value === 1
}

function decisionFor(input: {
  input: QualificationV21Input
  dimensions: QualificationV21Result['dimensions']
  overall: QualificationV21Result['overall']
  hardFailureFacts: string[]
  blockingConflicts: QualificationV21Result['conflicts']
  highImpactGaps: QualificationV21EvidenceGap[]
}): QualificationV21Result['decision'] {
  if (input.hardFailureFacts.length) return 'REJECTED'
  const companyQualificationGaps = input.highImpactGaps.filter(({ pillar }) => pillar !== 'contactConfidence')
  if (input.blockingConflicts.length || companyQualificationGaps.length) return 'NEEDS_ENRICHMENT'
  const fit = input.dimensions.buyerProductFit.score
  const identity = input.dimensions.companyIdentity.score
  const contact = input.dimensions.contactConfidence.score
  const timing = input.dimensions.purchaseTiming.score
  if (fit === null || identity === null || fit < 70 || identity < 75 || input.overall.evidenceConfidence < 70) return 'NEEDS_ENRICHMENT'
  if (!input.input.signals.contactConfidence.present) return 'QUALIFIED_COMPANY'
  if (input.highImpactGaps.some(({ pillar }) => pillar === 'contactConfidence')) return 'NEEDS_ENRICHMENT'
  if (contact === null || contact < 60) return 'NEEDS_ENRICHMENT'
  if (timing === null || timing < 65) return 'NURTURE'
  if (input.overall.qualificationStrength !== null && input.overall.qualificationStrength >= 80) return 'PRIORITY'
  return 'OUTREACH_READY'
}

function gatesFor(input: {
  dimensions: QualificationV21Result['dimensions']
  overall: QualificationV21Result['overall']
  hardFailureFacts: string[]
  blockingConflicts: QualificationV21Result['conflicts']
  highImpactGaps: QualificationV21EvidenceGap[]
}): QualificationV21Result['hardGates'] {
  const gate = (key: string, passed: boolean, required: number | null, actual: number | null, explanation: string) => ({ key, passed, required, actual, explanation })
  return [
    gate('buyer_product_fit', input.dimensions.buyerProductFit.score !== null && input.dimensions.buyerProductFit.score >= 70, 70, input.dimensions.buyerProductFit.score, 'Known buyer-product fit must be at least 70.'),
    gate('company_identity', input.dimensions.companyIdentity.score !== null && input.dimensions.companyIdentity.score >= 75, 75, input.dimensions.companyIdentity.score, 'Known company identity must be at least 75.'),
    gate('contact_confidence', input.dimensions.contactConfidence.score !== null && input.dimensions.contactConfidence.score >= 60, 60, input.dimensions.contactConfidence.score, 'Known contact confidence must be at least 60 for outreach.'),
    gate('evidence_confidence', input.overall.evidenceConfidence >= 70, 70, input.overall.evidenceConfidence, 'Confidence in known evidence must be at least 70.'),
    gate('priority_timing', input.dimensions.purchaseTiming.score !== null && input.dimensions.purchaseTiming.score >= 65, 65, input.dimensions.purchaseTiming.score, 'Known purchase timing must be at least 65 for priority.'),
    gate('priority_overall', input.overall.qualificationStrength !== null && input.overall.qualificationStrength >= 80, 80, input.overall.qualificationStrength, 'Known qualification strength must be at least 80 for priority.'),
    gate('compliance', !input.hardFailureFacts.some((fact) => ['suppressed', 'hard_bounce', 'complaint', 'prohibited_outreach'].includes(fact)), null, null, 'No confirmed compliance failure may be present.'),
    gate('identity_conflicts', input.blockingConflicts.length === 0, null, null, 'Material identity conflicts must be resolved.'),
    gate('critical_evidence_freshness', !input.hardFailureFacts.includes('expired_critical_evidence'), null, null, 'Critical evidence must be current.'),
    gate('high_impact_evidence', input.highImpactGaps.length === 0, null, null, 'High-impact facts must not be unknown, stale, or contradicted.'),
  ]
}

function weightedDimensionMetric(
  dimensions: QualificationV21Result['dimensions'],
  property: 'score' | 'coverage',
): number | null {
  const values = Object.entries(QUALIFICATION_V21_PILLAR_WEIGHTS).flatMap(([pillar, weight]) => {
    const value = dimensions[pillar as Pillar][property]
    return value === null ? [] : [{ value, weight }]
  })
  const weights = sum(values.map(({ weight }) => weight))
  return weights ? round(sum(values.map(({ value, weight }) => value * weight)) / weights) : null
}

function weightedKnownDimensionMetric(
  dimensions: QualificationV21Result['dimensions'],
  property: 'confidence',
): number {
  const values = Object.entries(QUALIFICATION_V21_PILLAR_WEIGHTS).flatMap(([pillar, weight]) => {
    const dimension = dimensions[pillar as Pillar]
    return dimension.coverage > 0 ? [{ value: dimension[property], weight }] : []
  })
  const weights = sum(values.map(({ weight }) => weight))
  return weights ? round(sum(values.map(({ value, weight }) => value * weight)) / weights) : 0
}

function activeRefsForAuxiliaryFacts(
  input: QualificationV21Input,
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>,
  expiredIds: ReadonlySet<string>,
): string[] {
  const signals = [
    ...PRODUCT_HARD_FACTS.map(([, property]) => input.signals.buyerProductFit[property]),
    input.signals.companyIdentity.businessClosed,
    ...Object.values(input.signals.compliance),
  ]
  return signals.flatMap((signal) => {
    const refs = resolveEvidence(signal.evidenceIds, evidenceById, expiredIds)
    const state = effectiveState(signal.state, refs)
    return state === 'OBSERVED' || state === 'INFERRED' ? refs.active : []
  })
}

function ignoredRefsForAuxiliaryFacts(
  input: QualificationV21Input,
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>,
  expiredIds: ReadonlySet<string>,
): IgnoredEvidence[] {
  const signals = [
    ...PRODUCT_HARD_FACTS.map(([, property]) => input.signals.buyerProductFit[property]),
    input.signals.companyIdentity.businessClosed,
    ...Object.values(input.signals.compliance),
  ]
  return signals.flatMap((signal) => {
    const refs = resolveEvidence(signal.evidenceIds, evidenceById, expiredIds)
    const state = effectiveState(signal.state, refs)
    const reason = state === 'CONTRADICTED' ? 'CONTRADICTED' as const
      : state === 'STALE' ? 'EXPIRED' as const
        : state === 'NOT_APPLICABLE' ? 'NOT_APPLICABLE' as const
          : null
    return reason ? [...refs.ignored, ...refs.active.map((id) => ({ id, reason }))] : refs.ignored
  })
}

function signalForComponent(input: QualificationV21Input, pillar: Pillar, key: string): QualificationV21Signal {
  const definitions = pillar === 'buyerProductFit' ? PRODUCT_COMPONENTS
    : pillar === 'purchaseTiming' ? TIMING_COMPONENTS
      : pillar === 'companyIdentity' ? IDENTITY_COMPONENTS
        : CONTACT_COMPONENTS
  const property = definitions.find(([criterion]) => criterion === key)?.[2]
  if (!property) throw new Error(`QUALIFICATION_V21_COMPONENT_NOT_FOUND:${pillar}:${key}`)
  return input.signals[pillar][property as keyof typeof input.signals[typeof pillar]] as QualificationV21Signal
}

function decisionConfidence(coverage: number, confidence: number): 'HIGH' | 'MEDIUM' | 'LOW' {
  if (coverage >= 90 && confidence >= 80) return 'HIGH'
  if (coverage >= 60 && confidence >= 70) return 'MEDIUM'
  return 'LOW'
}

function decisionReason(decision: QualificationV21Result['decision']): string {
  const reasons: Record<QualificationV21Result['decision'], string> = {
    REJECTED: 'A confirmed non-compensating rejection fact is present.',
    NEEDS_ENRICHMENT: 'A hard gate, high-impact evidence gap, or material contradiction requires resolution.',
    QUALIFIED_COMPANY: 'Company gates pass, but no contact is available for outreach.',
    NURTURE: 'Known company and contact gates pass, but purchase timing is weak or unknown.',
    OUTREACH_READY: 'All outreach gates pass, but priority thresholds are not satisfied.',
    PRIORITY: 'All outreach and priority gates pass with no high-impact evidence gap.',
  }
  return reasons[decision]
}

function complianceName(value: string): string {
  if (value === 'hardBounce') return 'hard_bounce'
  if (value === 'prohibitedOutreach') return 'prohibited_outreach'
  return value
}

function isSignal(value: unknown): value is QualificationV21Signal {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && 'state' in value && 'evidenceIds' in value)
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

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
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
