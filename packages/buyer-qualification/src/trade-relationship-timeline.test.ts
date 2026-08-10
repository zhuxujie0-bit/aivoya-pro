import { describe, expect, it } from 'vitest'

import type { CanonicalTradeShipmentEvidence } from '@aivoya/contracts'

import {
  buildTradeRelationshipTimeline,
  TradeRelationshipTimelineError,
} from './trade-relationship-timeline.js'
import {
  createCanonicalTradeShipmentEvidence,
  createRawTradeEvidence,
} from './canonical-trade-evidence.js'

const EVALUATED_AT = '2026-08-07T08:00:00.000Z'

describe('trade relationship timeline', () => {
  it('derives auditable cadence, supplier tenure/share/concentration, events, products, and country history', () => {
    const timeline = buildTradeRelationshipTimeline({
      tenantId: 'tenant-a',
      buyerKey: 'company:buyer-1',
      evaluatedAt: EVALUATED_AT,
      additionWindowDays: 60,
      inactivityThresholdDays: 90,
      shipments: [
        shipment({ id: 's-a1', date: '2026-01-01', supplierId: 'supplier-a', supplierName: 'Supplier A', country: 'China', hsCode: '848210' }),
        shipment({ id: 's-a2', date: '2026-03-01', supplierId: 'supplier-a', supplierName: 'Supplier A', country: 'China', hsCode: '848210' }),
        shipment({ id: 's-b1', date: '2026-07-01', supplierId: 'supplier-b', supplierName: 'Supplier B', country: 'Vietnam', hsCode: '848220' }),
      ],
    })

    expect(timeline.observation).toMatchObject({
      firstObservedPurchaseDate: '2026-01-01',
      lastObservedPurchaseDate: '2026-07-01',
      shipmentCount: 3,
      distinctShipmentDates: 3,
      medianCadenceDays: 90.5,
    })
    expect(timeline.suppliers).toEqual([
      expect.objectContaining({
        supplierKey: 'provider:importyeti:supplier-a',
        shipmentCount: 2,
        observedTenureDays: 59,
        shipmentShare: 0.6667,
      }),
      expect.objectContaining({
        supplierKey: 'provider:importyeti:supplier-b',
        shipmentCount: 1,
        observedTenureDays: 0,
        shipmentShare: 0.3333,
      }),
    ])
    expect(timeline.supplierConcentration).toEqual({
      basis: 'SHIPMENT_COUNT',
      topSupplierShare: 0.6667,
      herfindahlIndex: 0.5556,
    })
    expect(timeline.supplierEvents.map((event) => [event.type, event.supplierKey])).toEqual([
      ['SUPPLIER_INACTIVE_IN_OBSERVED_DATA', 'provider:importyeti:supplier-a'],
      ['SUPPLIER_FIRST_OBSERVED_IN_WINDOW', 'provider:importyeti:supplier-b'],
    ])
    expect(timeline.sourcingCountryHistory.map((item) => [item.country, item.shipmentCount])).toEqual([
      ['China', 2],
      ['Vietnam', 1],
    ])
    expect(timeline.products).toHaveLength(2)
    expect(timeline.observation.evidenceRefs).toHaveLength(3)
  })

  it('excludes evidence that was retrieved or occurred after the caller-supplied evaluation time', () => {
    const afterRetrieval = shipment({ id: 'future-retrieval', date: '2026-07-01', retrievedAt: '2026-08-08T00:00:00.000Z' })
    const afterShipment = shipment({ id: 'future-shipment', date: '2026-09-01' })
    const included = shipment({ id: 'included', date: '2026-07-01' })

    const timeline = buildTradeRelationshipTimeline({
      tenantId: 'tenant-a',
      buyerKey: 'company:buyer-1',
      evaluatedAt: EVALUATED_AT,
      additionWindowDays: 90,
      inactivityThresholdDays: 180,
      shipments: [afterShipment, included, afterRetrieval],
    })

    expect(timeline.observation.shipmentCount).toBe(1)
    expect(timeline.ignoredShipments).toEqual([
      { evidenceRef: afterRetrieval.id, reason: 'AFTER_EVALUATION_RETRIEVAL' },
      { evidenceRef: afterShipment.id, reason: 'AFTER_EVALUATION_SHIPMENT_DATE' },
    ].sort((left, right) => left.evidenceRef.localeCompare(right.evidenceRef)))
  })

  it('rejects tenant and buyer mixtures deterministically', () => {
    const crossTenant = shipment({ id: 'tenant-b', date: '2026-07-01', tenantId: 'tenant-b' })
    expect(() => build([crossTenant])).toThrow(TradeRelationshipTimelineError)

    const otherBuyer = shipment({ id: 'buyer-b', date: '2026-07-01', buyerId: 'buyer-2' })
    expect(() => build([otherBuyer])).toThrow(/buyer/i)
  })

  it('deduplicates and canonicalizes shipment ordering for byte-stable output', () => {
    const first = shipment({ id: 'stable-a', date: '2026-01-01' })
    const second = shipment({ id: 'stable-b', date: '2026-02-01' })
    expect(build([second, first, first])).toEqual(build([first, second]))
  })

  it('canonicalizes equivalent evaluation timestamps', () => {
    const evidence = shipment({ id: 'equivalent-time', date: '2026-07-01' })
    const utc = build([evidence])
    const offset = buildTradeRelationshipTimeline({
      tenantId: 'tenant-a',
      buyerKey: 'company:buyer-1',
      evaluatedAt: '2026-08-07T16:00:00+08:00',
      additionWindowDays: 90,
      inactivityThresholdDays: 180,
      shipments: [evidence],
    })
    expect(offset).toEqual(utc)
  })

  it('does not claim supplier disappearance when the inactivity threshold is not crossed', () => {
    const timeline = build([shipment({ id: 'recent', date: '2026-08-01' })])
    expect(timeline.supplierEvents.some((event) => event.type === 'SUPPLIER_INACTIVE_IN_OBSERVED_DATA')).toBe(false)
  })
})

function build(shipments: CanonicalTradeShipmentEvidence[]) {
  return buildTradeRelationshipTimeline({
    tenantId: 'tenant-a',
    buyerKey: 'company:buyer-1',
    evaluatedAt: EVALUATED_AT,
    additionWindowDays: 90,
    inactivityThresholdDays: 180,
    shipments,
  })
}

function shipment(overrides: {
  id: string
  date: string
  tenantId?: string
  buyerId?: string
  supplierId?: string
  supplierName?: string
  country?: string
  hsCode?: string
  retrievedAt?: string
}): CanonicalTradeShipmentEvidence {
  const tenantId = overrides.tenantId ?? 'tenant-a'
  const raw = createRawTradeEvidence({
    tenantId,
    providerId: 'importyeti',
    providerRecordId: overrides.id,
    payload: { id: overrides.id },
    retrievedAt: overrides.retrievedAt ?? '2026-08-01T00:00:00.000Z',
  })
  return createCanonicalTradeShipmentEvidence({
    rawEvidence: raw,
    draft: {
      tenantId,
      buyer: {
        canonicalCompanyId: overrides.buyerId ?? 'buyer-1',
        name: 'Buyer',
        providerEntityIds: [],
      },
      supplier: {
        name: overrides.supplierName ?? 'Supplier A',
        providerEntityIds: [{ providerId: 'importyeti', entityId: overrides.supplierId ?? 'supplier-a' }],
      },
      shipment: { providerShipmentId: overrides.id, shipmentDate: overrides.date },
      product: {
        rawDescription: `Bearing ${overrides.hsCode ?? '848210'}`,
        hsCode: overrides.hsCode ?? '848210',
      },
      route: { originCountry: overrides.country ?? 'China', destinationCountry: 'United States' },
      confidence: 0.82,
      provenance: { normalizationVersion: 'test/v1', evidenceRefs: [raw.id] },
    },
  })
}
