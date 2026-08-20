import { describe, expect, it, vi } from 'vitest'

import { fetchCompanyShipmentHistory } from './importyeti-company-history-provider.js'

describe('fetchCompanyShipmentHistory', () => {
  it('does not fetch BOL history for an unresolved company', async () => {
    const listCompanyBols = vi.fn()

    await expect(fetchCompanyShipmentHistory({
      importYetiCompanyId: undefined,
      identityConfidence: 1,
      pageBudget: 2,
      detailBudget: 2,
      listCompanyBols,
      fetchBolDetail: vi.fn(),
    })).resolves.toEqual({ status: 'SKIPPED_UNRESOLVED' })
    expect(listCompanyBols).not.toHaveBeenCalled()
  })

  it('bounds listing and detail requests and deduplicates BOL identities', async () => {
    const listCompanyBols = vi.fn().mockResolvedValue([
      { id: 'shipment-1', billOfLadingNumber: 'bol-1', needsDetail: true },
      { id: 'shipment-1-copy', billOfLadingNumber: 'bol-1', needsDetail: true },
      { id: 'shipment-2', billOfLadingNumber: 'bol-2', needsDetail: true },
      { id: 'shipment-3', billOfLadingNumber: 'bol-3', needsDetail: true },
    ])
    const fetchBolDetail = vi.fn(async (bol) => ({ ...bol, product_description: 'bearings' }))

    const result = await fetchCompanyShipmentHistory({
      importYetiCompanyId: 'company-1', identityConfidence: 0.9,
      pageBudget: 2, detailBudget: 2, listCompanyBols, fetchBolDetail,
    })

    expect(listCompanyBols).toHaveBeenCalledWith('company-1', 2)
    expect(fetchBolDetail).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({ status: 'COMPLETED' })
    if (result.status === 'COMPLETED') {
      expect(result.listedBols).toHaveLength(3)
      expect(result.details).toHaveLength(2)
      expect(result.attempts).toEqual([
        { kind: 'LIST', companyId: 'company-1' },
        { kind: 'DETAIL', bolIdentity: 'bol:bol-1' },
        { kind: 'DETAIL', bolIdentity: 'bol:bol-2' },
      ])
    }
  })

  it('records deterministic evidence-keyed gaps for incomplete list and detail BOLs', async () => {
    const result = await fetchCompanyShipmentHistory({
      importYetiCompanyId: 'company-1', identityConfidence: 1, pageBudget: 1, detailBudget: 1,
      listCompanyBols: async () => [{ id: 'shipment-1', needsDetail: true }],
      fetchBolDetail: async () => ({ id: 'shipment-1', product_description: 'bearings' }),
    })

    expect(result).toMatchObject({
      status: 'COMPLETED',
      gaps: [
        { evidenceKey: 'detail:shipment:shipment-1', missingFields: ['monetary_value', 'quantity', 'weight'] },
        { evidenceKey: 'list:shipment:shipment-1', missingFields: ['monetary_value', 'product', 'quantity', 'weight'] },
      ],
    })
  })

  it('uses the requested BOL identity when an incomplete detail response has none', async () => {
    const result = await fetchCompanyShipmentHistory({
      importYetiCompanyId: 'company-1', identityConfidence: 1, pageBudget: 1, detailBudget: 1,
      listCompanyBols: async () => [{ billOfLadingNumber: 'bol-1', needsDetail: true }],
      fetchBolDetail: async () => ({ product_description: 'bearings' }),
    })

    expect(result).toMatchObject({
      status: 'COMPLETED',
      gaps: expect.arrayContaining([
        { evidenceKey: 'detail:bol:bol-1', missingFields: ['monetary_value', 'quantity', 'shipment', 'weight'] },
      ]),
    })
  })
})
