import { describe, expect, it, vi } from 'vitest'

import {
  createCanonicalTradeShipmentEvidence,
  createRawTradeEvidence,
} from '@aivoya/buyer-qualification'

import {
  BuyerDiscoveryShadowError,
  BuyerDiscoveryShadowOrchestrator,
  type BuyerDiscoveryProviderPort,
  type BuyerDiscoveryShadowRequest,
  type BuyerDiscoveryTradeNormalizationPort,
  type DiscoveryShadowPersistenceInput,
  type DiscoveryShadowPersistencePort,
} from './buyer-discovery-shadow-orchestrator.js'

const STARTED_AT = '2026-08-10T08:00:00.000Z'
const COMPLETED_AT = '2026-08-10T08:02:00.000Z'

describe('BuyerDiscoveryShadowOrchestrator', () => {
  it('starts ImportYeti and Apollo while OutScraper is pending', async () => {
    const executedProviderIds: string[] = []
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [
        immediateProvider('outscraper', { state: 'PENDING', tenantId: 'tenant-a' }, 'POLLABLE', executedProviderIds),
        immediateProvider('importyeti', completed('tenant-a', { data: [importYetiRow()] }), undefined, executedProviderIds),
        immediateProvider('apollo_organizations', completed('tenant-a', { organizations: [] }), undefined, executedProviderIds),
      ],
    })

    const base = request()
    const result = await orchestrator.run({
      ...base,
      providerRequests: [...base.providerRequests, {
        providerId: 'apollo_organizations', providerRequestId: 'apollo-request-1', requestFingerprint: 'e'.repeat(64),
        requestedAt: STARTED_AT, sourceConfidence: 0.75, request: { q_organization_keyword_tags: ['hvac'] },
      }],
    })

    expect(executedProviderIds).toEqual(expect.arrayContaining(['outscraper', 'importyeti', 'apollo_organizations']))
    expect(result.state).toBe('PARTIAL')
    expect(result.providerOutcomes.find((item) => item.providerId === 'importyeti')?.state).toBe('COMPLETED')
  })

  it('finalizes all three providers while preserving Apollo evidence identity', async () => {
    const base = request()
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [
      immediateProvider('importyeti', completed('tenant-a', { data: [importYetiRow()] })),
      immediateProvider('outscraper', completed('tenant-a', { data: [outscraperRow()] })),
      immediateProvider('apollo_organizations', completed('tenant-a', { organizations: [{ id: 'apollo-org-1', name: 'Apollo HVAC', primary_domain: 'apollo-hvac.test' }] })),
    ] })
    const result = await orchestrator.run({ ...base, providerRequests: [...base.providerRequests, {
      providerId: 'apollo_organizations', providerRequestId: 'apollo-request-1', requestFingerprint: 'e'.repeat(64), requestedAt: STARTED_AT, sourceConfidence: 0.75, request: { q_organization_keyword_tags: ['hvac'] },
    }] })
    expect(result).toMatchObject({ state: 'COMPLETED' })
    if (result.state !== 'COMPLETED') throw new Error('expected complete')
    expect(result.discoveryRun.providerRequests).toEqual(expect.arrayContaining([expect.objectContaining({ providerId: 'apollo_organizations', providerRequestId: 'apollo-request-1' })]))
    expect(result.rawEvidence).toEqual(expect.arrayContaining([expect.objectContaining({ providerId: 'apollo_organizations', providerRecordId: 'apollo-org-1' })]))
    expect(result.candidates).toEqual(expect.arrayContaining([expect.objectContaining({ providerIdentities: [expect.objectContaining({ providerId: 'apollo_organizations', providerListingId: 'apollo-org-1' })] })]))
  })

  it('executes providers in parallel and binds all normalized candidates to one canonical run', async () => {
    const importYeti = deferredProvider('importyeti')
    const outscraper = deferredProvider('outscraper')
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [importYeti.port, outscraper.port] })

    const resultPromise = orchestrator.run(request())
    expect(importYeti.execute).toHaveBeenCalledOnce()
    expect(outscraper.execute).toHaveBeenCalledOnce()

    outscraper.resolve(completed('tenant-a', { data: [outscraperRow()] }))
    importYeti.resolve(completed('tenant-a', { data: [importYetiRow()] }))
    const result = await resultPromise

    expect(result.state).toBe('COMPLETED')
    if (result.state !== 'COMPLETED') throw new Error('expected completed result')
    expect(result.rawEvidence).toHaveLength(2)
    expect(result.candidates).toHaveLength(2)
    expect(result.discoveryRun.providerRequests.map(({ providerId }) => providerId)).toEqual(['importyeti', 'outscraper'])
    expect(new Set(result.candidates.map(({ discoveryRunId }) => discoveryRunId))).toEqual(new Set([result.discoveryRun.id]))
    expect(result.persistence).toEqual({ status: 'NOT_REQUESTED' })
  })

  it('is deterministic across provider request and completion ordering', async () => {
    const providers = [
      immediateProvider('importyeti', completed('tenant-a', { data: [importYetiRow()] })),
      immediateProvider('outscraper', completed('tenant-a', { data: [outscraperRow()] })),
    ]
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers })

    const left = await orchestrator.run(request())
    const right = await orchestrator.run({ ...request(), providerRequests: [...request().providerRequests].reverse() })

    expect(left).toEqual(right)
  })

  it('returns completed-provider candidates without persisting a partial discovery run', async () => {
    const persistence = persistencePort()
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [
        immediateProvider('importyeti', { state: 'PENDING', tenantId: 'tenant-a' }),
        immediateProvider('outscraper', completed('tenant-a', { data: [outscraperRow()] })),
      ],
      persistence,
    })

    const result = await orchestrator.run(request())

    expect(result).toMatchObject({ state: 'PARTIAL', tenantId: 'tenant-a', pendingProviderRequests: [{ providerId: 'importyeti', providerRequestId: 'iy-request-1' }] })
    expect(result).toMatchObject({
      rawEvidence: [expect.objectContaining({ providerId: 'outscraper', providerRecordId: 'ChIJ-place-1' })],
      candidates: [expect.objectContaining({
        providerIdentities: [expect.objectContaining({ providerId: 'outscraper', providerListingId: 'ChIJ-place-1' })],
      })],
    })
    expect(persistence.persist).not.toHaveBeenCalled()
  })

  it('runs synchronous work even while pollable work is pending', async () => {
    const pollable = immediateProvider('outscraper', { state: 'PENDING', tenantId: 'tenant-a' }, 'POLLABLE')
    const synchronous = immediateProvider(
      'importyeti', completed('tenant-a', { data: [importYetiRow()] }), 'SYNCHRONOUS',
    )
    const persistence = persistencePort()
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [synchronous, pollable],
      persistence,
    })

    const result = await orchestrator.run({
      ...request(),
      discoveryRequestId: 'discovery-request-1',
    })

    expect(result).toMatchObject({ state: 'PARTIAL', tenantId: 'tenant-a', pendingProviderRequests: [{ providerId: 'outscraper', providerRequestId: 'os-request-1' }] })
    expect(pollable.execute).toHaveBeenCalledOnce()
    expect(pollable.execute).toHaveBeenCalledWith(expect.objectContaining({
      discoveryRequestId: 'discovery-request-1',
    }))
    expect(synchronous.execute).toHaveBeenCalledOnce()
    expect(persistence.persist).not.toHaveBeenCalled()
  })

  it('runs every provider request concurrently', async () => {
    const pollable = deferredProvider('outscraper', 'POLLABLE')
    const synchronous = deferredProvider('importyeti', 'SYNCHRONOUS')
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [synchronous.port, pollable.port] })
    const base = request()
    const resultPromise = orchestrator.run({
      ...base,
      providerRequests: [
        base.providerRequests[1]!,
        { ...base.providerRequests[0]!, providerRequestId: 'iy-request-2' },
        { ...base.providerRequests[1]!, providerRequestId: 'os-request-2' },
        base.providerRequests[0]!,
      ],
    })

    expect(pollable.execute).toHaveBeenCalledTimes(2)
    expect(synchronous.execute).toHaveBeenCalledTimes(2)

    pollable.resolve(completed('tenant-a', { data: [outscraperRow()] }))
    synchronous.resolve(completed('tenant-a', { data: [importYetiRow()] }))
    await expect(resultPromise).resolves.toMatchObject({ state: 'COMPLETED' })
  })

  it('sorts pending pollable identities regardless of request order', async () => {
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [
        immediateProvider('outscraper', { state: 'PENDING', tenantId: 'tenant-a' }, 'POLLABLE'),
        immediateProvider('importyeti', { state: 'PENDING', tenantId: 'tenant-a' }, 'POLLABLE'),
      ],
    })

    const result = await orchestrator.run({
      ...request(), providerRequests: [...request().providerRequests].reverse(),
    })

    expect(result).toMatchObject({
      state: 'PARTIAL', tenantId: 'tenant-a', pendingProviderRequests: [
        { providerId: 'importyeti', providerRequestId: 'iy-request-1' },
        { providerId: 'outscraper', providerRequestId: 'os-request-1' },
      ],
    })
  })

  it('omits discoveryRequestId from provider execution when the shadow request has none', async () => {
    const provider = immediateProvider('outscraper', completed('tenant-a', { data: [outscraperRow()] }))
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [provider] })

    await orchestrator.run({
      ...request(), providerRequests: [request().providerRequests[1]!],
    })

    expect(provider.execute.mock.calls[0]?.[0]).not.toHaveProperty('discoveryRequestId')
  })

  it('reports pollable evidence outside the run window without blocking other providers', async () => {
    const pollable = immediateProvider('outscraper', {
      ...completed('tenant-a', { data: [outscraperRow()] }),
      retrievedAt: '2026-08-10T08:03:00.000Z',
    }, 'POLLABLE')
    const synchronous = immediateProvider(
      'importyeti', completed('tenant-a', { data: [importYetiRow()] }), 'SYNCHRONOUS',
    )
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [synchronous, pollable] })

    await expect(orchestrator.run(request())).resolves.toMatchObject({ state: 'PARTIAL', providerOutcomes: expect.arrayContaining([
      expect.objectContaining({ code: 'PROVIDER_EVIDENCE_OUTSIDE_RUN_WINDOW', providerId: 'outscraper' }),
    ]) })
    expect(synchronous.execute).toHaveBeenCalledOnce()
  })

  it('does not enter the synchronous stage when cancellation arrives during pollable execution', async () => {
    const controller = new AbortController()
    const pollable: MockProviderPort = {
      providerId: 'outscraper',
      executionMode: 'POLLABLE',
      execute: vi.fn(async () => {
        controller.abort('caller cancellation detail')
        return completed('tenant-a', { data: [outscraperRow()] })
      }),
    }
    const synchronous = immediateProvider(
      'importyeti', completed('tenant-a', { data: [importYetiRow()] }), 'SYNCHRONOUS',
    )
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [synchronous, pollable] })

    await expect(orchestrator.run({ ...request(), signal: controller.signal })).rejects.toMatchObject({
      code: 'CANCELLED', retryable: false,
    })
    expect(synchronous.execute).toHaveBeenCalledOnce()
  })

  it('persists the complete canonical graph exactly once after all shadow work succeeds', async () => {
    const persistence = persistencePort()
    persistence.persist.mockImplementationOnce(async (input: DiscoveryShadowPersistenceInput) => ({
      replayed: false,
      runId: input.run.id,
      candidateIds: input.candidates.map(({ id }) => id),
    }))
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [
        immediateProvider('importyeti', completed('tenant-a', { data: [importYetiRow()] })),
        immediateProvider('outscraper', completed('tenant-a', { data: [outscraperRow()] })),
      ],
      persistence,
    })

    const result = await orchestrator.run(request())

    expect(persistence.persist).toHaveBeenCalledOnce()
    expect(persistence.persist).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-a',
      evidence: expect.any(Array),
      run: expect.objectContaining({ tenantId: 'tenant-a' }),
      candidates: expect.any(Array),
    }))
    expect(result.state === 'COMPLETED' && result.persistence).toMatchObject({
      status: 'PERSISTED', replayed: false,
    })
  })

  it('attributes provider failures and tenant mismatches without persisting', async () => {
    const persistence = persistencePort()
    const failed = immediateProvider('importyeti', completed('tenant-b', { data: [importYetiRow()] }))
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [failed, immediateProvider('outscraper', completed('tenant-a', { data: [outscraperRow()] }))],
      persistence,
    })

    await expect(orchestrator.run(request())).resolves.toMatchObject({ state: 'PARTIAL', providerOutcomes: expect.arrayContaining([
      expect.objectContaining({ code: 'PROVIDER_SCOPE_MISMATCH', providerId: 'importyeti' }),
    ]) })
    expect(persistence.persist).not.toHaveBeenCalled()

    const providerError = new Error('provider unavailable with upstream response text')
    failed.execute.mockRejectedValueOnce(providerError)
    const failedResult = await orchestrator.run(request())
    expect(failedResult).toMatchObject({ state: 'PARTIAL', providerOutcomes: expect.arrayContaining([
      expect.objectContaining({ code: 'PROVIDER_EXECUTION_FAILED', providerId: 'importyeti', retryable: false }),
    ]) })
    expect(persistence.persist).not.toHaveBeenCalled()
  })

  it('copies only a known structural live-provider code and retryability into a safe shadow error', async () => {
    const credential = 'live-provider-key-super-secret'
    const provider = immediateProvider('outscraper', completed('tenant-a', { data: [outscraperRow()] }))
    provider.execute.mockRejectedValueOnce({
      name: 'LiveDiscoveryProviderError',
      code: 'PROVIDER_REQUEST_TIMEOUT',
      retryable: true,
      message: `upstream timeout using ${credential}`,
      provider: { apiKey: credential },
    })
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [provider] })

    const result = await orchestrator.run({ ...request(), providerRequests: [request().providerRequests[1]!] })
    expect(result).toMatchObject({ state: 'PARTIAL', providerOutcomes: [expect.objectContaining({ code: 'PROVIDER_EXECUTION_FAILED', providerErrorCode: 'PROVIDER_REQUEST_TIMEOUT', retryable: true })] })
    expect(JSON.stringify(result)).not.toContain(credential)
  })

  it('rejects unknown structural provider codes as fixed non-retryable execution failures', async () => {
    const provider = immediateProvider('outscraper', completed('tenant-a', { data: [outscraperRow()] }))
    provider.execute.mockRejectedValueOnce({
      name: 'LiveDiscoveryProviderError', code: 'PROVIDER_VENDOR_SECRET_FAILURE', retryable: true,
    })
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [provider] })

    await expect(orchestrator.run({ ...request(), providerRequests: [request().providerRequests[1]!] })).resolves.toMatchObject({ state: 'PARTIAL', providerOutcomes: [expect.objectContaining({ code: 'PROVIDER_EXECUTION_FAILED', retryable: false })] })
  })

  it('contains hostile structural error inspection as a fixed non-retryable execution failure', async () => {
    const credential = 'hostile-provider-secret'
    const provider = immediateProvider('outscraper', completed('tenant-a', { data: [outscraperRow()] }))
    provider.execute.mockRejectedValueOnce(new Proxy({}, {
      get() {
        throw new Error(`provider getter exposed ${credential}`)
      },
    }))
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [provider] })

    const result = await orchestrator.run({ ...request(), providerRequests: [request().providerRequests[1]!] })
    expect(result).toMatchObject({ state: 'PARTIAL', providerOutcomes: [expect.objectContaining({ code: 'PROVIDER_EXECUTION_FAILED', retryable: false })] })
    expect(JSON.stringify(result)).not.toContain(credential)
  })

  it('reads structural provider error fields once before accepting their fixed values', async () => {
    let codeReads = 0
    const provider = immediateProvider('outscraper', completed('tenant-a', { data: [outscraperRow()] }))
    provider.execute.mockRejectedValueOnce({
      name: 'LiveDiscoveryProviderError',
      get code() {
        codeReads += 1
        return codeReads < 3 ? 'PROVIDER_REQUEST_TIMEOUT' : 'PROVIDER_VENDOR_SECRET_FAILURE'
      },
      retryable: true,
    })
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [provider] })

    await expect(orchestrator.run({ ...request(), providerRequests: [request().providerRequests[1]!] })).resolves.toMatchObject({ state: 'PARTIAL', providerOutcomes: [expect.objectContaining({ providerErrorCode: 'PROVIDER_REQUEST_TIMEOUT', retryable: true })] })
    expect(codeReads).toBe(1)
  })

  it('rejects provider evidence outside the caller-bound run window', async () => {
    const provider = immediateProvider('importyeti', {
      ...completed('tenant-a', { data: [importYetiRow()] }),
      retrievedAt: '2026-08-10T08:03:00.000Z',
    })
    const persistence = persistencePort()
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [provider], persistence })

    await expect(orchestrator.run({
      ...request(), providerRequests: [request().providerRequests[0]!],
    })).resolves.toMatchObject({ state: 'PARTIAL', providerOutcomes: [expect.objectContaining({ code: 'PROVIDER_EVIDENCE_OUTSIDE_RUN_WINDOW', providerId: 'importyeti' })] })
    expect(persistence.persist).not.toHaveBeenCalled()
  })

  it('honors caller cancellation before provider work', async () => {
    const provider = immediateProvider('importyeti', completed('tenant-a', { data: [importYetiRow()] }))
    const controller = new AbortController()
    controller.abort('cancelled by caller')
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [provider] })

    await expect(orchestrator.run({
      ...request(),
      providerRequests: [request().providerRequests[0]!],
      signal: controller.signal,
    })).rejects.toBeInstanceOf(BuyerDiscoveryShadowError)
    expect(provider.execute).not.toHaveBeenCalled()
  })

  it('does not persist when cancellation happens during provider execution', async () => {
    const controller = new AbortController()
    const provider: MockProviderPort = {
      providerId: 'importyeti',
      execute: vi.fn(async () => {
        controller.abort('cancelled during provider work')
        return completed('tenant-a', { data: [importYetiRow()] })
      }),
    }
    const persistence = persistencePort()
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [provider], persistence })

    await expect(orchestrator.run({
      ...request(), providerRequests: [request().providerRequests[0]!], signal: controller.signal,
    })).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(persistence.persist).not.toHaveBeenCalled()
  })

  it('classifies an abort-aware provider rejection as cancellation, not provider failure', async () => {
    const controller = new AbortController()
    const provider: MockProviderPort = {
      providerId: 'importyeti',
      execute: vi.fn(async () => {
        controller.abort('cancelled by caller')
        throw new DOMException('The operation was aborted', 'AbortError')
      }),
    }
    const persistence = persistencePort()
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [provider], persistence })

    await expect(orchestrator.run({
      ...request(), providerRequests: [request().providerRequests[0]!], signal: controller.signal,
    })).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(persistence.persist).not.toHaveBeenCalled()
  })

  it('sanitizes a credential-bearing cancellation reason without persisting partial work', async () => {
    const credential = 'live-provider-key-super-secret'
    const controller = new AbortController()
    const provider: MockProviderPort = {
      providerId: 'importyeti',
      execute: vi.fn(async () => {
        controller.abort(`cancelled request using ${credential}`)
        throw new DOMException('The operation was aborted', 'AbortError')
      }),
    }
    const persistence = persistencePort()
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: [provider], persistence })

    let caught: unknown
    try {
      await orchestrator.run({
        ...request(), providerRequests: [request().providerRequests[0]!], signal: controller.signal,
      })
    } catch (error) {
      caught = error
    }

    expect(caught).toMatchObject({ code: 'CANCELLED' })
    expect(caught).toBeInstanceOf(BuyerDiscoveryShadowError)
    const cancellation = caught as BuyerDiscoveryShadowError
    expect(String(cancellation)).not.toContain(credential)
    expect(JSON.stringify(cancellation)).not.toContain(credential)
    expect(cancellation.cause).toBeUndefined()
    expect(persistence.persist).not.toHaveBeenCalled()
  })

  it('attributes malformed candidate payload normalization and performs no persistence', async () => {
    const malformed = { id: 'iy-company-1', company_name: 'Malformed Company', unsupported: undefined }
    const persistence = persistencePort()
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [immediateProvider('importyeti', completed('tenant-a', { data: [malformed] }))],
      persistence,
    })

    await expect(orchestrator.run({
      ...request(), providerRequests: [request().providerRequests[0]!],
    })).rejects.toMatchObject({
      code: 'PROVIDER_NORMALIZATION_FAILED', providerId: 'importyeti', providerRequestId: 'iy-request-1',
    })
    expect(persistence.persist).not.toHaveBeenCalled()
  })

  it('attributes a non-JSON empty provider response and performs no persistence', async () => {
    const persistence = persistencePort()
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [immediateProvider('outscraper', completed('tenant-a', undefined))],
      persistence,
    })

    await expect(orchestrator.run({
      ...request(), providerRequests: [request().providerRequests[1]!],
    })).rejects.toMatchObject({
      code: 'PROVIDER_NORMALIZATION_FAILED', providerId: 'outscraper', providerRequestId: 'os-request-1',
    })
    expect(persistence.persist).not.toHaveBeenCalled()
  })

  it('attributes malformed trade normalization and performs no persistence', async () => {
    const malformedTrade = {
      shipment_id: 'shipment-bad-money', importer_id: 'iy-company-1', importer_name: 'Buyer',
      supplier_id: 'supplier-1', supplier_name: 'Supplier', shipment_date: '2026-07-10',
      product_description: 'HVAC copper fittings', declared_value: 10, currency: 'US',
    }
    const persistence = persistencePort()
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [immediateProvider('importyeti', completed('tenant-a', { shipments: [malformedTrade] }))],
      persistence,
      tradeNormalizer: fixtureTradeNormalizer(),
    })

    await expect(orchestrator.run({
      ...request(),
      providerRequests: [request().providerRequests[0]!],
      tradeTimeline: { additionWindowDays: 90, inactivityThresholdDays: 365 },
    })).rejects.toMatchObject({
      code: 'PROVIDER_NORMALIZATION_FAILED', providerId: 'importyeti', providerRequestId: 'iy-request-1',
    })
    expect(persistence.persist).not.toHaveBeenCalled()
  })

  it('preserves an empty provider response as raw run evidence without inventing a candidate', async () => {
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [immediateProvider('outscraper', completed('tenant-a', { data: [] }))],
    })

    const result = await orchestrator.run({
      ...request(), providerRequests: [request().providerRequests[1]!],
    })

    expect(result.state).toBe('COMPLETED')
    if (result.state !== 'COMPLETED') throw new Error('expected completed result')
    expect(result.rawEvidence).toEqual([
      expect.objectContaining({ providerId: 'outscraper', providerRecordId: 'response:os-request-1', payload: { data: [] } }),
    ])
    expect(result.candidates).toEqual([])
    expect(result.providerWarnings).toEqual([
      expect.objectContaining({ code: 'EMPTY_PROVIDER_RESULT', providerRequestId: 'os-request-1' }),
    ])
  })

  it('exposes shipment-level relationship timelines without inventing product relevance', async () => {
    const shipment = {
      shipment_id: 'shipment-1',
      importer_id: 'iy-company-1',
      importer_name: 'Great Lakes HVAC Supply',
      supplier_id: 'supplier-1',
      supplier_name: 'Precision Components Ltd',
      shipment_date: '2026-07-10',
      product_description: 'HVAC copper fittings',
      origin_country: 'China',
      destination_country: 'United States',
    }
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [immediateProvider('importyeti', completed('tenant-a', { shipments: [shipment] }))],
      tradeNormalizer: fixtureTradeNormalizer(),
    })

    const result = await orchestrator.run({
      ...request(),
      providerRequests: [request().providerRequests[0]!],
      tradeTimeline: { additionWindowDays: 90, inactivityThresholdDays: 365 },
    })

    expect(result.state).toBe('COMPLETED')
    if (result.state !== 'COMPLETED') throw new Error('expected completed result')
    expect(result.candidates).toEqual([
      expect.objectContaining({
        providerIdentities: [expect.objectContaining({ providerId: 'importyeti', providerCompanyId: 'iy-company-1' })],
      }),
    ])
    expect(result.trade).toMatchObject({
      status: 'NORMALIZED_NON_DURABLE',
      shipments: [{ shipment: { providerShipmentId: 'shipment-1' } }],
      buyerTimelines: [{ buyerKey: 'provider:importyeti:iy-company-1', observation: { shipmentCount: 1 } }],
      evidenceGaps: [{
        code: 'PRODUCT_RELEVANCE_UNVERIFIED',
        buyerKey: 'provider:importyeti:iy-company-1',
      }],
    })
    expect(result.trade.status === 'NORMALIZED_NON_DURABLE' && result.trade.purchaseTimingSignals).toEqual([])
  })

  it('keeps aggregate ImportYeti data as an explicit trade gap instead of fictional timing', async () => {
    const aggregate = {
      id: 'iy-company-1', company_name: 'Great Lakes HVAC Supply', total_shipments: 38, total_suppliers: 4,
    }
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [immediateProvider('importyeti', completed('tenant-a', { data: [aggregate] }))],
      tradeNormalizer: fixtureTradeNormalizer(),
    })

    const result = await orchestrator.run({
      ...request(),
      providerRequests: [request().providerRequests[0]!],
      tradeTimeline: { additionWindowDays: 90, inactivityThresholdDays: 365 },
    })

    expect(result.state).toBe('COMPLETED')
    if (result.state !== 'COMPLETED') throw new Error('expected completed result')
    expect(result.trade).toMatchObject({
      status: 'NORMALIZED_NON_DURABLE',
      shipments: [],
      buyerTimelines: [],
      purchaseTimingSignals: [],
      evidenceGaps: [{ code: 'NO_CANONICAL_SHIPMENTS' }],
    })
    expect(result.trade.status === 'NORMALIZED_NON_DURABLE' && result.trade.warnings).toEqual([
      expect.objectContaining({ code: 'INSUFFICIENT_SHIPMENT_FIELDS', providerRecordId: 'iy-company-1' }),
    ])
  })

  it('reports an explicit evidence gap when trade normalization is not wired', async () => {
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [immediateProvider('importyeti', completed('tenant-a', { data: [importYetiRow()] }))],
    })

    const result = await orchestrator.run({
      ...request(),
      providerRequests: [request().providerRequests[0]!],
      tradeTimeline: { additionWindowDays: 90, inactivityThresholdDays: 365 },
    })

    expect(result.state === 'COMPLETED' && result.trade).toMatchObject({
      status: 'NORMALIZED_NON_DURABLE',
      evidenceGaps: [{ code: 'NO_TRADE_NORMALIZER' }],
    })
  })
})

function request(): BuyerDiscoveryShadowRequest {
  return {
    tenantId: 'tenant-a',
    startedAt: STARTED_AT,
    completedAt: COMPLETED_AT,
    productProfile: { version: 'product-profile/v1', fingerprint: 'a'.repeat(64) },
    searchStrategy: { version: 'buyer-search/v1', fingerprint: 'b'.repeat(64) },
    providerRequests: [
      {
        providerId: 'importyeti', providerRequestId: 'iy-request-1', requestFingerprint: 'c'.repeat(64),
        requestedAt: STARTED_AT, sourceConfidence: 0.82, request: { query: 'hvac importer' },
      },
      {
        providerId: 'outscraper', providerRequestId: 'os-request-1', requestFingerprint: 'd'.repeat(64),
        requestedAt: STARTED_AT, sourceConfidence: 0.78, request: { query: 'hvac distributor chicago' },
      },
    ],
  }
}

function completed(tenantId: string, payload: unknown) {
  return { state: 'COMPLETED' as const, tenantId, payload, retrievedAt: '2026-08-10T08:01:00.000Z' }
}

type MockProviderPort = BuyerDiscoveryProviderPort & { execute: ReturnType<typeof vi.fn> }

function immediateProvider(
  providerId: 'importyeti' | 'outscraper' | 'apollo_organizations',
  result: ReturnType<typeof completed> | { state: 'PENDING'; tenantId: string },
  executionMode?: BuyerDiscoveryProviderPort['executionMode'],
  executedProviderIds?: string[],
): MockProviderPort {
  return {
    providerId,
    ...(executionMode ? { executionMode } : {}),
    execute: vi.fn(async () => {
      executedProviderIds?.push(providerId)
      return result
    }),
  }
}

function deferredProvider(
  providerId: 'importyeti' | 'outscraper',
  executionMode?: BuyerDiscoveryProviderPort['executionMode'],
) {
  let resolve!: (result: ReturnType<typeof completed>) => void
  const promise = new Promise<ReturnType<typeof completed>>((accept) => { resolve = accept })
  const execute = vi.fn(() => promise)
  return {
    port: { providerId, ...(executionMode ? { executionMode } : {}), execute } satisfies BuyerDiscoveryProviderPort,
    execute,
    resolve,
  }
}

function persistencePort(): DiscoveryShadowPersistencePort & { persist: ReturnType<typeof vi.fn> } {
  return {
    persist: vi.fn().mockResolvedValue({ replayed: false, runId: 'run', candidateIds: [] }),
  }
}

function fixtureTradeNormalizer(): BuyerDiscoveryTradeNormalizationPort {
  return {
    providerId: 'importyeti',
    normalize(input) {
      const payload = input.payload as { shipments?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> }
      const rows = payload.shipments ?? payload.data ?? []
      const rawEvidence = rows.map((row, index) => createRawTradeEvidence({
        tenantId: input.tenantId,
        providerId: 'importyeti',
        providerRecordId: String(row.shipment_id ?? row.id ?? `row-${index}`),
        payload: row,
        retrievedAt: input.retrievedAt,
      }))
      const shipments = rows.flatMap((row, index) => {
        if (row.currency === 'US') throw new TypeError('invalid currency')
        if (!row.shipment_id || !row.shipment_date || !row.product_description
          || !row.importer_id || !row.importer_name || !row.supplier_id || !row.supplier_name) return []
        const raw = rawEvidence[index]!
        return [createCanonicalTradeShipmentEvidence({
          rawEvidence: raw,
          draft: {
            tenantId: input.tenantId,
            buyer: {
              name: String(row.importer_name),
              providerEntityIds: [{ providerId: 'importyeti', entityId: String(row.importer_id) }],
              ...(row.destination_country ? { country: String(row.destination_country) } : {}),
            },
            supplier: {
              name: String(row.supplier_name),
              providerEntityIds: [{ providerId: 'importyeti', entityId: String(row.supplier_id) }],
              ...(row.origin_country ? { country: String(row.origin_country) } : {}),
            },
            shipment: {
              providerShipmentId: String(row.shipment_id),
              shipmentDate: String(row.shipment_date),
            },
            product: { rawDescription: String(row.product_description) },
            route: {
              ...(row.origin_country ? { originCountry: String(row.origin_country) } : {}),
              ...(row.destination_country ? { destinationCountry: String(row.destination_country) } : {}),
            },
            confidence: input.sourceConfidence,
            provenance: { normalizationVersion: 'fixture/v1', evidenceRefs: [raw.id] },
          },
        })]
      })
      return {
        rawEvidence,
        shipments,
        warnings: shipments.length === 0 && rows.length > 0
          ? [{
            code: 'INSUFFICIENT_SHIPMENT_FIELDS',
            providerRecordId: rawEvidence[0]!.providerRecordId,
            missingFields: ['shipment'],
          }]
          : [],
      }
    },
  }
}

function importYetiRow() {
  return { id: 'iy-company-1', company_name: 'Great Lakes HVAC Supply', country: 'United States' }
}

function outscraperRow() {
  return { place_id: 'ChIJ-place-1', name: 'Acme HVAC Supply', country: 'United States', business_status: 'OPERATIONAL' }
}
