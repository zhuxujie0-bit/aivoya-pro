import { describe, expect, it } from 'vitest'

import {
  canonicalTradeShipmentEvidenceSchema,
  rawTradeEvidenceSchema,
} from '../index.js'

const NOW = '2026-08-07T08:00:00.000Z'
const HASH = 'a'.repeat(64)

describe('canonical trade evidence contracts', () => {
  it('keeps immutable raw provider evidence separate from canonical shipment facts', () => {
    const raw = rawTradeEvidenceSchema.parse({
      schemaVersion: 'trade-evidence/raw-v1',
      id: `raw-trade:${HASH}`,
      tenantId: 'tenant-a',
      providerId: 'provider-a',
      providerRecordId: 'shipment-1',
      payload: { opaque_provider_field: 'retained', rows: [1, 2] },
      payloadSha256: HASH,
      retrievedAt: NOW,
      observedAt: '2026-08-01T00:00:00.000Z',
    })

    const canonical = canonicalTradeShipmentEvidenceSchema.parse({
      schemaVersion: 'trade-evidence/canonical-shipment-v1',
      id: `trade-shipment:${HASH}`,
      fingerprint: HASH,
      tenantId: 'tenant-a',
      buyer: {
        canonicalCompanyId: 'buyer-1',
        name: 'Buyer LLC',
        providerEntityIds: [{ providerId: 'provider-a', entityId: 'buyer-external-1' }],
      },
      supplier: {
        name: 'Supplier Ltd',
        providerEntityIds: [{ providerId: 'provider-a', entityId: 'supplier-external-1' }],
      },
      shipment: {
        providerShipmentId: 'shipment-1',
        shipmentDate: '2026-08-01',
      },
      product: {
        rawDescription: 'industrial bearings',
        normalizedProductId: 'product-taxonomy-1',
        normalizedFamilyId: 'bearing-family',
        hsCode: '848210',
      },
      quantity: {
        value: 1200,
        unit: 'pieces',
        assessment: 'OBSERVED',
        confidence: 0.97,
        evidenceRefs: [`raw-trade:${HASH}`],
      },
      weight: {
        value: 500,
        unit: 'kg',
        assessment: 'OBSERVED',
        confidence: 0.95,
        evidenceRefs: [`raw-trade:${HASH}`],
      },
      monetaryValue: {
        amount: 25000,
        currency: 'USD',
        assessment: 'INFERRED',
        confidence: 0.7,
        evidenceRefs: [`raw-trade:${HASH}`],
        derivation: { ruleId: 'declared-value-estimate/v1', inputEvidenceRefs: [`raw-trade:${HASH}`] },
      },
      route: {
        originCountry: 'CN',
        destinationCountry: 'US',
        portOfLoading: 'Ningbo',
        portOfDischarge: 'Los Angeles',
      },
      source: {
        rawEvidenceId: `raw-trade:${HASH}`,
        providerId: 'provider-a',
        providerRecordId: 'shipment-1',
        retrievedAt: NOW,
        observedAt: '2026-08-01T00:00:00.000Z',
      },
      confidence: 0.94,
      provenance: {
        normalizationVersion: 'trade-normalization/v1',
        evidenceRefs: [`raw-trade:${HASH}`],
      },
    })

    expect(raw.payload).toEqual({ opaque_provider_field: 'retained', rows: [1, 2] })
    expect(canonical).not.toHaveProperty('payload')
    expect(canonical.monetaryValue?.assessment).toBe('INFERRED')
  })

  it('requires evidence and deterministic derivation metadata for inferred measures', () => {
    const base = {
      value: 4,
      unit: 'containers',
      confidence: 0.8,
      evidenceRefs: ['raw-1'],
    }
    expect(() => canonicalTradeShipmentEvidenceSchema.shape.quantity.parse({
      ...base,
      assessment: 'INFERRED',
    })).toThrow(/derivation/i)
    expect(() => canonicalTradeShipmentEvidenceSchema.shape.quantity.parse({
      ...base,
      assessment: 'OBSERVED',
      evidenceRefs: [],
    })).toThrow()
    expect(() => canonicalTradeShipmentEvidenceSchema.shape.quantity.parse({
      ...base,
      assessment: 'OBSERVED',
      derivation: { ruleId: 'not-observed', inputEvidenceRefs: ['raw-1'] },
    })).toThrow(/OBSERVED/)
  })

  it('rejects provider payload fields at the canonical boundary', () => {
    const result = canonicalTradeShipmentEvidenceSchema.safeParse({
      schemaVersion: 'trade-evidence/canonical-shipment-v1',
      id: `trade-shipment:${HASH}`,
      fingerprint: HASH,
      tenantId: 'tenant-a',
      providerPayload: { shipment_weight_kg: 100 },
    })
    expect(result.success).toBe(false)
  })
})
