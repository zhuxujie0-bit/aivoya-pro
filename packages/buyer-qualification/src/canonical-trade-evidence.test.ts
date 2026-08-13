import { describe, expect, it } from 'vitest'

import {
  CanonicalTradeEvidenceError,
  createCanonicalTradeShipmentEvidence,
  createRawTradeEvidence,
  type CanonicalTradeShipmentDraft,
} from './canonical-trade-evidence.js'

const RETRIEVED_AT = '2026-08-07T08:00:00.000Z'

describe('canonical trade evidence', () => {
  it('creates deterministic raw evidence without leaking provider shape into canonical facts', () => {
    const first = createRawTradeEvidence({
      tenantId: 'tenant-a',
      providerId: 'provider-a',
      providerRecordId: 'shipment-1',
      payload: { z: 1, nested: { b: 2, a: 1 } },
      retrievedAt: RETRIEVED_AT,
    })
    const second = createRawTradeEvidence({
      tenantId: 'tenant-a',
      providerId: 'provider-a',
      providerRecordId: 'shipment-1',
      payload: { nested: { a: 1, b: 2 }, z: 1 },
      retrievedAt: RETRIEVED_AT,
    })

    expect(second).toEqual(first)
    expect(first.id).toMatch(/^raw-trade:[a-f0-9]{64}$/)

    const canonical = createCanonicalTradeShipmentEvidence({
      rawEvidence: first,
      draft: shipmentDraft(first.id),
    })
    expect(canonical).not.toHaveProperty('payload')
    expect(canonical.source.rawEvidenceId).toBe(first.id)
  })

  it('canonicalizes set-like provider identities and evidence references', () => {
    const raw = rawEvidence()
    const firstDraft = shipmentDraft(raw.id)
    firstDraft.buyer.providerEntityIds = [
      { providerId: 'provider-b', entityId: '2' },
      { providerId: 'provider-a', entityId: '1' },
    ]
    firstDraft.quantity = {
      value: 100,
      unit: 'pieces',
      assessment: 'INFERRED',
      confidence: 0.8,
      evidenceRefs: ['evidence-2', raw.id, 'evidence-2'],
      derivation: { ruleId: 'container-to-pieces/v1', inputEvidenceRefs: ['evidence-2', raw.id] },
    }
    firstDraft.provenance.evidenceRefs = ['evidence-2', raw.id]

    const secondDraft = structuredClone(firstDraft)
    secondDraft.buyer.providerEntityIds.reverse()
    secondDraft.quantity?.evidenceRefs.reverse()
    secondDraft.quantity?.derivation?.inputEvidenceRefs.reverse()
    secondDraft.provenance.evidenceRefs.reverse()

    const evidence = [
      { id: 'evidence-2', tenantId: 'tenant-a' },
      { id: raw.id, tenantId: 'tenant-a' },
    ]
    const first = createCanonicalTradeShipmentEvidence({ rawEvidence: raw, draft: firstDraft, evidence })
    const second = createCanonicalTradeShipmentEvidence({ rawEvidence: raw, draft: secondDraft, evidence: [...evidence].reverse() })

    expect(second).toEqual(first)
    expect(first.buyer.providerEntityIds.map((item) => item.providerId)).toEqual(['provider-a', 'provider-b'])
    expect(first.quantity?.evidenceRefs).toEqual([raw.id, 'evidence-2'].sort())
  })

  it('keeps unsupported quantity, weight, and value absent instead of inventing zeros', () => {
    const raw = rawEvidence()
    const canonical = createCanonicalTradeShipmentEvidence({ rawEvidence: raw, draft: shipmentDraft(raw.id) })

    expect(canonical.quantity).toBeUndefined()
    expect(canonical.weight).toBeUndefined()
    expect(canonical.monetaryValue).toBeUndefined()
  })

  it('rejects cross-tenant and unresolved evidence references', () => {
    const raw = rawEvidence()
    const draft = shipmentDraft(raw.id)
    draft.quantity = {
      value: 1,
      unit: 'container',
      assessment: 'OBSERVED',
      confidence: 0.9,
      evidenceRefs: ['tenant-b-evidence'],
    }
    draft.provenance.evidenceRefs.push('tenant-b-evidence')

    expect(() => createCanonicalTradeShipmentEvidence({
      rawEvidence: raw,
      draft,
      evidence: [{ id: 'tenant-b-evidence', tenantId: 'tenant-b' }],
    })).toThrow(CanonicalTradeEvidenceError)

    expect(() => createCanonicalTradeShipmentEvidence({ rawEvidence: raw, draft })).toThrow(/Unresolved evidence/i)
  })

  it('changes canonical identity when shipment semantics change', () => {
    const raw = rawEvidence()
    const first = createCanonicalTradeShipmentEvidence({ rawEvidence: raw, draft: shipmentDraft(raw.id) })
    const changed = shipmentDraft(raw.id)
    changed.product.hsCode = '848220'
    const second = createCanonicalTradeShipmentEvidence({ rawEvidence: raw, draft: changed })

    expect(second.fingerprint).not.toBe(first.fingerprint)
    expect(second.id).not.toBe(first.id)
  })
})

function rawEvidence() {
  return createRawTradeEvidence({
    tenantId: 'tenant-a',
    providerId: 'provider-a',
    providerRecordId: 'shipment-1',
    payload: { shipment: 'shipment-1' },
    retrievedAt: RETRIEVED_AT,
    observedAt: '2026-08-01T00:00:00.000Z',
  })
}

function shipmentDraft(rawEvidenceId: string): CanonicalTradeShipmentDraft {
  return {
    tenantId: 'tenant-a',
    buyer: {
      canonicalCompanyId: 'buyer-1',
      name: 'Buyer LLC',
      providerEntityIds: [{ providerId: 'provider-a', entityId: 'buyer-provider-1' }],
    },
    supplier: {
      name: 'Supplier Ltd',
      providerEntityIds: [{ providerId: 'provider-a', entityId: 'supplier-provider-1' }],
    },
    shipment: {
      providerShipmentId: 'shipment-1',
      shipmentDate: '2026-08-01',
    },
    product: {
      rawDescription: 'Industrial bearing',
      hsCode: '848210',
    },
    route: { originCountry: 'CN', destinationCountry: 'US' },
    confidence: 0.94,
    provenance: {
      normalizationVersion: 'trade-normalization/v1',
      evidenceRefs: [rawEvidenceId],
    },
  }
}
