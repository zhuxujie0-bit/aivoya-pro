import { createHash } from 'node:crypto'

export const QUALIFICATION_FACT_STATES = [
  'OBSERVED',
  'INFERRED',
  'UNKNOWN',
  'CONTRADICTED',
  'STALE',
  'NOT_APPLICABLE',
] as const

export type QualificationFactState = typeof QUALIFICATION_FACT_STATES[number]

export interface DeterministicDerivation {
  ruleId: string
  inputEvidenceRefs: string[]
}

export interface QualificationFact<T> {
  state: QualificationFactState
  value?: T
  evidenceRefs: string[]
  reason: string
  confidence?: number
  derivation?: DeterministicDerivation
  contradiction?: {
    evidenceRefs: string[]
    reason: string
  }
  suggestedEvidenceType?: string
  observedAt?: string
  expiresAt?: string
}

export interface ProductSpecification {
  key: string
  value: string
  unit?: string
}

export interface ProductQualificationProfileDraft {
  tenantId: string
  productId: string
  profileVersion: string
  identity: {
    canonicalName: QualificationFact<string>
    aliases: QualificationFact<string[]>
    productFamilies: QualificationFact<string[]>
    hsCodes: QualificationFact<string[]>
    applications: QualificationFact<string[]>
    industries: QualificationFact<string[]>
  }
  capabilities: {
    certifications: QualificationFact<string[]>
    materials: QualificationFact<string[]>
    specifications: QualificationFact<ProductSpecification[]>
    oem: QualificationFact<boolean>
    odm: QualificationFact<boolean>
    privateLabel: QualificationFact<boolean>
    customization: QualificationFact<boolean>
  }
  commercial: {
    minimumOrderQuantity: QualificationFact<number>
    viableOrderSize: QualificationFact<{ minimum?: number; maximum?: number }>
    annualCapacity: QualificationFact<number>
    leadTimeDays: QualificationFact<{ minimum?: number; maximum?: number }>
  }
  markets: {
    targetCountries: QualificationFact<string[]>
    excludedCountries: QualificationFact<string[]>
    targetRegions: QualificationFact<string[]>
  }
  buyerTargeting: {
    preferredArchetypes: QualificationFact<string[]>
    acceptableArchetypes: QualificationFact<string[]>
    excludedArchetypes: QualificationFact<string[]>
  }
  disqualifiers: {
    mandatoryCertifications: QualificationFact<string[]>
    unsupportedMarkets: QualificationFact<string[]>
    incompatibleBuyerTypes: QualificationFact<string[]>
    other: QualificationFact<string[]>
  }
  evidenceRefs: string[]
  unstructuredEvidenceRefs: string[]
}

export interface ProductQualificationProfile extends ProductQualificationProfileDraft {
  profileFingerprint: string
}

export type ProductQualificationEvidenceReferenceKind =
  | 'KNOWLEDGE_EVIDENCE'
  | 'CANONICAL_EXTERNAL'
  | 'LEGACY_SCOPED'

export interface ProductQualificationEvidenceDescriptor {
  id: string
  tenantId: string
  referenceKind: ProductQualificationEvidenceReferenceKind
}

export interface ProductQualificationProfileVersionBuildResult {
  status: 'CREATED' | 'UNCHANGED'
  profile: ProductQualificationProfile
  semanticFingerprint: string
  effectiveAt: string
  evidence: ProductQualificationEvidenceDescriptor[]
}

export interface PreviousProductQualificationProfileVersion {
  profile: ProductQualificationProfile
  semanticFingerprint: string
}

export function observedProfileFact<T>(
  value: T,
  evidenceRefs: string[],
  options: { reason?: string; confidence?: number; observedAt?: string; expiresAt?: string } = {},
): QualificationFact<T> {
  return {
    state: 'OBSERVED',
    value,
    evidenceRefs,
    reason: options.reason ?? 'Directly supported by structured evidence.',
    ...(options.confidence === undefined ? {} : { confidence: options.confidence }),
    ...(options.observedAt === undefined ? {} : { observedAt: options.observedAt }),
    ...(options.expiresAt === undefined ? {} : { expiresAt: options.expiresAt }),
  }
}

export function unknownProfileFact<T>(
  reason: string,
  options: { suggestedEvidenceType?: string } = {},
): QualificationFact<T> {
  return {
    state: 'UNKNOWN',
    evidenceRefs: [],
    reason,
    ...(options.suggestedEvidenceType ? { suggestedEvidenceType: options.suggestedEvidenceType } : {}),
  }
}

export function notApplicableProfileFact<T>(reason: string): QualificationFact<T> {
  return { state: 'NOT_APPLICABLE', evidenceRefs: [], reason }
}

export function createProductQualificationProfile(
  draft: ProductQualificationProfileDraft,
): ProductQualificationProfile {
  validateDraft(draft)
  const canonical = canonicalizeDraft(draft)
  return {
    ...canonical,
    profileFingerprint: sha256(canonicalJson(canonical)),
  }
}

export function computeProductQualificationProfileSemanticFingerprint(
  profile: ProductQualificationProfileDraft,
  evidence: ProductQualificationEvidenceDescriptor[] = [],
): string {
  const canonical = canonicalizeDraft(profile)
  const semanticProfile = Object.fromEntries(
    Object.entries(canonical).filter(([key]) => key !== 'profileVersion'),
  )
  return sha256(canonicalJson({
    profile: semanticProfile,
    evidence: canonicalEvidenceDescriptors(evidence).map(({ id, referenceKind }) => ({ id, referenceKind })),
  }))
}

export function buildProductQualificationProfileVersion(input: {
  draft: ProductQualificationProfileDraft
  previous?: PreviousProductQualificationProfileVersion
  effectiveAt: string
  evidence: ProductQualificationEvidenceDescriptor[]
}): ProductQualificationProfileVersionBuildResult {
  if (!Number.isFinite(Date.parse(input.effectiveAt))) {
    throw new Error('PRODUCT_QUALIFICATION_PROFILE_EFFECTIVE_AT_INVALID')
  }
  const evidence = canonicalEvidenceDescriptors(input.evidence)
  if (evidence.some(({ tenantId }) => tenantId !== input.draft.tenantId)) {
    throw new Error('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_TENANT_MISMATCH')
  }
  if (input.previous && (input.previous.profile.tenantId !== input.draft.tenantId
    || input.previous.profile.productId !== input.draft.productId)) {
    throw new Error('PRODUCT_QUALIFICATION_PROFILE_PREVIOUS_SCOPE_MISMATCH')
  }
  const referenced = new Set(allEvidenceRefs(input.draft))
  const described = new Set(evidence.map(({ id }) => id))
  if ([...referenced].some((id) => !described.has(id))) {
    throw new Error('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_DESCRIPTOR_MISSING')
  }
  const semanticFingerprint = computeProductQualificationProfileSemanticFingerprint(input.draft, evidence)
  if (input.previous && semanticFingerprint === input.previous.semanticFingerprint) {
    return {
      status: 'UNCHANGED',
      profile: input.previous.profile,
      semanticFingerprint,
      effectiveAt: input.effectiveAt,
      evidence,
    }
  }
  return {
    status: 'CREATED',
    profile: createProductQualificationProfile(input.draft),
    semanticFingerprint,
    effectiveAt: input.effectiveAt,
    evidence,
  }
}

function canonicalizeDraft(draft: ProductQualificationProfileDraft): ProductQualificationProfileDraft {
  const strings = (fact: QualificationFact<string[]>) => canonicalizeFact(fact, uniqueNormalizedStrings)
  return {
    tenantId: draft.tenantId.trim(),
    productId: draft.productId.trim(),
    profileVersion: draft.profileVersion.trim(),
    identity: {
      canonicalName: canonicalizeFact(draft.identity.canonicalName, normalizeString),
      aliases: strings(draft.identity.aliases),
      productFamilies: strings(draft.identity.productFamilies),
      hsCodes: strings(draft.identity.hsCodes),
      applications: strings(draft.identity.applications),
      industries: strings(draft.identity.industries),
    },
    capabilities: {
      certifications: strings(draft.capabilities.certifications),
      materials: strings(draft.capabilities.materials),
      specifications: canonicalizeFact(draft.capabilities.specifications, (values) => [...values]
        .map((value) => ({
          key: normalizeString(value.key),
          value: normalizeString(value.value),
          ...(value.unit ? { unit: normalizeString(value.unit) } : {}),
        }))
        .sort((left, right) => left.key.localeCompare(right.key)
          || left.value.localeCompare(right.value)
          || (left.unit ?? '').localeCompare(right.unit ?? ''))),
      oem: canonicalizeFact(draft.capabilities.oem),
      odm: canonicalizeFact(draft.capabilities.odm),
      privateLabel: canonicalizeFact(draft.capabilities.privateLabel),
      customization: canonicalizeFact(draft.capabilities.customization),
    },
    commercial: {
      minimumOrderQuantity: canonicalizeFact(draft.commercial.minimumOrderQuantity),
      viableOrderSize: canonicalizeFact(draft.commercial.viableOrderSize),
      annualCapacity: canonicalizeFact(draft.commercial.annualCapacity),
      leadTimeDays: canonicalizeFact(draft.commercial.leadTimeDays),
    },
    markets: {
      targetCountries: strings(draft.markets.targetCountries),
      excludedCountries: strings(draft.markets.excludedCountries),
      targetRegions: strings(draft.markets.targetRegions),
    },
    buyerTargeting: {
      preferredArchetypes: strings(draft.buyerTargeting.preferredArchetypes),
      acceptableArchetypes: strings(draft.buyerTargeting.acceptableArchetypes),
      excludedArchetypes: strings(draft.buyerTargeting.excludedArchetypes),
    },
    disqualifiers: {
      mandatoryCertifications: strings(draft.disqualifiers.mandatoryCertifications),
      unsupportedMarkets: strings(draft.disqualifiers.unsupportedMarkets),
      incompatibleBuyerTypes: strings(draft.disqualifiers.incompatibleBuyerTypes),
      other: strings(draft.disqualifiers.other),
    },
    evidenceRefs: uniqueSorted(draft.evidenceRefs),
    unstructuredEvidenceRefs: uniqueSorted(draft.unstructuredEvidenceRefs),
  }
}

function canonicalizeFact<T>(fact: QualificationFact<T>, normalizeValue?: (value: T) => T): QualificationFact<T> {
  return {
    state: fact.state,
    ...(fact.value === undefined ? {} : { value: normalizeValue ? normalizeValue(fact.value) : fact.value }),
    evidenceRefs: uniqueSorted(fact.evidenceRefs),
    reason: fact.reason.trim(),
    ...(fact.confidence === undefined ? {} : { confidence: clampRatio(fact.confidence) }),
    ...(fact.derivation ? {
      derivation: {
        ruleId: fact.derivation.ruleId.trim(),
        inputEvidenceRefs: uniqueSorted(fact.derivation.inputEvidenceRefs),
      },
    } : {}),
    ...(fact.contradiction ? {
      contradiction: {
        evidenceRefs: uniqueSorted(fact.contradiction.evidenceRefs),
        reason: fact.contradiction.reason.trim(),
      },
    } : {}),
    ...(fact.suggestedEvidenceType ? { suggestedEvidenceType: fact.suggestedEvidenceType.trim() } : {}),
    ...(fact.observedAt ? { observedAt: new Date(fact.observedAt).toISOString() } : {}),
    ...(fact.expiresAt ? { expiresAt: new Date(fact.expiresAt).toISOString() } : {}),
  }
}

function validateDraft(draft: ProductQualificationProfileDraft): void {
  if (!draft.tenantId.trim() || !draft.productId.trim() || !draft.profileVersion.trim()) {
    throw new Error('INVALID_PRODUCT_QUALIFICATION_PROFILE_IDENTITY')
  }
  for (const fact of allFacts(draft)) {
    if (!fact.reason.trim()) throw new Error('PRODUCT_QUALIFICATION_FACT_REASON_REQUIRED')
    if ((fact.state === 'OBSERVED' || fact.state === 'INFERRED') && fact.value === undefined) {
      throw new Error(`PRODUCT_QUALIFICATION_FACT_VALUE_REQUIRED:${fact.state}`)
    }
    if (fact.state === 'OBSERVED' && fact.evidenceRefs.length === 0) {
      throw new Error('OBSERVED_PRODUCT_QUALIFICATION_FACT_EVIDENCE_REQUIRED')
    }
    if (fact.confidence !== undefined && (fact.confidence < 0 || fact.confidence > 1)) {
      throw new Error('PRODUCT_QUALIFICATION_FACT_CONFIDENCE_OUT_OF_RANGE')
    }
    if (fact.observedAt && !Number.isFinite(Date.parse(fact.observedAt))) {
      throw new Error('PRODUCT_QUALIFICATION_FACT_OBSERVED_AT_INVALID')
    }
    if (fact.expiresAt && !Number.isFinite(Date.parse(fact.expiresAt))) {
      throw new Error('PRODUCT_QUALIFICATION_FACT_EXPIRES_AT_INVALID')
    }
  }
}

function allEvidenceRefs(draft: ProductQualificationProfileDraft): string[] {
  return uniqueSorted([
    ...draft.evidenceRefs,
    ...draft.unstructuredEvidenceRefs,
    ...allFacts(draft).flatMap((fact) => [
      ...fact.evidenceRefs,
      ...(fact.derivation?.inputEvidenceRefs ?? []),
      ...(fact.contradiction?.evidenceRefs ?? []),
    ]),
  ])
}

function canonicalEvidenceDescriptors(
  evidence: ProductQualificationEvidenceDescriptor[],
): ProductQualificationEvidenceDescriptor[] {
  const canonical = evidence.map((item) => ({
    id: item.id.trim(),
    tenantId: item.tenantId.trim(),
    referenceKind: item.referenceKind,
  })).sort((left, right) => left.id.localeCompare(right.id)
    || left.referenceKind.localeCompare(right.referenceKind))
  if (canonical.some(({ id, tenantId }) => !id || !tenantId)) {
    throw new Error('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_INVALID')
  }
  const ids = canonical.map(({ id }) => id)
  if (new Set(ids).size !== ids.length) {
    throw new Error('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_DUPLICATE')
  }
  return canonical
}

function allFacts(draft: ProductQualificationProfileDraft): QualificationFact<unknown>[] {
  return [
    ...Object.values(draft.identity),
    ...Object.values(draft.capabilities),
    ...Object.values(draft.commercial),
    ...Object.values(draft.markets),
    ...Object.values(draft.buyerTargeting),
    ...Object.values(draft.disqualifiers),
  ] as QualificationFact<unknown>[]
}

function uniqueNormalizedStrings(values: string[]): string[] {
  const caseVariants = new Map<string, string[]>()
  for (const value of values) {
    const normalized = normalizeString(value)
    const key = normalized.toLowerCase()
    caseVariants.set(key, [...(caseVariants.get(key) ?? []), normalized])
  }
  return [...caseVariants.values()].map((variants) => [...variants]
    .sort((left, right) => left < right ? -1 : left > right ? 1 : 0)[0]!)
    .sort((left, right) => left.localeCompare(right))
}

/** Canonical domain string form: trimmed with collapsed internal whitespace. */
export function canonicalizeProfileString(value: string): string {
  return normalizeString(value)
}

/** Canonical order-insensitive string list: normalized, case-variant deduped, sorted. */
export function canonicalizeProfileStringList(values: string[]): string[] {
  return uniqueNormalizedStrings(values)
}

function normalizeString(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right))
}

function clampRatio(value: number): number {
  return Math.max(0, Math.min(1, value))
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
