import { describe, expect, it } from 'vitest'

import { adaptImportYetiTradeEvidence } from './importyeti-canonical-trade-adapter'

const RETRIEVED_AT = '2026-08-07T08:00:00.000Z'

describe('ImportYeti canonical trade adapter', () => {
  it('maps explicit shipment facts and preserves the full provider row as raw evidence', () => {
    const result = adaptImportYetiTradeEvidence({
      tenantId: 'tenant-a',
      retrievedAt: RETRIEVED_AT,
      sourceConfidence: 0.82,
      payload: { shipments: [completeShipment()] },
    })

    expect(result.rawEvidence).toHaveLength(1)
    expect(result.rawEvidence[0]?.payload).toMatchObject({ provider_only_field: { retained: true } })
    expect(result.shipments).toHaveLength(1)
    expect(result.shipments[0]).toMatchObject({
      tenantId: 'tenant-a',
      buyer: { name: 'Great Lakes HVAC Supply' },
      supplier: { name: 'Ningbo Components Ltd' },
      shipment: { providerShipmentId: 'iy-shipment-1', shipmentDate: '2026-07-15' },
      product: { rawDescription: 'HVAC condenser parts', hsCode: '841590' },
      quantity: { value: 1200, unit: 'pieces', assessment: 'OBSERVED', confidence: 0.82 },
      weight: { value: 480, unit: 'kg', assessment: 'OBSERVED', confidence: 0.82 },
      monetaryValue: { amount: 25000, currency: 'USD', assessment: 'OBSERVED', confidence: 0.82 },
      route: {
        originCountry: 'China',
        destinationCountry: 'United States',
        portOfLoading: 'Ningbo',
        portOfDischarge: 'Los Angeles',
      },
      confidence: 0.82,
      provenance: { normalizationVersion: 'importyeti-canonical/v1' },
    })
    expect(result.warnings).toEqual([])
  })

  it('retains company aggregates as raw evidence without inventing shipment or supplier facts', () => {
    const result = adaptImportYetiTradeEvidence({
      tenantId: 'tenant-a',
      retrievedAt: RETRIEVED_AT,
      sourceConfidence: 0.82,
      payload: {
        data: [{
          key: 'Great Lakes HVAC Supply',
          company_link: '/company/great-lakes-hvac-supply',
          total_shipments: 38,
          total_suppliers: 4,
          product_description: [{ key: 'HVAC replacement parts', doc_count: 9 }],
        }],
      },
    })

    expect(result.rawEvidence).toHaveLength(1)
    expect(result.shipments).toEqual([])
    expect(result.warnings).toEqual([expect.objectContaining({
      code: 'INSUFFICIENT_SHIPMENT_FIELDS',
      providerRecordId: 'great-lakes-hvac-supply',
      missingFields: expect.arrayContaining(['supplier', 'shipmentDate']),
    })])
  })

  it('does not synthesize optional measures when a row omits them', () => {
    const row = completeShipment()
    delete row.quantity
    delete row.quantity_unit
    delete row.weight
    delete row.weight_unit
    delete row.declared_value
    delete row.currency

    const shipment = adaptImportYetiTradeEvidence({
      tenantId: 'tenant-a',
      retrievedAt: RETRIEVED_AT,
      sourceConfidence: 0.82,
      payload: { shipments: [row] },
    }).shipments[0]

    expect(shipment?.quantity).toBeUndefined()
    expect(shipment?.weight).toBeUndefined()
    expect(shipment?.monetaryValue).toBeUndefined()
  })

  it('deduplicates repeated provider rows and produces stable order independent of response ordering', () => {
    const first = completeShipment()
    const second = { ...completeShipment(), id: 'iy-shipment-2', shipment_date: '2026-07-16' }
    const input = {
      tenantId: 'tenant-a',
      retrievedAt: RETRIEVED_AT,
      sourceConfidence: 0.82,
    }
    const left = adaptImportYetiTradeEvidence({ ...input, payload: { shipments: [second, first, first] } })
    const right = adaptImportYetiTradeEvidence({ ...input, payload: { shipments: [first, second] } })

    expect(left).toEqual(right)
    expect(left.rawEvidence).toHaveLength(2)
    expect(left.shipments).toHaveLength(2)
  })

  it('rejects invalid tenant scope and confidence instead of applying defaults', () => {
    expect(() => adaptImportYetiTradeEvidence({
      tenantId: ' ',
      retrievedAt: RETRIEVED_AT,
      sourceConfidence: 0.82,
      payload: { shipments: [completeShipment()] },
    })).toThrow()
    expect(() => adaptImportYetiTradeEvidence({
      tenantId: 'tenant-a',
      retrievedAt: RETRIEVED_AT,
      sourceConfidence: 1.2,
      payload: { shipments: [completeShipment()] },
    })).toThrow()
  })
})

function completeShipment(): Record<string, unknown> {
  return {
    id: 'iy-shipment-1',
    importer_id: 'iy-buyer-1',
    importer_name: 'Great Lakes HVAC Supply',
    supplier_id: 'iy-supplier-1',
    supplier_name: 'Ningbo Components Ltd',
    shipment_date: '2026-07-15',
    product_description: 'HVAC condenser parts',
    hs_code: '841590',
    quantity: 1200,
    quantity_unit: 'pieces',
    weight: 480,
    weight_unit: 'kg',
    declared_value: 25000,
    currency: 'USD',
    origin_country: 'China',
    destination_country: 'United States',
    port_of_loading: 'Ningbo',
    port_of_discharge: 'Los Angeles',
    provider_only_field: { retained: true },
  }
}
