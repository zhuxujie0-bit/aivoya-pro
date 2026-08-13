import { describe, expect, it } from 'vitest'

import { tradeRelationshipTimelineSchema, type TradeRelationshipTimeline } from '@aivoya/contracts'

import {
  DEFAULT_TRADE_PURCHASE_TIMING_POLICY,
  deriveTradePurchaseTimingSignals,
  TradePurchaseTimingError,
} from './trade-purchase-timing.js'

describe('trade purchase timing signals', () => {
  it('detects current-window recency/recurrence but leaves comparison signals UNKNOWN without a baseline', () => {
    const result = deriveTradePurchaseTimingSignals({ current: timeline(), policy: DEFAULT_TRADE_PURCHASE_TIMING_POLICY })
    expect(signal(result, 'RECENT_RELEVANT_IMPORT').status).toBe('DETECTED')
    expect(signal(result, 'RECURRING_RELEVANT_IMPORT').status).toBe('DETECTED')
    expect(signal(result, 'PURCHASE_ACCELERATION')).toMatchObject({ status: 'UNKNOWN', evidenceRefs: [] })
    expect(signal(result, 'SUPPLIER_DROPPED').status).toBe('UNKNOWN')
  })

  it('derives comparison signals only from non-overlapping evidence windows', () => {
    const baseline = timeline({
      fingerprint: 'b'.repeat(64), first: '2026-01-01', last: '2026-03-01', rate: 1,
      suppliers: [supplier('supplier-a', 1)], countries: [['China', 1]],
    })
    const current = timeline({
      rate: 2, concentration: 0.5,
      suppliers: [supplier('supplier-a', 0.5), supplier('supplier-b', 0.5)],
      countries: [['China', 2], ['Vietnam', 1]],
    })
    const result = deriveTradePurchaseTimingSignals({ current, baseline, policy: DEFAULT_TRADE_PURCHASE_TIMING_POLICY })

    expect(signal(result, 'PURCHASE_ACCELERATION').status).toBe('DETECTED')
    expect(signal(result, 'PURCHASE_DECELERATION').status).toBe('NOT_DETECTED')
    expect(signal(result, 'NEW_SUPPLIER_ADDED').status).toBe('DETECTED')
    expect(signal(result, 'SUPPLIER_DROPPED').status).toBe('UNKNOWN')
    expect(signal(result, 'INCUMBENT_SHARE_DECLINING').status).toBe('DETECTED')
    expect(signal(result, 'SUPPLIER_DIVERSIFICATION').status).toBe('DETECTED')
    expect(signal(result, 'SOURCE_COUNTRY_CHANGED').status).toBe('DETECTED')
    expect(signal(result, 'CHINA_SOURCING_EXPANDING').status).toBe('NOT_DETECTED')
  })

  it('separates approaching and overdue cadence signals', () => {
    const approaching = deriveTradePurchaseTimingSignals({ current: timeline(), policy: DEFAULT_TRADE_PURCHASE_TIMING_POLICY })
    expect(signal(approaching, 'EXPECTED_PURCHASE_WINDOW_APPROACHING').status).toBe('DETECTED')
    expect(signal(approaching, 'PURCHASE_OVERDUE_VS_HISTORICAL_CADENCE').status).toBe('NOT_DETECTED')

    const overdue = deriveTradePurchaseTimingSignals({
      current: timeline({ last: '2026-05-01' }), policy: DEFAULT_TRADE_PURCHASE_TIMING_POLICY,
    })
    expect(signal(overdue, 'EXPECTED_PURCHASE_WINDOW_APPROACHING').status).toBe('NOT_DETECTED')
    expect(signal(overdue, 'PURCHASE_OVERDUE_VS_HISTORICAL_CADENCE').status).toBe('DETECTED')
  })

  it('rejects cross-tenant and overlapping baseline comparisons', () => {
    expect(() => deriveTradePurchaseTimingSignals({
      current: timeline(), baseline: timeline({ tenantId: 'tenant-b', fingerprint: 'b'.repeat(64) }),
      policy: DEFAULT_TRADE_PURCHASE_TIMING_POLICY,
    })).toThrow(TradePurchaseTimingError)

    const result = deriveTradePurchaseTimingSignals({
      current: timeline(), baseline: timeline({ fingerprint: 'b'.repeat(64), first: '2026-07-01', last: '2026-07-10' }),
      policy: DEFAULT_TRADE_PURCHASE_TIMING_POLICY,
    })
    expect(signal(result, 'PURCHASE_ACCELERATION').status).toBe('UNKNOWN')
    expect(result.warnings.join(' ')).toMatch(/overlap/i)
  })

  it('is deterministic for identical versioned inputs', () => {
    const input = { current: timeline(), policy: DEFAULT_TRADE_PURCHASE_TIMING_POLICY }
    expect(deriveTradePurchaseTimingSignals(input)).toEqual(deriveTradePurchaseTimingSignals(input))
  })
})

function signal(result: ReturnType<typeof deriveTradePurchaseTimingSignals>, key: string) {
  return result.signals.find((item) => item.key === key)!
}

function supplier(id: string, share: number) {
  return {
    supplierKey: `provider:importyeti:${id}`,
    supplier: { name: id, providerEntityIds: [{ providerId: 'importyeti', entityId: id }] },
    firstObservedShipmentDate: '2026-07-01', lastObservedShipmentDate: '2026-07-20',
    shipmentCount: 1, observedTenureDays: 19, shipmentShare: share,
    sourcingCountries: ['China'], productKeys: ['hs:1'], evidenceRefs: [`ev-${id}`],
  }
}

function timeline(overrides: {
  tenantId?: string; fingerprint?: string; first?: string; last?: string; rate?: number;
  concentration?: number; suppliers?: ReturnType<typeof supplier>[]; countries?: Array<[string, number]>;
} = {}): TradeRelationshipTimeline {
  const suppliers = overrides.suppliers ?? [supplier('supplier-a', 0.7), supplier('supplier-b', 0.3)]
  const evidenceRefs = suppliers.flatMap((item) => item.evidenceRefs)
  return tradeRelationshipTimelineSchema.parse({
    schemaVersion: 'trade-relationship-timeline/v1', fingerprint: overrides.fingerprint ?? 'a'.repeat(64),
    tenantId: overrides.tenantId ?? 'tenant-a', buyerKey: 'company:buyer-1', evaluatedAt: '2026-08-07T08:00:00.000Z',
    configuration: { additionWindowDays: 90, inactivityThresholdDays: 180 },
    observation: {
      firstObservedPurchaseDate: overrides.first ?? '2026-07-01', lastObservedPurchaseDate: overrides.last ?? '2026-07-20',
      shipmentCount: evidenceRefs.length, distinctShipmentDates: evidenceRefs.length,
      averageShipmentsPer30Days: overrides.rate ?? 2, medianCadenceDays: 30, evidenceRefs,
    },
    suppliers, products: [],
    supplierConcentration: { basis: 'SHIPMENT_COUNT', topSupplierShare: overrides.concentration ?? 0.7, herfindahlIndex: 0.58 },
    supplierEvents: [],
    sourcingCountryHistory: (overrides.countries ?? [['China', 1]]).map(([country, count]) => ({
      country, firstObservedShipmentDate: overrides.first ?? '2026-07-01', lastObservedShipmentDate: overrides.last ?? '2026-07-20',
      shipmentCount: count, evidenceRefs,
    })),
    ignoredShipments: [], warnings: [],
  })
}
