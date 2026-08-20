import { describe, expect, it } from 'vitest'
import type { CanonicalTradeShipmentEvidence } from '@aivoya/contracts'

import { computeTradeActivitySnapshot } from './trade-activity-snapshot.js'

const evaluatedAt = '2026-08-20T00:00:00.000Z'

describe('computeTradeActivitySnapshot', () => {
  it('classifies repeated recent exact-product shipments as high-confidence increasing activity', () => {
    const snapshot = computeTradeActivitySnapshot({
      companyId: '123e4567-e89b-12d3-a456-426614174000', productTerms: ['industrial bearings'],
      shipments: [
        shipment('1', '2026-08-15'), shipment('2', '2026-08-01'),
        shipment('3', '2026-07-15'), shipment('4', '2026-06-01'), shipment('5', '2026-04-01'),
      ], evaluatedAt,
    })

    expect(snapshot.shipmentsLast90Days).toBe(4)
    expect(snapshot.trend).toBe('increasing')
    expect(snapshot.activeBuyingIntent).toBe('UNKNOWN')
    expect(snapshot.confidence).toBe(1)
  })

  it('deduplicates BOL identity, excludes stale evidence, and records missing measures as gaps', () => {
    const current = shipment('1', '2026-08-15', { billOfLadingNumber: 'bol-1' })
    const duplicateBol = shipment('2', '2026-08-14', { billOfLadingNumber: 'bol-1' })
    const stale = shipment('3', '2026-08-10', { retrievedAt: '2026-08-21T00:00:00.000Z' })
    const ambiguous = shipment('4', '2026-08-05', { rawDescription: 'steel components', normalizedProductId: undefined })
    const snapshot = computeTradeActivitySnapshot({
      companyId: '123e4567-e89b-12d3-a456-426614174000', productTerms: ['industrial bearings'],
      shipments: [current, duplicateBol, stale, ambiguous], evaluatedAt,
    })

    expect(snapshot.shipmentsLast90Days).toBe(1)
    expect(snapshot.evidenceRefs).toEqual([current.id])
    expect(snapshot.gaps).toEqual(expect.arrayContaining(['quantity_unknown', 'weight_unknown', 'monetary_value_unknown']))
  })

  it('references prior-window evidence used by the trend and uses no fabricated reference for no matches', () => {
    const prior = shipment('7', '2026-04-15')
    const snapshot = computeTradeActivitySnapshot({
      companyId: '123e4567-e89b-12d3-a456-426614174000', productTerms: ['industrial bearings'],
      shipments: [prior], evaluatedAt,
    })
    const noMatch = computeTradeActivitySnapshot({
      companyId: '123e4567-e89b-12d3-a456-426614174000', productTerms: ['industrial bearings'],
      shipments: [shipment('8', '2026-08-15', { rawDescription: 'steel components', normalizedProductId: undefined })], evaluatedAt,
    })

    expect(snapshot.evidenceRefs).toEqual([prior.id])
    expect(noMatch.evidenceRefs).toEqual([])
    expect(noMatch.gaps).toContain('no_relevant_shipment_evidence')
  })

  it('selects an available exact-product duplicate BOL over a stale weak listing', () => {
    const staleWeak = shipment('1', '2026-08-10', { billOfLadingNumber: 'bol-duplicate', rawDescription: 'steel components', normalizedProductId: undefined, retrievedAt: '2026-08-21T00:00:00.000Z' })
    const availableExact = shipment('9', '2026-08-12', { billOfLadingNumber: 'bol-duplicate' })
    const snapshot = computeTradeActivitySnapshot({
      companyId: '123e4567-e89b-12d3-a456-426614174000', productTerms: ['industrial bearings'],
      shipments: [staleWeak, availableExact], evaluatedAt,
    })

    expect(snapshot.shipmentsLast90Days).toBe(1)
    expect(snapshot.evidenceRefs).toEqual([availableExact.id])
  })
})

function shipment(n: string, shipmentDate: string, overrides: Partial<CanonicalTradeShipmentEvidence['shipment'] & { retrievedAt: string; rawDescription: string; normalizedProductId: string | undefined }> = {}): CanonicalTradeShipmentEvidence {
  const hash = n.padStart(64, '0')
  return {
    schemaVersion: 'trade-evidence/canonical-shipment-v1', id: `trade-shipment:${hash}`, fingerprint: hash,
    tenantId: 'tenant-a', buyer: { name: 'Buyer', providerEntityIds: [] }, supplier: { name: 'Supplier', providerEntityIds: [] },
    shipment: { providerShipmentId: `shipment-${n}`, shipmentDate, ...(overrides.billOfLadingNumber ? { billOfLadingNumber: overrides.billOfLadingNumber } : {}) },
    product: { rawDescription: overrides.rawDescription ?? 'industrial bearings', ...(overrides.normalizedProductId === undefined ? {} : { normalizedProductId: overrides.normalizedProductId ?? 'industrial-bearings' }) },
    route: {}, source: { rawEvidenceId: `raw-trade:${hash}`, providerId: 'importyeti', providerRecordId: `shipment-${n}`, retrievedAt: overrides.retrievedAt ?? evaluatedAt },
    confidence: 0.8, provenance: { normalizationVersion: 'test/v1', evidenceRefs: [`raw-trade:${hash}`] },
  }
}
