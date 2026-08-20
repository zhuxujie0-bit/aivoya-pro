import {
  tradeActivitySnapshotSchema,
  type CanonicalTradeShipmentEvidence,
  type TradeActivitySnapshot,
} from '@aivoya/contracts'

export interface ComputeTradeActivitySnapshotInput {
  companyId: string
  productTerms: readonly string[]
  shipments: readonly CanonicalTradeShipmentEvidence[]
  evaluatedAt: string
}

/** Scores observed trade activity; it deliberately does not infer active buying intent. */
export function computeTradeActivitySnapshot(input: ComputeTradeActivitySnapshotInput): TradeActivitySnapshot {
  const evaluatedAt = parseDateTime(input.evaluatedAt)
  const productTerms = input.productTerms.map(normalize).filter(Boolean)
  const deduplicated = deduplicate(input.shipments, evaluatedAt, productTerms)
  const relevant = deduplicated.filter((shipment) => isAvailableAt(shipment, evaluatedAt))
    .filter((shipment) => productTerms.length > 0 && productMatchRank(shipment, productTerms) > 0)
  const current90 = inWindow(relevant, evaluatedAt, 90)
  const prior90 = inWindow(relevant, subtractDays(evaluatedAt, 90), 90)
  const current30 = inWindow(relevant, evaluatedAt, 30)
  const evidenceRefs = [...new Set([...current90, ...prior90].map((shipment) => shipment.id))].sort()
  const gaps = measureGaps(current90)
  const highConfidence = current90.length > 0 && current90.every((shipment) => productMatchRank(shipment, productTerms) >= 3)

  return tradeActivitySnapshotSchema.parse({
    companyId: input.companyId,
    evaluatedAt: evaluatedAt.toISOString(),
    ...(current90.length ? { lastRelevantShipmentAt: latestDate(current90) } : {}),
    shipmentsLast30Days: current30.length,
    shipmentsLast90Days: current90.length,
    shipmentsPrior90Days: prior90.length,
    trend: trendFor(current90.length, prior90.length),
    activeBuyingIntent: 'UNKNOWN',
    confidence: highConfidence ? 1 : current90.length ? 0.65 : 0,
    evidenceRefs,
    gaps: [...new Set(gaps)].sort(),
  })
}

function deduplicate(
  shipments: readonly CanonicalTradeShipmentEvidence[], evaluatedAt: Date, productTerms: string[],
): CanonicalTradeShipmentEvidence[] {
  const unique = new Map<string, CanonicalTradeShipmentEvidence>()
  for (const shipment of shipments) {
    const identity = shipment.shipment.billOfLadingNumber?.trim()
      ? `bol:${shipment.shipment.billOfLadingNumber.trim()}`
      : `shipment:${shipment.shipment.providerShipmentId.trim()}`
    const existing = unique.get(identity)
    if (!existing || compareRepresentation(shipment, existing, evaluatedAt, productTerms) < 0) unique.set(identity, shipment)
  }
  return [...unique.values()]
}

function compareRepresentation(
  left: CanonicalTradeShipmentEvidence, right: CanonicalTradeShipmentEvidence, evaluatedAt: Date, productTerms: string[],
): number {
  const leftAvailability = Number(isAvailableAt(left, evaluatedAt))
  const rightAvailability = Number(isAvailableAt(right, evaluatedAt))
  if (leftAvailability !== rightAvailability) return rightAvailability - leftAvailability
  const leftRank = productMatchRank(left, productTerms)
  const rightRank = productMatchRank(right, productTerms)
  if (leftRank !== rightRank) return rightRank - leftRank
  const leftMeasures = measureCount(left)
  const rightMeasures = measureCount(right)
  if (leftMeasures !== rightMeasures) return rightMeasures - leftMeasures
  return left.id.localeCompare(right.id)
}

function measureCount(shipment: CanonicalTradeShipmentEvidence): number {
  return Number(Boolean(shipment.quantity)) + Number(Boolean(shipment.weight)) + Number(Boolean(shipment.monetaryValue))
}

function isAvailableAt(shipment: CanonicalTradeShipmentEvidence, evaluatedAt: Date): boolean {
  return parseDateTime(shipment.source.retrievedAt) <= evaluatedAt
    && (!shipment.source.observedAt || parseDateTime(shipment.source.observedAt) <= evaluatedAt)
    && dateAtUtc(shipment.shipment.shipmentDate) <= evaluatedAt
}

function inWindow(shipments: CanonicalTradeShipmentEvidence[], end: Date, days: number): CanonicalTradeShipmentEvidence[] {
  const start = subtractDays(end, days)
  return shipments.filter((shipment) => {
    const date = dateAtUtc(shipment.shipment.shipmentDate)
    return date > start && date <= end
  })
}

function productMatchRank(shipment: CanonicalTradeShipmentEvidence, terms: string[]): number {
  const hs = normalize(shipment.product.hsCode ?? '')
  const category = [shipment.product.normalizedProductId, shipment.product.normalizedFamilyId]
    .map((value) => normalize(value ?? '')).filter(Boolean)
  const description = normalize(shipment.product.rawDescription)
  if (terms.some((term) => term === hs || category.includes(term))) return 4
  if (terms.some((term) => description === term)) return 3
  if (terms.some((term) => category.some((value) => value === term || value.includes(term) || term.includes(value)))) return 2
  if (terms.some((term) => description.includes(term) || term.includes(description))) return 1
  return 0
}

function measureGaps(shipments: CanonicalTradeShipmentEvidence[]): string[] {
  if (!shipments.length) return ['no_relevant_shipment_evidence']
  return [
    ...(shipments.some((shipment) => !shipment.quantity) ? ['quantity_unknown'] : []),
    ...(shipments.some((shipment) => !shipment.weight) ? ['weight_unknown'] : []),
    ...(shipments.some((shipment) => !shipment.monetaryValue) ? ['monetary_value_unknown'] : []),
  ]
}

function trendFor(current: number, prior: number): 'increasing' | 'stable' | 'declining' | 'unknown' {
  if (!current && !prior) return 'unknown'
  if (current > prior) return 'increasing'
  if (current < prior) return 'declining'
  return 'stable'
}

function latestDate(shipments: CanonicalTradeShipmentEvidence[]): string {
  return shipments.map((shipment) => shipment.shipment.shipmentDate).sort().at(-1)!
}

function subtractDays(date: Date, days: number): Date {
  return new Date(date.getTime() - days * 86_400_000)
}

function dateAtUtc(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`)
}

function parseDateTime(value: string): Date {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid timestamp: ${value}`)
  return parsed
}

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}
