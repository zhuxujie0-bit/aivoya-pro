import { describe, expect, it } from 'vitest'

import { tradeRelationshipTimelineSchema } from '../index.js'

describe('trade relationship timeline contract', () => {
  it('binds derived facts to version, evaluation time, labeled share basis, and shipment evidence', () => {
    const timeline = tradeRelationshipTimelineSchema.parse({
      schemaVersion: 'trade-relationship-timeline/v1',
      fingerprint: 'a'.repeat(64),
      tenantId: 'tenant-a',
      buyerKey: 'company:buyer-1',
      evaluatedAt: '2026-08-07T08:00:00.000Z',
      configuration: { additionWindowDays: 90, inactivityThresholdDays: 180 },
      observation: {
        firstObservedPurchaseDate: '2026-01-01',
        lastObservedPurchaseDate: '2026-07-01',
        shipmentCount: 2,
        distinctShipmentDates: 2,
        averageShipmentsPer30Days: 0.33,
        medianCadenceDays: 181,
        evidenceRefs: ['trade-shipment:a'],
      },
      suppliers: [],
      products: [],
      supplierConcentration: { basis: 'SHIPMENT_COUNT', topSupplierShare: 1, herfindahlIndex: 1 },
      supplierEvents: [{
        type: 'SUPPLIER_INACTIVE_IN_OBSERVED_DATA',
        supplierKey: 'name:supplier',
        effectiveDate: '2026-07-01',
        evidenceRefs: ['trade-shipment:a'],
        explanation: 'No later observed shipment exists before the evaluation cutoff.',
      }],
      sourcingCountryHistory: [],
      ignoredShipments: [],
      warnings: [],
    })

    expect(timeline.supplierConcentration.basis).toBe('SHIPMENT_COUNT')
    expect(timeline.supplierEvents[0]?.type).not.toContain('DROPPED')
  })

  it('does not permit derived timeline facts without evidence references', () => {
    expect(() => tradeRelationshipTimelineSchema.shape.observation.parse({
      firstObservedPurchaseDate: '2026-01-01',
      lastObservedPurchaseDate: '2026-01-01',
      shipmentCount: 1,
      distinctShipmentDates: 1,
      averageShipmentsPer30Days: null,
      medianCadenceDays: null,
      evidenceRefs: [],
    })).toThrow()
  })
})
