import { createHash } from 'node:crypto'

import {
  XIWEI_EXTRACTION_SCHEMA_VERSION,
  XIWEI_PRODUCT_CRITERIA,
  canonicalizeXiweiProductEvidenceBundle,
  xiweiProductEvidenceBundleSchema,
  xiweiProductObservationSchema,
  type AgentEvidenceRef,
  type XiweiProductCriterion,
  type XiweiProductFacts,
  type XiweiProductObservation,
} from '@aivoya/contracts'

import {
  canonicalizeProfileString,
  canonicalizeProfileStringList,
} from './product-qualification-profile.js'

/**
 * A source segment grounded by the extraction boundary, carrying the canonical
 * knowledge-evidence identity the segment was committed under. Callers supply
 * these; the normalizer never invents identities.
 */
export interface XiweiSegmentEvidence {
  segmentId: string
  evidenceId: string
  tenantId: string
  productId: string
  knowledgeVersionId: string
  sourceType: AgentEvidenceRef['sourceType']
  sourceId: string
  claim: string
  capturedAt: string
  observedAt?: string
  expiresAt?: string
  confidence?: number
  critical?: boolean
}

/**
 * An explicitly registered, versioned deterministic inference rule. Rules are
 * the only path to INFERRED facts and must cite already-normalized evidence.
 */
export interface XiweiInferenceRule {
  ruleId: string
  criterion: XiweiProductCriterion
  derive: (facts: Readonly<XiweiProductFacts>) => { value: unknown; inputEvidenceRefs: string[] } | undefined
}

export interface NormalizeXiweiObservationsInput {
  tenantId: string
  productId: string
  productFileId: string
  parseJobId: string
  bundleVersion: string
  sourceFileSha256: string
  capturedAt: string
  asOf: string
  observations: unknown[]
  segments: XiweiSegmentEvidence[]
  unstructuredEvidenceRefs?: string[]
  warnings?: string[]
  inferenceRules?: XiweiInferenceRule[]
}

export interface XiweiProductEvidenceBundleDraft {
  bundleVersion: string
  fingerprint: string
  tenantId: string
  productId: string
  productFileId: string
  parseJobId: string
  extractionSchemaVersion: typeof XIWEI_EXTRACTION_SCHEMA_VERSION
  sourceFileSha256: string
  capturedAt: string
  evaluatedAt: string
  knowledgeVersionIds: string[]
  facts: XiweiProductFacts
  evidenceRefs: AgentEvidenceRef[]
  unstructuredEvidenceRefs: string[]
  warnings: string[]
}

type Fact = XiweiProductFacts[XiweiProductCriterion]

interface ParsedObservation {
  observation: XiweiProductObservation
  evidenceIds: string[]
  expired: boolean
  expiresAt?: string
}

export function normalizeXiweiObservations(
  input: NormalizeXiweiObservationsInput,
): XiweiProductEvidenceBundleDraft {
  const asOfMs = parseInstant(input.asOf, 'XIWEI_AS_OF_INVALID')
  const segments = validateSegments(input, asOfMs)
  const observations = input.observations.map((raw) => parseObservation(raw, segments, asOfMs))

  const facts = {} as Record<XiweiProductCriterion, Fact>
  const warnings = [...(input.warnings ?? [])]
  for (const criterion of XIWEI_PRODUCT_CRITERIA) {
    facts[criterion] = deriveDirectFact(criterion, observations.filter(
      (entry) => entry.observation.criterion === criterion,
    ), input.asOf, warnings)
  }

  const directlyGroundedEvidenceIds = new Set(XIWEI_PRODUCT_CRITERIA.flatMap((criterion) => {
    const fact = facts[criterion]
    return fact.state === 'OBSERVED' || fact.state === 'NOT_APPLICABLE'
      ? fact.evidenceRefs
      : []
  }))
  const ruleEvidenceIds = applyInferenceRules(
    input.inferenceRules ?? [],
    facts,
    segments,
    directlyGroundedEvidenceIds,
  )

  const citedSegmentIds = new Set(observations.flatMap((entry) => entry.observation.segmentIds))
  for (const segment of input.segments) {
    if (ruleEvidenceIds.has(segment.evidenceId)) citedSegmentIds.add(segment.segmentId)
  }
  const cited = input.segments.filter((segment) => citedSegmentIds.has(segment.segmentId))
  const evidenceRefs = cited.map((segment) => toEvidenceRef(segment, observations))
  const unstructuredEvidenceRefs = input.unstructuredEvidenceRefs ?? []
  const evidenceIds = new Set(evidenceRefs.map((ref) => ref.id))
  for (const id of unstructuredEvidenceRefs) {
    if (!evidenceIds.has(id)) throw new Error(`XIWEI_EVIDENCE_CLOSURE_GAP:${id}`)
  }

  const draft: XiweiProductEvidenceBundleDraft = {
    bundleVersion: input.bundleVersion,
    fingerprint: '0'.repeat(64),
    tenantId: input.tenantId,
    productId: input.productId,
    productFileId: input.productFileId,
    parseJobId: input.parseJobId,
    extractionSchemaVersion: XIWEI_EXTRACTION_SCHEMA_VERSION,
    sourceFileSha256: input.sourceFileSha256,
    capturedAt: input.capturedAt,
    evaluatedAt: input.asOf,
    knowledgeVersionIds: uniqueSorted(cited.map((segment) => segment.knowledgeVersionId)),
    facts: facts as XiweiProductFacts,
    evidenceRefs,
    unstructuredEvidenceRefs,
    warnings: uniqueSorted(warnings),
  }
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(canonicalizeXiweiProductEvidenceBundle(draft)))
    .digest('hex')
  const bundle = { ...draft, fingerprint }
  // Defense in depth: the strict contract re-checks tenant scope, duplicate
  // identities, and complete evidence closure over every fact.
  xiweiProductEvidenceBundleSchema.parse(bundle)
  return bundle
}

function validateSegments(
  input: NormalizeXiweiObservationsInput,
  asOfMs: number,
): Map<string, XiweiSegmentEvidence> {
  const bySegment = new Map<string, XiweiSegmentEvidence>()
  const evidenceIds = new Set<string>()
  for (const segment of input.segments) {
    if (bySegment.has(segment.segmentId)) {
      throw new Error(`XIWEI_DUPLICATE_SEGMENT:${segment.segmentId}`)
    }
    if (evidenceIds.has(segment.evidenceId)) {
      throw new Error(`XIWEI_DUPLICATE_EVIDENCE_IDENTITY:${segment.evidenceId}`)
    }
    if (segment.tenantId !== input.tenantId) {
      throw new Error(`XIWEI_CROSS_TENANT_EVIDENCE:${segment.evidenceId}`)
    }
    if (segment.productId !== input.productId) {
      throw new Error(`XIWEI_EVIDENCE_SCOPE_MISMATCH:${segment.evidenceId}`)
    }
    const capturedAtMs = parseInstant(
      segment.capturedAt,
      `XIWEI_SEGMENT_CAPTURED_AT_INVALID:${segment.evidenceId}`,
    )
    const observedAtMs = segment.observedAt === undefined
      ? undefined
      : parseInstant(segment.observedAt, `XIWEI_SEGMENT_OBSERVED_AT_INVALID:${segment.evidenceId}`)
    const expiresAtMs = segment.expiresAt === undefined
      ? undefined
      : parseInstant(segment.expiresAt, `XIWEI_SEGMENT_EXPIRES_AT_INVALID:${segment.evidenceId}`)
    if (capturedAtMs > asOfMs || (observedAtMs !== undefined && observedAtMs > asOfMs)) {
      throw new Error(`XIWEI_FUTURE_EVIDENCE:${segment.evidenceId}`)
    }
    if (observedAtMs !== undefined && expiresAtMs !== undefined && expiresAtMs <= observedAtMs) {
      throw new Error(`XIWEI_SEGMENT_TEMPORAL_ORDER_INVALID:${segment.evidenceId}`)
    }
    bySegment.set(segment.segmentId, segment)
    evidenceIds.add(segment.evidenceId)
  }
  return bySegment
}

function parseObservation(
  raw: unknown,
  segments: Map<string, XiweiSegmentEvidence>,
  asOfMs: number,
): ParsedObservation {
  const parsed = xiweiProductObservationSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(`XIWEI_OBSERVATION_INVALID:${parsed.error.issues[0]?.message ?? 'invalid observation'}`)
  }
  const observation = parsed.data
  if (observation.observedAt && Date.parse(observation.observedAt) > asOfMs) {
    throw new Error(`XIWEI_FUTURE_EVIDENCE:${observation.criterion}`)
  }
  const evidenceIds: string[] = []
  const segmentExpiries: number[] = []
  for (const segmentId of observation.segmentIds) {
    const segment = segments.get(segmentId)
    if (!segment) throw new Error(`XIWEI_UNGROUNDED_SEGMENT:${segmentId}`)
    evidenceIds.push(segment.evidenceId)
    if (segment.expiresAt) segmentExpiries.push(Date.parse(segment.expiresAt))
  }
  const expiryCandidates = [
    ...(observation.expiresAt ? [Date.parse(observation.expiresAt)] : []),
    ...segmentExpiries,
  ]
  const expiresAt = expiryCandidates.length > 0
    ? new Date(Math.min(...expiryCandidates)).toISOString()
    : undefined
  return {
    observation,
    evidenceIds: uniqueSorted(evidenceIds),
    expired: expiresAt !== undefined && Date.parse(expiresAt) <= asOfMs,
    ...(expiresAt ? { expiresAt } : {}),
  }
}

function deriveDirectFact(
  criterion: XiweiProductCriterion,
  entries: ParsedObservation[],
  asOf: string,
  warnings: string[],
): Fact {
  const currentValues = entries.filter((entry) => !entry.expired && entry.observation.assertionKind === 'VALUE')
  const currentNotApplicable = entries.filter((entry) => !entry.expired && entry.observation.assertionKind === 'NOT_APPLICABLE')
  const stale = entries.filter((entry) => entry.expired)

  if (currentValues.length > 0 && currentNotApplicable.length > 0) {
    warnings.push(`${criterion}: cited NOT_APPLICABLE assertion conflicts with cited values`)
    return contradictedFact(
      unionEvidenceIds(currentValues),
      unionEvidenceIds(currentNotApplicable),
      'A cited NOT_APPLICABLE assertion conflicts with cited values.',
    )
  }
  if (currentValues.length > 0) return valueFact(criterion, currentValues, warnings)
  if (currentNotApplicable.length > 0) return notApplicableFact(currentNotApplicable)
  if (stale.length > 0) {
    warnings.push(`${criterion}: cited evidence expired at ${asOf}`)
    const expiresAt = stale
      .map((entry) => entry.expiresAt as string)
      .sort((left, right) => Date.parse(right) - Date.parse(left))[0]
    return {
      state: 'STALE',
      evidenceRefs: unionEvidenceIds(stale),
      reason: 'Every cited observation expired at the evaluation instant.',
      expiresAt,
    } as Fact
  }
  return {
    state: 'UNKNOWN',
    evidenceRefs: [],
    reason: 'No cited observation supports this criterion.',
  } as Fact
}

function valueFact(
  criterion: XiweiProductCriterion,
  entries: ParsedObservation[],
  warnings: string[],
): Fact {
  const groups = new Map<string, { value: unknown; entries: ParsedObservation[] }>()
  for (const entry of entries) {
    const value = canonicalizeCriterionValue(criterion, entry.observation.value)
    const key = JSON.stringify(value)
    const group = groups.get(key) ?? { value, entries: [] }
    group.entries.push(entry)
    groups.set(key, group)
  }
  const ordered = [...groups.values()].sort((left, right) =>
    JSON.stringify(left.value).localeCompare(JSON.stringify(right.value)))
  const first = ordered[0]
  if (!first) throw new Error('XIWEI_INTERNAL_EMPTY_VALUE_GROUP')
  if (ordered.length > 1) {
    warnings.push(`${criterion}: conflicting cited values`)
    return contradictedFact(
      unionEvidenceIds(first.entries),
      unionEvidenceIds(ordered.slice(1).flatMap((group) => group.entries)),
      'Cited observations assert conflicting values.',
    )
  }
  const top = [...first.entries].sort((left, right) =>
    right.observation.confidence - left.observation.confidence
    || left.observation.reason.localeCompare(right.observation.reason))[0]
  if (!top) throw new Error('XIWEI_INTERNAL_EMPTY_VALUE_GROUP')
  return {
    state: 'OBSERVED',
    value: first.value,
    evidenceRefs: unionEvidenceIds(first.entries),
    reason: top.observation.reason,
    confidence: Math.max(...first.entries.map((entry) => entry.observation.confidence)),
    ...temporalBounds(first.entries),
  } as Fact
}

function notApplicableFact(entries: ParsedObservation[]): Fact {
  const top = [...entries].sort((left, right) =>
    right.observation.confidence - left.observation.confidence
    || left.observation.reason.localeCompare(right.observation.reason))[0]
  if (!top) throw new Error('XIWEI_INTERNAL_EMPTY_VALUE_GROUP')
  return {
    state: 'NOT_APPLICABLE',
    evidenceRefs: unionEvidenceIds(entries),
    reason: top.observation.reason,
    confidence: Math.max(...entries.map((entry) => entry.observation.confidence)),
    ...temporalBounds(entries),
  } as Fact
}

function contradictedFact(evidenceRefs: string[], contradictionRefs: string[], reason: string): Fact {
  return {
    state: 'CONTRADICTED',
    evidenceRefs,
    reason,
    contradiction: { evidenceRefs: contradictionRefs, reason },
  } as Fact
}

function applyInferenceRules(
  rules: XiweiInferenceRule[],
  facts: Record<XiweiProductCriterion, Fact>,
  segments: Map<string, XiweiSegmentEvidence>,
  directlyGroundedEvidenceIds: ReadonlySet<string>,
): Set<string> {
  const ruleIds = new Set<string>()
  for (const rule of rules) {
    if (ruleIds.has(rule.ruleId)) throw new Error(`XIWEI_DUPLICATE_INFERENCE_RULE:${rule.ruleId}`)
    ruleIds.add(rule.ruleId)
  }
  const knownEvidenceIds = new Set([...segments.values()].map((segment) => segment.evidenceId))
  const citedEvidenceIds = new Set<string>()
  for (const rule of [...rules].sort((left, right) => left.ruleId.localeCompare(right.ruleId))) {
    const fact = facts[rule.criterion]
    if (fact.state !== 'UNKNOWN') continue
    const derived = rule.derive(facts as XiweiProductFacts)
    if (!derived) continue
    const missing = derived.inputEvidenceRefs.filter((id) =>
      !knownEvidenceIds.has(id) || !directlyGroundedEvidenceIds.has(id))
    if (missing.length > 0) throw new Error(`XIWEI_INFERENCE_CLOSURE_GAP:${missing[0]}`)
    derived.inputEvidenceRefs.forEach((id) => citedEvidenceIds.add(id))
    facts[rule.criterion] = {
      state: 'INFERRED',
      value: canonicalizeCriterionValue(rule.criterion, derived.value),
      evidenceRefs: [],
      reason: `Derived by deterministic rule ${rule.ruleId}.`,
      derivation: { ruleId: rule.ruleId, inputEvidenceRefs: uniqueSorted(derived.inputEvidenceRefs) },
    } as Fact
  }
  return citedEvidenceIds
}

function toEvidenceRef(
  segment: XiweiSegmentEvidence,
  observations: ParsedObservation[],
): AgentEvidenceRef {
  const citing = observations.filter((entry) => entry.evidenceIds.includes(segment.evidenceId))
  const confidence = segment.confidence
    ?? (citing.length > 0 ? Math.max(...citing.map((entry) => entry.observation.confidence)) : undefined)
  if (confidence === undefined) {
    throw new Error(`XIWEI_EVIDENCE_CONFIDENCE_MISSING:${segment.evidenceId}`)
  }
  return {
    id: segment.evidenceId,
    tenantId: segment.tenantId,
    referenceKind: 'knowledge_evidence',
    sourceType: segment.sourceType,
    sourceId: segment.sourceId,
    claim: segment.claim,
    capturedAt: segment.capturedAt,
    ...(segment.observedAt ? { observedAt: segment.observedAt } : {}),
    ...(segment.expiresAt ? { expiresAt: segment.expiresAt } : {}),
    confidence,
    ...(segment.critical === undefined ? {} : { critical: segment.critical }),
  }
}

function temporalBounds(entries: ParsedObservation[]): { observedAt?: string; expiresAt?: string } {
  const observed = entries
    .map((entry) => entry.observation.observedAt)
    .filter((value): value is string => value !== undefined)
    .sort((left, right) => Date.parse(right) - Date.parse(left))
  const expiries = entries
    .map((entry) => entry.expiresAt)
    .filter((value): value is string => value !== undefined)
    .sort((left, right) => Date.parse(left) - Date.parse(right))
  return {
    ...(observed.length > 0 ? { observedAt: observed[0] } : {}),
    ...(expiries.length > 0 ? { expiresAt: expiries[0] } : {}),
  }
}

function canonicalizeCriterionValue(criterion: XiweiProductCriterion, value: unknown): unknown {
  if (criterion === 'identity.canonicalName') return canonicalizeProfileString(value as string)
  if (criterion === 'capabilities.specifications') {
    return (value as Array<{ key: string; value: string; unit?: string }>)
      .map((specification) => ({
        key: canonicalizeProfileString(specification.key),
        value: canonicalizeProfileString(specification.value),
        ...(specification.unit ? { unit: canonicalizeProfileString(specification.unit) } : {}),
      }))
      .sort((left, right) => left.key.localeCompare(right.key)
        || left.value.localeCompare(right.value)
        || (left.unit ?? '').localeCompare(right.unit ?? ''))
  }
  if (Array.isArray(value)) return canonicalizeProfileStringList(value as string[])
  return value
}

function unionEvidenceIds(entries: ParsedObservation[]): string[] {
  return uniqueSorted(entries.flatMap((entry) => entry.evidenceIds))
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}

function parseInstant(value: string, code: string): number {
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new Error(code)
  return parsed
}
