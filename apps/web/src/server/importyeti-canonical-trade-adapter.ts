import { createHash } from 'node:crypto'

import {
  createCanonicalTradeShipmentEvidence,
  createRawTradeEvidence,
} from '@aivoya/buyer-qualification'
import type {
  CanonicalTradeShipmentEvidence,
  RawTradeEvidence,
  TradePartyReference,
} from '@aivoya/contracts'

export interface ImportYetiCanonicalTradeAdapterInput {
  tenantId: string
  payload: unknown
  retrievedAt: string
  sourceConfidence: number
  sourceUri?: string
  license?: string
}

export type ImportYetiTradeWarningCode =
  | 'INSUFFICIENT_SHIPMENT_FIELDS'
  | 'DERIVED_PROVIDER_RECORD_ID'
  | 'INCOMPLETE_OPTIONAL_MEASURE'

export interface ImportYetiTradeWarning {
  code: ImportYetiTradeWarningCode
  providerRecordId: string
  missingFields: string[]
}

export interface ImportYetiCanonicalTradeAdapterResult {
  rawEvidence: RawTradeEvidence[]
  shipments: CanonicalTradeShipmentEvidence[]
  warnings: ImportYetiTradeWarning[]
}

interface ProviderRow {
  value: Record<string, unknown>
  shipmentCollection: boolean
}

const NORMALIZATION_VERSION = 'importyeti-canonical/v1'

export function adaptImportYetiTradeEvidence(
  input: ImportYetiCanonicalTradeAdapterInput,
): ImportYetiCanonicalTradeAdapterResult {
  assertSourceConfidence(input.sourceConfidence)
  const rawById = new Map<string, RawTradeEvidence>()
  const shipmentById = new Map<string, CanonicalTradeShipmentEvidence>()
  const warningByIdentity = new Map<string, ImportYetiTradeWarning>()

  for (const providerRow of extractRows(input.payload)) {
    const recordIdentity = providerRecordIdentity(providerRow)
    const providerRecordId = recordIdentity.id
    const shipmentDate = dateValue(providerRow.value, ['shipment_date', 'shipmentDate', 'arrival_date', 'arrivalDate'])
    const rawEvidence = createRawTradeEvidence({
      tenantId: input.tenantId,
      providerId: 'importyeti',
      providerRecordId,
      payload: jsonValue(providerRow.value),
      retrievedAt: input.retrievedAt,
      ...(shipmentDate ? { observedAt: `${shipmentDate}T00:00:00.000Z` } : {}),
      ...(input.sourceUri ? { sourceUri: input.sourceUri } : {}),
      ...(input.license ? { license: input.license } : {}),
    })
    rawById.set(rawEvidence.id, rawEvidence)
    if (recordIdentity.derived) {
      addWarning(warningByIdentity, {
        code: 'DERIVED_PROVIDER_RECORD_ID',
        providerRecordId,
        missingFields: ['providerRecordId'],
      })
    }

    const mapped = mapShipment(providerRow, rawEvidence, input.sourceConfidence)
    for (const warning of mapped.warnings) addWarning(warningByIdentity, warning)
    if (mapped.shipment) shipmentById.set(mapped.shipment.id, mapped.shipment)
  }

  return {
    rawEvidence: [...rawById.values()].sort((left, right) => left.id.localeCompare(right.id)),
    shipments: [...shipmentById.values()].sort((left, right) => left.id.localeCompare(right.id)),
    warnings: [...warningByIdentity.values()].sort(compareWarnings),
  }
}

function mapShipment(
  providerRow: ProviderRow,
  rawEvidence: RawTradeEvidence,
  confidence: number,
): { shipment?: CanonicalTradeShipmentEvidence; warnings: ImportYetiTradeWarning[] } {
  const row = providerRow.value
  const buyer = party(row, {
    id: ['importer_id', 'importerId', 'buyer_id', 'buyerId', 'consignee_id', 'consigneeId'],
    name: ['importer_name', 'importerName', 'buyer_name', 'buyerName', 'consignee_name', 'consigneeName'],
    country: ['destination_country', 'destinationCountry', 'company_country', 'country'],
  })
  const supplier = party(row, {
    id: ['supplier_id', 'supplierId', 'shipper_id', 'shipperId'],
    name: ['supplier_name', 'supplierName', 'shipper_name', 'shipperName'],
    country: ['origin_country', 'originCountry', 'supplier_country'],
  })
  const explicitShipmentId = stringValue(row, [
    'shipment_id', 'shipmentId', 'bill_of_lading_number', 'billOfLadingNumber', 'bol_number', 'bolNumber',
  ])
  const shipmentId = explicitShipmentId
    ?? (providerRow.shipmentCollection ? stringValue(row, ['id']) : undefined)
  const shipmentDate = dateValue(row, ['shipment_date', 'shipmentDate', 'arrival_date', 'arrivalDate'])
  const rawDescription = firstProductDescription(row)
  const missingFields = [
    ...(!buyer ? ['buyer'] : []),
    ...(!supplier ? ['supplier'] : []),
    ...(!shipmentId ? ['providerShipmentId'] : []),
    ...(!shipmentDate ? ['shipmentDate'] : []),
    ...(!rawDescription ? ['productDescription'] : []),
  ]
  if (missingFields.length > 0) {
    return {
      warnings: [{
        code: 'INSUFFICIENT_SHIPMENT_FIELDS',
        providerRecordId: rawEvidence.providerRecordId,
        missingFields,
      }],
    }
  }

  const warnings: ImportYetiTradeWarning[] = []
  const quantity = observedMeasure(row, ['quantity'], ['quantity_unit', 'quantityUnit'], rawEvidence.id, confidence)
  const weight = observedMeasure(row, ['weight', 'weight_kg', 'weightKg'], ['weight_unit', 'weightUnit'], rawEvidence.id, confidence)
  if (hasPartialMeasure(row, ['quantity'], ['quantity_unit', 'quantityUnit'])) {
    warnings.push({ code: 'INCOMPLETE_OPTIONAL_MEASURE', providerRecordId: rawEvidence.providerRecordId, missingFields: ['quantity'] })
  }
  if (hasPartialMeasure(row, ['weight', 'weight_kg', 'weightKg'], ['weight_unit', 'weightUnit'])) {
    warnings.push({ code: 'INCOMPLETE_OPTIONAL_MEASURE', providerRecordId: rawEvidence.providerRecordId, missingFields: ['weight'] })
  }
  const amount = numberValue(row, ['declared_value', 'declaredValue', 'monetary_value', 'monetaryValue'])
  const currency = stringValue(row, ['currency', 'currency_code', 'currencyCode'])?.toUpperCase()
  const hasPartialMoney = (amount === undefined) !== (currency === undefined)
  if (hasPartialMoney) {
    warnings.push({ code: 'INCOMPLETE_OPTIONAL_MEASURE', providerRecordId: rawEvidence.providerRecordId, missingFields: ['monetaryValue'] })
  }

  return {
    shipment: createCanonicalTradeShipmentEvidence({
      rawEvidence,
      draft: {
        tenantId: rawEvidence.tenantId,
        buyer: buyer as TradePartyReference,
        supplier: supplier as TradePartyReference,
        shipment: {
          providerShipmentId: shipmentId as string,
          shipmentDate: shipmentDate as string,
          ...(explicitShipmentId && explicitShipmentId !== shipmentId ? { billOfLadingNumber: explicitShipmentId } : {}),
        },
        product: {
          rawDescription: rawDescription as string,
          ...(hsCode(row) ? { hsCode: hsCode(row) as string } : {}),
        },
        ...(quantity ? { quantity } : {}),
        ...(weight ? { weight } : {}),
        ...(amount !== undefined && currency ? {
          monetaryValue: {
            amount,
            currency,
            assessment: 'OBSERVED',
            confidence,
            evidenceRefs: [rawEvidence.id],
          },
        } : {}),
        route: {
          ...optionalString(row, 'originCountry', ['origin_country', 'originCountry']),
          ...optionalString(row, 'destinationCountry', ['destination_country', 'destinationCountry']),
          ...optionalString(row, 'portOfLoading', ['port_of_loading', 'portOfLoading']),
          ...optionalString(row, 'portOfDischarge', ['port_of_discharge', 'portOfDischarge']),
        },
        confidence,
        provenance: { normalizationVersion: NORMALIZATION_VERSION, evidenceRefs: [rawEvidence.id] },
      },
    }),
    warnings,
  }
}

function extractRows(payload: unknown): ProviderRow[] {
  if (Array.isArray(payload)) return payload.flatMap((value) => record(value, false))
  if (!isRecord(payload)) return []
  for (const key of ['shipments', 'results', 'data', 'records'] as const) {
    const values = payload[key]
    if (Array.isArray(values)) return values.flatMap((value) => record(value, key === 'shipments'))
  }
  return record(payload, false)
}

function record(value: unknown, shipmentCollection: boolean): ProviderRow[] {
  return isRecord(value) ? [{ value, shipmentCollection }] : []
}

function providerRecordIdentity(row: ProviderRow): { id: string; derived: boolean } {
  const explicitShipmentId = stringValue(row.value, [
    'shipment_id', 'shipmentId', 'bill_of_lading_number', 'billOfLadingNumber', 'bol_number', 'bolNumber',
  ])
  const direct = explicitShipmentId
    ?? stringValue(row.value, ['id', 'company_id', 'companyId', 'importer_id', 'importerId'])
    ?? slugFromLink(stringValue(row.value, ['company_link', 'companyLink']))
  if (direct) return { id: direct, derived: false }
  const name = stringValue(row.value, ['key', 'company_name', 'companyName', 'importer_name', 'importerName'])
  if (name) return { id: slug(name), derived: true }
  return { id: `unidentified-${sha256(canonicalJson(row.value))}`, derived: true }
}

function party(
  row: Record<string, unknown>,
  keys: { id: string[]; name: string[]; country: string[] },
): TradePartyReference | undefined {
  const entityId = stringValue(row, keys.id)
  const name = stringValue(row, keys.name)
  if (!entityId && !name) return undefined
  const country = stringValue(row, keys.country)
  return {
    ...(name ? { name } : {}),
    providerEntityIds: entityId ? [{ providerId: 'importyeti', entityId }] : [],
    ...(country ? { country } : {}),
  }
}

function observedMeasure(
  row: Record<string, unknown>,
  valueKeys: string[],
  unitKeys: string[],
  rawEvidenceId: string,
  confidence: number,
) {
  const value = numberValue(row, valueKeys)
  const unit = stringValue(row, unitKeys)
  return value !== undefined && unit
    ? { value, unit, assessment: 'OBSERVED' as const, confidence, evidenceRefs: [rawEvidenceId] }
    : undefined
}

function hasPartialMeasure(row: Record<string, unknown>, valueKeys: string[], unitKeys: string[]): boolean {
  return (numberValue(row, valueKeys) === undefined) !== (stringValue(row, unitKeys) === undefined)
}

function firstProductDescription(row: Record<string, unknown>): string | undefined {
  const direct = stringValue(row, ['product_description', 'productDescription', 'product_desc', 'productDesc'])
  if (direct) return direct
  const buckets = row.product_description ?? row.productDescriptions
  if (!Array.isArray(buckets)) return undefined
  for (const bucket of buckets) {
    if (typeof bucket === 'string' && bucket.trim()) return bucket.trim()
    if (isRecord(bucket)) {
      const value = stringValue(bucket, ['key', 'value', 'description'])
      if (value) return value
    }
  }
  return undefined
}

function hsCode(row: Record<string, unknown>): string | undefined {
  const direct = stringValue(row, ['hs_code', 'hsCode'])
  if (direct && /^\d{2,10}$/.test(direct)) return direct
  const buckets = row.hs_code ?? row.hsCodes
  if (!Array.isArray(buckets)) return undefined
  for (const bucket of buckets) {
    const value = typeof bucket === 'string' ? bucket.trim() : isRecord(bucket) ? stringValue(bucket, ['key', 'value']) : undefined
    if (value && /^\d{2,10}$/.test(value)) return value
  }
  return undefined
}

function optionalString(
  row: Record<string, unknown>,
  outputKey: string,
  keys: string[],
): Record<string, string> {
  const value = stringValue(row, keys)
  return value ? { [outputKey]: value } : {}
}

function stringValue(row: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function numberValue(row: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value)) && Number(value) >= 0) return Number(value)
  }
  return undefined
}

function dateValue(row: Record<string, unknown>, keys: string[]): string | undefined {
  const value = stringValue(row, keys)
  if (!value) return undefined
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value)
  return match?.[1]
}

function slugFromLink(value: string | undefined): string | undefined {
  return value?.split('/').filter(Boolean).at(-1)
}

function slug(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-|-$/g, '')
    || `unidentified-${sha256(value)}`
}

function addWarning(target: Map<string, ImportYetiTradeWarning>, warning: ImportYetiTradeWarning): void {
  const normalized = { ...warning, missingFields: [...new Set(warning.missingFields)].sort() }
  target.set(`${normalized.code}\u0000${normalized.providerRecordId}\u0000${normalized.missingFields.join('\u0000')}`, normalized)
}

function compareWarnings(left: ImportYetiTradeWarning, right: ImportYetiTradeWarning): number {
  return left.providerRecordId.localeCompare(right.providerRecordId)
    || left.code.localeCompare(right.code)
    || left.missingFields.join('\u0000').localeCompare(right.missingFields.join('\u0000'))
}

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

function jsonValue(value: unknown): RawTradeEvidence['payload'] {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (Array.isArray(value)) return value.map(jsonValue)
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonValue(item)]))
  }
  throw new TypeError('ImportYeti provider rows must contain JSON-compatible values')
}
