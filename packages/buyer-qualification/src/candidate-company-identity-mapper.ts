import { createHash } from 'node:crypto'

import {
  canonicalCandidateCompanySchema,
  rawDiscoveryEvidenceSchema,
  type CanonicalCandidateCompany,
  type CandidateCompanyFact,
  type QualificationFactState,
  type QualificationV21Input,
  type QualificationV21Signal,
  type QualificationV2Evidence,
  type RawDiscoveryEvidence,
} from '@aivoya/contracts'

type CompanyIdentitySignals = QualificationV21Input['signals']['companyIdentity']
type EvidenceReference = { tenantId: string; rawEvidenceId: string }

export interface CandidateCompanyIdentityMappingInput {
  candidate: CanonicalCandidateCompany
  evidence: readonly RawDiscoveryEvidence[]
  evaluatedAt: string
}

export interface UnmappedCandidateCompanyFact {
  key: string
  state: QualificationFactState
  evidenceRefs: readonly EvidenceReference[]
  explanation: string
}

export interface CandidateCompanyIdentityMapping {
  tenantId: string
  companyId: string
  candidateId: string
  evaluatedAt: string
  evidence: QualificationV2Evidence[]
  signals: CompanyIdentitySignals
  unmappedFacts: UnmappedCandidateCompanyFact[]
  warnings: string[]
}

export class CandidateCompanyIdentityMappingError extends Error {
  constructor(
    readonly code:
      | 'INVALID_CANDIDATE'
      | 'INVALID_RAW_EVIDENCE'
      | 'TENANT_MISMATCH'
      | 'CANDIDATE_FINGERPRINT_MISMATCH'
      | 'RAW_EVIDENCE_ID_MISMATCH'
      | 'PAYLOAD_HASH_MISMATCH'
      | 'MISSING_EVIDENCE_REFERENCE'
      | 'DUPLICATE_EVIDENCE_CONFLICT'
      | 'UNREFERENCED_EVIDENCE_RECORD'
      | 'INVALID_EVALUATED_AT',
    message: string,
  ) {
    super(`${code}: ${message}`)
    this.name = 'CandidateCompanyIdentityMappingError'
  }
}

const FACT_ALIASES = Object.freeze({
  name: ['companyName', 'name'],
  domain: ['domain'],
  phone: ['phone'],
  address: ['address'],
  geography: ['country', 'state', 'city'],
  operating: ['isOperating'],
  category: ['category'],
} as const)

const IDENTITY_IMPACTS = Object.freeze({
  providerIdentifiers: 'HIGH',
  nameAgreement: 'HIGH',
  domainAgreement: 'HIGH',
  phoneAgreement: 'MEDIUM',
  addressAgreement: 'MEDIUM',
  geographyAgreement: 'MEDIUM',
  operatingStatus: 'HIGH',
  websiteOwnership: 'MEDIUM',
  businessCategory: 'LOW',
  businessClosed: 'HIGH',
} as const)

/**
 * Validate and map canonical discovery output to the provider-neutral V2.1
 * company-identity signals. Provider payloads are validated only for their
 * SHA/reference closure and are never returned or interpreted here.
 */
export function mapCandidateCompanyToQualificationV21Identity(
  input: CandidateCompanyIdentityMappingInput,
): CandidateCompanyIdentityMapping {
  const candidate = validateCandidate(input.candidate)
  const evidence = validateEvidence(candidate, input.evidence)
  parseEvaluatedAt(input.evaluatedAt)
  const evidenceDescriptors = evidence.map(({ evidence: descriptor }) => descriptor)
  const factsByKey = new Map(candidate.facts.map((fact) => [fact.key, fact]))
  const unmappedFacts = candidate.facts
    .filter((fact) => !mappedFactKeys.has(fact.key))
    .map(toUnmappedFact)
    .sort((left, right) => compareCodeUnits(left.key, right.key))
  const warnings = uniqueSorted([
    ...candidate.warnings,
    ...unmappedFacts.map(({ key }) => `unmapped_candidate_fact:${key}`),
  ])

  return {
    tenantId: candidate.tenantId,
    companyId: candidate.resolvedCompanyId ?? candidate.id,
    candidateId: candidate.id,
    evaluatedAt: input.evaluatedAt,
    evidence: evidenceDescriptors,
    signals: {
      providerIdentifiers: providerIdentifiersSignal(candidate),
      nameAgreement: factGroupSignal(factsByKey, FACT_ALIASES.name, 'nameAgreement', 'Canonical candidate name facts are unavailable.'),
      domainAgreement: factGroupSignal(factsByKey, FACT_ALIASES.domain, 'domainAgreement', 'Canonical candidate domain facts are unavailable.'),
      phoneAgreement: factGroupSignal(factsByKey, FACT_ALIASES.phone, 'phoneAgreement', 'Canonical candidate phone facts are unavailable.'),
      addressAgreement: factGroupSignal(factsByKey, FACT_ALIASES.address, 'addressAgreement', 'Canonical candidate address facts are unavailable.'),
      geographyAgreement: factGroupSignal(factsByKey, FACT_ALIASES.geography, 'geographyAgreement', 'Canonical candidate geography facts are unavailable.'),
      operatingStatus: factGroupSignal(factsByKey, FACT_ALIASES.operating, 'operatingStatus', 'Canonical candidate operating status is unavailable.'),
      // A URL is deliberately not an ownership assertion. `websiteOwned` is
      // not a current canonical CandidateCompany key, so this remains UNKNOWN
      // until an explicit future fact is added to the contract.
      websiteOwnership: unknownSignal('Canonical candidate has no explicit website ownership fact.', 'websiteOwnership'),
      businessCategory: factGroupSignal(factsByKey, FACT_ALIASES.category, 'businessCategory', 'Canonical candidate business category is unavailable.'),
      // CandidateCompany v1 has `isOperating`, not a durable closed-business
      // assertion. In particular, false operating status is not permanent
      // closure and must remain UNKNOWN for this auxiliary hard gate.
      businessClosed: unknownSignal('Canonical candidate has no explicit businessClosed fact.', 'businessClosed'),
      conflicts: candidate.conflicts.map((conflict) => ({
        field: conflict.field,
        severity: conflict.severity,
        resolution: conflict.resolution,
        evidenceIds: evidenceIds(conflict.evidenceRefs),
        explanation: conflict.explanation,
      })),
    },
    unmappedFacts,
    warnings,
  }
}

/** Alias spelling for callers that use the canonical contract name. */
export const mapCanonicalCandidateCompanyToV21Identity = mapCandidateCompanyToQualificationV21Identity

const mappedFactKeys = new Set<string>([
  ...FACT_ALIASES.name,
  ...FACT_ALIASES.domain,
  ...FACT_ALIASES.phone,
  ...FACT_ALIASES.address,
  ...FACT_ALIASES.geography,
  ...FACT_ALIASES.operating,
  ...FACT_ALIASES.category,
])

function validateCandidate(candidate: CanonicalCandidateCompany): CanonicalCandidateCompany {
  let parsed: CanonicalCandidateCompany
  try {
    parsed = canonicalCandidateCompanySchema.parse(candidate)
  } catch (error) {
    throw new CandidateCompanyIdentityMappingError('INVALID_CANDIDATE', errorMessage(error))
  }
  const { id, fingerprint, ...canonical } = parsed
  const expectedFingerprint = sha256(canonicalJson(canonical))
  if (fingerprint !== expectedFingerprint || id !== `candidate-company:${expectedFingerprint}`) {
    throw new CandidateCompanyIdentityMappingError('CANDIDATE_FINGERPRINT_MISMATCH', parsed.id)
  }
  return parsed
}

function validateEvidence(
  candidate: CanonicalCandidateCompany,
  records: readonly RawDiscoveryEvidence[],
): RawDiscoveryEvidence[] {
  const evidenceByKey = new Map<string, RawDiscoveryEvidence>()
  for (const record of records) {
    let parsed: RawDiscoveryEvidence
    try {
      parsed = rawDiscoveryEvidenceSchema.parse(record)
    } catch (error) {
      throw new CandidateCompanyIdentityMappingError('INVALID_RAW_EVIDENCE', errorMessage(error))
    }
    if (parsed.tenantId !== candidate.tenantId || parsed.evidence.tenantId !== candidate.tenantId) {
      throw new CandidateCompanyIdentityMappingError('TENANT_MISMATCH', parsed.id)
    }
    const payloadSha256 = sha256(canonicalJson(parsed.payload))
    if (payloadSha256 !== parsed.payloadSha256) {
      throw new CandidateCompanyIdentityMappingError('PAYLOAD_HASH_MISMATCH', parsed.id)
    }
    const identity = rawDiscoveryEvidenceIdentity(parsed)
    if (parsed.id !== `raw-discovery:${identity}` || parsed.evidence.id !== parsed.id) {
      throw new CandidateCompanyIdentityMappingError('RAW_EVIDENCE_ID_MISMATCH', parsed.id)
    }
    const key = referenceKey({ tenantId: parsed.tenantId, rawEvidenceId: parsed.id })
    const existing = evidenceByKey.get(key)
    if (existing && canonicalJson(existing) !== canonicalJson(parsed)) {
      throw new CandidateCompanyIdentityMappingError('DUPLICATE_EVIDENCE_CONFLICT', parsed.id)
    }
    evidenceByKey.set(key, parsed)
  }

  const references = referencedCandidateEvidence(candidate)
  const referencedKeys = new Set(references.map(referenceKey))
  for (const reference of references) {
    if (reference.tenantId !== candidate.tenantId) {
      throw new CandidateCompanyIdentityMappingError('TENANT_MISMATCH', reference.rawEvidenceId)
    }
    if (!evidenceByKey.has(referenceKey(reference))) {
      throw new CandidateCompanyIdentityMappingError('MISSING_EVIDENCE_REFERENCE', reference.rawEvidenceId)
    }
  }
  for (const [key, record] of evidenceByKey) {
    if (!referencedKeys.has(key)) {
      throw new CandidateCompanyIdentityMappingError('UNREFERENCED_EVIDENCE_RECORD', record.id)
    }
  }
  return [...evidenceByKey.values()].sort((left, right) => compareCodeUnits(left.id, right.id))
}

function providerIdentifiersSignal(candidate: CanonicalCandidateCompany): QualificationV21Signal {
  const identities = candidate.providerIdentities
  const evidenceRefs = uniqueReferences(identities.flatMap(({ evidenceRefs }) => evidenceRefs))
  const states = identities.map(({ state }) => state)
  const hasContradiction = states.includes('CONTRADICTED')
  if (hasContradiction) {
    const refs = evidenceIds(evidenceRefs)
    return {
      state: 'CONTRADICTED',
      evidenceIds: refs,
      explanation: 'At least one provider identity is contradicted.',
      impact: IDENTITY_IMPACTS.providerIdentifiers,
      contradiction: {
        evidenceIds: refs.length >= 2 ? refs : [...refs, ...refs].slice(0, 2),
        reason: 'Provider identity evidence is contradicted.',
      },
    }
  }
  const state = states.includes('OBSERVED') ? 'OBSERVED' : states.includes('INFERRED') ? 'INFERRED' : states[0]!
  const signal: QualificationV21Signal = {
    state,
    ...(state === 'OBSERVED' || state === 'INFERRED' ? { value: 1 } : {}),
    evidenceIds: evidenceIds(evidenceRefs),
    explanation: 'Canonical provider identities support company identity.',
    impact: IDENTITY_IMPACTS.providerIdentifiers,
  }
  const inferred = identities.find(({ state: identityState }) => identityState === 'INFERRED')
  if (state === 'INFERRED' && inferred?.derivation) {
    signal.derivation = {
      ruleId: inferred.derivation.ruleId,
      inputEvidenceIds: evidenceIds(inferred.derivation.inputEvidenceRefs),
    }
  }
  return signal
}

function factGroupSignal(
  factsByKey: ReadonlyMap<string, CandidateCompanyFact>,
  keys: readonly string[],
  component: keyof typeof IDENTITY_IMPACTS,
  missingExplanation: string,
): QualificationV21Signal {
  const facts = keys.flatMap((key) => {
    const fact = factsByKey.get(key)
    return fact ? [fact] : []
  })
  if (facts.length === 0) return unknownSignal(missingExplanation, component)
  const refs = uniqueReferences(facts.flatMap(({ evidenceRefs }) => evidenceRefs))
  const state = aggregateState(facts)
  if (state === 'CONTRADICTED') {
    const ids = evidenceIds(refs)
    return {
      state,
      evidenceIds: ids,
      explanation: facts.map(({ explanation }) => explanation).join(' '),
      impact: IDENTITY_IMPACTS[component],
      contradiction: {
        evidenceIds: ids.length >= 2 ? ids : [...ids, ...ids].slice(0, 2),
        reason: facts.find(({ contradiction }) => contradiction)?.contradiction?.reason ?? 'Candidate facts disagree.',
      },
    }
  }
  const known = facts.filter(({ state: factState }) => factState === 'OBSERVED' || factState === 'INFERRED')
  const invalidKnownValue = known.some(({ value }) => !isFactValueCompatible(component, value))
  if (invalidKnownValue) return unknownSignal(`Candidate ${component} fact value cannot be scored safely.`, component, refs)
  const value = component === 'operatingStatus'
    ? (known.some(({ value: factValue }) => factValue === true) ? 1 : 0)
    : (known.length > 0 ? 1 : undefined)
  const signal: QualificationV21Signal = {
    state,
    ...(value !== undefined ? { value } : {}),
    evidenceIds: evidenceIds(refs),
    explanation: facts.map(({ explanation }) => explanation).join(' '),
    impact: IDENTITY_IMPACTS[component],
  }
  const inferred = facts.find(({ state: factState }) => factState === 'INFERRED')
  if (state === 'INFERRED' && inferred?.derivation) {
    signal.derivation = {
      ruleId: inferred.derivation.ruleId,
      inputEvidenceIds: evidenceIds(inferred.derivation.inputEvidenceRefs),
    }
  }
  return signal
}

function unknownSignal(
  explanation: string,
  component: keyof typeof IDENTITY_IMPACTS,
  refs: readonly EvidenceReference[] = [],
): QualificationV21Signal {
  return {
    state: 'UNKNOWN',
    evidenceIds: evidenceIds(refs),
    explanation,
    impact: IDENTITY_IMPACTS[component],
  }
}

function aggregateState(facts: readonly CandidateCompanyFact[]): QualificationFactState {
  if (facts.some(({ state }) => state === 'CONTRADICTED')) return 'CONTRADICTED'
  if (facts.some(({ state }) => state === 'OBSERVED')) return 'OBSERVED'
  if (facts.some(({ state }) => state === 'INFERRED')) return 'INFERRED'
  if (facts.some(({ state }) => state === 'STALE')) return 'STALE'
  if (facts.every(({ state }) => state === 'NOT_APPLICABLE')) return 'NOT_APPLICABLE'
  return 'UNKNOWN'
}

function isFactValueCompatible(component: keyof typeof IDENTITY_IMPACTS, value: CandidateCompanyFact['value']): boolean {
  if (component === 'operatingStatus') return typeof value === 'boolean'
  return typeof value === 'string' && value.trim().length > 0
}

function toUnmappedFact(fact: CandidateCompanyFact): UnmappedCandidateCompanyFact {
  return {
    key: fact.key,
    state: fact.state,
    evidenceRefs: fact.evidenceRefs,
    explanation: fact.explanation,
  }
}

function referencedCandidateEvidence(candidate: CanonicalCandidateCompany): EvidenceReference[] {
  return [
    ...candidate.provenance.evidenceRefs,
    ...candidate.providerIdentities.flatMap((identity) => [
      ...identity.evidenceRefs,
      ...identity.provenance.evidenceRefs,
      ...(identity.derivation?.inputEvidenceRefs ?? []),
      ...(identity.contradiction?.evidenceRefs ?? []),
    ]),
    ...candidate.facts.flatMap((fact) => [
      ...fact.evidenceRefs,
      ...(fact.derivation?.inputEvidenceRefs ?? []),
      ...(fact.contradiction?.evidenceRefs ?? []),
    ]),
    ...candidate.conflicts.flatMap(({ evidenceRefs }) => evidenceRefs),
  ]
}

function uniqueReferences(references: readonly EvidenceReference[]): EvidenceReference[] {
  const byKey = new Map<string, EvidenceReference>()
  for (const reference of references) byKey.set(referenceKey(reference), reference)
  return [...byKey.values()].sort((left, right) => compareCodeUnits(referenceKey(left), referenceKey(right)))
}

function evidenceIds(references: readonly EvidenceReference[]): string[] {
  return uniqueSorted(references.map(({ rawEvidenceId }) => rawEvidenceId))
}

function rawDiscoveryEvidenceIdentity(record: RawDiscoveryEvidence): string {
  const evidence = Object.fromEntries(Object.entries(record.evidence).filter(([key]) => key !== 'id'))
  return sha256(canonicalJson({
    tenantId: record.tenantId,
    providerId: record.providerId,
    providerRecordId: record.providerRecordId,
    payloadSha256: record.payloadSha256,
    retrievedAt: record.retrievedAt,
    ...(record.observedAt !== undefined ? { observedAt: record.observedAt } : {}),
    ...(record.sourceUri !== undefined ? { sourceUri: record.sourceUri } : {}),
    ...(record.license !== undefined ? { license: record.license } : {}),
    evidence,
  }))
}

function referenceKey(reference: EvidenceReference): string {
  return JSON.stringify([reference.tenantId, reference.rawEvidenceId])
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareCodeUnits)
}

function parseEvaluatedAt(value: string): number {
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new CandidateCompanyIdentityMappingError('INVALID_EVALUATED_AT', value)
  return parsed
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Invalid canonical CandidateCompany record'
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
  return Object.fromEntries(Object.keys(record).sort(compareCodeUnits).map((key) => [key, canonicalValue(record[key])]))
}
