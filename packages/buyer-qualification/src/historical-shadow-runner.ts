import type { QualificationV2Decision, QualificationV2Result } from '@aivoya/contracts'

import {
  CanonicalQualificationAssemblyError,
  assembleCanonicalQualificationInput,
  type CanonicalBuyerSource,
  type CanonicalProductProfileSource,
  type CanonicalSourceEvidence,
} from './canonical-input-assembler.js'
import { evaluateQualificationV2 } from './qualification-v2.js'

export const HISTORICAL_DISAGREEMENT_CATEGORIES = [
  'LEGACY_HIGH_V2_REJECTED',
  'LEGACY_HIGH_V2_NURTURE',
  'LEGACY_LOW_V2_OUTREACH_READY',
  'LEGACY_LOW_V2_PRIORITY',
  'LEGACY_AND_V2_AGREE_HIGH',
  'LEGACY_AND_V2_AGREE_LOW',
  'INSUFFICIENT_EVIDENCE',
  'NOT_NUMERICALLY_COMPARABLE',
] as const

export type HistoricalDisagreementCategory = typeof HISTORICAL_DISAGREEMENT_CATEGORIES[number]

export interface HistoricalProductProfileReadRecord {
  profile: CanonicalProductProfileSource
  evidence: CanonicalSourceEvidence[]
}

export interface HistoricalBuyerReadRecord {
  buyer: CanonicalBuyerSource
  evidence: CanonicalSourceEvidence[]
}

export interface HistoricalQualificationReadRepository {
  getProductProfile(input: { tenantId: string; productId: string }): Promise<HistoricalProductProfileReadRecord | null>
  listBuyers(input: { tenantId: string; buyerId?: string; limit: number }): Promise<HistoricalBuyerReadRecord[]>
}

export interface HistoricalShadowReportRecord {
  identity: {
    tenantId: string
    productId: string
    profileVersion: string
    buyerId: string
    leadId?: string
    companyId: string
    contactId?: string
  }
  legacy: CanonicalBuyerSource['legacy'] | null
  qualificationV2: {
    buyerProductFit: number
    purchaseTiming: number
    companyIdentity: number
    contactConfidence: number
    evidenceConfidence: number
    overall: number
    decision: QualificationV2Decision
    scoringModelVersion: string
    productQualificationProfileVersion: string
    evaluatedAt: string
    inputFingerprint: string
    passedGates: string[]
    failedGates: string[]
    evidenceReferences: string[]
    ignoredOrExpiredEvidence: string[]
    contradictions: QualificationV2Result['conflicts']
    missingEvidenceWarnings: string[]
    hardFailureFacts: string[]
    reasons: string[]
  }
  comparison: {
    category: HistoricalDisagreementCategory
    comparedAgainst: 'buyer_intelligence_opportunity' | 'search_lead_priority' | 'crm_priority' | null
    comparisonKind: 'directional_only' | 'not_comparable'
    legacyReferenceScore: number | null
    v2OverallDelta: number | null
    decisionDisagreement: boolean
    reasonCategories: string[]
  }
  assemblyWarnings: string[]
  suppressionEvidenceRefs: string[]
}

export interface HistoricalShadowReport {
  mode: 'READ_ONLY_HISTORICAL_SHADOW'
  tenantId: string
  product: { id: string; profileVersion: string }
  evaluatedAt: string
  requested: { buyerId: string | null; limit: number }
  records: HistoricalShadowReportRecord[]
  failures: Array<{ buyerId: string; code: string; reasons: string[] }>
  summary: {
    assembled: number
    failed: number
    disagreementCounts: Partial<Record<HistoricalDisagreementCategory, number>>
  }
}

export class HistoricalShadowRunError extends Error {
  constructor(readonly code: 'TENANT_REQUIRED' | 'PRODUCT_REQUIRED' | 'EVALUATION_TIME_REQUIRED' | 'BOUNDED_SCOPE_REQUIRED' | 'PRODUCT_NOT_FOUND') {
    super(code)
    this.name = 'HistoricalShadowRunError'
  }
}

export async function runHistoricalQualificationShadow(input: {
  tenantId: string
  productId: string
  evaluatedAt: string
  buyerId?: string
  limit?: number
  repository: HistoricalQualificationReadRepository
}): Promise<HistoricalShadowReport> {
  const tenantId = input.tenantId.trim()
  const productId = input.productId.trim()
  if (!tenantId) throw new HistoricalShadowRunError('TENANT_REQUIRED')
  if (!productId) throw new HistoricalShadowRunError('PRODUCT_REQUIRED')
  if (!Number.isFinite(Date.parse(input.evaluatedAt))) throw new HistoricalShadowRunError('EVALUATION_TIME_REQUIRED')
  const limit = input.buyerId ? 1 : input.limit
  if (!Number.isInteger(limit) || !limit || limit < 1 || limit > 100) {
    throw new HistoricalShadowRunError('BOUNDED_SCOPE_REQUIRED')
  }
  const product = await input.repository.getProductProfile({ tenantId, productId })
  if (!product) throw new HistoricalShadowRunError('PRODUCT_NOT_FOUND')
  if (product.profile.tenantId !== tenantId) {
    throw new CanonicalQualificationAssemblyError('TENANT_MISMATCH', [`profile:${productId}`])
  }
  const buyerRecords = await input.repository.listBuyers({
    tenantId,
    ...(input.buyerId ? { buyerId: input.buyerId } : {}),
    limit,
  })
  const records: HistoricalShadowReportRecord[] = []
  const failures: HistoricalShadowReport['failures'] = []

  for (const candidate of buyerRecords) {
    if (candidate.buyer.tenantId !== tenantId) {
      failures.push({
        buyerId: candidate.buyer.buyerId,
        code: 'TENANT_MISMATCH',
        reasons: [`buyer:${candidate.buyer.company.id}`],
      })
      continue
    }
    try {
      const assembly = assembleCanonicalQualificationInput({
        tenantId,
        evaluatedAt: input.evaluatedAt,
        profile: product.profile,
        buyer: candidate.buyer,
        evidence: [...product.evidence, ...candidate.evidence],
      })
      const scored = evaluateQualificationV2(assembly.input)
      records.push(reportRecord(assembly, scored))
    } catch (error) {
      if (error instanceof CanonicalQualificationAssemblyError) {
        failures.push({ buyerId: candidate.buyer.buyerId, code: error.code, reasons: [...error.recordIds] })
        continue
      }
      throw error
    }
  }
  records.sort((left, right) => left.identity.buyerId.localeCompare(right.identity.buyerId))
  failures.sort((left, right) => left.buyerId.localeCompare(right.buyerId))
  const disagreementCounts: HistoricalShadowReport['summary']['disagreementCounts'] = {}
  for (const record of records) {
    disagreementCounts[record.comparison.category] = (disagreementCounts[record.comparison.category] ?? 0) + 1
  }
  return {
    mode: 'READ_ONLY_HISTORICAL_SHADOW',
    tenantId,
    product: { id: productId, profileVersion: product.profile.profileVersion },
    evaluatedAt: input.evaluatedAt,
    requested: { buyerId: input.buyerId ?? null, limit },
    records,
    failures,
    summary: { assembled: records.length, failed: failures.length, disagreementCounts },
  }
}

function reportRecord(
  assembly: ReturnType<typeof assembleCanonicalQualificationInput>,
  scored: QualificationV2Result,
): HistoricalShadowReportRecord {
  const missingEvidenceWarnings = uniqueSorted([
    ...assembly.warnings,
    ...scored.warnings.filter((warning) =>
      warning === 'contact_evidence_missing'
      || warning.startsWith('evidence_references_missing:')
      || warning.startsWith('evidence_expired:')),
  ])
  const comparison = classifyComparison(assembly.legacy, scored, missingEvidenceWarnings)
  return {
    identity: assembly.identity,
    legacy: assembly.legacy ? structuredClone(assembly.legacy) : null,
    qualificationV2: {
      buyerProductFit: scored.dimensions.buyerProductFit.score,
      purchaseTiming: scored.dimensions.purchaseTiming.score,
      companyIdentity: scored.dimensions.companyIdentity.score,
      contactConfidence: scored.dimensions.contactConfidence.score,
      evidenceConfidence: scored.evidenceConfidence,
      overall: scored.overall,
      decision: scored.decision,
      scoringModelVersion: scored.scoringModelVersion,
      productQualificationProfileVersion: scored.productQualificationProfileVersion,
      evaluatedAt: scored.evaluatedAt,
      inputFingerprint: scored.inputFingerprint,
      passedGates: scored.hardGates.filter(({ passed }) => passed).map(({ key }) => key),
      failedGates: scored.hardGates.filter(({ passed }) => !passed).map(({ key }) => key),
      evidenceReferences: scored.supportingEvidenceRefs,
      ignoredOrExpiredEvidence: scored.ignoredEvidenceRefs,
      contradictions: scored.conflicts,
      missingEvidenceWarnings,
      hardFailureFacts: scored.hardFailureFacts,
      reasons: scored.reasons,
    },
    comparison,
    assemblyWarnings: assembly.warnings,
    suppressionEvidenceRefs: assembly.suppressionEvidenceRefs,
  }
}

function classifyComparison(
  legacy: CanonicalBuyerSource['legacy'],
  scored: QualificationV2Result,
  missingWarnings: readonly string[],
): HistoricalShadowReportRecord['comparison'] {
  const reference = legacyReference(legacy)
  const insufficient = missingWarnings.some((warning) =>
    warning === 'purchase_timing_evidence_missing'
    || warning === 'product_identity_evidence_missing'
    || warning.startsWith('evidence_reference_missing:'))
  let category: HistoricalDisagreementCategory
  if (!reference && insufficient) category = 'INSUFFICIENT_EVIDENCE'
  else if (!reference) category = 'NOT_NUMERICALLY_COMPARABLE'
  else {
    const legacyHigh = reference.score >= 75
    const v2High = scored.decision === 'OUTREACH_READY' || scored.decision === 'PRIORITY'
    if (legacyHigh && scored.decision === 'REJECTED') category = 'LEGACY_HIGH_V2_REJECTED'
    else if (legacyHigh && scored.decision === 'NURTURE') category = 'LEGACY_HIGH_V2_NURTURE'
    else if (!legacyHigh && scored.decision === 'OUTREACH_READY') category = 'LEGACY_LOW_V2_OUTREACH_READY'
    else if (!legacyHigh && scored.decision === 'PRIORITY') category = 'LEGACY_LOW_V2_PRIORITY'
    else if (legacyHigh && v2High) category = 'LEGACY_AND_V2_AGREE_HIGH'
    else if (!legacyHigh && !v2High) category = 'LEGACY_AND_V2_AGREE_LOW'
    else category = 'NOT_NUMERICALLY_COMPARABLE'
  }
  const reasonCategories = uniqueSorted([
    ...(scored.hardFailureFacts.some((fact) => ['suppressed', 'hard_bounce', 'complaint', 'prohibited_outreach'].includes(fact))
      ? ['suppression_or_compliance_gate'] : []),
    ...(scored.hardFailureFacts.some((fact) => fact.includes('product') || fact === 'missing_required_capability' || fact === 'excluded_buyer_type')
      ? ['product_fit_hard_gate'] : []),
    ...(scored.conflicts.length ? ['identity_contradiction'] : []),
    ...(missingWarnings.length ? ['missing_or_stale_evidence'] : []),
    ...(scored.decision === 'NURTURE' ? ['weak_purchase_timing'] : []),
    ...(reference ? ['legacy_semantics_directional_only'] : ['legacy_score_unavailable']),
  ])
  const legacyHigh = reference ? reference.score >= 75 : null
  const v2High = scored.decision === 'OUTREACH_READY' || scored.decision === 'PRIORITY'
  return {
    category,
    comparedAgainst: reference?.kind ?? null,
    comparisonKind: reference ? 'directional_only' : 'not_comparable',
    legacyReferenceScore: reference?.score ?? null,
    v2OverallDelta: reference ? round(scored.overall - reference.score) : null,
    decisionDisagreement: legacyHigh === null ? false : legacyHigh !== v2High,
    reasonCategories,
  }
}

function legacyReference(legacy: CanonicalBuyerSource['legacy']): {
  kind: NonNullable<HistoricalShadowReportRecord['comparison']['comparedAgainst']>
  score: number
} | null {
  if (legacy?.buyerIntelligence) return { kind: 'buyer_intelligence_opportunity', score: legacy.buyerIntelligence.opportunityScore }
  if (legacy?.searchLead) return { kind: 'search_lead_priority', score: legacy.searchLead.priority }
  if (legacy?.crm?.priority !== null && legacy?.crm?.priority !== undefined) return { kind: 'crm_priority', score: legacy.crm.priority }
  return null
}

export function serializeHistoricalShadowReportJson(report: HistoricalShadowReport): string {
  return `${JSON.stringify(canonicalValue(report), null, 2)}\n`
}

const CSV_COLUMNS = [
  'tenant_id', 'product_id', 'profile_version', 'buyer_id', 'lead_id', 'company_id', 'contact_id',
  'legacy_buyer_intelligence_score', 'legacy_search_priority', 'legacy_crm_priority', 'legacy_reasons',
  'v2_buyer_product_fit', 'v2_purchase_timing', 'v2_company_identity', 'v2_contact_confidence',
  'v2_evidence_confidence', 'v2_overall', 'v2_decision', 'passed_gates', 'failed_gates',
  'evidence_references', 'ignored_or_expired_evidence', 'contradictions', 'missing_evidence_warnings',
  'hard_failure_facts', 'disagreement_category', 'disagreement_reasons', 'input_fingerprint',
] as const

export function serializeHistoricalShadowReportCsv(report: HistoricalShadowReport): string {
  const rows = report.records.map((record) => {
    const legacyReasons = record.legacy?.searchLead?.reasons ?? []
    return [
      record.identity.tenantId,
      record.identity.productId,
      record.identity.profileVersion,
      record.identity.buyerId,
      record.identity.leadId ?? '',
      record.identity.companyId,
      record.identity.contactId ?? '',
      record.legacy?.buyerIntelligence?.opportunityScore ?? '',
      record.legacy?.searchLead?.priority ?? '',
      record.legacy?.crm?.priority ?? '',
      legacyReasons.join(' | '),
      record.qualificationV2.buyerProductFit,
      record.qualificationV2.purchaseTiming,
      record.qualificationV2.companyIdentity,
      record.qualificationV2.contactConfidence,
      record.qualificationV2.evidenceConfidence,
      record.qualificationV2.overall,
      record.qualificationV2.decision,
      record.qualificationV2.passedGates.join(' | '),
      record.qualificationV2.failedGates.join(' | '),
      record.qualificationV2.evidenceReferences.join(' | '),
      record.qualificationV2.ignoredOrExpiredEvidence.join(' | '),
      record.qualificationV2.contradictions.map(({ field, severity, resolution }) => `${field}:${severity}:${resolution}`).join(' | '),
      record.qualificationV2.missingEvidenceWarnings.join(' | '),
      record.qualificationV2.hardFailureFacts.join(' | '),
      record.comparison.category,
      record.comparison.reasonCategories.join(' | '),
      record.qualificationV2.inputFingerprint,
    ]
  })
  return [CSV_COLUMNS, ...rows].map((row) => row.map(csvCell).join(',')).join('\n') + '\n'
}

function csvCell(value: string | number): string {
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}
