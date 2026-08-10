import { describe, expect, it } from 'vitest'

import { createDiscoveryRunDefinition, createRawDiscoveryEvidence } from '@aivoya/buyer-qualification'

import {
  adaptImportYetiCandidateCompanies,
  finalizeImportYetiCandidateCompanies,
  prepareImportYetiCandidateCompanies,
} from './importyeti-canonical-candidate-adapter.js'

const RETRIEVED_AT = '2026-08-10T08:00:00.000Z'
const DISCOVERED_AT = '2026-08-10T09:00:00.000Z'

describe('ImportYeti canonical candidate adapter', () => {
  it('prepares evidence without a discovery run and preserves the compatibility wrapper result', () => {
    const row = completeCompany()
    const prepared = prepareImportYetiCandidateCompanies({
      tenantId: 'tenant-a',
      payload: { data: [row] },
      retrievedAt: RETRIEVED_AT,
      discoveredAt: DISCOVERED_AT,
      sourceConfidence: 0.82,
    })
    const discoveryRun = discoveryRunForEvidence('importyeti', prepared.rawEvidence)
    const candidates = finalizeImportYetiCandidateCompanies({ discoveryRun, prepared })
    const wrapped = adaptImportYetiCandidateCompanies({
      tenantId: 'tenant-a',
      discoveryRun,
      payload: { data: [row] },
      retrievedAt: RETRIEVED_AT,
      discoveredAt: DISCOVERED_AT,
      sourceConfidence: 0.82,
    })

    expect(prepared.rawEvidence).toHaveLength(1)
    expect(prepared.candidateDrafts).toHaveLength(1)
    expect(wrapped).toEqual({
      discoveryRun,
      rawEvidence: prepared.rawEvidence,
      candidates,
      warnings: prepared.warnings,
    })
  })

  it('maps only explicitly observed company facts and preserves the complete provider row', () => {
    const row = completeCompany()
    const result = adaptImportYetiCandidateCompanies({
      tenantId: 'tenant-a',
      discoveryRun: discoveryRunFor([row]),
      payload: { data: [row] },
      retrievedAt: RETRIEVED_AT,
      discoveredAt: DISCOVERED_AT,
      sourceConfidence: 0.82,
    })

    expect(result.rawEvidence).toHaveLength(1)
    expect(result.rawEvidence[0]).toMatchObject({
      tenantId: 'tenant-a',
      providerId: 'importyeti',
      providerRecordId: 'iy-company-1',
      payload: { provider_only_field: { retained: true } },
      retrievedAt: RETRIEVED_AT,
    })
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]).toMatchObject({
      tenantId: 'tenant-a',
      discoveryRunId: result.discoveryRun.id,
      discoveredAt: DISCOVERED_AT,
      providerIdentities: [{
        tenantId: 'tenant-a', providerId: 'importyeti', providerCompanyId: 'iy-company-1', state: 'OBSERVED', confidence: 0.82,
      }],
      facts: [
        { key: 'companyName', state: 'OBSERVED', value: 'Great Lakes HVAC Supply' },
        { key: 'country', state: 'OBSERVED', value: 'United States' },
      ],
    })
    expect(result.candidates[0]?.facts.map((fact) => fact.key)).toEqual(['companyName', 'country'])
    expect(result.warnings).toEqual([])
  })

  it('retains aggregate and missing-identity rows as raw evidence with no candidate', () => {
    const aggregate = {
      key: 'Great Lakes HVAC Supply',
      company_link: '/company/great-lakes-hvac-supply',
      total_shipments: 38,
      total_suppliers: 4,
    }
    const unnamed = { id: 'iy-company-2', total_shipments: 3 }
    const result = adaptImportYetiCandidateCompanies({
      tenantId: 'tenant-a',
      discoveryRun: discoveryRunFor([aggregate, unnamed]),
      payload: { data: [aggregate, unnamed] },
      retrievedAt: RETRIEVED_AT,
      discoveredAt: DISCOVERED_AT,
      sourceConfidence: 0.82,
    })

    expect(result.rawEvidence).toHaveLength(2)
    expect(result.candidates).toEqual([])
    expect(result.warnings).toEqual([
      expect.objectContaining({ code: 'INSUFFICIENT_COMPANY_IDENTITY', missingFields: ['providerCompanyId'] }),
      expect.objectContaining({ code: 'INSUFFICIENT_COMPANY_IDENTITY', providerRecordId: 'iy-company-2', missingFields: ['companyName'] }),
    ])
  })

  it('deduplicates repeated rows and produces stable results regardless of provider ordering', () => {
    const first = completeCompany()
    const second = { ...completeCompany(), id: 'iy-company-2', company_name: 'Acme Distribution' }
    const input = {
      tenantId: 'tenant-a',
      discoveryRun: discoveryRunFor([first, second]),
      retrievedAt: RETRIEVED_AT,
      discoveredAt: DISCOVERED_AT,
      sourceConfidence: 0.82,
    }

    const left = adaptImportYetiCandidateCompanies({ ...input, payload: { data: [second, first, first] } })
    const right = adaptImportYetiCandidateCompanies({ ...input, payload: { data: [first, second] } })
    const preparedLeft = prepareImportYetiCandidateCompanies({ ...input, payload: { data: [second, first, first] } })
    const preparedRight = prepareImportYetiCandidateCompanies({ ...input, payload: { data: [first, second] } })

    expect(left).toEqual(right)
    expect(preparedLeft).toEqual(preparedRight)
    expect(left.rawEvidence).toHaveLength(2)
    expect(left.candidates).toHaveLength(2)
  })

  it('requires caller-supplied scope, timestamps, confidence, and a run that cites its raw evidence', () => {
    const row = completeCompany()
    const input = {
      tenantId: 'tenant-a',
      discoveryRun: discoveryRunFor([row]),
      payload: { data: [row] },
      retrievedAt: RETRIEVED_AT,
      discoveredAt: DISCOVERED_AT,
      sourceConfidence: 0.82,
    }

    expect(() => adaptImportYetiCandidateCompanies({ ...input, tenantId: ' ' })).toThrow()
    expect(() => adaptImportYetiCandidateCompanies({ ...input, sourceConfidence: 1.1 })).toThrow()
    expect(() => adaptImportYetiCandidateCompanies({ ...input, retrievedAt: 'not-a-time' })).toThrow()
    expect(() => adaptImportYetiCandidateCompanies({ ...input, discoveredAt: 'not-a-time' })).toThrow()
    expect(() => adaptImportYetiCandidateCompanies({
      ...input,
      discoveryRun: discoveryRunFor([{ id: 'iy-unrelated', company_name: 'Unrelated Company' }]),
    })).toThrow()
  })
})

function completeCompany(): Record<string, unknown> {
  return {
    id: 'iy-company-1',
    company_name: 'Great Lakes HVAC Supply',
    country: 'United States',
    total_shipments: 38,
    provider_only_field: { retained: true },
  }
}

function discoveryRunFor(rows: Record<string, unknown>[]) {
  const evidence = rows.map((row) => createRawDiscoveryEvidence({
    tenantId: 'tenant-a',
    providerId: 'importyeti',
    providerRecordId: typeof row.id === 'string' ? row.id : row.company_link as string,
    payload: JSON.parse(JSON.stringify(row)),
    retrievedAt: RETRIEVED_AT,
    evidence: {
      tenantId: 'tenant-a', referenceKind: 'canonical', sourceType: 'public_business', sourceId: 'importyeti',
      claim: 'ImportYeti company discovery record', capturedAt: RETRIEVED_AT, confidence: 0.82,
    },
  }))
  return discoveryRunForEvidence('importyeti', evidence)
}

function discoveryRunForEvidence(providerId: string, evidence: ReturnType<typeof createRawDiscoveryEvidence>[]) {
  return createDiscoveryRunDefinition({
    draft: {
      tenantId: 'tenant-a', productQualificationProfileVersion: 'profile/v1', productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'search/v1', searchStrategyFingerprint: 'b'.repeat(64), startedAt: DISCOVERED_AT,
      providerRequests: [{
        tenantId: 'tenant-a', providerId, providerRequestId: 'request-1', requestFingerprint: 'c'.repeat(64), requestedAt: DISCOVERED_AT,
        rawEvidenceRefs: evidence.map((item) => ({ tenantId: 'tenant-a', rawEvidenceId: item.id })),
      }],
      warnings: [],
    },
    evidence,
  })
}
