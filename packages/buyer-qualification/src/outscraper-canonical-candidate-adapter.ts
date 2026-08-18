import { createHash } from 'node:crypto'

import {
  createCanonicalCandidateCompany,
  createRawDiscoveryEvidence,
  type CanonicalCandidateCompanyDraft,
} from '@aivoya/buyer-qualification'
import type {
  CanonicalCandidateCompany,
  DiscoveryRunDefinition,
  RawDiscoveryEvidence,
} from '@aivoya/contracts'

export interface OutscraperCanonicalCandidateAdapterInput {
  tenantId: string
  discoveryRun: DiscoveryRunDefinition
  payload: unknown
  retrievedAt: string
  discoveredAt: string
  sourceConfidence: number
  sourceUri?: string
  license?: string
}

export type OutscraperCandidatePreparationInput = Omit<
  OutscraperCanonicalCandidateAdapterInput,
  'discoveryRun'
>

type RunlessCandidateDraft = Omit<CanonicalCandidateCompanyDraft, 'discoveryRunId' | 'provenance'> & {
  provenance: Omit<CanonicalCandidateCompanyDraft['provenance'], 'discoveryRunId'>
}

export type OutscraperCandidateWarningCode =
  | 'FALLBACK_PROVIDER_ID'
  | 'INSUFFICIENT_IDENTITY'
  | 'INSUFFICIENT_COMPANY_FACTS'
  | 'CONTRADICTORY_OPERATING_STATUS'

export interface OutscraperCandidateWarning {
  code: OutscraperCandidateWarningCode
  providerRecordId: string
  missingFields: string[]
}

export interface OutscraperCanonicalCandidateAdapterResult {
  rawEvidence: RawDiscoveryEvidence[]
  candidates: CanonicalCandidateCompany[]
  warnings: OutscraperCandidateWarning[]
}

export interface PreparedOutscraperCanonicalCandidates {
  tenantId: string
  rawEvidence: RawDiscoveryEvidence[]
  candidateDrafts: RunlessCandidateDraft[]
  warnings: OutscraperCandidateWarning[]
}

export interface FinalizeOutscraperCanonicalCandidatesInput {
  discoveryRun: DiscoveryRunDefinition
  prepared: PreparedOutscraperCanonicalCandidates
}

const PROVIDER_ID = 'outscraper'

export function adaptOutscraperCanonicalCandidates(
  input: OutscraperCanonicalCandidateAdapterInput,
): OutscraperCanonicalCandidateAdapterResult {
  const prepared = prepareOutscraperCanonicalCandidates(input)
  return {
    rawEvidence: prepared.rawEvidence,
    candidates: finalizeOutscraperCanonicalCandidates({ discoveryRun: input.discoveryRun, prepared }),
    warnings: prepared.warnings,
  }
}

export function prepareOutscraperCanonicalCandidates(
  input: OutscraperCandidatePreparationInput,
): PreparedOutscraperCanonicalCandidates {
  const tenantId = input.tenantId.trim()
  if (!tenantId) throw new TypeError('tenantId is required')
  assertSourceConfidence(input.sourceConfidence)
  const rawById = new Map<string, RawDiscoveryEvidence>()
  const candidateDraftsByKey = new Map<string, RunlessCandidateDraft>()
  const warningByKey = new Map<string, OutscraperCandidateWarning>()

  for (const row of extractRows(input.payload)) {
    const identity = providerRecordIdentity(row)
    const rawEvidence = createRawDiscoveryEvidence({
      tenantId,
      providerId: PROVIDER_ID,
      providerRecordId: identity.recordId,
      payload: jsonValue(row),
      retrievedAt: input.retrievedAt,
      ...(input.sourceUri ? { sourceUri: input.sourceUri } : {}),
      ...(input.license ? { license: input.license } : {}),
      evidence: {
        tenantId,
        referenceKind: 'canonical',
        sourceType: 'public_business',
        sourceId: PROVIDER_ID,
        claim: 'Outscraper Google Maps listing',
        capturedAt: input.retrievedAt,
        confidence: input.sourceConfidence,
      },
    })
    rawById.set(rawEvidence.id, rawEvidence)
    const mapped = mapCandidateDraft(row, rawEvidence, identity, { ...input, tenantId })
    for (const warning of mapped.warnings) addWarning(warningByKey, warning)
    if (mapped.candidateDraft) candidateDraftsByKey.set(`${identity.listingId}\u0000${rawEvidence.id}`, mapped.candidateDraft)
  }

  return {
    tenantId,
    rawEvidence: [...rawById.values()].sort(compareId),
    candidateDrafts: [...candidateDraftsByKey.entries()]
      .sort(([left], [right]) => compareCodeUnits(left, right))
      .map(([, draft]) => draft),
    warnings: [...warningByKey.values()].sort(compareWarning),
  }
}

export function finalizeOutscraperCanonicalCandidates(
  input: FinalizeOutscraperCanonicalCandidatesInput,
): CanonicalCandidateCompany[] {
  if (input.discoveryRun.tenantId !== input.prepared.tenantId) {
    throw new TypeError('discoveryRun must belong to prepared tenantId')
  }
  const candidateById = new Map<string, CanonicalCandidateCompany>()
  for (const draft of input.prepared.candidateDrafts) {
    const candidate = createCanonicalCandidateCompany({
      discoveryRun: input.discoveryRun,
      evidence: input.prepared.rawEvidence,
      draft: {
        ...draft,
        discoveryRunId: input.discoveryRun.id,
        provenance: { ...draft.provenance, discoveryRunId: input.discoveryRun.id },
      },
    })
    candidateById.set(candidate.id, candidate)
  }
  return [...candidateById.values()].sort(compareId)
}

function mapCandidateDraft(
  row: Record<string, unknown>,
  rawEvidence: RawDiscoveryEvidence,
  identity: ProviderIdentity,
  input: OutscraperCandidatePreparationInput,
): { candidateDraft?: RunlessCandidateDraft; warnings: OutscraperCandidateWarning[] } {
  const warnings: OutscraperCandidateWarning[] = []
  if (!identity.listingId) {
    warnings.push({ code: 'INSUFFICIENT_IDENTITY', providerRecordId: rawEvidence.providerRecordId, missingFields: ['placeId'] })
    return { warnings }
  }
  if (identity.fallback) {
    warnings.push({ code: 'FALLBACK_PROVIDER_ID', providerRecordId: rawEvidence.providerRecordId, missingFields: ['placeId'] })
  }

  const reference = { tenantId: rawEvidence.tenantId, rawEvidenceId: rawEvidence.id }
  const fields = explicitFacts(row, reference)
  const operating = operatingFact(row, reference)
  if (operating.contradictory) {
    warnings.push({ code: 'CONTRADICTORY_OPERATING_STATUS', providerRecordId: rawEvidence.providerRecordId, missingFields: [] })
  } else if (operating.fact) {
    fields.push(operating.fact)
  }
  if (fields.length === 0) {
    warnings.push({ code: 'INSUFFICIENT_COMPANY_FACTS', providerRecordId: rawEvidence.providerRecordId, missingFields: ['companyFacts'] })
    return { warnings }
  }

  return {
    candidateDraft: {
      tenantId: input.tenantId,
      discoveredAt: input.discoveredAt,
      providerIdentities: [{
        tenantId: input.tenantId,
        providerId: PROVIDER_ID,
        providerListingId: identity.listingId,
        state: 'OBSERVED',
        confidence: input.sourceConfidence,
        evidenceRefs: [reference],
        provenance: { evidenceRefs: [reference] },
      }],
      facts: fields,
      conflicts: [],
      provenance: { tenantId: input.tenantId, evidenceRefs: [reference] },
      warnings: [],
    },
    warnings,
  }
}

function explicitFacts(row: Record<string, unknown>, reference: { tenantId: string; rawEvidenceId: string }) {
  const facts: Array<{ key: string; state: 'OBSERVED'; value: string | boolean; evidenceRefs: typeof reference[]; explanation: string }> = []
  addFact(facts, 'name', firstString(row, ['name', 'company_name', 'business_name', 'title', 'display_name']), reference)
  const website = firstString(row, ['site', 'website', 'company_website'])
  addFact(facts, 'website', website, reference)
  addFact(facts, 'domain', firstString(row, ['domain', 'company_domain']) ?? domainFromUrl(website), reference)
  addFact(facts, 'companyOwnedDomain', firstString(row, ['company_domain', 'companyDomain', 'domain']), reference)
  addFact(facts, 'phone', firstString(row, ['phone', 'phone_1', 'business_phone']), reference)
  addFact(facts, 'address', firstString(row, ['full_address', 'address']), reference)
  addFact(facts, 'category', firstString(row, ['category', 'type']), reference)
  addFact(facts, 'country', firstString(row, ['country']), reference)
  addFact(facts, 'state', firstString(row, ['state', 'region']), reference)
  addFact(facts, 'city', firstString(row, ['city']), reference)
  return facts
}

function operatingFact(row: Record<string, unknown>, reference: { tenantId: string; rawEvidenceId: string }) {
  const status = firstString(row, ['business_status', 'status'])?.toUpperCase()
  const closed = booleanValue(row, ['permanently_closed', 'is_closed', 'closed'])
  const statusValue = status === 'OPERATIONAL' ? true : status === 'CLOSED_PERMANENTLY' || status === 'CLOSED_TEMPORARILY' ? false : undefined
  if (statusValue !== undefined && closed !== undefined && statusValue === closed) return { contradictory: true }
  const value = closed === undefined ? statusValue : !closed
  return value === undefined ? {} : {
    fact: { key: 'isOperating', state: 'OBSERVED' as const, value, evidenceRefs: [reference], explanation: 'Explicit provider operating status' },
  }
}

function addFact(
  target: Array<{ key: string; state: 'OBSERVED'; value: string | boolean; evidenceRefs: { tenantId: string; rawEvidenceId: string }[]; explanation: string }>,
  key: string,
  value: string | undefined,
  reference: { tenantId: string; rawEvidenceId: string },
): void {
  if (value) target.push({ key, state: 'OBSERVED', value, evidenceRefs: [reference], explanation: `Explicit provider ${key}` })
}

interface ProviderIdentity { recordId: string; listingId?: string; fallback: boolean }

function providerRecordIdentity(row: Record<string, unknown>): ProviderIdentity {
  const placeId = firstString(row, ['place_id', 'placeId', 'google_place_id', 'googlePlaceId'])
  if (placeId) return { recordId: placeId, listingId: placeId, fallback: false }
  const cid = firstString(row, ['cid', 'google_cid', 'googleCid'])
  if (cid) return { recordId: cid, listingId: cid, fallback: true }
  const providerId = firstString(row, ['id', 'record_id', 'recordId'])
  return { recordId: providerId ?? `unidentified-${sha256(canonicalJson(row))}`, fallback: false }
}

function extractRows(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload.flatMap(extractRows)
  if (!isRecord(payload)) return []
  for (const key of ['data', 'results', 'records'] as const) {
    if (Array.isArray(payload[key])) return extractRows(payload[key])
  }
  return [payload]
}

function firstString(row: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function booleanValue(row: Record<string, unknown>, keys: string[]): boolean | undefined {
  for (const key of keys) if (typeof row[key] === 'boolean') return row[key]
  return undefined
}

function domainFromUrl(value: string | undefined): string | undefined {
  if (!value) return undefined
  try { return new URL(value).hostname.replace(/^www\./i, '') || undefined } catch { return undefined }
}

function assertSourceConfidence(value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new TypeError('sourceConfidence must be between 0 and 1')
}

function addWarning(target: Map<string, OutscraperCandidateWarning>, warning: OutscraperCandidateWarning): void {
  const normalized = { ...warning, missingFields: [...new Set(warning.missingFields)].sort() }
  target.set(`${normalized.code}\u0000${normalized.providerRecordId}\u0000${normalized.missingFields.join('\u0000')}`, normalized)
}

function compareWarning(left: OutscraperCandidateWarning, right: OutscraperCandidateWarning): number {
  return compareCodeUnits(left.providerRecordId, right.providerRecordId) || compareCodeUnits(left.code, right.code) || compareCodeUnits(left.missingFields.join('\u0000'), right.missingFields.join('\u0000'))
}

function compareId<T extends { id: string }>(left: T, right: T): number { return compareCodeUnits(left.id, right.id) }
function compareCodeUnits(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0 }
function isRecord(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === 'object' && !Array.isArray(value) }
function sha256(value: string): string { return createHash('sha256').update(value).digest('hex') }

function canonicalJson(value: unknown): string { return JSON.stringify(canonicalValue(value)) }
function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalValue(value[key])]))
}

function jsonValue(value: unknown): RawDiscoveryEvidence['payload'] {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (Array.isArray(value)) return value.map(jsonValue)
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonValue(item)]))
  throw new TypeError('Outscraper provider rows must contain JSON-compatible values')
}
