import { createHash } from 'node:crypto'

import {
  canonicalTradeShipmentEvidenceSchema,
  rawTradeEvidenceSchema,
  type CanonicalTradeMeasurement,
  type CanonicalTradeShipmentEvidence,
  type RawTradeEvidence,
  type TradePartyReference,
} from '@aivoya/contracts'

export interface RawTradeEvidenceInput {
  tenantId: string
  providerId: string
  providerRecordId: string
  payload: RawTradeEvidence['payload']
  retrievedAt: string
  observedAt?: string
  sourceUri?: string
  license?: string
}

export type CanonicalTradeShipmentDraft = Omit<
  CanonicalTradeShipmentEvidence,
  'schemaVersion' | 'id' | 'fingerprint' | 'source'
>

export interface TradeEvidenceReference {
  id: string
  tenantId: string
}

export interface CreateCanonicalTradeShipmentEvidenceInput {
  rawEvidence: RawTradeEvidence
  draft: CanonicalTradeShipmentDraft
  evidence?: TradeEvidenceReference[]
}

export class CanonicalTradeEvidenceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CanonicalTradeEvidenceError'
  }
}

export function createRawTradeEvidence(input: RawTradeEvidenceInput): RawTradeEvidence {
  const payload = canonicalValue(input.payload) as RawTradeEvidence['payload']
  const payloadSha256 = sha256(canonicalJson(payload))
  const tenantId = input.tenantId.trim()
  const providerId = input.providerId.trim()
  const providerRecordId = input.providerRecordId.trim()
  const retrievedAt = input.retrievedAt
  const identity = sha256(canonicalJson({
    tenantId,
    providerId,
    providerRecordId,
    payloadSha256,
    retrievedAt,
    observedAt: input.observedAt,
    sourceUri: input.sourceUri?.trim(),
    license: input.license?.trim(),
  }))

  return rawTradeEvidenceSchema.parse({
    schemaVersion: 'trade-evidence/raw-v1',
    id: `raw-trade:${identity}`,
    tenantId,
    providerId,
    providerRecordId,
    payload,
    payloadSha256,
    retrievedAt,
    ...(input.observedAt ? { observedAt: input.observedAt } : {}),
    ...(input.sourceUri ? { sourceUri: input.sourceUri.trim() } : {}),
    ...(input.license ? { license: input.license.trim() } : {}),
  })
}

export function createCanonicalTradeShipmentEvidence(
  input: CreateCanonicalTradeShipmentEvidenceInput,
): CanonicalTradeShipmentEvidence {
  const rawEvidence = rawTradeEvidenceSchema.parse(input.rawEvidence)
  const draft = canonicalizeDraft(input.draft)
  if (draft.tenantId !== rawEvidence.tenantId) {
    throw new CanonicalTradeEvidenceError('Raw and canonical trade evidence must belong to the same tenant')
  }
  if (draft.shipment.providerShipmentId !== rawEvidence.providerRecordId) {
    throw new CanonicalTradeEvidenceError('Canonical shipment must retain the raw provider record identity')
  }

  validateEvidenceOwnership(rawEvidence, draft, input.evidence ?? [])

  const canonical = {
    schemaVersion: 'trade-evidence/canonical-shipment-v1' as const,
    ...draft,
    source: {
      rawEvidenceId: rawEvidence.id,
      providerId: rawEvidence.providerId,
      providerRecordId: rawEvidence.providerRecordId,
      retrievedAt: rawEvidence.retrievedAt,
      ...(rawEvidence.observedAt ? { observedAt: rawEvidence.observedAt } : {}),
    },
  }
  const fingerprint = sha256(canonicalJson(canonical))
  return canonicalTradeShipmentEvidenceSchema.parse({
    ...canonical,
    id: `trade-shipment:${fingerprint}`,
    fingerprint,
  })
}

function canonicalizeDraft(draft: CanonicalTradeShipmentDraft): CanonicalTradeShipmentDraft {
  return {
    tenantId: draft.tenantId.trim(),
    buyer: canonicalizeParty(draft.buyer),
    supplier: canonicalizeParty(draft.supplier),
    shipment: {
      providerShipmentId: draft.shipment.providerShipmentId.trim(),
      shipmentDate: draft.shipment.shipmentDate,
      ...(draft.shipment.billOfLadingNumber
        ? { billOfLadingNumber: draft.shipment.billOfLadingNumber.trim() }
        : {}),
    },
    product: {
      rawDescription: draft.product.rawDescription.trim(),
      ...(draft.product.normalizedProductId ? { normalizedProductId: draft.product.normalizedProductId.trim() } : {}),
      ...(draft.product.normalizedFamilyId ? { normalizedFamilyId: draft.product.normalizedFamilyId.trim() } : {}),
      ...(draft.product.hsCode ? { hsCode: draft.product.hsCode.trim() } : {}),
    },
    ...(draft.quantity ? { quantity: canonicalizeMeasurement(draft.quantity) } : {}),
    ...(draft.weight ? { weight: canonicalizeMeasurement(draft.weight) } : {}),
    ...(draft.monetaryValue ? {
      monetaryValue: {
        amount: draft.monetaryValue.amount,
        currency: draft.monetaryValue.currency.trim().toUpperCase(),
        assessment: draft.monetaryValue.assessment,
        confidence: draft.monetaryValue.confidence,
        evidenceRefs: uniqueSorted(draft.monetaryValue.evidenceRefs),
        ...(draft.monetaryValue.derivation ? {
          derivation: {
            ruleId: draft.monetaryValue.derivation.ruleId.trim(),
            inputEvidenceRefs: uniqueSorted(draft.monetaryValue.derivation.inputEvidenceRefs),
          },
        } : {}),
      },
    } : {}),
    route: {
      ...(draft.route.originCountry ? { originCountry: draft.route.originCountry.trim() } : {}),
      ...(draft.route.destinationCountry ? { destinationCountry: draft.route.destinationCountry.trim() } : {}),
      ...(draft.route.portOfLoading ? { portOfLoading: draft.route.portOfLoading.trim() } : {}),
      ...(draft.route.portOfDischarge ? { portOfDischarge: draft.route.portOfDischarge.trim() } : {}),
    },
    confidence: draft.confidence,
    provenance: {
      normalizationVersion: draft.provenance.normalizationVersion.trim(),
      evidenceRefs: uniqueSorted(draft.provenance.evidenceRefs),
    },
  }
}

function canonicalizeParty(party: TradePartyReference): TradePartyReference {
  const providerEntityIds = [...new Map(party.providerEntityIds.map((item) => {
    const normalized = { providerId: item.providerId.trim(), entityId: item.entityId.trim() }
    return [`${normalized.providerId}\u0000${normalized.entityId}`, normalized] as const
  })).values()].sort((left, right) =>
    left.providerId.localeCompare(right.providerId) || left.entityId.localeCompare(right.entityId),
  )
  return {
    ...(party.canonicalCompanyId ? { canonicalCompanyId: party.canonicalCompanyId.trim() } : {}),
    ...(party.name ? { name: party.name.trim() } : {}),
    providerEntityIds,
    ...(party.country ? { country: party.country.trim() } : {}),
  }
}

function canonicalizeMeasurement(measurement: CanonicalTradeMeasurement): CanonicalTradeMeasurement {
  return {
    value: measurement.value,
    unit: measurement.unit.trim(),
    assessment: measurement.assessment,
    confidence: measurement.confidence,
    evidenceRefs: uniqueSorted(measurement.evidenceRefs),
    ...(measurement.derivation ? {
      derivation: {
        ruleId: measurement.derivation.ruleId.trim(),
        inputEvidenceRefs: uniqueSorted(measurement.derivation.inputEvidenceRefs),
      },
    } : {}),
  }
}

function validateEvidenceOwnership(
  rawEvidence: RawTradeEvidence,
  draft: CanonicalTradeShipmentDraft,
  additionalEvidence: TradeEvidenceReference[],
): void {
  const evidenceById = new Map<string, string>([[rawEvidence.id, rawEvidence.tenantId]])
  for (const evidence of additionalEvidence) {
    const id = evidence.id.trim()
    const tenantId = evidence.tenantId.trim()
    const existingTenant = evidenceById.get(id)
    if (existingTenant && existingTenant !== tenantId) {
      throw new CanonicalTradeEvidenceError(`Evidence ${id} has conflicting tenant ownership`)
    }
    evidenceById.set(id, tenantId)
  }

  for (const evidenceId of referencedEvidence(draft)) {
    const tenantId = evidenceById.get(evidenceId)
    if (!tenantId) throw new CanonicalTradeEvidenceError(`Unresolved evidence reference: ${evidenceId}`)
    if (tenantId !== draft.tenantId) {
      throw new CanonicalTradeEvidenceError(`Evidence ${evidenceId} belongs to another tenant`)
    }
  }
}

function referencedEvidence(draft: CanonicalTradeShipmentDraft): string[] {
  return uniqueSorted([
    ...draft.provenance.evidenceRefs,
    ...measureEvidence(draft.quantity),
    ...measureEvidence(draft.weight),
    ...(draft.monetaryValue?.evidenceRefs ?? []),
    ...(draft.monetaryValue?.derivation?.inputEvidenceRefs ?? []),
  ])
}

function measureEvidence(measurement: CanonicalTradeMeasurement | undefined): string[] {
  return measurement
    ? [...measurement.evidenceRefs, ...(measurement.derivation?.inputEvidenceRefs ?? [])]
    : []
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()))].sort()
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
