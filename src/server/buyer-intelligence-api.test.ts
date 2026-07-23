import { describe, expect, it, vi } from "vitest"
import { BUYER_INTELLIGENCE_API_ENDPOINTS } from "../lib/buyer-intelligence/provider-api-bridge"
import {
  createBuyerIntelligenceServerContext,
  createInMemoryBuyerIntelligenceStore,
  handleBuyerIntelligenceApiRequest,
} from "./buyer-intelligence-api"

function apiRequest(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

async function readJson(response: Response) {
  return response.json() as Promise<Record<string, unknown>>
}

describe("buyer intelligence server API", () => {
  it("returns provider status without exposing API keys", async () => {
    const context = createBuyerIntelligenceServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "iy_live_secret",
        IMPORTYETI_BASE_URL: "https://data.importyeti.com",
        CONTACT_DATA_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_live_secret",
      },
    })

    const response = await handleBuyerIntelligenceApiRequest(
      apiRequest(BUYER_INTELLIGENCE_API_ENDPOINTS.providerStatus),
      context,
    )
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body.runtime).toBe("server")
    expect(JSON.stringify(body)).not.toContain("iy_live_secret")
    expect(JSON.stringify(body)).not.toContain("apollo_live_secret")
    expect(body.bridge).toMatchObject({ canUseDemo: true, canUseLive: true })
  })

  it("tests ImportYeti diagnostics with the documented IYApiKey header", async () => {
    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.headers).toMatchObject({
        "Accept": "application/json",
        "IYApiKey": "iy_live_secret",
      })
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json", "x-request-id": "iy-diagnostic-1" },
      })
    })
    const context = createBuyerIntelligenceServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "iy_live_secret",
        IMPORTYETI_DIAGNOSTIC_URL: "https://data.importyeti.test/v1.0/company/search?page_size=1&name=walmart",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleBuyerIntelligenceApiRequest(
      apiRequest(BUYER_INTELLIGENCE_API_ENDPOINTS.importYetiTest, { method: "POST" }),
      context,
    )
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledOnce()
    expect(JSON.stringify(body)).not.toContain("iy_live_secret")
    expect(body).toMatchObject({
      ok: true,
      providerId: "importyeti",
      requestId: "iy-diagnostic-1",
      safeConfig: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "[configured]",
        IMPORTYETI_BASE_URL: "[missing]",
        IMPORTYETI_DIAGNOSTIC_URL: "https://data.importyeti.test/v1.0/company/search?page_size=1&name=walmart",
      },
    })
    expect(JSON.stringify(body)).not.toContain("PATH")
  })

  it("tests Apollo diagnostics with the documented API-key header", async () => {
    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init).toMatchObject({
        method: "POST",
        headers: {
          "Accept": "application/json",
          "x-api-key": "apollo_live_secret",
        },
      })
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json", "x-request-id": "apollo-diagnostic-1" },
      })
    })
    const context = createBuyerIntelligenceServerContext({
      env: {
        CONTACT_DATA_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_live_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleBuyerIntelligenceApiRequest(
      apiRequest(BUYER_INTELLIGENCE_API_ENDPOINTS.apolloTest, { method: "POST" }),
      context,
    )
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledOnce()
    expect(String(fetchSpy.mock.calls[0][0])).toBe("https://api.apollo.io/api/v1/usage_stats/api_usage_stats")
    expect(JSON.stringify(body)).not.toContain("apollo_live_secret")
    expect(body).toMatchObject({
      ok: true,
      providerId: "apollo",
      requestId: "apollo-diagnostic-1",
      safeConfig: {
        CONTACT_DATA_PROVIDER: "apollo",
        APOLLO_API_KEY: "[configured]",
        APOLLO_DIAGNOSTIC_URL: "[missing]",
      },
    })
  })

  it("creates an idempotent mock buyer search, returns results, and records one usage entry", async () => {
    const store = createInMemoryBuyerIntelligenceStore()
    const context = createBuyerIntelligenceServerContext({
      env: { TRADE_DATA_PROVIDER: "mock", CONTACT_DATA_PROVIDER: "manual" },
      store,
      now: () => "2026-07-22T08:00:00.000Z",
    })
    const body = JSON.stringify({
      query: "HVAC distributors in Little Rock Arkansas",
      maxResults: 20,
      mode: "provider_or_demo",
    })

    const first = await handleBuyerIntelligenceApiRequest(apiRequest(BUYER_INTELLIGENCE_API_ENDPOINTS.searches, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "search-hvac-little-rock" },
      body,
    }), context)
    const firstBody = await readJson(first)

    expect(first.status).toBe(201)
    expect(firstBody.search).toMatchObject({
      query: "HVAC distributors in Little Rock Arkansas",
      sourceMode: "mock",
      cacheState: "miss",
    })
    expect(firstBody.search).toHaveProperty("searchJobId")
    expect(firstBody.search).toHaveProperty("resultCount")
    expect(Number((firstBody.search as { resultCount: number }).resultCount)).toBeGreaterThan(0)

    const searchId = (firstBody.search as { searchJobId: string }).searchJobId
    const results = await handleBuyerIntelligenceApiRequest(apiRequest(
      BUYER_INTELLIGENCE_API_ENDPOINTS.searchResults(searchId),
    ), context)
    const resultsBody = await readJson(results)

    expect(results.status).toBe(200)
    expect(resultsBody.results).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: expect.stringContaining("HVAC"),
        sourceMode: "mock",
      }),
    ]))

    const duplicate = await handleBuyerIntelligenceApiRequest(apiRequest(BUYER_INTELLIGENCE_API_ENDPOINTS.searches, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "search-hvac-little-rock" },
      body,
    }), context)
    const duplicateBody = await readJson(duplicate)

    expect(duplicate.status).toBe(200)
    expect(duplicateBody.search).toMatchObject({
      searchJobId: searchId,
      cacheState: "idempotency_hit",
    })

    const usage = await handleBuyerIntelligenceApiRequest(
      apiRequest(BUYER_INTELLIGENCE_API_ENDPOINTS.usage),
      context,
    )
    const usageBody = await readJson(usage)

    expect(usage.status).toBe(200)
    expect(usageBody.records).toHaveLength(1)
    expect(usageBody.summary).toMatchObject({ totalCallCount: 1, newCallCount: 1, cachedCallCount: 0 })
  })

  it("keeps ImportYeti diagnostics safe when configuration is missing", async () => {
    const context = createBuyerIntelligenceServerContext({
      env: { TRADE_DATA_PROVIDER: "mock" },
    })

    const response = await handleBuyerIntelligenceApiRequest(apiRequest(
      BUYER_INTELLIGENCE_API_ENDPOINTS.importYetiTest,
      { method: "POST", headers: { "Idempotency-Key": "diag-missing" } },
    ), context)
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body.ok).toBe(false)
    expect(body.error).toMatchObject({
      providerId: "importyeti",
      category: "missing_config",
      retryable: false,
    })
  })

  it("runs live provider diagnostics server-side without returning the key", async () => {
    const diagnosticFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json", "x-request-id": "iy-request-1" },
    }))
    const context = createBuyerIntelligenceServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "iy_live_secret",
        IMPORTYETI_BASE_URL: "https://data.importyeti.com",
        IMPORTYETI_DIAGNOSTIC_URL: "https://data.importyeti.com/v1.0/company/search?page_size=1&name=walmart",
      },
      fetch: diagnosticFetch,
    })

    const response = await handleBuyerIntelligenceApiRequest(apiRequest(
      BUYER_INTELLIGENCE_API_ENDPOINTS.importYetiTest,
      { method: "POST", headers: { "Idempotency-Key": "diag-live" } },
    ), context)
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      ok: true,
      providerId: "importyeti",
      mode: "live-ready",
      requestId: "iy-request-1",
    })
    expect(diagnosticFetch).toHaveBeenCalledOnce()
    expect(JSON.stringify(body)).not.toContain("iy_live_secret")
  })

  it("executes buyer searches through the live ImportYeti provider when configured", async () => {
    const store = createInMemoryBuyerIntelligenceStore()
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      requestId: "iy-live-search-body",
      requestCost: 0.2,
      results: [{
        id: "iy-live-company-1",
        importerName: "Arkansas HVAC Supply Co",
        domain: "arkansashvac.example",
        city: "Little Rock",
        state: "Arkansas",
        country: "United States",
        buyerType: "distributor",
        latestShipmentDate: "2026-06-30",
        shipmentCount12Months: 9,
        previousShipmentCount12Months: 5,
        chinaShipmentCount12Months: 7,
        supplierCount: 2,
        topSupplierShare: 0.61,
        productDescriptions: ["air conditioner replacement parts"],
        hsCodes: ["841590"],
      }],
    }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "x-request-id": "iy-live-search-header",
      },
    }))
    const context = createBuyerIntelligenceServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "iy_live_secret",
        IMPORTYETI_SEARCH_URL: "https://data.importyeti.test/v1.0/powerquery/us-import/companies",
      },
      fetch: fetchSpy,
      store,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleBuyerIntelligenceApiRequest(apiRequest(BUYER_INTELLIGENCE_API_ENDPOINTS.searches, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "live-search-hvac" },
      body: JSON.stringify({ query: "HVAC distributors in Little Rock Arkansas", maxResults: 5 }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.search).toMatchObject({
      sourceMode: "live",
      cacheState: "miss",
      resultCount: 1,
    })
    expect(body.results).toEqual([
      expect.objectContaining({
        name: "Arkansas HVAC Supply Co",
        sourceMode: "live",
        source: expect.objectContaining({ provider: "importyeti" }),
      }),
    ])
    expect(JSON.stringify(body)).not.toContain("iy_live_secret")

    const usage = await handleBuyerIntelligenceApiRequest(
      apiRequest(BUYER_INTELLIGENCE_API_ENDPOINTS.usage),
      context,
    )
    const usageBody = await readJson(usage)

    expect(fetchSpy).toHaveBeenCalledOnce()
    expect(usageBody.records).toEqual([
      expect.objectContaining({
        providerId: "importyeti",
        requestId: "iy-live-search-header",
        credits: 0.2,
      }),
    ])
  })

  it("estimates buyer search usage without calling the live provider", async () => {
    const fetchSpy = vi.fn()
    const context = createBuyerIntelligenceServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "iy_live_secret",
        IMPORTYETI_SEARCH_CREDIT_COST: "0.4",
        BUYER_INTELLIGENCE_DAILY_CREDIT_LIMIT: "3",
        BUYER_INTELLIGENCE_MONTHLY_CREDIT_LIMIT: "20",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleBuyerIntelligenceApiRequest(apiRequest(
      BUYER_INTELLIGENCE_API_ENDPOINTS.searchEstimate,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "estimate-hvac" },
        body: JSON.stringify({ query: "HVAC distributors in Texas", maxResults: 20 }),
      },
    ), context)
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      ok: true,
      estimate: {
        providerId: "importyeti",
        credits: 0.8,
        estimated: true,
      },
      policy: {
        canExecute: true,
        estimatedCredits: 0.8,
        dailyCreditsRemainingAfterEstimate: 2.2,
      },
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(JSON.stringify(body)).not.toContain("iy_live_secret")
  })

  it("blocks buyer search execution before provider fetch when the kill switch is enabled", async () => {
    const fetchSpy = vi.fn()
    const context = createBuyerIntelligenceServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "iy_live_secret",
        IMPORTYETI_SEARCH_URL: "https://data.importyeti.test/v1.0/powerquery/us-import/companies",
        BUYER_INTELLIGENCE_PROVIDER_KILL_SWITCH: "true",
      },
      fetch: fetchSpy,
    })

    const response = await handleBuyerIntelligenceApiRequest(apiRequest(BUYER_INTELLIGENCE_API_ENDPOINTS.searches, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "blocked-kill-switch" },
      body: JSON.stringify({ query: "HVAC distributors in Texas", maxResults: 20 }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(503)
    expect(body.error).toMatchObject({
      providerId: "buyer-intelligence-usage-policy",
      category: "provider_unavailable",
      retryable: true,
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(JSON.stringify(body)).not.toContain("iy_live_secret")
  })

  it("blocks buyer search execution before provider fetch when daily credit limit would be exceeded", async () => {
    const store = createInMemoryBuyerIntelligenceStore()
    await store.appendUsageRecord({
      providerId: "importyeti",
      operation: "trade_search",
      credits: 0.95,
      totalCallCount: 1,
      cachedCallCount: 0,
      newCallCount: 1,
      notes: [],
      estimated: false,
      recordedAt: "2026-07-22T07:30:00.000Z",
    })
    const fetchSpy = vi.fn()
    const context = createBuyerIntelligenceServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "iy_live_secret",
        IMPORTYETI_SEARCH_URL: "https://data.importyeti.test/v1.0/powerquery/us-import/companies",
        IMPORTYETI_SEARCH_CREDIT_COST: "0.2",
        BUYER_INTELLIGENCE_DAILY_CREDIT_LIMIT: "1",
      },
      fetch: fetchSpy,
      store,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleBuyerIntelligenceApiRequest(apiRequest(BUYER_INTELLIGENCE_API_ENDPOINTS.searches, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "blocked-daily-limit" },
      body: JSON.stringify({ query: "HVAC distributors in Texas", maxResults: 20 }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(402)
    expect(body.error).toMatchObject({
      providerId: "buyer-intelligence-usage-policy",
      category: "credit_exhausted",
      retryable: false,
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("loads a buyer trade profile from cached buyer intelligence without external provider calls", async () => {
    const store = createInMemoryBuyerIntelligenceStore()
    const fetchSpy = vi.fn()
    const context = createBuyerIntelligenceServerContext({
      env: { TRADE_DATA_PROVIDER: "mock" },
      fetch: fetchSpy,
      store,
      now: () => "2026-07-22T08:00:00.000Z",
    })
    const buyer = await createFirstBuyer(context, "industrial bearing importers in Ohio")

    const response = await handleBuyerIntelligenceApiRequest(apiRequest(
      BUYER_INTELLIGENCE_API_ENDPOINTS.tradeProfile(buyer.id),
      { method: "POST", headers: { "Idempotency-Key": "trade-profile-1" } },
    ), context)
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      ok: true,
      cacheState: "miss",
      tradeProfile: {
        buyerId: buyer.id,
        buyerName: buyer.name,
        sourceMode: "mock",
        tradeActivity: {
          shipmentCount12Months: expect.any(Number),
          shipmentTrend: expect.any(String),
        },
        products: {
          topProducts: expect.any(Array),
          topHsCodes: expect.any(Array),
        },
        evidence: expect.arrayContaining([expect.objectContaining({ source: "trade_record" })]),
      },
      usageRecord: expect.objectContaining({
        operation: "company_profile",
        credits: 0,
        cachedCallCount: 1,
      }),
    })
    expect(fetchSpy).not.toHaveBeenCalled()

    const cached = await handleBuyerIntelligenceApiRequest(apiRequest(
      BUYER_INTELLIGENCE_API_ENDPOINTS.tradeProfile(buyer.id),
      { method: "POST", headers: { "Idempotency-Key": "trade-profile-2" } },
    ), context)
    const cachedBody = await readJson(cached)
    expect(cachedBody.cacheState).toBe("idempotency_hit")
  })

  it("generates manual Apollo Google and LinkedIn enrichment packages for a buyer", async () => {
    const context = createBuyerIntelligenceServerContext({
      env: { TRADE_DATA_PROVIDER: "mock" },
      now: () => "2026-07-22T08:00:00.000Z",
    })
    const buyer = await createFirstBuyer(context, "small household appliance importers in California")

    const response = await handleBuyerIntelligenceApiRequest(apiRequest(
      BUYER_INTELLIGENCE_API_ENDPOINTS.enrichmentPack(buyer.id),
      { method: "POST", headers: { "Idempotency-Key": "enrichment-pack-1" } },
    ), context)
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      ok: true,
      enrichmentPack: {
        buyerId: buyer.id,
        buyerName: buyer.name,
        mode: "manual",
        apollo: expect.objectContaining({ provider: "apollo" }),
        google: expect.objectContaining({ provider: "google" }),
        linkedin: expect.objectContaining({ mode: "manual" }),
        evidenceIds: expect.any(Array),
      },
      usageRecords: expect.arrayContaining([
        expect.objectContaining({ operation: "apollo_enrichment", credits: 0 }),
        expect.objectContaining({ operation: "google_query", credits: 0 }),
        expect.objectContaining({ operation: "linkedin_query", credits: 0 }),
      ]),
    })
  })

  it("generates evidence-based outreach without unsupported replacement claims", async () => {
    const context = createBuyerIntelligenceServerContext({
      env: { TRADE_DATA_PROVIDER: "mock" },
      now: () => "2026-07-22T08:00:00.000Z",
    })
    const buyer = await createFirstBuyer(context, "HVAC distributors in Little Rock Arkansas")

    const response = await handleBuyerIntelligenceApiRequest(apiRequest(
      BUYER_INTELLIGENCE_API_ENDPOINTS.outreach(buyer.id),
      { method: "POST", headers: { "Idempotency-Key": "outreach-1" } },
    ), context)
    const body = await readJson(response)

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      ok: true,
      outreach: {
        buyerId: buyer.id,
        buyerName: buyer.name,
        recommendedAngle: expect.any(String),
        firstEmail: {
          subject: expect.any(String),
          body: expect.stringContaining("recent import activity"),
        },
        linkedinInvite: expect.any(String),
        followUps: expect.arrayContaining([expect.objectContaining({ waitDays: expect.any(Number) })]),
        confirmedFacts: expect.arrayContaining([expect.objectContaining({ source: "trade_record" })]),
        compliance: {
          unsupportedClaimsExcluded: true,
        },
      },
      usageRecord: expect.objectContaining({
        providerId: "buyer-intelligence-demo",
        operation: "contact_enrichment",
        credits: 0,
      }),
    })
    expect(JSON.stringify(body).toLowerCase()).not.toContain("replace your supplier")
  })
})

async function createFirstBuyer(
  context: ReturnType<typeof createBuyerIntelligenceServerContext>,
  query: string,
) {
  const response = await handleBuyerIntelligenceApiRequest(apiRequest(BUYER_INTELLIGENCE_API_ENDPOINTS.searches, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": `seed-${query}`,
    },
    body: JSON.stringify({ query, maxResults: 5 }),
  }), context)
  const body = await readJson(response)
  const results = body.results as Array<{ id: string; name: string }>
  const buyer = results[0]
  if (!buyer) throw new Error("Expected seeded buyer search to return at least one result.")
  return buyer
}
