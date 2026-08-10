import { createHash } from 'node:crypto'

import {
  canonicalTradeShipmentEvidenceSchema,
  tradeRelationshipTimelineSchema,
  type CanonicalTradeShipmentEvidence,
  type TradePartyReference,
  type TradeProductTimeline,
  type TradeRelationshipTimeline,
  type TradeSupplierTimeline,
} from '@aivoya/contracts'

export interface BuildTradeRelationshipTimelineInput {
  tenantId: string
  buyerKey: string
  evaluatedAt: string
  additionWindowDays: number
  inactivityThresholdDays: number
  shipments: CanonicalTradeShipmentEvidence[]
}

export class TradeRelationshipTimelineError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TradeRelationshipTimelineError'
  }
}

export function buildTradeRelationshipTimeline(
  input: BuildTradeRelationshipTimelineInput,
): TradeRelationshipTimeline {
  const tenantId = input.tenantId.trim()
  const buyerKey = input.buyerKey.trim()
  const evaluatedAt = parseDateTime(input.evaluatedAt, 'evaluatedAt')
  assertPositiveInteger(input.additionWindowDays, 'additionWindowDays')
  assertPositiveInteger(input.inactivityThresholdDays, 'inactivityThresholdDays')
  if (!tenantId || !buyerKey) throw new TradeRelationshipTimelineError('Tenant and buyer scope are required')

  const allShipments = deduplicateShipments(input.shipments)
  for (const shipment of allShipments) {
    if (shipment.tenantId !== tenantId) {
      throw new TradeRelationshipTimelineError(`Shipment ${shipment.id} belongs to another tenant`)
    }
    const shipmentBuyerKey = tradePartyKey(shipment.buyer)
    if (shipmentBuyerKey !== buyerKey) {
      throw new TradeRelationshipTimelineError(`Shipment ${shipment.id} belongs to buyer ${shipmentBuyerKey}, not ${buyerKey}`)
    }
  }

  const included: CanonicalTradeShipmentEvidence[] = []
  const ignored: TradeRelationshipTimeline['ignoredShipments'] = []
  for (const shipment of allShipments) {
    if (parseDateTime(shipment.source.retrievedAt, 'shipment retrievedAt') > evaluatedAt) {
      ignored.push({ evidenceRef: shipment.id, reason: 'AFTER_EVALUATION_RETRIEVAL' })
    } else if (shipment.source.observedAt
      && parseDateTime(shipment.source.observedAt, 'shipment observedAt') > evaluatedAt) {
      ignored.push({ evidenceRef: shipment.id, reason: 'AFTER_EVALUATION_OBSERVATION' })
    } else if (dateAtUtc(shipment.shipment.shipmentDate) > evaluatedAt) {
      ignored.push({ evidenceRef: shipment.id, reason: 'AFTER_EVALUATION_SHIPMENT_DATE' })
    } else {
      included.push(shipment)
    }
  }
  included.sort(compareShipments)
  ignored.sort((left, right) => left.evidenceRef.localeCompare(right.evidenceRef) || left.reason.localeCompare(right.reason))

  const suppliers = buildSuppliers(included)
  const products = buildProducts(included)
  const dates = uniqueSorted(included.map((shipment) => shipment.shipment.shipmentDate))
  const evidenceRefs = uniqueSorted(included.map((shipment) => shipment.id))
  const firstDate = dates[0] ?? null
  const lastDate = dates.at(-1) ?? null
  const spanDays = firstDate && lastDate ? differenceDays(firstDate, lastDate) : 0
  const shares = suppliers.map((supplier) => supplier.shipmentShare)
  const additionCutoff = subtractDays(evaluatedAt, input.additionWindowDays)
  const inactivityCutoff = subtractDays(evaluatedAt, input.inactivityThresholdDays)

  const withoutFingerprint = {
    schemaVersion: 'trade-relationship-timeline/v1' as const,
    tenantId,
    buyerKey,
    evaluatedAt: evaluatedAt.toISOString(),
    configuration: {
      additionWindowDays: input.additionWindowDays,
      inactivityThresholdDays: input.inactivityThresholdDays,
    },
    observation: {
      firstObservedPurchaseDate: firstDate,
      lastObservedPurchaseDate: lastDate,
      shipmentCount: included.length,
      distinctShipmentDates: dates.length,
      averageShipmentsPer30Days: dates.length > 1 && spanDays > 0
        ? rounded(included.length * 30 / spanDays)
        : null,
      medianCadenceDays: dates.length > 1 ? rounded(median(dateIntervals(dates))) : null,
      evidenceRefs,
    },
    suppliers,
    products,
    supplierConcentration: {
      basis: 'SHIPMENT_COUNT' as const,
      topSupplierShare: shares.length ? rounded(Math.max(...shares)) : 0,
      herfindahlIndex: rounded(shares.reduce((total, share) => total + share ** 2, 0)),
    },
    supplierEvents: suppliers.flatMap((supplier) => {
      const events: TradeRelationshipTimeline['supplierEvents'] = []
      if (dateAtUtc(supplier.firstObservedShipmentDate) >= additionCutoff) {
        events.push({
          type: 'SUPPLIER_FIRST_OBSERVED_IN_WINDOW',
          supplierKey: supplier.supplierKey,
          effectiveDate: supplier.firstObservedShipmentDate,
          evidenceRefs: supplier.evidenceRefs,
          explanation: 'This is the first supplier shipment present in the observed evidence window; it is not proof of the commercial relationship start.',
        })
      }
      if (dateAtUtc(supplier.lastObservedShipmentDate) < inactivityCutoff) {
        events.push({
          type: 'SUPPLIER_INACTIVE_IN_OBSERVED_DATA',
          supplierKey: supplier.supplierKey,
          effectiveDate: supplier.lastObservedShipmentDate,
          evidenceRefs: supplier.evidenceRefs,
          explanation: 'No later shipment is present before the evaluation cutoff; this is not proof that the supplier was dropped.',
        })
      }
      return events
    }).sort((left, right) =>
      left.effectiveDate.localeCompare(right.effectiveDate)
      || left.type.localeCompare(right.type)
      || left.supplierKey.localeCompare(right.supplierKey),
    ),
    sourcingCountryHistory: buildCountryHistory(included),
    ignoredShipments: ignored,
    warnings: [
      'First/last purchase dates are first/last observed shipment dates, not confirmed relationship boundaries.',
      'Supplier shares and concentration use shipment counts, not quantity, weight, or monetary value.',
    ],
  }
  const fingerprint = sha256(canonicalJson(withoutFingerprint))
  return tradeRelationshipTimelineSchema.parse({ ...withoutFingerprint, fingerprint })
}

export function tradePartyKey(party: TradePartyReference): string {
  if (party.canonicalCompanyId) return `company:${party.canonicalCompanyId.trim()}`
  const providerIdentity = [...party.providerEntityIds]
    .sort((left, right) => left.providerId.localeCompare(right.providerId) || left.entityId.localeCompare(right.entityId))[0]
  if (providerIdentity) return `provider:${providerIdentity.providerId.trim()}:${providerIdentity.entityId.trim()}`
  if (party.name) return `name:${normalizeName(party.name)}`
  throw new TradeRelationshipTimelineError('Trade party has no stable identity')
}

function buildSuppliers(shipments: CanonicalTradeShipmentEvidence[]): TradeSupplierTimeline[] {
  const grouped = groupBy(shipments, (shipment) => tradePartyKey(shipment.supplier))
  return [...grouped.entries()].map(([supplierKey, supplierShipments]) => {
    const ordered = [...supplierShipments].sort(compareShipments)
    const first = ordered[0]!
    const last = ordered.at(-1)!
    const supplier = [...ordered.map((shipment) => shipment.supplier)]
      .sort((left, right) => canonicalJson(left).localeCompare(canonicalJson(right)))[0]!
    return {
      supplierKey,
      supplier,
      firstObservedShipmentDate: first.shipment.shipmentDate,
      lastObservedShipmentDate: last.shipment.shipmentDate,
      shipmentCount: ordered.length,
      observedTenureDays: differenceDays(first.shipment.shipmentDate, last.shipment.shipmentDate),
      shipmentShare: rounded(ordered.length / shipments.length),
      sourcingCountries: uniqueSorted(ordered.flatMap((shipment) =>
        shipment.route.originCountry ? [shipment.route.originCountry] : shipment.supplier.country ? [shipment.supplier.country] : [],
      )),
      productKeys: uniqueSorted(ordered.map(productKey)),
      evidenceRefs: uniqueSorted(ordered.map((shipment) => shipment.id)),
    }
  }).sort((left, right) => left.supplierKey.localeCompare(right.supplierKey))
}

function buildProducts(shipments: CanonicalTradeShipmentEvidence[]): TradeProductTimeline[] {
  const grouped = groupBy(shipments, productKey)
  return [...grouped.entries()].map(([key, productShipments]) => {
    const ordered = [...productShipments].sort(compareShipments)
    const first = ordered[0]!
    const last = ordered.at(-1)!
    const normalizedProductId = uniqueSorted(ordered.flatMap((shipment) =>
      shipment.product.normalizedProductId ? [shipment.product.normalizedProductId] : [],
    ))[0]
    const normalizedFamilyId = uniqueSorted(ordered.flatMap((shipment) =>
      shipment.product.normalizedFamilyId ? [shipment.product.normalizedFamilyId] : [],
    ))[0]
    return {
      productKey: key,
      ...(normalizedProductId ? { normalizedProductId } : {}),
      ...(normalizedFamilyId ? { normalizedFamilyId } : {}),
      rawDescriptions: uniqueSorted(ordered.map((shipment) => shipment.product.rawDescription)),
      hsCodes: uniqueSorted(ordered.flatMap((shipment) => shipment.product.hsCode ? [shipment.product.hsCode] : [])),
      firstObservedShipmentDate: first.shipment.shipmentDate,
      lastObservedShipmentDate: last.shipment.shipmentDate,
      shipmentCount: ordered.length,
      evidenceRefs: uniqueSorted(ordered.map((shipment) => shipment.id)),
    }
  }).sort((left, right) => left.productKey.localeCompare(right.productKey))
}

function buildCountryHistory(shipments: CanonicalTradeShipmentEvidence[]): TradeRelationshipTimeline['sourcingCountryHistory'] {
  const withCountry = shipments.flatMap((shipment) => {
    const country = shipment.route.originCountry ?? shipment.supplier.country
    return country ? [{ country, shipment }] : []
  })
  return [...groupBy(withCountry, (item) => item.country).entries()].map(([country, items]) => {
    const ordered = items.map((item) => item.shipment).sort(compareShipments)
    return {
      country,
      firstObservedShipmentDate: ordered[0]!.shipment.shipmentDate,
      lastObservedShipmentDate: ordered.at(-1)!.shipment.shipmentDate,
      shipmentCount: ordered.length,
      evidenceRefs: uniqueSorted(ordered.map((shipment) => shipment.id)),
    }
  }).sort((left, right) => left.country.localeCompare(right.country))
}

function productKey(shipment: CanonicalTradeShipmentEvidence): string {
  if (shipment.product.normalizedProductId) return `product:${shipment.product.normalizedProductId}`
  if (shipment.product.normalizedFamilyId) return `family:${shipment.product.normalizedFamilyId}`
  if (shipment.product.hsCode) return `hs:${shipment.product.hsCode}`
  return `description:${sha256(normalizeName(shipment.product.rawDescription))}`
}

function deduplicateShipments(shipments: CanonicalTradeShipmentEvidence[]): CanonicalTradeShipmentEvidence[] {
  const byId = new Map<string, CanonicalTradeShipmentEvidence>()
  for (const input of shipments) {
    const shipment = canonicalTradeShipmentEvidenceSchema.parse(input)
    const existing = byId.get(shipment.id)
    if (existing && canonicalJson(existing) !== canonicalJson(shipment)) {
      throw new TradeRelationshipTimelineError(`Shipment evidence ID ${shipment.id} has conflicting payloads`)
    }
    byId.set(shipment.id, shipment)
  }
  return [...byId.values()].sort(compareShipments)
}

function compareShipments(left: CanonicalTradeShipmentEvidence, right: CanonicalTradeShipmentEvidence): number {
  return left.shipment.shipmentDate.localeCompare(right.shipment.shipmentDate) || left.id.localeCompare(right.id)
}

function dateIntervals(dates: string[]): number[] {
  return dates.slice(1).map((date, index) => differenceDays(dates[index]!, date))
}

function median(values: number[]): number {
  const ordered = [...values].sort((left, right) => left - right)
  const midpoint = Math.floor(ordered.length / 2)
  return ordered.length % 2 ? ordered[midpoint]! : (ordered[midpoint - 1]! + ordered[midpoint]!) / 2
}

function differenceDays(first: string, last: string): number {
  return Math.round((dateAtUtc(last).getTime() - dateAtUtc(first).getTime()) / 86_400_000)
}

function dateAtUtc(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`)
}

function subtractDays(value: Date, days: number): Date {
  return new Date(value.getTime() - days * 86_400_000)
}

function parseDateTime(value: string, field: string): Date {
  const parsed = new Date(value)
  if (!value || Number.isNaN(parsed.getTime())) throw new TradeRelationshipTimelineError(`${field} must be a valid timestamp`)
  return parsed
}

function assertPositiveInteger(value: number, field: string): void {
  if (!Number.isInteger(value) || value <= 0) throw new TradeRelationshipTimelineError(`${field} must be a positive integer`)
}

function normalizeName(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase('en-US').replaceAll(/\s+/g, ' ')
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort()
}

function groupBy<T>(values: T[], keyFor: (value: T) => string): Map<string, T[]> {
  const grouped = new Map<string, T[]>()
  for (const value of values) {
    const key = keyFor(value)
    const group = grouped.get(key)
    if (group) group.push(value)
    else grouped.set(key, [value])
  }
  return grouped
}

function rounded(value: number): number {
  return Number(value.toFixed(4))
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
