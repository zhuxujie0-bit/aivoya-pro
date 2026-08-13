import { createHash } from 'node:crypto'

import type {
  QualificationV2Evidence,
  QualificationV2Input,
  QualificationV2Signal,
} from '@aivoya/contracts'

import { canonicalizeQualificationV2Input } from './qualification-v2.js'

export type ProvenancedValue<T> = Readonly<{ value: T; evidenceKeys: string[] }>

export interface CanonicalSourceEvidence {
  key: string
  tenantId: string
  canonicalId?: string
  legacyId?: string
  providerId: string
  sourceId: string
  claim: string
  capturedAt: string
  observedAt?: string
  expiresAt?: string
  confidence: number
  critical?: boolean
  freshnessRequired?: boolean
}

export interface CanonicalProductProfileSource {
  tenantId: string
  productId: string
  profileVersion: string
  canonicalNames?: ProvenancedValue<string[]>
  hsCodes?: ProvenancedValue<string[]>
  applications?: ProvenancedValue<string[]>
  technicalCapabilities?: ProvenancedValue<string[]>
  certifications?: ProvenancedValue<string[]>
  buyerArchetypes?: ProvenancedValue<string[]>
  minimumOrderQuantity?: ProvenancedValue<number>
  annualCapacity?: ProvenancedValue<number>
  supportedGeographies?: ProvenancedValue<string[]>
  regulatoryMarkets?: ProvenancedValue<string[]>
}

export interface CanonicalCompanySource {
  id: string
  name?: ProvenancedValue<string>
  aliases?: ProvenancedValue<string[]>
  domain?: ProvenancedValue<string>
  phone?: ProvenancedValue<string>
  address?: ProvenancedValue<string>
  geography?: ProvenancedValue<string>
  category?: ProvenancedValue<string>
  buyerType?: ProvenancedValue<string>
  operatingStatus?: ProvenancedValue<string>
  websiteOwned?: ProvenancedValue<boolean>
  providerIdentifiers?: ProvenancedValue<string[]>
  parentCompanyId?: ProvenancedValue<string>
  conflicts: Array<{
    field: string
    severity: 'low' | 'medium' | 'high'
    resolution: 'visible' | 'needs_enrichment' | 'irreconcilable'
    evidenceKeys: string[]
    explanation: string
  }>
}

export interface CanonicalTradeSource {
  matchedProductNames?: ProvenancedValue<string[]>
  matchedHsCodes?: ProvenancedValue<string[]>
  keywordOnlyMatch?: ProvenancedValue<boolean>
  applications?: ProvenancedValue<string[]>
  technicalRequirements?: ProvenancedValue<string[]>
  requiredCertifications?: ProvenancedValue<string[]>
  requiredMinimumOrderQuantity?: ProvenancedValue<number>
  requiredAnnualVolume?: ProvenancedValue<number>
  destinationGeography?: ProvenancedValue<string>
  latestImportAt?: ProvenancedValue<string>
  currentShipmentCount?: ProvenancedValue<number>
  previousShipmentCount?: ProvenancedValue<number>
  replenishmentCadenceDays?: ProvenancedValue<number>
  sourcingTrigger?: ProvenancedValue<boolean>
  supplierAdditions?: ProvenancedValue<number>
  supplierRemovals?: ProvenancedValue<number>
}

export interface CanonicalContactSource {
  id: string
  fullName?: ProvenancedValue<string>
  title?: ProvenancedValue<string>
  employmentDomainMatch?: ProvenancedValue<boolean>
  email?: ProvenancedValue<string>
  phone?: ProvenancedValue<string>
  linkedinUrl?: ProvenancedValue<string>
  emailVerification?: ProvenancedValue<'verified' | 'risky' | 'undeliverable' | 'unknown'>
  verifiedAt?: ProvenancedValue<string>
  sourceCount?: ProvenancedValue<number>
}

export type CanonicalSuppressionKind =
  | 'unsubscribe'
  | 'hard_bounce'
  | 'complaint'
  | 'manual_suppression'
  | 'channel_block'

export interface CanonicalBuyerSource {
  tenantId: string
  buyerId: string
  leadId?: string
  company: CanonicalCompanySource
  trade?: CanonicalTradeSource
  contact?: CanonicalContactSource
  suppression: Array<{ kind: CanonicalSuppressionKind; channel: string; evidenceKey: string }>
  legacy?: {
    buyerIntelligence?: {
      modelVersion: string
      opportunityScore: number
      confidenceScore: number
      recommendedAction: 'prioritize' | 'verify_first' | 'nurture' | 'exclude'
    }
    searchLead?: { credibility: number; maturity: number; priority: number; reasons: string[] }
    crm?: { ruleVersion: string; credibility: number | null; maturity: number | null; priority: number | null }
  }
}

export interface CanonicalQualificationAssemblySource {
  tenantId: string
  evaluatedAt: string
  profile: CanonicalProductProfileSource
  buyer: CanonicalBuyerSource
  evidence: CanonicalSourceEvidence[]
}

export interface CanonicalQualificationAssemblyResult {
  input: QualificationV2Input
  warnings: string[]
  suppressionEvidenceRefs: string[]
  identity: {
    tenantId: string
    productId: string
    profileVersion: string
    buyerId: string
    leadId?: string
    companyId: string
    contactId?: string
  }
  legacy: CanonicalBuyerSource['legacy']
}

export class CanonicalQualificationAssemblyError extends Error {
  constructor(
    readonly code: 'INVALID_SOURCE' | 'TENANT_MISMATCH' | 'DUPLICATE_EVIDENCE_KEY',
    readonly recordIds: readonly string[] = [],
  ) {
    super(`${code}${recordIds.length ? `: ${[...recordIds].sort().join(',')}` : ''}`)
    this.name = 'CanonicalQualificationAssemblyError'
  }
}

export function assembleCanonicalQualificationInput(
  source: CanonicalQualificationAssemblySource,
): CanonicalQualificationAssemblyResult {
  validateSource(source)
  const warnings = new Set<string>()
  const evidence = source.evidence.map((item) => normalizeCanonicalSourceEvidence(item))
  const evidenceIds = new Map(source.evidence.map((item, index) => [item.key, evidence[index]!.id]))
  const refs = (...values: Array<ProvenancedValue<unknown> | undefined>): string[] => uniqueSorted(
    values.flatMap((value) => value?.evidenceKeys ?? []).map((key) => {
      const id = evidenceIds.get(key)
      if (id) return id
      warnings.add(`evidence_reference_missing:${key}`)
      return `missing-evidence:${key}`
    }),
  )
  const signal = (
    value: number,
    explanation: string,
    ...values: Array<ProvenancedValue<unknown> | undefined>
  ): QualificationV2Signal => ({ value: clampRatio(value), evidenceIds: refs(...values), explanation })

  for (const item of source.evidence) {
    const normalizedId = evidenceIds.get(item.key)!
    if (item.expiresAt && Date.parse(item.expiresAt) < Date.parse(source.evaluatedAt)) {
      warnings.add(`expired_evidence:${normalizedId}`)
    }
    if (item.freshnessRequired && !item.expiresAt) {
      warnings.add(`freshness_metadata_missing:${normalizedId}`)
    }
  }

  const profile = source.profile
  const buyer = source.buyer
  const trade = buyer.trade
  const productIdentity = productIdentitySignal(profile, trade, signal, warnings)
  const technical = compatibilitySignal(
    [...(trade?.technicalRequirements?.value ?? []), ...(trade?.requiredCertifications?.value ?? [])],
    [...(profile.technicalCapabilities?.value ?? []), ...(profile.certifications?.value ?? [])],
    signal,
    'Technical and certification compatibility uses explicit buyer requirements and proven product capabilities.',
    [trade?.technicalRequirements, trade?.requiredCertifications, profile.technicalCapabilities, profile.certifications],
  )
  if (!trade?.technicalRequirements && !trade?.requiredCertifications) warnings.add('technical_requirements_missing')
  const application = compatibilitySignal(
    trade?.applications?.value ?? [],
    profile.applications?.value ?? [],
    signal,
    'Application compatibility uses explicit application overlap.',
    [trade?.applications, profile.applications],
  )
  if (!trade?.applications || !profile.applications) warnings.add('application_compatibility_evidence_missing')
  const archetype = compatibilitySignal(
    buyer.company.buyerType?.value ? [buyer.company.buyerType.value] : [],
    profile.buyerArchetypes?.value ?? [],
    signal,
    'Buyer archetype uses the stored company type and approved product profile.',
    [buyer.company.buyerType, profile.buyerArchetypes],
  )
  if (!buyer.company.buyerType || !profile.buyerArchetypes) warnings.add('buyer_archetype_evidence_missing')
  const commercial = commercialSignal(profile, trade, signal, warnings)
  const operational = operationalSignal(profile, trade, signal, warnings)

  const timing = timingSignals(trade, source.evaluatedAt, signal, warnings)
  const company = buyer.company
  const conflicts = company.conflicts.map((conflict) => ({
    field: conflict.field,
    severity: conflict.severity,
    resolution: conflict.resolution,
    evidenceIds: refs({ value: true, evidenceKeys: conflict.evidenceKeys }),
    explanation: conflict.explanation,
  }))
  const contact = contactSignals(buyer.contact, source.evaluatedAt, signal, warnings)
  const suppressionEvidenceRefs = uniqueSorted(buyer.suppression.flatMap(({ evidenceKey }) => {
    const id = evidenceIds.get(evidenceKey)
    if (id) return [id]
    warnings.add(`evidence_reference_missing:${evidenceKey}`)
    return [`missing-evidence:${evidenceKey}`]
  }))
  if (buyer.suppression.length === 0) warnings.add('suppression_absence_is_not_consent')

  const input = canonicalizeQualificationV2Input({
    tenantId: source.tenantId,
    companyId: company.id,
    productQualificationProfileVersion: profile.profileVersion,
    evaluatedAt: source.evaluatedAt,
    evidence,
    signals: {
      buyerProductFit: {
        productIdentity,
        technicalCompatibility: technical.signal,
        applicationCompatibility: application.signal,
        buyerArchetype: archetype.signal,
        commercialCompatibility: commercial,
        operationalCompatibility: operational,
        missingRequiredCapability: technical.missingRequired,
        excludedBuyerType: archetype.explicitMismatch,
        explicitProductMismatch: productIdentity.matchType === 'explicit_mismatch',
      },
      purchaseTiming: timing,
      companyIdentity: {
        providerIdentifiers: presenceSignal(company.providerIdentifiers, signal, 'Stable provider identifiers support company identity.'),
        nameAgreement: presenceSignal(company.name, signal, 'A cited company name is available.'),
        domainAgreement: presenceSignal(company.domain, signal, 'A cited company domain is available.'),
        phoneAgreement: presenceSignal(company.phone, signal, 'A cited company phone is available.'),
        addressAgreement: presenceSignal(company.address, signal, 'A cited company address is available.'),
        geographyAgreement: presenceSignal(company.geography, signal, 'A cited company geography is available.'),
        operatingStatus: operatingStatusSignal(company.operatingStatus, signal, warnings),
        websiteOwnership: booleanSignal(company.websiteOwned, signal, 'Website ownership uses stored verification.'),
        businessCategory: presenceSignal(company.category, signal, 'A cited business category is available.'),
        businessClosed: normalizeText(company.operatingStatus?.value ?? '') === 'closed',
        conflicts,
      },
      contactConfidence: contact,
      compliance: {
        suppressed: buyer.suppression.length > 0,
        hardBounce: buyer.suppression.some(({ kind }) => kind === 'hard_bounce'),
        complaint: buyer.suppression.some(({ kind }) => kind === 'complaint'),
        prohibitedOutreach: buyer.suppression.some(({ kind }) =>
          kind === 'unsubscribe' || kind === 'manual_suppression' || kind === 'channel_block'),
        evidenceIds: suppressionEvidenceRefs,
      },
    },
  })
  return {
    input,
    warnings: uniqueSorted([...warnings]),
    suppressionEvidenceRefs,
    identity: {
      tenantId: source.tenantId,
      productId: profile.productId,
      profileVersion: profile.profileVersion,
      buyerId: buyer.buyerId,
      ...(buyer.leadId ? { leadId: buyer.leadId } : {}),
      companyId: company.id,
      ...(buyer.contact ? { contactId: buyer.contact.id } : {}),
    },
    legacy: buyer.legacy,
  }
}

function validateSource(source: CanonicalQualificationAssemblySource): void {
  if (!source.tenantId?.trim() || !source.evaluatedAt || !source.profile.productId || !source.buyer.company.id) {
    throw new CanonicalQualificationAssemblyError('INVALID_SOURCE')
  }
  const mismatches = [
    ...(source.profile.tenantId === source.tenantId ? [] : [`profile:${source.profile.productId}`]),
    ...(source.buyer.tenantId === source.tenantId ? [] : [`buyer:${source.buyer.company.id}`]),
    ...source.evidence.filter(({ tenantId }) => tenantId !== source.tenantId).map(({ key }) => `evidence:${key}`),
  ]
  if (mismatches.length) throw new CanonicalQualificationAssemblyError('TENANT_MISMATCH', mismatches)
  const duplicateKeys = duplicates(source.evidence.map(({ key }) => key))
  if (duplicateKeys.length) throw new CanonicalQualificationAssemblyError('DUPLICATE_EVIDENCE_KEY', duplicateKeys)
}

export function normalizeCanonicalSourceEvidence(item: CanonicalSourceEvidence): QualificationV2Evidence {
  const canonicalId = item.canonicalId?.trim()
  const id = canonicalId || `legacy-scoped:${sha256(JSON.stringify({
    tenantId: item.tenantId,
    legacyId: item.legacyId ?? null,
    providerId: item.providerId,
    sourceId: item.sourceId,
    claim: item.claim,
    capturedAt: item.capturedAt,
  }))}`
  return {
    id,
    tenantId: item.tenantId,
    referenceKind: canonicalId ? 'canonical' : 'legacy_scoped',
    sourceType: sourceType(item.providerId),
    sourceId: item.sourceId,
    claim: item.claim,
    capturedAt: item.capturedAt,
    ...(item.observedAt ? { observedAt: item.observedAt } : {}),
    ...(item.expiresAt ? { expiresAt: item.expiresAt } : {}),
    confidence: item.confidence,
    critical: item.critical ?? false,
  }
}

function productIdentitySignal(
  profile: CanonicalProductProfileSource,
  trade: CanonicalTradeSource | undefined,
  signal: SignalFactory,
  warnings: Set<string>,
): QualificationV2Signal & { matchType: 'exact_hs_or_trade' | 'verified_family' | 'keyword_only' | 'none' | 'explicit_mismatch' } {
  const hsMatch = overlaps(profile.hsCodes?.value, trade?.matchedHsCodes?.value)
  const nameMatch = overlaps(profile.canonicalNames?.value, trade?.matchedProductNames?.value)
  const evidence = [profile.hsCodes, trade?.matchedHsCodes, profile.canonicalNames, trade?.matchedProductNames]
  if (hsMatch || nameMatch) return { ...signal(1, 'Exact HS-code or trade-product evidence matches the product profile.', ...evidence), matchType: 'exact_hs_or_trade' }
  if (trade?.keywordOnlyMatch?.value) return { ...signal(0, 'Only keyword similarity is available; it receives no qualifying credit.', trade.keywordOnlyMatch), matchType: 'keyword_only' }
  if (trade?.matchedProductNames && profile.canonicalNames) {
    return { ...signal(0, 'Stored trade products do not match the canonical product names.', ...evidence), matchType: 'explicit_mismatch' }
  }
  warnings.add('product_identity_evidence_missing')
  return { ...signal(0, 'No cited exact product or HS-code match is available.'), matchType: 'none' }
}

type SignalFactory = (value: number, explanation: string, ...values: Array<ProvenancedValue<unknown> | undefined>) => QualificationV2Signal

function compatibilitySignal(
  required: readonly string[],
  supported: readonly string[],
  signal: SignalFactory,
  explanation: string,
  evidence: Array<ProvenancedValue<unknown> | undefined>,
): { signal: QualificationV2Signal; missingRequired: boolean; explicitMismatch: boolean } {
  if (!required.length || !supported.length) return { signal: signal(0, explanation, ...evidence), missingRequired: false, explicitMismatch: false }
  const supportedSet = new Set(supported.map(normalizeText))
  const matches = required.filter((item) => supportedSet.has(normalizeText(item))).length
  return {
    signal: signal(matches / required.length, explanation, ...evidence),
    missingRequired: matches < required.length,
    explicitMismatch: matches === 0,
  }
}

function commercialSignal(
  profile: CanonicalProductProfileSource,
  trade: CanonicalTradeSource | undefined,
  signal: SignalFactory,
  warnings: Set<string>,
): QualificationV2Signal {
  if (!profile.minimumOrderQuantity || !trade?.requiredMinimumOrderQuantity) {
    warnings.add('moq_compatibility_evidence_missing')
    return signal(0, 'MOQ compatibility is unavailable.', profile.minimumOrderQuantity, trade?.requiredMinimumOrderQuantity)
  }
  return signal(
    trade.requiredMinimumOrderQuantity.value >= profile.minimumOrderQuantity.value ? 1 : 0,
    'Buyer order requirement is compared with the proven seller MOQ.',
    profile.minimumOrderQuantity,
    trade.requiredMinimumOrderQuantity,
  )
}

function operationalSignal(
  profile: CanonicalProductProfileSource,
  trade: CanonicalTradeSource | undefined,
  signal: SignalFactory,
  warnings: Set<string>,
): QualificationV2Signal {
  const checks: boolean[] = []
  if (profile.annualCapacity && trade?.requiredAnnualVolume) checks.push(profile.annualCapacity.value >= trade.requiredAnnualVolume.value)
  else warnings.add('capacity_compatibility_evidence_missing')
  if (profile.supportedGeographies && trade?.destinationGeography) {
    checks.push(profile.supportedGeographies.value.map(normalizeText).includes(normalizeText(trade.destinationGeography.value)))
  } else warnings.add('market_compatibility_evidence_missing')
  if (!checks.length) return signal(0, 'No cited capacity or geography compatibility evidence is available.')
  return signal(checks.filter(Boolean).length / checks.length, 'Capacity and destination geography use explicit stored constraints.', profile.annualCapacity, trade?.requiredAnnualVolume, profile.supportedGeographies, trade?.destinationGeography)
}

function timingSignals(
  trade: CanonicalTradeSource | undefined,
  evaluatedAt: string,
  signal: SignalFactory,
  warnings: Set<string>,
): QualificationV2Input['signals']['purchaseTiming'] {
  if (!trade) warnings.add('purchase_timing_evidence_missing')
  const recency = recencyRatio(trade?.latestImportAt?.value, evaluatedAt)
  const current = trade?.currentShipmentCount?.value
  const previous = trade?.previousShipmentCount?.value
  const trend = current === undefined || previous === undefined
    ? 0
    : previous === 0 ? (current > 0 ? 1 : 0) : clampRatio(current / previous / 1.2)
  const cadence = trade?.replenishmentCadenceDays?.value
  const cadenceRatio = cadence === undefined ? 0 : cadence <= 45 ? 1 : cadence <= 90 ? 0.7 : cadence <= 180 ? 0.4 : 0.1
  const changes = (trade?.supplierAdditions?.value ?? 0) + (trade?.supplierRemovals?.value ?? 0)
  return {
    shipmentRecency: signal(recency, 'Import recency follows the documented 90/180/365-day windows.', trade?.latestImportAt),
    frequencyTrend: signal(trend, 'Shipment trend requires both current and previous period counts.', trade?.currentShipmentCount, trade?.previousShipmentCount),
    replenishmentCadence: signal(cadenceRatio, 'Replenishment cadence uses the stored cadence interval.', trade?.replenishmentCadenceDays),
    sourcingTrigger: signal(trade?.sourcingTrigger?.value ? 1 : 0, 'Sourcing timing requires an explicit stored trigger.', trade?.sourcingTrigger),
    supplierChangePotential: signal(changes > 0 ? 1 : 0, 'Supplier-change potential uses explicit additions or removals, never concentration alone.', trade?.supplierAdditions, trade?.supplierRemovals),
  }
}

function contactSignals(
  contact: CanonicalContactSource | undefined,
  evaluatedAt: string,
  signal: SignalFactory,
  warnings: Set<string>,
): QualificationV2Input['signals']['contactConfidence'] {
  if (!contact) {
    warnings.add('contact_evidence_missing')
    const missing = (explanation: string) => signal(0, explanation)
    return {
      present: false,
      purchasingInfluence: missing('No contact role evidence is available.'),
      seniority: missing('No contact seniority evidence is available.'),
      employmentDomainMatch: missing('No employment/domain evidence is available.'),
      verifiedReachableChannels: missing('No verified reachable channel is available.'),
      freshness: missing('No contact freshness evidence is available.'),
      corroboration: missing('No contact corroboration evidence is available.'),
    }
  }
  const title = normalizeText(contact.title?.value ?? '')
  const purchasing = /procurement|purchasing|sourcing|supply chain|buyer|owner/.test(title)
  const senior = /chief|vp|vice president|director|head|manager|owner|president/.test(title)
  const channelVerified = contact.emailVerification?.value === 'verified'
  const fresh = recencyRatio(contact.verifiedAt?.value, evaluatedAt)
  return {
    present: true,
    purchasingInfluence: signal(purchasing ? 1 : 0, 'Role relevance uses deterministic purchasing-title terms.', contact.title),
    seniority: signal(senior ? 1 : 0, 'Seniority uses deterministic title terms.', contact.title),
    employmentDomainMatch: booleanSignal(contact.employmentDomainMatch, signal, 'Employment/domain match uses stored verification.'),
    verifiedReachableChannels: signal(channelVerified ? 1 : 0, 'Reachability uses the stored email verification result.', contact.email, contact.emailVerification),
    freshness: signal(fresh, 'Contact freshness uses the dated verification record.', contact.verifiedAt),
    corroboration: signal(clampRatio((contact.sourceCount?.value ?? 0) / 2), 'Contact corroboration uses the count of independent stored sources.', contact.sourceCount),
  }
}

function presenceSignal(value: ProvenancedValue<unknown> | undefined, signal: SignalFactory, explanation: string): QualificationV2Signal {
  const present = value !== undefined && (Array.isArray(value.value) ? value.value.length > 0 : String(value.value).trim().length > 0)
  return signal(present ? 1 : 0, explanation, value)
}

function booleanSignal(value: ProvenancedValue<boolean> | undefined, signal: SignalFactory, explanation: string): QualificationV2Signal {
  return signal(value?.value === true ? 1 : 0, explanation, value)
}

function operatingStatusSignal(value: ProvenancedValue<string> | undefined, signal: SignalFactory, warnings: Set<string>): QualificationV2Signal {
  if (!value) warnings.add('operating_status_evidence_missing')
  return signal(normalizeText(value?.value ?? '') === 'operating' ? 1 : 0, 'Operating status uses the stored provider state.', value)
}

function recencyRatio(dateValue: string | undefined, evaluatedAt: string): number {
  const observed = Date.parse(dateValue ?? '')
  const evaluated = Date.parse(evaluatedAt)
  if (!Number.isFinite(observed) || !Number.isFinite(evaluated)) return 0
  const days = Math.max(0, Math.floor((evaluated - observed) / 86_400_000))
  if (days <= 90) return 1
  if (days <= 180) return 0.8
  if (days <= 365) return 0.55
  return 0
}

function overlaps(left: readonly string[] | undefined, right: readonly string[] | undefined): boolean {
  if (!left?.length || !right?.length) return false
  const set = new Set(left.map(normalizeText))
  return right.some((value) => set.has(normalizeText(value)))
}

function sourceType(providerId: string): QualificationV2Evidence['sourceType'] {
  const provider = normalizeText(providerId)
  if (provider === 'importyeti' || provider === 'trade') return 'trade'
  if (provider === 'outscraper' || provider === 'google' || provider === 'google-maps') return 'public_business'
  if (provider === 'apollo' || provider === 'linkedin') return 'contact_provider'
  if (provider === 'zerobounce' || provider === 'email-verifier') return 'email_verifier'
  if (provider === 'product' || provider === 'knowledge') return 'tenant_document'
  if (provider === 'interaction' || provider === 'suppression') return 'interaction_event'
  if (provider === 'manual' || provider === 'human') return 'human'
  return 'public_web'
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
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

function clampRatio(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
