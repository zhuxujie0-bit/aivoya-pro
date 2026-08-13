import type { QualificationV21Input, QualificationV21Signal } from '@aivoya/contracts'

import {
  CanonicalQualificationAssemblyError,
  normalizeCanonicalSourceEvidence,
  type CanonicalBuyerSource,
  type CanonicalSourceEvidence,
  type ProvenancedValue,
} from './canonical-input-assembler.js'
import type { ProductQualificationProfile, QualificationFact } from './product-qualification-profile.js'
import { canonicalizeQualificationV21Input } from './qualification-v2-1.js'

export interface CanonicalQualificationV21AssemblySource {
  tenantId: string
  evaluatedAt: string
  profile: ProductQualificationProfile
  buyer: CanonicalBuyerSource
  evidence: CanonicalSourceEvidence[]
}

export interface CanonicalQualificationV21AssemblyResult {
  input: QualificationV21Input
  warnings: string[]
  suppressionEvidenceRefs: string[]
  identity: {
    tenantId: string
    productId: string
    profileVersion: string
    profileFingerprint: string
    buyerId: string
    leadId?: string
    companyId: string
    contactId?: string
  }
  legacy: CanonicalBuyerSource['legacy']
}

type Impact = QualificationV21Signal['impact']

export function assembleCanonicalQualificationV21Input(
  source: CanonicalQualificationV21AssemblySource,
): CanonicalQualificationV21AssemblyResult {
  validateSource(source)
  const warnings = new Set<string>()
  const evidence = source.evidence.map(normalizeCanonicalSourceEvidence)
  const evidenceByKey = new Map(source.evidence.map((item, index) => [item.key, evidence[index]!.id]))
  const buyerRefs = (...values: Array<ProvenancedValue<unknown> | undefined>): string[] => uniqueSorted(
    values.flatMap((value) => value?.evidenceKeys ?? []).flatMap((key) => {
      const id = evidenceByKey.get(key)
      if (id) return [id]
      warnings.add(`evidence_reference_missing:${key}`)
      return [`missing-evidence:${key}`]
    }),
  )
  const profile = source.profile
  const buyer = source.buyer
  const trade = buyer.trade

  const productIdentity = productIdentitySignal(profile, trade, buyerRefs)
  const technical = technicalCompatibilitySignal(profile, trade, buyerRefs)
  const application = comparisonSignal({
    profileFact: profile.identity.applications,
    buyerFact: trade?.applications,
    buyerRefs,
    impact: 'MEDIUM',
    criterion: 'application compatibility',
    suggestedEvidenceType: 'structured_product_application',
  })
  const archetype = buyerArchetypeSignals(profile, buyer.company.buyerType, buyerRefs)
  const commercial = commercialSignal(profile, trade, buyerRefs)
  const operational = operationalSignals(profile, trade, buyerRefs)
  const timing = timingSignals(trade, source.evaluatedAt, buyerRefs)
  const identity = identitySignals(buyer.company, buyerRefs)
  const contact = contactSignals(buyer.contact, source.evaluatedAt, buyerRefs)
  const suppressionEvidenceRefs = uniqueSorted(buyer.suppression.flatMap(({ evidenceKey }) => {
    const id = evidenceByKey.get(evidenceKey)
    if (id) return [id]
    warnings.add(`evidence_reference_missing:${evidenceKey}`)
    return [`missing-evidence:${evidenceKey}`]
  }))
  if (!buyer.suppression.length) warnings.add('suppression_absence_is_not_consent')

  const input = canonicalizeQualificationV21Input({
    tenantId: source.tenantId,
    companyId: buyer.company.id,
    productId: profile.productId,
    productQualificationProfileVersion: profile.profileVersion,
    productQualificationProfileFingerprint: profile.profileFingerprint,
    evaluatedAt: source.evaluatedAt,
    evidence,
    signals: {
      buyerProductFit: {
        productIdentity: productIdentity.signal,
        technicalCompatibility: technical.signal,
        applicationCompatibility: application,
        buyerArchetype: archetype.signal,
        commercialCompatibility: commercial,
        operationalCompatibility: operational.signal,
        missingRequiredCapability: technical.missingRequired,
        excludedBuyerType: archetype.excluded,
        unsupportedMarket: operational.unsupportedMarket,
        explicitProductMismatch: productIdentity.explicitMismatch,
      },
      purchaseTiming: timing,
      companyIdentity: identity.signals,
      contactConfidence: contact,
      compliance: complianceSignals(buyer, suppressionEvidenceRefs),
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
      profileFingerprint: profile.profileFingerprint,
      buyerId: buyer.buyerId,
      ...(buyer.leadId ? { leadId: buyer.leadId } : {}),
      companyId: buyer.company.id,
      ...(buyer.contact ? { contactId: buyer.contact.id } : {}),
    },
    legacy: buyer.legacy,
  }
}

function validateSource(source: CanonicalQualificationV21AssemblySource): void {
  if (!source.tenantId.trim() || !source.evaluatedAt || !source.profile.productId || !source.buyer.company.id) {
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

function productIdentitySignal(
  profile: ProductQualificationProfile,
  trade: CanonicalBuyerSource['trade'],
  buyerRefs: BuyerRefs,
): { signal: QualificationV21Signal; explicitMismatch: QualificationV21Signal } {
  const profileFacts = [profile.identity.canonicalName, profile.identity.aliases, profile.identity.productFamilies, profile.identity.hsCodes]
  const availableFacts = profileFacts.filter(({ state, value }) =>
    (state === 'OBSERVED' || state === 'INFERRED') && value !== undefined)
  const buyerEvidence = buyerRefs(trade?.matchedProductNames, trade?.matchedHsCodes)
  const evidenceIds = uniqueSorted([...availableFacts.flatMap(({ evidenceRefs }) => evidenceRefs), ...buyerEvidence])
  if (!availableFacts.length) {
    const unavailable = unavailableState(profileFacts) ?? 'UNKNOWN'
    const signal = unavailableSignal(unavailable, 'Canonical product identity is not fully supported by structured profile facts.', 'HIGH', evidenceIds, 'structured_product_identity')
    return { signal, explicitMismatch: unknownSignal('A product mismatch cannot be established without structured identity.', 'HIGH', 'structured_product_identity') }
  }
  if (!trade?.matchedProductNames && !trade?.matchedHsCodes) {
    return {
      signal: unknownSignal('No structured buyer product or HS-code evidence exists.', 'HIGH', 'buyer_product_or_hs_code'),
      explicitMismatch: unknownSignal('A product mismatch cannot be established without buyer product evidence.', 'HIGH', 'buyer_product_or_hs_code'),
    }
  }
  const profileNames = [
    ...(profile.identity.canonicalName.value ? [profile.identity.canonicalName.value] : []),
    ...(profile.identity.aliases.value ?? []),
    ...(profile.identity.productFamilies.value ?? []),
  ]
  const match = overlaps(profileNames, trade.matchedProductNames?.value)
    || overlaps(profile.identity.hsCodes.value, trade.matchedHsCodes?.value)
  return {
    signal: inferredSignal(match ? 1 : 0, evidenceIds, 'qualification-v2.1/exact-product-identity', 'Exact normalized name, family, or HS-code equality is used.', 'HIGH'),
    explicitMismatch: inferredSignal(match ? 0 : 1, evidenceIds, 'qualification-v2.1/explicit-product-mismatch', 'A mismatch is confirmed only when both structured sides are known.', 'HIGH'),
  }
}

function technicalCompatibilitySignal(
  profile: ProductQualificationProfile,
  trade: CanonicalBuyerSource['trade'],
  buyerRefs: BuyerRefs,
): { signal: QualificationV21Signal; missingRequired: QualificationV21Signal } {
  const certifications = profile.capabilities.certifications
  const mandatory = profile.disqualifiers.mandatoryCertifications
  const unavailable = unavailableState([certifications, mandatory])
  const tradeRequirements = trade?.requiredCertifications?.value ?? []
  const requirements = uniqueText([...(mandatory.value ?? []), ...tradeRequirements])
  const evidenceIds = uniqueSorted([...certifications.evidenceRefs, ...mandatory.evidenceRefs, ...buyerRefs(trade?.requiredCertifications)])
  if (unavailable) {
    return {
      signal: unavailableSignal(unavailable, 'Structured certification capability is unavailable.', 'HIGH', evidenceIds, 'structured_certification_record'),
      missingRequired: unavailableSignal(unavailable, 'A mandatory-certification gap cannot be established.', 'HIGH', evidenceIds, 'structured_certification_record'),
    }
  }
  if (!requirements.length) {
    const na = notApplicableSignal('No mandatory or buyer-required certification applies.', 'HIGH')
    return { signal: na, missingRequired: na }
  }
  const supported = new Set((certifications.value ?? []).map(normalizeText))
  const missing = requirements.filter((requirement) => !supported.has(normalizeText(requirement)))
  return {
    signal: inferredSignal(missing.length ? 0 : 1, evidenceIds, 'qualification-v2.1/mandatory-certification-match', 'Mandatory certifications are compared by exact normalized value.', 'HIGH'),
    missingRequired: inferredSignal(missing.length ? 1 : 0, evidenceIds, 'qualification-v2.1/missing-required-certification', 'A hard failure requires known certification lists on both sides.', 'HIGH'),
  }
}

function comparisonSignal(input: {
  profileFact: QualificationFact<string[]>
  buyerFact: ProvenancedValue<string[]> | undefined
  buyerRefs: BuyerRefs
  impact: Impact
  criterion: string
  suggestedEvidenceType: string
}): QualificationV21Signal {
  const unavailable = unavailableState([input.profileFact])
  const evidenceIds = uniqueSorted([...input.profileFact.evidenceRefs, ...input.buyerRefs(input.buyerFact)])
  if (unavailable) return unavailableSignal(unavailable, `Structured ${input.criterion} profile facts are unavailable.`, input.impact, evidenceIds, input.suggestedEvidenceType)
  if (!input.buyerFact) return unknownSignal(`Buyer ${input.criterion} evidence is unavailable.`, input.impact, input.suggestedEvidenceType)
  return inferredSignal(
    overlaps(input.profileFact.value, input.buyerFact.value) ? 1 : 0,
    evidenceIds,
    `qualification-v2.1/${input.criterion.replaceAll(' ', '-')}`,
    `${input.criterion} uses exact normalized structured values.`,
    input.impact,
  )
}

function buyerArchetypeSignals(
  profile: ProductQualificationProfile,
  buyerType: ProvenancedValue<string> | undefined,
  buyerRefs: BuyerRefs,
): { signal: QualificationV21Signal; excluded: QualificationV21Signal } {
  const facts = [profile.buyerTargeting.preferredArchetypes, profile.buyerTargeting.acceptableArchetypes, profile.buyerTargeting.excludedArchetypes]
  const unavailable = unavailableState(facts)
  const evidenceIds = uniqueSorted([...facts.flatMap(({ evidenceRefs }) => evidenceRefs), ...buyerRefs(buyerType)])
  if (unavailable || !buyerType) {
    const missing = unavailable
      ? unavailableSignal(unavailable, 'Structured buyer targeting is unavailable.', 'HIGH', evidenceIds, 'structured_buyer_archetype')
      : unknownSignal('The buyer type is unknown; no archetype inference is performed.', 'HIGH', 'verified_buyer_type')
    return { signal: missing, excluded: missing }
  }
  const type = normalizeText(buyerType.value)
  const excluded = (profile.buyerTargeting.excludedArchetypes.value ?? []).map(normalizeText).includes(type)
  const accepted = [...(profile.buyerTargeting.preferredArchetypes.value ?? []), ...(profile.buyerTargeting.acceptableArchetypes.value ?? [])]
    .map(normalizeText).includes(type)
  return {
    signal: inferredSignal(excluded ? 0 : accepted ? 1 : 0, evidenceIds, 'qualification-v2.1/buyer-archetype', 'Only an explicit stored buyer type is compared; no website inference occurs.', 'HIGH'),
    excluded: inferredSignal(excluded ? 1 : 0, evidenceIds, 'qualification-v2.1/excluded-buyer-type', 'An excluded buyer type is a confirmed exact match.', 'HIGH'),
  }
}

function commercialSignal(profile: ProductQualificationProfile, trade: CanonicalBuyerSource['trade'], buyerRefs: BuyerRefs): QualificationV21Signal {
  const moq = profile.commercial.minimumOrderQuantity
  const unavailable = unavailableState([moq])
  const evidenceIds = uniqueSorted([...moq.evidenceRefs, ...buyerRefs(trade?.requiredMinimumOrderQuantity)])
  if (unavailable) return unavailableSignal(unavailable, 'Structured seller MOQ is unavailable.', 'MEDIUM', evidenceIds, 'structured_moq')
  if (!trade?.requiredMinimumOrderQuantity) return unknownSignal('Buyer order-size requirement is unavailable.', 'MEDIUM', 'buyer_order_size')
  return inferredSignal(trade.requiredMinimumOrderQuantity.value >= moq.value! ? 1 : 0, evidenceIds, 'qualification-v2.1/moq-compatibility', 'Known buyer order size is compared with known seller MOQ.', 'MEDIUM')
}

function operationalSignals(profile: ProductQualificationProfile, trade: CanonicalBuyerSource['trade'], buyerRefs: BuyerRefs): {
  signal: QualificationV21Signal
  unsupportedMarket: QualificationV21Signal
} {
  const capacity = profile.commercial.annualCapacity
  const markets = profile.markets.targetCountries
  const unsupported = profile.disqualifiers.unsupportedMarkets
  const evidenceIds = uniqueSorted([
    ...capacity.evidenceRefs, ...markets.evidenceRefs, ...unsupported.evidenceRefs,
    ...buyerRefs(trade?.requiredAnnualVolume, trade?.destinationGeography),
  ])
  const unavailable = unavailableState([capacity, markets, unsupported])
  if (unavailable || !trade?.requiredAnnualVolume || !trade.destinationGeography) {
    const missing = unavailable
      ? unavailableSignal(unavailable, 'Structured capacity or market facts are unavailable.', 'HIGH', evidenceIds, 'structured_capacity_and_market')
      : unknownSignal('Buyer volume or destination geography is unavailable.', 'HIGH', 'buyer_volume_and_destination')
    return { signal: missing, unsupportedMarket: missing }
  }
  const destination = normalizeText(trade.destinationGeography.value)
  const blocked = [...(unsupported.value ?? []), ...(profile.markets.excludedCountries.value ?? [])].map(normalizeText).includes(destination)
  const supportedMarket = (markets.value ?? []).map(normalizeText).includes(destination)
  const capacityFit = capacity.value! >= trade.requiredAnnualVolume.value
  return {
    signal: inferredSignal(!blocked && supportedMarket && capacityFit ? 1 : 0, evidenceIds, 'qualification-v2.1/operational-compatibility', 'Known destination and annual volume are checked against structured seller constraints.', 'HIGH'),
    unsupportedMarket: inferredSignal(blocked ? 1 : 0, evidenceIds, 'qualification-v2.1/unsupported-market', 'Only an explicit unsupported or excluded market match is disqualifying.', 'HIGH'),
  }
}

function timingSignals(trade: CanonicalBuyerSource['trade'], evaluatedAt: string, buyerRefs: BuyerRefs): QualificationV21Input['signals']['purchaseTiming'] {
  return {
    shipmentRecency: trade?.latestImportAt
      ? inferredSignal(recencyRatio(trade.latestImportAt.value, evaluatedAt), buyerRefs(trade.latestImportAt), 'qualification-v2.1/shipment-recency', 'Import recency uses caller-supplied evaluation time.', 'MEDIUM')
      : unknownSignal('Recent import activity is unavailable.', 'MEDIUM', 'recent_import_activity'),
    frequencyTrend: trade?.currentShipmentCount && trade.previousShipmentCount
      ? inferredSignal(trendRatio(trade.currentShipmentCount.value, trade.previousShipmentCount.value), buyerRefs(trade.currentShipmentCount, trade.previousShipmentCount), 'qualification-v2.1/frequency-trend', 'Both current and previous structured shipment counts are required.', 'MEDIUM')
      : unknownSignal('Comparable shipment periods are unavailable.', 'MEDIUM', 'shipment_period_counts'),
    replenishmentCadence: trade?.replenishmentCadenceDays
      ? inferredSignal(cadenceRatio(trade.replenishmentCadenceDays.value), buyerRefs(trade.replenishmentCadenceDays), 'qualification-v2.1/replenishment-cadence', 'Cadence uses a stored interval.', 'LOW')
      : unknownSignal('Replenishment cadence is unavailable.', 'LOW', 'replenishment_cadence'),
    sourcingTrigger: trade?.sourcingTrigger
      ? observedSignal(trade.sourcingTrigger.value ? 1 : 0, buyerRefs(trade.sourcingTrigger), 'Stored sourcing trigger.', 'MEDIUM')
      : unknownSignal('No explicit sourcing trigger is stored.', 'MEDIUM', 'sourcing_or_rfq_signal'),
    supplierChangePotential: trade?.supplierAdditions && trade.supplierRemovals
      ? inferredSignal((trade.supplierAdditions.value + trade.supplierRemovals.value) > 0 ? 1 : 0, buyerRefs(trade.supplierAdditions, trade.supplierRemovals), 'qualification-v2.1/supplier-change', 'Explicit supplier additions and removals are used.', 'LOW')
      : unknownSignal('Supplier additions/removals are unavailable.', 'LOW', 'supplier_change_history'),
  }
}

function identitySignals(company: CanonicalBuyerSource['company'], buyerRefs: BuyerRefs): {
  signals: QualificationV21Input['signals']['companyIdentity']
} {
  const presence = (value: ProvenancedValue<unknown> | undefined, explanation: string, impact: Impact, suggested: string) => value
    ? observedSignal(1, buyerRefs(value), explanation, impact)
    : unknownSignal(explanation, impact, suggested)
  const operating = company.operatingStatus
    ? observedSignal(normalizeText(company.operatingStatus.value) === 'operating' ? 1 : 0, buyerRefs(company.operatingStatus), 'Stored operating status.', 'HIGH')
    : unknownSignal('Operating status is unavailable.', 'HIGH', 'operating_status')
  const domainConflict = company.conflicts.some(({ field }) => field === 'domain')
  const domain = domainConflict
    ? contradictedSignal(company.conflicts.filter(({ field }) => field === 'domain').flatMap(({ evidenceKeys }) => buyerRefs({ value: true, evidenceKeys })), 'Stored company domains conflict.', 'HIGH')
    : presence(company.domain, 'Company domain agreement.', 'HIGH', 'verified_company_domain')
  return {
    signals: {
      providerIdentifiers: presence(company.providerIdentifiers, 'Stable provider identifiers.', 'HIGH', 'provider_company_identifier'),
      nameAgreement: presence(company.name, 'Company name agreement.', 'HIGH', 'verified_company_name'),
      domainAgreement: domain,
      phoneAgreement: presence(company.phone, 'Company phone agreement.', 'MEDIUM', 'verified_company_phone'),
      addressAgreement: presence(company.address, 'Company address agreement.', 'MEDIUM', 'verified_company_address'),
      geographyAgreement: presence(company.geography, 'Company geography agreement.', 'MEDIUM', 'verified_company_geography'),
      operatingStatus: operating,
      websiteOwnership: company.websiteOwned
        ? observedSignal(company.websiteOwned.value ? 1 : 0, buyerRefs(company.websiteOwned), 'Stored website ownership verification.', 'MEDIUM')
        : unknownSignal('Website ownership is unavailable.', 'MEDIUM', 'website_ownership'),
      businessCategory: presence(company.category, 'Company business category.', 'LOW', 'verified_business_category'),
      businessClosed: company.operatingStatus
        ? inferredSignal(normalizeText(company.operatingStatus.value) === 'closed' ? 1 : 0, buyerRefs(company.operatingStatus), 'qualification-v2.1/business-closed', 'Only an explicit closed status triggers the hard fact.', 'HIGH')
        : unknownSignal('Business closure cannot be established.', 'HIGH', 'operating_status'),
      conflicts: company.conflicts.map((conflict) => ({
        field: conflict.field,
        severity: conflict.severity,
        resolution: conflict.resolution,
        evidenceIds: buyerRefs({ value: true, evidenceKeys: conflict.evidenceKeys }),
        explanation: conflict.explanation,
      })),
    },
  }
}

function contactSignals(contact: CanonicalBuyerSource['contact'], evaluatedAt: string, buyerRefs: BuyerRefs): QualificationV21Input['signals']['contactConfidence'] {
  if (!contact) {
    const missing = (explanation: string, suggested: string, impact: Impact) => unknownSignal(explanation, impact, suggested)
    return {
      present: false,
      purchasingInfluence: missing('No contact role is available.', 'buyer_contact_role', 'HIGH'),
      seniority: missing('No contact seniority is available.', 'buyer_contact_role', 'MEDIUM'),
      employmentDomainMatch: missing('Employment/domain match is unavailable.', 'employment_domain_match', 'HIGH'),
      verifiedReachableChannels: missing('No verified reachable channel is available.', 'verified_contact_channel', 'HIGH'),
      freshness: missing('Contact freshness is unavailable.', 'contact_verification_timestamp', 'MEDIUM'),
      corroboration: missing('Contact corroboration is unavailable.', 'independent_contact_source', 'LOW'),
    }
  }
  const title = normalizeText(contact.title?.value ?? '')
  return {
    present: true,
    purchasingInfluence: contact.title
      ? inferredSignal(/procurement|purchasing|sourcing|supply chain|buyer|owner/.test(title) ? 1 : 0, buyerRefs(contact.title), 'qualification-v2.1/purchasing-role', 'Deterministic purchasing-title terms are used.', 'HIGH')
      : unknownSignal('Contact role is unavailable.', 'HIGH', 'buyer_contact_role'),
    seniority: contact.title
      ? inferredSignal(/chief|vp|vice president|director|head|manager|owner|president/.test(title) ? 1 : 0, buyerRefs(contact.title), 'qualification-v2.1/seniority', 'Deterministic seniority-title terms are used.', 'MEDIUM')
      : unknownSignal('Contact seniority is unavailable.', 'MEDIUM', 'buyer_contact_role'),
    employmentDomainMatch: contact.employmentDomainMatch
      ? observedSignal(contact.employmentDomainMatch.value ? 1 : 0, buyerRefs(contact.employmentDomainMatch), 'Stored employment/domain verification.', 'HIGH')
      : unknownSignal('Employment/domain match is unavailable.', 'HIGH', 'employment_domain_match'),
    verifiedReachableChannels: contact.emailVerification
      ? observedSignal(contact.emailVerification.value === 'verified' ? 1 : 0, buyerRefs(contact.email, contact.emailVerification), 'Stored channel verification.', 'HIGH')
      : unknownSignal('Email/channel verification is unavailable.', 'HIGH', 'verified_contact_channel'),
    freshness: contact.verifiedAt
      ? inferredSignal(recencyRatio(contact.verifiedAt.value, evaluatedAt), buyerRefs(contact.verifiedAt), 'qualification-v2.1/contact-freshness', 'Contact freshness uses caller-supplied evaluation time.', 'MEDIUM')
      : unknownSignal('Contact verification timestamp is unavailable.', 'MEDIUM', 'contact_verification_timestamp'),
    corroboration: contact.sourceCount
      ? inferredSignal(Math.min(1, contact.sourceCount.value / 2), buyerRefs(contact.sourceCount), 'qualification-v2.1/contact-corroboration', 'Two independent stored sources receive full corroboration.', 'LOW')
      : unknownSignal('Contact corroboration is unavailable.', 'LOW', 'independent_contact_source'),
  }
}

function complianceSignals(buyer: CanonicalBuyerSource, suppressionEvidenceRefs: string[]): QualificationV21Input['signals']['compliance'] {
  const signal = (kind: CanonicalBuyerSource['suppression'][number]['kind'], name: string) => {
    const matching = buyer.suppression.filter((item) => item.kind === kind)
    return matching.length
      ? observedSignal(1, suppressionEvidenceRefs, `Stored ${name} evidence is present.`, 'HIGH')
      : unknownSignal(`No stored ${name} record is present; absence is not consent.`, 'LOW', `${name}_status`)
  }
  return {
    suppressed: buyer.suppression.length
      ? observedSignal(1, suppressionEvidenceRefs, 'Stored suppression evidence is present.', 'HIGH')
      : unknownSignal('No stored suppression record is present; absence is not consent.', 'LOW', 'suppression_status'),
    hardBounce: signal('hard_bounce', 'hard bounce'),
    complaint: signal('complaint', 'complaint'),
    prohibitedOutreach: buyer.suppression.some(({ kind }) => kind === 'unsubscribe' || kind === 'manual_suppression' || kind === 'channel_block')
      ? observedSignal(1, suppressionEvidenceRefs, 'Stored prohibited-outreach evidence is present.', 'HIGH')
      : unknownSignal('No stored prohibition record is present; absence is not consent.', 'LOW', 'outreach_permission_status'),
  }
}

function observedSignal(value: number, evidenceIds: string[], explanation: string, impact: Impact): QualificationV21Signal {
  return { state: 'OBSERVED', value, evidenceIds, explanation, impact }
}

function inferredSignal(value: number, evidenceIds: string[], ruleId: string, explanation: string, impact: Impact): QualificationV21Signal {
  return { state: 'INFERRED', value, evidenceIds, explanation, impact, derivation: { ruleId, inputEvidenceIds: evidenceIds } }
}

function unknownSignal(explanation: string, impact: Impact, suggestedEvidenceType: string): QualificationV21Signal {
  return { state: 'UNKNOWN', evidenceIds: [], explanation, impact, suggestedEvidenceType }
}

function unavailableSignal(
  state: 'UNKNOWN' | 'CONTRADICTED' | 'STALE',
  explanation: string,
  impact: Impact,
  evidenceIds: string[],
  suggestedEvidenceType: string,
): QualificationV21Signal {
  if (state === 'CONTRADICTED') {
    return contradictedSignal(evidenceIds, explanation, impact, suggestedEvidenceType)
  }
  return { state, evidenceIds, explanation, impact, suggestedEvidenceType }
}

function contradictedSignal(evidenceIds: string[], explanation: string, impact: Impact, suggestedEvidenceType?: string): QualificationV21Signal {
  const refs = uniqueSorted(evidenceIds)
  return {
    state: 'CONTRADICTED',
    evidenceIds: refs,
    explanation,
    impact,
    contradiction: { evidenceIds: refs, reason: explanation },
    ...(suggestedEvidenceType ? { suggestedEvidenceType } : {}),
  }
}

function notApplicableSignal(explanation: string, impact: Impact): QualificationV21Signal {
  return { state: 'NOT_APPLICABLE', evidenceIds: [], explanation, impact }
}

function unavailableState(facts: QualificationFact<unknown>[]): 'UNKNOWN' | 'CONTRADICTED' | 'STALE' | undefined {
  if (facts.some(({ state }) => state === 'CONTRADICTED')) return 'CONTRADICTED'
  if (facts.some(({ state }) => state === 'STALE')) return 'STALE'
  if (facts.some(({ state }) => state === 'UNKNOWN')) return 'UNKNOWN'
  return undefined
}

function overlaps(left: readonly string[] | undefined, right: readonly string[] | undefined): boolean {
  if (!left?.length || !right?.length) return false
  const values = new Set(left.map(normalizeText))
  return right.some((value) => values.has(normalizeText(value)))
}

function recencyRatio(value: string, evaluatedAt: string): number {
  const observed = Date.parse(value)
  const evaluated = Date.parse(evaluatedAt)
  if (!Number.isFinite(observed) || !Number.isFinite(evaluated)) return 0
  const days = Math.max(0, Math.floor((evaluated - observed) / 86_400_000))
  if (days <= 90) return 1
  if (days <= 180) return 0.8
  if (days <= 365) return 0.55
  return 0
}

function trendRatio(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 1 : 0
  return Math.min(1, Math.max(0, current / previous / 1.2))
}

function cadenceRatio(days: number): number {
  if (days <= 45) return 1
  if (days <= 90) return 0.7
  if (days <= 180) return 0.4
  return 0.1
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

function uniqueText(values: readonly string[]): string[] {
  return [...new Map(values.map((value) => [normalizeText(value), value.trim()])).values()].sort()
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

type BuyerRefs = (...values: Array<ProvenancedValue<unknown> | undefined>) => string[]
