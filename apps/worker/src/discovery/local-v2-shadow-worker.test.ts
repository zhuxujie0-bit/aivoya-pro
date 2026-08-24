import { describe, expect, it } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBoundedLocalExecutionState, createLocalV2ShadowWorkerHost } from './local-v2-shadow-worker.js'
import { LocalV2ShadowStore } from './local-v2-shadow-store.js'

describe('local V2 shadow worker host', () => {
  it('runs deterministic replay fixtures through the real orchestrator and reports derived diagnostics', async () => {
    const host = createLocalV2ShadowWorkerHost({
      env: { SEARCH_ORCHESTRATION_V2_WORKER_TOKEN: 'local-token' },
    })

    const response = await host.bridge.handle({
      method: 'POST', path: '/v1/search-orchestration/shadow/run', authorization: 'Bearer local-token',
      body: JSON.stringify({ run: runInput() }),
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      companies: [expect.objectContaining({ id: expect.stringMatching(/^local-resolved-company:/), identityConfidence: 0.95 })],
      providerOutcomes: expect.arrayContaining([expect.objectContaining({ providerId: 'outscraper', state: 'COMPLETED' })]),
    })
    const diagnostics = await host.bridge.handle({
      method: 'GET', path: '/v1/search-orchestration/shadow/diagnostics/11111111-1111-4111-8111-111111111111?tenantId=22222222-2222-4222-8222-222222222222', authorization: 'Bearer local-token', body: '',
    })
    expect(await diagnostics.json()).toMatchObject({
      dataMode: 'replay',
      phase: 'completed',
      providerCounts: expect.arrayContaining([expect.objectContaining({ providerId: 'outscraper', raw: 2, unique: 1, rejected: 0, enriched: 1, failed: 0 })]),
      tierCounts: { watchlist: 1 },
      summary: { legacyResultCount: 0, v2ResultCount: 1 },
    })
  })

  it('fails closed for a malformed V2 intent instead of creating legacy provider requests', async () => {
    const host = createLocalV2ShadowWorkerHost({ env: { SEARCH_ORCHESTRATION_V2_WORKER_TOKEN: 'local-token' } })
    const response = await host.bridge.handle({
      method: 'POST', path: '/v1/search-orchestration/shadow/run', authorization: 'Bearer local-token',
      body: JSON.stringify({ run: { ...runInput(), intentV2: {} } }),
    })
    expect(response.status).toBe(502)
  })

  it('keeps missing live provider credentials as failed partial outcomes without replay fallback', async () => {
    const host = createLocalV2ShadowWorkerHost({
      env: { SEARCH_ORCHESTRATION_V2_WORKER_TOKEN: 'local-token', SEARCH_ORCHESTRATION_V2_DATA_MODE: 'live' },
    })
    const response = await host.bridge.handle({ method: 'POST', path: '/v1/search-orchestration/shadow/run', authorization: 'Bearer local-token', body: JSON.stringify({ run: runInput() }) })

    expect(await response.json()).toMatchObject({
      companies: [], providerOutcomes: expect.arrayContaining([expect.objectContaining({ state: 'FAILED', providerErrorCode: 'PROVIDER_CONFIGURATION_INVALID' })]),
    })
    const diagnostics = await host.bridge.handle({ method: 'GET', path: '/v1/search-orchestration/shadow/diagnostics/11111111-1111-4111-8111-111111111111?tenantId=22222222-2222-4222-8222-222222222222', authorization: 'Bearer local-token', body: '' })
    expect(await diagnostics.json()).toMatchObject({ phase: 'partial' })
  })

  it('returns a completed provider lead while another live provider is unavailable', async () => {
    const host = createLocalV2ShadowWorkerHost({
      env: {
        SEARCH_ORCHESTRATION_V2_WORKER_TOKEN: 'local-token',
        SEARCH_ORCHESTRATION_V2_DATA_MODE: 'live',
        OUTSCRAPER_API_KEY: 'outscraper-key',
        IMPORTYETI_API_KEY: 'importyeti-key',
        APOLLO_API_KEY: 'apollo-key',
      },
      fetch: async (input) => {
        const url = new URL(String(input))
        if (url.hostname === 'api.outscraper.cloud') {
          return jsonResponse({
            id: 'remote-outs-1', status: 'Success', data: [{
              place_id: 'ChIJ-partial-1', name: 'Partial HVAC Supply',
              site: 'https://partial-hvac.example', city: 'Chicago', state: 'Illinois', country: 'US',
            }],
          })
        }
        if (url.hostname === 'data.importyeti.com') {
          return jsonResponse({ message: 'Not enough credits', error: 'Forbidden', statusCode: 403 }, 403)
        }
        return jsonResponse({ organizations: [] })
      },
    })

    const response = await host.bridge.handle({
      method: 'POST', path: '/v1/search-orchestration/shadow/run', authorization: 'Bearer local-token',
      body: JSON.stringify({ run: runInput({ query: 'hvac distributors in chicago', offer: 'hvac equipment' }) }),
    })

    expect(await response.json()).toMatchObject({
      companies: [expect.objectContaining({ name: 'Partial HVAC Supply', domain: 'partial-hvac.example' })],
      providerOutcomes: expect.arrayContaining([
        expect.objectContaining({ providerId: 'outscraper', state: 'COMPLETED' }),
        expect.objectContaining({ providerId: 'importyeti', state: 'FAILED', providerErrorCode: 'PROVIDER_CREDIT_EXHAUSTED' }),
      ]),
    })
  })

  it('retains a verified map listing when the provider has no website', async () => {
    const host = createLocalV2ShadowWorkerHost({
      env: {
        SEARCH_ORCHESTRATION_V2_WORKER_TOKEN: 'local-token',
        SEARCH_ORCHESTRATION_V2_DATA_MODE: 'live',
        OUTSCRAPER_API_KEY: 'outscraper-key',
        IMPORTYETI_API_KEY: 'importyeti-key',
        APOLLO_API_KEY: 'apollo-key',
      },
      fetch: async (input) => {
        const url = new URL(String(input))
        if (url.hostname === 'api.outscraper.cloud') {
          return jsonResponse({
            id: 'remote-outs-no-domain', status: 'Success', data: [{
              place_id: 'ChIJ-no-domain-1', name: 'No Domain HVAC Supply',
              city: 'Chicago', state: 'Illinois', country: 'US', phone: '+1 312 555 0101',
            }],
          })
        }
        if (url.hostname === 'data.importyeti.com') return jsonResponse({ message: 'Not enough credits' }, 403)
        return jsonResponse({ organizations: [] })
      },
    })

    const response = await host.bridge.handle({
      method: 'POST', path: '/v1/search-orchestration/shadow/run', authorization: 'Bearer local-token',
      body: JSON.stringify({ run: runInput({ query: 'hvac distributors in chicago', offer: 'hvac equipment' }) }),
    })

    expect(await response.json()).toMatchObject({
      companies: [expect.objectContaining({
        id: expect.stringMatching(/^candidate-company:/), name: 'No Domain HVAC Supply', domain: '', identityConfidence: 0.55,
        country: 'US', state: 'Illinois', city: 'Chicago',
      })],
    })
  })

  it('keeps local Outscraper execution checkpoints bounded in process memory', async () => {
    const state = createBoundedLocalExecutionState(1)
    const input = { tenantId: 'tenant', discoveryRequestId: 'request', providerId: 'outscraper' as const, providerRequestId: 'provider', requestFingerprint: 'a'.repeat(64), now: new Date(), leaseDurationMs: 1_000 }
    await state.reserveSubmission(input)
    await state.reserveSubmission({ ...input, providerRequestId: 'provider-2' })

    expect(await state.load(input)).toBeNull()
    expect(await state.load({ ...input, providerRequestId: 'provider-2' })).not.toBeNull()
  })

  it('recovers tenant/job diagnostics through the durable local store after a host restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-v2-host-'))
    const store = await LocalV2ShadowStore.open({ directory })
    const first = createLocalV2ShadowWorkerHost({
      env: { SEARCH_ORCHESTRATION_V2_WORKER_TOKEN: 'local-token' }, store,
    })
    const runResponse = await first.bridge.handle({
      method: 'POST', path: '/v1/search-orchestration/shadow/run', authorization: 'Bearer local-token',
      body: JSON.stringify({ run: runInput() }),
    })
    expect(runResponse.status).toBe(200)

    const restarted = createLocalV2ShadowWorkerHost({
      env: { SEARCH_ORCHESTRATION_V2_WORKER_TOKEN: 'local-token' }, store: await LocalV2ShadowStore.open({ directory }),
    })
    const diagnostics = await restarted.bridge.handle({
      method: 'GET', path: '/v1/search-orchestration/shadow/diagnostics/11111111-1111-4111-8111-111111111111?tenantId=22222222-2222-4222-8222-222222222222', authorization: 'Bearer local-token', body: '',
    })

    expect(diagnostics.status).toBe(200)
    expect(await diagnostics.json()).toMatchObject({ dataMode: 'replay', phase: 'completed', summary: { v2ResultCount: 1 } })
  })

  it.each([
    ['tire distributors located in chicago', 'tires', 'Chicago', 'Illinois', 'Replay Tire Distribution'],
    ['hvac companies located in chicago', 'hvac equipment', 'Chicago', 'Illinois', 'Replay HVAC Supply'],
    ['cleaning suppliers located in arkansas', 'cleaning supplies', undefined, 'Arkansas', 'Replay Cleaning Supply'],
  ])('uses scenario-specific replay evidence for %s', async (query, offer, city, region, companyName) => {
    const host = createLocalV2ShadowWorkerHost({ env: { SEARCH_ORCHESTRATION_V2_WORKER_TOKEN: 'local-token' } })
    const run = runInput({ query, offer, city, region })

    const response = await host.bridge.handle({
      method: 'POST', path: '/v1/search-orchestration/shadow/run', authorization: 'Bearer local-token',
      body: JSON.stringify({ run }),
    })

    expect(response.status).toBe(200)
    const payload = await response.json() as { companies: Array<{ name?: string }> }
    expect(payload.companies).toEqual(expect.arrayContaining([expect.objectContaining({ name: companyName })]))
  })
})

function runInput(overrides: { query?: string; offer?: string; city?: string; region?: string } = {}) {
  const query = overrides.query ?? 'tire distributors located in chicago'
  const offer = overrides.offer ?? 'tires'
  const city = overrides.city === undefined && overrides.region === undefined ? 'Chicago' : overrides.city
  const region = overrides.region ?? 'Illinois'
  return {
    actor: { tenantId: '22222222-2222-4222-8222-222222222222' },
    jobId: '11111111-1111-4111-8111-111111111111',
    legacyInput: { query, limit: 20 },
    legacyResults: [],
    intent: { productTerms: ['tires'] },
    plan: {},
    intentV2: validIntent({ query, offer, city, region }),
  }
}

function validIntent(input: { query: string; offer: string; city?: string; region: string }) {
  return {
    version: 'v2', rawQuery: input.query,
    offerProfile: { kind: 'physical_product', canonicalOffer: input.offer, constraints: [] },
    buyerCohort: { targetArchetypes: ['distributor', 'importer', 'wholesaler', 'brand', 'oem', 'bulk_end_buyer'], excludedArchetypes: [], targetRoles: ['Purchasing'], minimumPurchaseCapacity: 'meaningful', tradeEvidenceRelevant: true },
    location: { ...(input.city ? { city: input.city } : {}), region: input.region, country: 'US' },
    variants: ['distributor', 'importer', 'wholesaler', 'brand', 'oem', 'bulk_end_buyer'].map((buyerArchetype, index) => ({ key: `variant-${index + 1}`, productTerm: input.offer, buyerArchetype, qualifier: 'commercial' })),
  }
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}
