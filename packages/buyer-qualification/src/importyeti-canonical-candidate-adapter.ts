import { createHash } from 'node:crypto'

import {
  createCanonicalCandidateCompany,
  createRawDiscoveryEvidence,
  type CanonicalCandidateCompanyDraft,
} from '@aivoya/buyer-qualification'
import {
  discoveryRunDefinitionSchema,
  type CanonicalCandidateCompany,
  type DiscoveryRunDefinition,
  type RawDiscoveryEvidence,
} from '@aivoya/contracts'

export interface ImportYetiCanonicalCandidateAdapterInput {
  tenantId: string
  discoveryRun: DiscoveryRunDefinition
  payload: unknown
  retrievedAt: string
  discoveredAt: string
  sourceConfidence: number
  sourceUri?: string
  license?: string
}

export type ImportYetiCandidatePreparationInput = Omit<
  ImportYetiCanonicalCandidateAdapterInput,
  'discoveryRun'
>

type RunlessCandidateDraft = Omit<CanonicalCandidateCompanyDraft, 'discoveryRunId' | 'provenance'> & {
  provenance: Omit<CanonicalCandidateCompanyDraft['provenance'], 'discoveryRunId'>
}

export type ImportYetiCandidateWarningCode =
  | 'INSUFFICIENT_COMPANY_IDENTITY'
  | 'DERIVED_PROVIDER_RECORD_ID'

export interface ImportYetiCandidateWarning {
  code: ImportYetiCandidateWarningCode
  providerRecordId: string
  missingFields: string[]
}

export interface ImportYetiCanonicalCandidateAdapterResult {
  discoveryRun: DiscoveryRunDefinition
  rawEvidence: RawDiscoveryEvidence[]
  candidates: CanonicalCandidateCompany[]
  warnings: ImportYetiCandidateWarning[]
}

export interface PreparedImportYetiCandidateCompanies {
  tenantId: string
  rawEvidence: RawDiscoveryEvidence[]
  candidateDrafts: RunlessCandidateDraft[]
  warnings: ImportYetiCandidateWarning[]
}

export interface FinalizeImportYetiCandidateCompaniesInput {
  discoveryRun: DiscoveryRunDefinition
  prepared: PreparedImportYetiCandidateCompanies
}

export function adaptImportYetiCandidateCompanies(
  input: ImportYetiCanonicalCandidateAdapterInput,
): ImportYetiCanonicalCandidateAdapterResult {
  const discoveryRun = discoveryRunDefinitionSchema.parse(input.discoveryRun)
  const prepared = prepareImportYetiCandidateCompanies(input)
  const candidates = finalizeImportYetiCandidateCompanies({ discoveryRun, prepared })

  return {
    discoveryRun,
    rawEvidence: prepared.rawEvidence,
    candidates,
    warnings: prepared.warnings,
  }
}

export function prepareImportYetiCandidateCompanies(
  input: ImportYetiCandidatePreparationInput,
): PreparedImportYetiCandidateCompanies {
  const tenantId = input.tenantId.trim()
  if (!tenantId) throw new TypeError('tenantId is required')
  assertSourceConfidence(input.sourceConfidence)

  const rawById = new Map<string, RawDiscoveryEvidence>()
  const candidateDraftsByKey = new Map<string, RunlessCandidateDraft>()
  const warningsByKey = new Map<string, ImportYetiCandidateWarning>()

  for (const row of extractRows(input.payload)) {
    const identity = providerRecordIdentity(row)
    const rawEvidence = createRawDiscoveryEvidence({
      tenantId,
      providerId: 'importyeti',
      providerRecordId: identity.recordId,
      payload: jsonValue(row),
      retrievedAt: input.retrievedAt,
      ...(input.sourceUri ? { sourceUri: input.sourceUri } : {}),
      ...(input.license ? { license: input.license } : {}),
      evidence: {
        tenantId,
        referenceKind: 'canonical',
        sourceType: 'public_business',
        sourceId: 'importyeti',
        claim: 'ImportYeti company discovery record',
        capturedAt: input.retrievedAt,
        confidence: input.sourceConfidence,
      },
    })
    rawById.set(rawEvidence.id, rawEvidence)

    if (identity.derived) {
      addWarning(warningsByKey, {
        code: 'DERIVED_PROVIDER_RECORD_ID', providerRecordId: identity.recordId, missingFields: ['providerRecordId'],
      })
    }

    const name = stringValue(row, ['company_name', 'companyName', 'importer_name', 'importerName', 'name', 'key'])
    const missingFields = [
      ...(!identity.companyId ? ['providerCompanyId'] : []),
      ...(!name ? ['companyName'] : []),
    ]
    if (missingFields.length > 0) {
      addWarning(warningsByKey, { code: 'INSUFFICIENT_COMPANY_IDENTITY', providerRecordId: identity.recordId, missingFields })
      continue
    }

    const evidenceRefs = [{ tenantId, rawEvidenceId: rawEvidence.id }]
    const facts = [{
      key: 'companyName', state: 'OBSERVED' as const, value: name as string, evidenceRefs,
      explanation: 'ImportYeti explicitly returned the company name.',
    }]
    const country = stringValue(row, ['country', 'company_country', 'companyCountry', 'destination_country', 'destinationCountry'])
    if (country) {
      facts.push({
        key: 'country', state: 'OBSERVED', value: country, evidenceRefs,
        explanation: 'ImportYeti explicitly returned the company country.',
      })
    }
    const structuredFacts = [
      ['website', stringValue(row, ['site', 'website', 'company_website'])],
      ['domain', stringValue(row, ['domain', 'company_domain', 'companyDomain'])],
      ['companyOwnedDomain', stringValue(row, ['company_domain', 'companyDomain', 'domain'])],
      ['phone', stringValue(row, ['phone', 'business_phone'])],
      ['address', stringValue(row, ['address', 'full_address'])],
    ] as const
    for (const [key, value] of structuredFacts) {
      if (value) {
        facts.push({
          key,
          state: 'OBSERVED',
          value,
          evidenceRefs,
          explanation: `ImportYeti explicitly returned the company ${key}.`,
        })
      }
    }
    const draft: RunlessCandidateDraft = {
      tenantId,
      discoveredAt: input.discoveredAt,
      providerIdentities: [{
        tenantId,
        providerId: 'importyeti',
        providerCompanyId: identity.companyId as string,
        state: 'OBSERVED',
        confidence: input.sourceConfidence,
        evidenceRefs,
        provenance: { evidenceRefs },
      }],
      facts,
      conflicts: [],
      provenance: { tenantId, evidenceRefs },
      warnings: [],
    }
    candidateDraftsByKey.set(`${identity.companyId}\u0000${rawEvidence.id}`, draft)
  }

  return {
    tenantId,
    rawEvidence: [...rawById.values()].sort((left, right) => compareCodeUnits(left.id, right.id)),
    candidateDrafts: [...candidateDraftsByKey.entries()]
      .sort(([left], [right]) => compareCodeUnits(left, right))
      .map(([, draft]) => draft),
    warnings: [...warningsByKey.values()].sort(compareWarnings),
  }
}

export function finalizeImportYetiCandidateCompanies(
  input: FinalizeImportYetiCandidateCompaniesInput,
): CanonicalCandidateCompany[] {
  const discoveryRun = discoveryRunDefinitionSchema.parse(input.discoveryRun)
  if (discoveryRun.tenantId !== input.prepared.tenantId) {
    throw new TypeError('discoveryRun must belong to prepared tenantId')
  }

  const candidateById = new Map<string, CanonicalCandidateCompany>()
  for (const draft of input.prepared.candidateDrafts) {
    const candidate = createCanonicalCandidateCompany({
      discoveryRun,
      evidence: input.prepared.rawEvidence,
      draft: {
        ...draft,
        discoveryRunId: discoveryRun.id,
        provenance: { ...draft.provenance, discoveryRunId: discoveryRun.id },
      },
    })
    candidateById.set(candidate.id, candidate)
  }
  return [...candidateById.values()].sort((left, right) => compareCodeUnits(left.id, right.id))
}

function extractRows(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload.filter(isRecord)
  if (!isRecord(payload)) return []
  for (const key of ['companies', 'shipments', 'results', 'data', 'records'] as const) {
    if (Array.isArray(payload[key])) return payload[key].filter(isRecord)
  }
  return [payload]
}

function providerRecordIdentity(row: Record<string, unknown>): { recordId: string; companyId?: string; derived: boolean } {
  const companyId = stringValue(row, ['company_id', 'companyId', 'importer_id', 'importerId', 'id'])
  if (companyId) return { recordId: companyId, companyId, derived: false }
  const recordId = stringValue(row, ['company_link', 'companyLink'])
  if (recordId) return { recordId, derived: false }
  return { recordId: `unidentified-${sha256(canonicalJson(row))}`, derived: true }
}

function stringValue(row: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function addWarning(target: Map<string, ImportYetiCandidateWarning>, warning: ImportYetiCandidateWarning): void {
  const normalized = { ...warning, missingFields: [...new Set(warning.missingFields)].sort() }
  target.set(`${normalized.code}\u0000${normalized.providerRecordId}\u0000${normalized.missingFields.join('\u0000')}`, normalized)
}

function compareWarnings(left: ImportYetiCandidateWarning, right: ImportYetiCandidateWarning): number {
  return compareCodeUnits(left.providerRecordId, right.providerRecordId)
    || compareCodeUnits(left.code, right.code)
    || compareCodeUnits(left.missingFields.join('\u0000'), right.missingFields.join('\u0000'))
}

function compareCodeUnits(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0 }

function assertSourceConfidence(value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new TypeError('sourceConfidence must be between 0 and 1')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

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
  throw new TypeError('ImportYeti provider rows must contain JSON-compatible values')
}
