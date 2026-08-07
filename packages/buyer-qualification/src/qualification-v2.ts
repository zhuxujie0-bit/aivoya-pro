import { createHash } from 'node:crypto'

import {
  qualificationV2InputSchema,
  qualificationV2ResultSchema,
  type QualificationV2Evidence,
  type QualificationV2Input,
  type QualificationV2Result,
  type QualificationV2Signal,
} from '@aivoya/contracts'

export const QUALIFICATION_V2_MODEL_VERSION = 'qualification-v2/1.0.0'

export const QUALIFICATION_V2_WEIGHTS = Object.freeze({
  buyerProductFit: 0.35,
  purchaseTiming: 0.25,
  companyIdentity: 0.20,
  contactConfidence: 0.20,
})

export const QUALIFICATION_V2_THRESHOLDS = Object.freeze({
  buyerProductFit: 70,
  companyIdentity: 75,
  contactConfidence: 60,
  evidenceConfidence: 70,
  priorityTiming: 65,
  priorityOverall: 80,
})

const PRODUCT_COMPONENTS = Object.freeze([
  ['product_identity', 12, 'productIdentity'],
  ['technical_compatibility', 8, 'technicalCompatibility'],
  ['application_compatibility', 5, 'applicationCompatibility'],
  ['buyer_archetype', 5, 'buyerArchetype'],
  ['commercial_compatibility', 3, 'commercialCompatibility'],
  ['operational_compatibility', 2, 'operationalCompatibility'],
] as const)

// The skill specification defines the timing factors, but not their internal
// allocation. This version makes the allocation explicit and immutable.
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

type InputConflict = QualificationV2Input['signals']['companyIdentity']['conflicts'][number]
type ComponentDefinition = readonly [string, number, string]
type ComponentResult = QualificationV2Result['dimensions']['buyerProductFit']['components'][number]
type DimensionResult = QualificationV2Result['dimensions']['buyerProductFit']

export class QualificationV2InputError extends Error {
  constructor(
    readonly code: 'INVALID_INPUT' | 'TENANT_EVIDENCE_MISMATCH' | 'DUPLICATE_EVIDENCE_ID',
    readonly evidenceIds: readonly string[] = [],
  ) {
    super(`${code}${evidenceIds.length > 0 ? `: ${[...evidenceIds].sort().join(',')}` : ''}`)
    this.name = 'QualificationV2InputError'
  }
}

export function evaluateQualificationV2(rawInput: QualificationV2Input): QualificationV2Result {
  const parsed = qualificationV2InputSchema.safeParse(rawInput)
  if (!parsed.success) throw new QualificationV2InputError('INVALID_INPUT')
  const input = canonicalizeQualificationV2Input(parsed.data)
  const tenantMismatches = input.evidence
    .filter(({ tenantId }) => tenantId !== input.tenantId)
    .map(({ id }) => id)
  if (tenantMismatches.length > 0) {
    throw new QualificationV2InputError('TENANT_EVIDENCE_MISMATCH', tenantMismatches)
  }

  const duplicateIds = duplicates(input.evidence.map(({ id }) => id))
  if (duplicateIds.length > 0) {
    throw new QualificationV2InputError('DUPLICATE_EVIDENCE_ID', duplicateIds)
  }

  const evaluatedAt = Date.parse(input.evaluatedAt)
  const evidenceById = new Map(input.evidence.map((evidence) => [evidence.id, evidence]))
  const expiredIds = new Set(input.evidence
    .filter((evidence) => evidence.expiresAt !== undefined && Date.parse(evidence.expiresAt) < evaluatedAt)
    .map(({ id }) => id))
  const missingIds = new Set<string>()

  const productSignals = input.signals.buyerProductFit
  const product = scoreDimension(
    PRODUCT_COMPONENTS,
    productSignals,
    evidenceById,
    expiredIds,
    missingIds,
    ({ key, signal }) => key === 'product_identity'
      && (productSignals.productIdentity.matchType === 'keyword_only'
        || productSignals.productIdentity.matchType === 'none'
        || productSignals.productIdentity.matchType === 'explicit_mismatch')
      ? { ...signal, value: 0 }
      : signal,
  )
  const timing = scoreDimension(
    TIMING_COMPONENTS,
    input.signals.purchaseTiming,
    evidenceById,
    expiredIds,
    missingIds,
  )
  const identity = scoreDimension(
    IDENTITY_COMPONENTS,
    input.signals.companyIdentity,
    evidenceById,
    expiredIds,
    missingIds,
  )
  const contact = scoreDimension(
    CONTACT_COMPONENTS,
    input.signals.contactConfidence,
    evidenceById,
    expiredIds,
    missingIds,
  )

  const dimensions = {
    buyerProductFit: product,
    purchaseTiming: timing,
    companyIdentity: identity,
    contactConfidence: contact,
  }
  const referencedIds = uniqueSorted([
    ...requestedRefs(product.components),
    ...requestedRefs(timing.components),
    ...requestedRefs(identity.components),
    ...(input.signals.contactConfidence.present ? requestedRefs(contact.components) : []),
  ])
  const supportingEvidenceRefs = uniqueSorted([
    ...dimensions.buyerProductFit.evidenceRefs,
    ...dimensions.purchaseTiming.evidenceRefs,
    ...dimensions.companyIdentity.evidenceRefs,
    ...(input.signals.contactConfidence.present ? dimensions.contactConfidence.evidenceRefs : []),
    ...eligibleRefs(input.signals.compliance.evidenceIds, evidenceById, expiredIds, missingIds).active,
  ])
  const ignoredEvidenceRefs = uniqueSorted([
    ...dimensions.buyerProductFit.ignoredEvidenceRefs,
    ...dimensions.purchaseTiming.ignoredEvidenceRefs,
    ...dimensions.companyIdentity.ignoredEvidenceRefs,
    ...dimensions.contactConfidence.ignoredEvidenceRefs,
    ...referencedIds.filter((id) => !supportingEvidenceRefs.includes(id)),
  ])

  const conflicts = normalizedConflicts(input.signals.companyIdentity.conflicts)
  const evidenceConfidence = calculateEvidenceConfidence({
    input,
    dimensions,
    evidenceById,
    conflicts,
  })
  const overall = round(
    product.score * QUALIFICATION_V2_WEIGHTS.buyerProductFit
      + timing.score * QUALIFICATION_V2_WEIGHTS.purchaseTiming
      + identity.score * QUALIFICATION_V2_WEIGHTS.companyIdentity
      + contact.score * QUALIFICATION_V2_WEIGHTS.contactConfidence,
  )
  const hardFailureFacts = hardFailures(input, expiredIds)
  const blockingConflicts = conflicts.filter(({ resolution }) => resolution !== 'visible')
  const decision = decisionFor({
    product: product.score,
    timing: timing.score,
    identity: identity.score,
    contact: contact.score,
    evidence: evidenceConfidence,
    overall,
    hardFailureFacts,
    blockingConflicts,
  })
  const warnings = uniqueSorted([
    ...(missingIds.size > 0 ? [`evidence_references_missing:${uniqueSorted([...missingIds]).join(',')}`] : []),
    ...(expiredIds.size > 0 ? [`evidence_expired:${uniqueSorted([...expiredIds]).join(',')}`] : []),
    ...(!input.signals.contactConfidence.present ? ['contact_evidence_missing'] : []),
    ...(blockingConflicts.length > 0 ? ['identity_conflicts_require_resolution'] : []),
  ])
  const result: QualificationV2Result = {
    decision,
    scoringModelVersion: QUALIFICATION_V2_MODEL_VERSION,
    productQualificationProfileVersion: input.productQualificationProfileVersion,
    evaluatedAt: input.evaluatedAt,
    inputFingerprint: sha256(canonicalJson(input)),
    dimensions,
    evidenceConfidence,
    overall,
    hardGates: hardGates({
      product: product.score,
      timing: timing.score,
      identity: identity.score,
      contact: contact.score,
      evidence: evidenceConfidence,
      overall,
      hardFailureFacts,
      blockingConflicts,
    }),
    hardFailureFacts,
    conflicts,
    supportingEvidenceRefs,
    ignoredEvidenceRefs,
    reasons: decisionReasons(decision),
    warnings,
  }
  return qualificationV2ResultSchema.parse(result)
}

export function canonicalizeQualificationV2Input(rawInput: QualificationV2Input): QualificationV2Input {
  const parsed = qualificationV2InputSchema.safeParse(rawInput)
  if (!parsed.success) throw new QualificationV2InputError('INVALID_INPUT')
  const input = parsed.data
  const normalizeSignal = <T extends QualificationV2Signal>(signal: T): T => ({
    ...signal,
    evidenceIds: uniqueSorted(signal.evidenceIds),
  })
  const mapSignals = <T extends Record<string, unknown>>(signals: T): T => Object.fromEntries(
    Object.entries(signals).map(([key, value]) => [
      key,
      isQualificationSignal(value) ? normalizeSignal(value) : value,
    ]),
  ) as T
  return {
    ...input,
    evidence: [...input.evidence].sort((left, right) => left.id.localeCompare(right.id)),
    signals: {
      buyerProductFit: mapSignals(input.signals.buyerProductFit),
      purchaseTiming: mapSignals(input.signals.purchaseTiming),
      companyIdentity: {
        ...mapSignals(input.signals.companyIdentity),
        conflicts: normalizedConflicts(input.signals.companyIdentity.conflicts),
      },
      contactConfidence: mapSignals(input.signals.contactConfidence),
      compliance: {
        ...input.signals.compliance,
        evidenceIds: uniqueSorted(input.signals.compliance.evidenceIds),
      },
    },
  }
}

function isQualificationSignal(value: unknown): value is QualificationV2Signal {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return typeof record.value === 'number'
    && Array.isArray(record.evidenceIds)
    && typeof record.explanation === 'string'
}

function scoreDimension<T extends Record<string, unknown>>(
  definitions: readonly ComponentDefinition[],
  signals: T,
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>,
  expiredIds: ReadonlySet<string>,
  missingIds: Set<string>,
  normalize: (input: { key: string; signal: QualificationV2Signal }) => QualificationV2Signal = ({ signal }) => signal,
): DimensionResult {
  const components = definitions.map(([key, maxScore, property]) => {
    const signal = normalize({ key, signal: signals[property] as QualificationV2Signal })
    const refs = eligibleRefs(signal.evidenceIds, evidenceById, expiredIds, missingIds)
    return {
      key,
      score: refs.active.length > 0 ? round(signal.value * maxScore) : 0,
      maxScore,
      evidenceRefs: refs.active,
      ignoredEvidenceRefs: refs.ignored,
      explanation: signal.explanation,
    }
  })
  const maximum = components.reduce((sum, component) => sum + component.maxScore, 0)
  const earned = components.reduce((sum, component) => sum + component.score, 0)
  return {
    score: maximum > 0 ? round(earned / maximum * 100) : 0,
    components,
    evidenceRefs: uniqueSorted(components.flatMap(({ evidenceRefs }) => evidenceRefs)),
    ignoredEvidenceRefs: uniqueSorted(components.flatMap(({ ignoredEvidenceRefs }) => ignoredEvidenceRefs)),
  }
}

function eligibleRefs(
  ids: readonly string[],
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>,
  expiredIds: ReadonlySet<string>,
  missingIds: Set<string>,
): { active: string[]; ignored: string[] } {
  const active: string[] = []
  const ignored: string[] = []
  for (const id of uniqueSorted(ids)) {
    if (!evidenceById.has(id)) {
      missingIds.add(id)
      ignored.push(id)
    } else if (expiredIds.has(id)) {
      ignored.push(id)
    } else {
      active.push(id)
    }
  }
  return { active, ignored }
}

function calculateEvidenceConfidence(input: {
  input: QualificationV2Input
  dimensions: QualificationV2Result['dimensions']
  evidenceById: ReadonlyMap<string, QualificationV2Evidence>
  conflicts: readonly InputConflict[]
}): number {
  const applicable = [
    input.dimensions.buyerProductFit,
    input.dimensions.purchaseTiming,
    input.dimensions.companyIdentity,
    ...(input.input.signals.contactConfidence.present ? [input.dimensions.contactConfidence] : []),
  ]
  const coverage = applicable.reduce((total, dimension) => {
    const maximum = dimension.components.reduce((sum, component) => sum + component.maxScore, 0)
    const covered = dimension.components
      .filter(({ evidenceRefs }) => evidenceRefs.length > 0)
      .reduce((sum, component) => sum + component.maxScore, 0)
    return total + (maximum === 0 ? 0 : covered / maximum)
  }, 0) / applicable.length
  const evidenceIds = uniqueSorted(applicable.flatMap(({ evidenceRefs }) => evidenceRefs))
  const meanConfidence = evidenceIds.length === 0
    ? 0
    : evidenceIds.reduce((sum, id) => sum + (input.evidenceById.get(id)?.confidence ?? 0), 0) / evidenceIds.length
  const contradictionPenalty = Math.min(60, input.conflicts.reduce((sum, conflict) => {
    if (conflict.severity === 'high') return sum + 30
    if (conflict.severity === 'medium') return sum + 15
    return sum + 5
  }, 0))
  return round(clampScore(meanConfidence * coverage * 100 - contradictionPenalty))
}

function hardFailures(input: QualificationV2Input, expiredIds: ReadonlySet<string>): string[] {
  const product = input.signals.buyerProductFit
  const identity = input.signals.companyIdentity
  const compliance = input.signals.compliance
  return uniqueSorted([
    ...(product.productIdentity.matchType === 'keyword_only' ? ['semantic_only_product_match'] : []),
    ...(product.productIdentity.matchType === 'explicit_mismatch' || product.explicitProductMismatch ? ['explicit_product_mismatch'] : []),
    ...(product.missingRequiredCapability ? ['missing_required_capability'] : []),
    ...(product.excludedBuyerType ? ['excluded_buyer_type'] : []),
    ...(identity.businessClosed ? ['closed_business'] : []),
    ...(identity.conflicts.some(({ resolution }) => resolution === 'irreconcilable') ? ['irreconcilable_identity'] : []),
    ...(compliance.suppressed ? ['suppressed'] : []),
    ...(compliance.hardBounce ? ['hard_bounce'] : []),
    ...(compliance.complaint ? ['complaint'] : []),
    ...(compliance.prohibitedOutreach ? ['prohibited_outreach'] : []),
    ...(input.evidence.some(({ id, critical }) => critical && expiredIds.has(id)) ? ['expired_critical_evidence'] : []),
  ])
}

function decisionFor(input: DecisionInput): QualificationV2Result['decision'] {
  if (input.hardFailureFacts.length > 0) return 'REJECTED'
  if (input.blockingConflicts.length > 0) return 'NEEDS_ENRICHMENT'
  if (input.product < QUALIFICATION_V2_THRESHOLDS.buyerProductFit
    || input.identity < QUALIFICATION_V2_THRESHOLDS.companyIdentity
    || input.evidence < QUALIFICATION_V2_THRESHOLDS.evidenceConfidence) return 'NEEDS_ENRICHMENT'
  if (input.contact < QUALIFICATION_V2_THRESHOLDS.contactConfidence) return 'QUALIFIED_COMPANY'
  if (input.timing < QUALIFICATION_V2_THRESHOLDS.priorityTiming) return 'NURTURE'
  if (input.overall >= QUALIFICATION_V2_THRESHOLDS.priorityOverall) return 'PRIORITY'
  return 'OUTREACH_READY'
}

type DecisionInput = {
  product: number
  timing: number
  identity: number
  contact: number
  evidence: number
  overall: number
  hardFailureFacts: readonly string[]
  blockingConflicts: readonly InputConflict[]
}

function hardGates(input: DecisionInput): QualificationV2Result['hardGates'] {
  const complianceFailureFacts = new Set([
    'suppressed',
    'hard_bounce',
    'complaint',
    'prohibited_outreach',
  ])
  const noComplianceFailure = !input.hardFailureFacts.some((fact) => complianceFailureFacts.has(fact))
  return [
    gate('buyer_product_fit', input.product >= 70, 70, input.product, 'Buyer-product fit must be at least 70.'),
    gate('company_identity', input.identity >= 75, 75, input.identity, 'Company identity must be at least 75.'),
    gate('contact_confidence', input.contact >= 60, 60, input.contact, 'Contact confidence must be at least 60 for outreach.'),
    gate('evidence_confidence', input.evidence >= 70, 70, input.evidence, 'Evidence confidence must be at least 70.'),
    gate('priority_timing', input.timing >= 65, 65, input.timing, 'Purchase timing must be at least 65 for priority.'),
    gate('priority_overall', input.overall >= 80, 80, input.overall, 'Overall opportunity must be at least 80 for priority.'),
    gate('compliance', noComplianceFailure, null, null, 'No suppression, bounce, complaint, or prohibited-outreach fact may be present.'),
    gate('identity_conflicts', input.blockingConflicts.length === 0, null, null, 'Identity conflicts must be resolved.'),
    gate('critical_evidence_freshness', !input.hardFailureFacts.includes('expired_critical_evidence'), null, null, 'Critical evidence must be current.'),
  ]
}

function gate(
  key: QualificationV2Result['hardGates'][number]['key'],
  passed: boolean,
  required: number | null,
  actual: number | null,
  explanation: string,
): QualificationV2Result['hardGates'][number] {
  return { key, passed, required, actual, explanation }
}

function decisionReasons(decision: QualificationV2Result['decision']): string[] {
  const reasons: Record<QualificationV2Result['decision'], string> = {
    REJECTED: 'A non-compensating rejection fact is present.',
    NEEDS_ENRICHMENT: 'A core qualification gate or identity conflict requires more evidence.',
    QUALIFIED_COMPANY: 'Company gates pass, but no contact meets the outreach threshold.',
    NURTURE: 'Company and outreach gates pass, but current purchase timing is weak.',
    OUTREACH_READY: 'All outreach gates pass, but the priority thresholds are not both satisfied.',
    PRIORITY: 'All outreach and priority gates pass.',
  }
  return [reasons[decision]]
}

function normalizedConflicts(conflicts: readonly InputConflict[]): InputConflict[] {
  return [...conflicts]
    .map((conflict) => ({ ...conflict, evidenceIds: uniqueSorted(conflict.evidenceIds) }))
    .sort((left, right) => left.field.localeCompare(right.field)
      || left.severity.localeCompare(right.severity)
      || left.explanation.localeCompare(right.explanation))
}

function requestedRefs(components: readonly ComponentResult[]): string[] {
  return components.flatMap(({ evidenceRefs, ignoredEvidenceRefs }) => [...evidenceRefs, ...ignoredEvidenceRefs])
}

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const duplicatesFound = new Set<string>()
  for (const value of values) {
    if (seen.has(value)) duplicatesFound.add(value)
    seen.add(value)
  }
  return uniqueSorted([...duplicatesFound])
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}

function clampScore(value: number): number {
  return Math.min(100, Math.max(0, value))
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
