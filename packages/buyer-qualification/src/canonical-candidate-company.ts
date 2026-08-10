import { createHash } from 'node:crypto'

import {
  canonicalCandidateCompanySchema,
  discoveryRunDefinitionSchema,
  rawDiscoveryEvidenceSchema,
  type CanonicalCandidateCompany,
  type CandidateCompanyFact,
  type CandidateCompanyProviderIdentity,
  type DiscoveryRunDefinition,
  type RawDiscoveryEvidence,
} from '@aivoya/contracts'

export interface RawDiscoveryEvidenceInput {
  tenantId: string
  providerId: string
  providerRecordId: string
  payload: RawDiscoveryEvidence['payload']
  retrievedAt: string
  observedAt?: string
  sourceUri?: string
  license?: string
  evidence: Omit<RawDiscoveryEvidence['evidence'], 'id' | 'critical'> & { critical?: boolean }
}

export type DiscoveryRunDefinitionDraft = Omit<DiscoveryRunDefinition, 'schemaVersion' | 'id' | 'fingerprint'>

export interface CreateDiscoveryRunDefinitionInput {
  draft: DiscoveryRunDefinitionDraft
  evidence: RawDiscoveryEvidence[]
}

export type CanonicalCandidateCompanyDraft = Omit<CanonicalCandidateCompany, 'schemaVersion' | 'id' | 'fingerprint'>

export interface CreateCanonicalCandidateCompanyInput {
  discoveryRun: DiscoveryRunDefinition
  draft: CanonicalCandidateCompanyDraft
  evidence: RawDiscoveryEvidence[]
}

export class CanonicalCandidateCompanyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CanonicalCandidateCompanyError'
  }
}

export function createRawDiscoveryEvidence(input: RawDiscoveryEvidenceInput): RawDiscoveryEvidence {
  const tenantId = input.tenantId.trim()
  const providerId = input.providerId.trim()
  const providerRecordId = input.providerRecordId.trim()
  const payload = canonicalValue(input.payload) as RawDiscoveryEvidence['payload']
  const payloadSha256 = sha256(canonicalJson(payload))
  const evidence = canonicalizeEvidenceDescriptor(input.evidence)
  if (evidence.tenantId !== tenantId) {
    throw new CanonicalCandidateCompanyError('Raw evidence descriptor tenant must match raw discovery evidence tenant')
  }
  const identity = rawDiscoveryEvidenceIdentity({
    tenantId,
    providerId,
    providerRecordId,
    payloadSha256,
    retrievedAt: input.retrievedAt,
    ...(input.observedAt !== undefined ? { observedAt: input.observedAt } : {}),
    ...(input.sourceUri !== undefined ? { sourceUri: input.sourceUri.trim() } : {}),
    ...(input.license !== undefined ? { license: input.license.trim() } : {}),
    evidence,
  })

  return parseContract(rawDiscoveryEvidenceSchema, {
    schemaVersion: 'discovery-evidence/raw-v1',
    id: `raw-discovery:${identity}`,
    tenantId,
    providerId,
    providerRecordId,
    payload,
    payloadSha256,
    retrievedAt: input.retrievedAt,
    ...(input.observedAt !== undefined ? { observedAt: input.observedAt } : {}),
    ...(input.sourceUri !== undefined ? { sourceUri: input.sourceUri.trim() } : {}),
    ...(input.license !== undefined ? { license: input.license.trim() } : {}),
    evidence: { id: `raw-discovery:${identity}`, ...evidence },
  })
}

export function createDiscoveryRunDefinition(input: CreateDiscoveryRunDefinitionInput): DiscoveryRunDefinition {
  const draft = canonicalizeDiscoveryRunDraft(input.draft)
  for (const request of draft.providerRequests) {
    if (request.tenantId !== draft.tenantId) {
      throw new CanonicalCandidateCompanyError('Provider request tenant must match discovery run tenant')
    }
  }
  validateEvidenceReferences(draft.tenantId, referencedRunEvidence(draft), input.evidence)

  const canonical = { schemaVersion: 'buyer-discovery/run-v1' as const, ...draft }
  const fingerprint = sha256(canonicalJson(canonical))
  return parseContract(discoveryRunDefinitionSchema, {
    ...canonical,
    id: `discovery-run:${fingerprint}`,
    fingerprint,
  })
}

export function createCanonicalCandidateCompany(input: CreateCanonicalCandidateCompanyInput): CanonicalCandidateCompany {
  const discoveryRun = validateDiscoveryRunDefinition(input.discoveryRun)
  const draft = canonicalizeCandidateDraft(input.draft)
  if (draft.tenantId !== discoveryRun.tenantId) {
    throw new CanonicalCandidateCompanyError('Candidate company and discovery run must belong to the same tenant')
  }
  if (draft.discoveryRunId !== discoveryRun.id) {
    throw new CanonicalCandidateCompanyError('Candidate company must reference the supplied discovery run')
  }
  for (const identity of draft.providerIdentities) {
    if (identity.tenantId !== draft.tenantId) {
      throw new CanonicalCandidateCompanyError('Provider identity tenant must match candidate tenant')
    }
  }

  const references = referencedCandidateEvidence(draft)
  validateEvidenceReferences(draft.tenantId, references, input.evidence)
  validateCandidateProvenance(draft, references)
  validateRunEvidenceSubset(discoveryRun, references)

  const canonical = { schemaVersion: 'candidate-company/v1' as const, ...draft }
  const fingerprint = sha256(canonicalJson(canonical))
  return parseContract(canonicalCandidateCompanySchema, {
    ...canonical,
    id: `candidate-company:${fingerprint}`,
    fingerprint,
  })
}

function canonicalizeEvidenceDescriptor(evidence: RawDiscoveryEvidenceInput['evidence']) {
  return {
    tenantId: evidence.tenantId.trim(),
    referenceKind: evidence.referenceKind,
    sourceType: evidence.sourceType,
    sourceId: evidence.sourceId.trim(),
    claim: evidence.claim.trim(),
    capturedAt: evidence.capturedAt,
    ...(evidence.observedAt !== undefined ? { observedAt: evidence.observedAt } : {}),
    ...(evidence.expiresAt !== undefined ? { expiresAt: evidence.expiresAt } : {}),
    confidence: evidence.confidence,
    critical: evidence.critical ?? false,
  }
}

function canonicalizeDiscoveryRunDraft(draft: DiscoveryRunDefinitionDraft): DiscoveryRunDefinitionDraft {
  const providerRequests = canonicalizeDistinct(
    draft.providerRequests.map((request) => ({
      tenantId: request.tenantId.trim(),
      providerId: request.providerId.trim(),
      providerRequestId: request.providerRequestId.trim(),
      requestFingerprint: request.requestFingerprint,
      requestedAt: request.requestedAt,
      rawEvidenceRefs: uniqueSortedReferences(request.rawEvidenceRefs),
    })),
    providerRequestKey,
    'Provider requests',
  ).sort((left, right) => compareCodeUnits(providerRequestKey(left), providerRequestKey(right)))

  return {
    tenantId: draft.tenantId.trim(),
    productQualificationProfileVersion: draft.productQualificationProfileVersion.trim(),
    productQualificationProfileFingerprint: draft.productQualificationProfileFingerprint,
    searchStrategyVersion: draft.searchStrategyVersion.trim(),
    searchStrategyFingerprint: draft.searchStrategyFingerprint,
    startedAt: draft.startedAt,
    ...(draft.completedAt !== undefined ? { completedAt: draft.completedAt } : {}),
    providerRequests,
    warnings: uniqueSortedStrings(draft.warnings),
  }
}

function canonicalizeCandidateDraft(draft: CanonicalCandidateCompanyDraft): CanonicalCandidateCompanyDraft {
  const providerIdentities = canonicalizeDistinct(
    draft.providerIdentities.map(canonicalizeProviderIdentity),
    providerIdentityKey,
    'Provider identities',
  ).sort((left, right) => compareCodeUnits(providerIdentityKey(left), providerIdentityKey(right)))
  const facts = canonicalizeDistinct(
    draft.facts.map(canonicalizeFact),
    (fact) => tupleKey([fact.key]),
    'Facts',
  ).sort((left, right) => compareCodeUnits(left.key, right.key))
  const conflicts = canonicalizeDistinct(
    draft.conflicts.map((conflict) => ({
      field: conflict.field.trim(),
      severity: conflict.severity,
      resolution: conflict.resolution,
      evidenceRefs: uniqueSortedReferences(conflict.evidenceRefs),
      explanation: conflict.explanation.trim(),
    })),
    (conflict) => tupleKey([conflict.field]),
    'Conflicts',
  ).sort((left, right) => compareCodeUnits(left.field, right.field))

  return {
    tenantId: draft.tenantId.trim(),
    ...(draft.resolvedCompanyId !== undefined ? { resolvedCompanyId: draft.resolvedCompanyId.trim() } : {}),
    discoveryRunId: draft.discoveryRunId.trim(),
    discoveredAt: draft.discoveredAt,
    providerIdentities,
    facts,
    conflicts,
    provenance: {
      tenantId: draft.provenance.tenantId.trim(),
      discoveryRunId: draft.provenance.discoveryRunId.trim(),
      evidenceRefs: uniqueSortedReferences(draft.provenance.evidenceRefs),
    },
    warnings: uniqueSortedStrings(draft.warnings),
  }
}

function canonicalizeProviderIdentity(identity: CandidateCompanyProviderIdentity): CandidateCompanyProviderIdentity {
  return {
    tenantId: identity.tenantId.trim(),
    providerId: identity.providerId.trim(),
    state: identity.state,
    ...(identity.confidence !== undefined ? { confidence: identity.confidence } : {}),
    ...(identity.providerCompanyId !== undefined ? { providerCompanyId: identity.providerCompanyId.trim() } : {}),
    ...(identity.providerListingId !== undefined ? { providerListingId: identity.providerListingId.trim() } : {}),
    ...(identity.providerTradeBuyerId !== undefined ? { providerTradeBuyerId: identity.providerTradeBuyerId.trim() } : {}),
    evidenceRefs: uniqueSortedReferences(identity.evidenceRefs),
    ...(identity.derivation ? {
      derivation: {
        ruleId: identity.derivation.ruleId.trim(),
        inputEvidenceRefs: uniqueSortedReferences(identity.derivation.inputEvidenceRefs),
      },
    } : {}),
    ...(identity.contradiction ? {
      contradiction: {
        evidenceRefs: uniqueSortedReferences(identity.contradiction.evidenceRefs),
        reason: identity.contradiction.reason.trim(),
      },
    } : {}),
    provenance: { evidenceRefs: uniqueSortedReferences(identity.provenance.evidenceRefs) },
  }
}

function canonicalizeFact(fact: CandidateCompanyFact): CandidateCompanyFact {
  return {
    key: fact.key.trim(),
    state: fact.state,
    ...(fact.value !== undefined ? { value: typeof fact.value === 'string' ? fact.value.trim() : fact.value } : {}),
    evidenceRefs: uniqueSortedReferences(fact.evidenceRefs),
    explanation: fact.explanation.trim(),
    ...(fact.derivation ? {
      derivation: {
        ruleId: fact.derivation.ruleId.trim(),
        inputEvidenceRefs: uniqueSortedReferences(fact.derivation.inputEvidenceRefs),
      },
    } : {}),
    ...(fact.contradiction ? {
      contradiction: {
        evidenceRefs: uniqueSortedReferences(fact.contradiction.evidenceRefs),
        reason: fact.contradiction.reason.trim(),
      },
    } : {}),
  }
}

function validateEvidenceReferences(
  tenantId: string,
  references: readonly { tenantId: string, rawEvidenceId: string }[],
  evidenceRecords: readonly RawDiscoveryEvidence[],
): void {
  const evidenceByKey = new Map<string, RawDiscoveryEvidence>()
  for (const record of evidenceRecords) {
    const evidence = validateRawDiscoveryEvidence(record)
    const key = evidenceReferenceKey({ tenantId: evidence.tenantId, rawEvidenceId: evidence.id })
    const existing = evidenceByKey.get(key)
    if (existing && canonicalJson(existing) !== canonicalJson(evidence)) {
      throw new CanonicalCandidateCompanyError(`Evidence ${evidence.id} has conflicting records`)
    }
    evidenceByKey.set(key, evidence)
  }

  for (const reference of references) {
    const normalized = { tenantId: reference.tenantId.trim(), rawEvidenceId: reference.rawEvidenceId.trim() }
    if (normalized.tenantId !== tenantId) {
      throw new CanonicalCandidateCompanyError(`Evidence ${normalized.rawEvidenceId} belongs to another tenant`)
    }
    if (!evidenceByKey.has(evidenceReferenceKey(normalized))) {
      const matchingRecord = [...evidenceByKey.values()].find((evidence) => evidence.id === normalized.rawEvidenceId)
      if (matchingRecord) throw new CanonicalCandidateCompanyError(`Evidence ${normalized.rawEvidenceId} belongs to another tenant`)
      throw new CanonicalCandidateCompanyError(`Unresolved evidence reference: ${normalized.rawEvidenceId}`)
    }
  }
}

function validateCandidateProvenance(draft: CanonicalCandidateCompanyDraft, references: readonly { tenantId: string, rawEvidenceId: string }[]): void {
  if (draft.provenance.tenantId !== draft.tenantId) {
    throw new CanonicalCandidateCompanyError('Candidate provenance tenant must match candidate tenant')
  }
  if (draft.provenance.discoveryRunId !== draft.discoveryRunId) {
    throw new CanonicalCandidateCompanyError('Candidate provenance run must match candidate discovery run')
  }
  const provenance = new Set(draft.provenance.evidenceRefs.map(evidenceReferenceKey))
  for (const reference of references) {
    if (!provenance.has(evidenceReferenceKey(reference))) {
      throw new CanonicalCandidateCompanyError(`Candidate evidence ${reference.rawEvidenceId} is missing from provenance`)
    }
  }
}

function validateRunEvidenceSubset(
  discoveryRun: DiscoveryRunDefinition,
  references: readonly { tenantId: string, rawEvidenceId: string }[],
): void {
  const runReferences = new Set(referencedRunEvidence(discoveryRun).map(evidenceReferenceKey))
  for (const reference of references) {
    if (!runReferences.has(evidenceReferenceKey(reference))) {
      throw new CanonicalCandidateCompanyError(`Evidence ${reference.rawEvidenceId} was not cited by the discovery run`)
    }
  }
}

function referencedRunEvidence(draft: DiscoveryRunDefinitionDraft) {
  return draft.providerRequests.flatMap((request) => request.rawEvidenceRefs)
}

function referencedCandidateEvidence(draft: CanonicalCandidateCompanyDraft) {
  return [
    ...draft.provenance.evidenceRefs,
    ...draft.providerIdentities.flatMap((identity) => [
      ...identity.evidenceRefs,
      ...identity.provenance.evidenceRefs,
      ...(identity.derivation?.inputEvidenceRefs ?? []),
      ...(identity.contradiction?.evidenceRefs ?? []),
    ]),
    ...draft.facts.flatMap((fact) => [
      ...fact.evidenceRefs,
      ...(fact.derivation?.inputEvidenceRefs ?? []),
      ...(fact.contradiction?.evidenceRefs ?? []),
    ]),
    ...draft.conflicts.flatMap((conflict) => conflict.evidenceRefs),
  ]
}

function uniqueSortedReferences<T extends { tenantId: string, rawEvidenceId: string }>(references: readonly T[]): T[] {
  const normalized = references.map((reference) => ({
    ...reference,
    tenantId: reference.tenantId.trim(),
    rawEvidenceId: reference.rawEvidenceId.trim(),
  }))
  return canonicalizeDistinct(normalized, evidenceReferenceKey, 'Evidence references')
    .sort((left, right) => compareCodeUnits(evidenceReferenceKey(left), evidenceReferenceKey(right))) as T[]
}

function uniqueSortedStrings(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()))].sort(compareCodeUnits)
}

function canonicalizeDistinct<T>(items: readonly T[], keyFor: (item: T) => string, label: string): T[] {
  const byKey = new Map<string, T>()
  for (const item of items) {
    const key = keyFor(item)
    const existing = byKey.get(key)
    if (!existing) {
      byKey.set(key, item)
      continue
    }
    if (canonicalJson(existing) !== canonicalJson(item)) {
      throw new CanonicalCandidateCompanyError(`${label} contain conflicting duplicate key: ${key}`)
    }
  }
  return [...byKey.values()]
}

function providerRequestKey(request: DiscoveryRunDefinitionDraft['providerRequests'][number]): string {
  return tupleKey([request.providerId, request.providerRequestId])
}

function providerIdentityKey(identity: CandidateCompanyProviderIdentity): string {
  return tupleKey([
    identity.tenantId,
    identity.providerId,
    identity.providerCompanyId ?? '',
    identity.providerListingId ?? '',
    identity.providerTradeBuyerId ?? '',
  ])
}

function evidenceReferenceKey(reference: { tenantId: string, rawEvidenceId: string }): string {
  return tupleKey([reference.tenantId, reference.rawEvidenceId])
}

function validateRawDiscoveryEvidence(record: RawDiscoveryEvidence): RawDiscoveryEvidence {
  const evidence = parseContract(rawDiscoveryEvidenceSchema, record)
  if (evidence.evidence.id !== evidence.id) {
    throw new CanonicalCandidateCompanyError(`Raw evidence ${evidence.id} has a mismatched nested evidence ID`)
  }
  if (evidence.evidence.tenantId !== evidence.tenantId) {
    throw new CanonicalCandidateCompanyError(`Raw evidence ${evidence.id} has a mismatched nested evidence tenant`)
  }
  const payloadSha256 = sha256(canonicalJson(evidence.payload))
  if (payloadSha256 !== evidence.payloadSha256) {
    throw new CanonicalCandidateCompanyError(`Raw evidence ${evidence.id} has an invalid payload hash`)
  }
  const identity = rawDiscoveryEvidenceIdentity({
    tenantId: evidence.tenantId,
    providerId: evidence.providerId,
    providerRecordId: evidence.providerRecordId,
    payloadSha256,
    retrievedAt: evidence.retrievedAt,
    ...(evidence.observedAt !== undefined ? { observedAt: evidence.observedAt } : {}),
    ...(evidence.sourceUri !== undefined ? { sourceUri: evidence.sourceUri } : {}),
    ...(evidence.license !== undefined ? { license: evidence.license } : {}),
    evidence: canonicalizeEvidenceDescriptor(evidence.evidence),
  })
  if (evidence.id !== `raw-discovery:${identity}`) {
    throw new CanonicalCandidateCompanyError(`Raw evidence ${evidence.id} has an invalid identity`)
  }
  return evidence
}

function validateDiscoveryRunDefinition(record: DiscoveryRunDefinition): DiscoveryRunDefinition {
  const discoveryRun = parseContract(discoveryRunDefinitionSchema, record)
  const { id, fingerprint, ...canonical } = discoveryRun
  const expectedFingerprint = sha256(canonicalJson(canonical))
  if (fingerprint !== expectedFingerprint || id !== `discovery-run:${expectedFingerprint}`) {
    throw new CanonicalCandidateCompanyError(`Discovery run ${id} has an invalid fingerprint or identity`)
  }
  return discoveryRun
}

function rawDiscoveryEvidenceIdentity(value: Record<string, unknown>): string {
  return sha256(canonicalJson(value))
}

function tupleKey(values: readonly string[]): string {
  return canonicalJson(values)
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function parseContract<T>(schema: { parse(value: unknown): T }, value: unknown): T {
  try {
    return schema.parse(value)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid canonical candidate company input'
    throw new CanonicalCandidateCompanyError(message)
  }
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
