import { describe, expect, it } from "vitest"
import {
  createBuyerIntelligenceServerContext,
  createInMemoryBuyerIntelligenceStore,
  handleBuyerIntelligenceApiRequest,
} from "../../server/buyer-intelligence-api"
import {
  createBuyerCampaignHandoff,
  estimateBuyerSearchUsage,
  generateBuyerEnrichmentPack,
  generateBuyerOutreach,
  loadBuyerTradeProfile,
  resolveBuyerIntelligenceClientMode,
  runBuyerIntelligenceSearch,
} from "./client"

describe("buyer intelligence client", () => {
  it("uses local demo execution when no backend API base URL is configured", async () => {
    const result = await runBuyerIntelligenceSearch({
      query: "industrial bearing distributors in Ohio",
    }, {
      apiBaseUrl: "",
      fetch: async () => {
        throw new Error("backend should not be called")
      },
    })

    expect(result.executionMode).toBe("local_demo")
    expect(result.run.sourceMode).toBe("mock")
    expect(result.run.interpretedProduct).toContain("bearings")
    expect(result.warning).toBeUndefined()
  })

  it("uses the backend API bridge when a base URL is configured", async () => {
    const repository = createInMemoryBuyerIntelligenceStore()
    const context = createBuyerIntelligenceServerContext({
      env: { TRADE_DATA_PROVIDER: "mock" },
      repository,
      now: () => "2026-07-22T09:00:00.000Z",
    })
    const fetchViaHandler = (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      return handleBuyerIntelligenceApiRequest(request, context)
    }

    const result = await runBuyerIntelligenceSearch({
      query: "HVAC distributors in Little Rock Arkansas",
      maxResults: 20,
      searchJobId: "client-hvac-search",
    }, {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: fetchViaHandler,
    })

    expect(result.executionMode).toBe("backend_api")
    expect(result.run.query).toBe("HVAC distributors in Little Rock Arkansas")
    expect(result.run.results.length).toBeGreaterThan(0)
    expect(result.run.enrichment[result.run.results[0].id ?? ""]).toBeDefined()
    const records = await repository.listUsageRecords()
    expect(records).toHaveLength(1)
    expect(records[0].requestId).toBe("client-hvac-search")
  })

  it("estimates backend buyer search usage without executing the search", async () => {
    const repository = createInMemoryBuyerIntelligenceStore()
    const context = createBuyerIntelligenceServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "iy_live_secret",
        IMPORTYETI_SEARCH_CREDIT_COST: "0.4",
        BUYER_INTELLIGENCE_DAILY_CREDIT_LIMIT: "3",
      },
      repository,
      fetch: async () => {
        throw new Error("estimate should not call provider fetch")
      },
      now: () => "2026-07-22T09:00:00.000Z",
    })
    const fetchViaHandler = (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      return handleBuyerIntelligenceApiRequest(request, context)
    }

    const result = await estimateBuyerSearchUsage({
      query: "HVAC distributors in Texas",
      maxResults: 20,
      searchJobId: "estimate-client-hvac",
    }, {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: fetchViaHandler,
    })

    expect(result.estimate.providerId).toBe("importyeti")
    expect(result.estimate.credits).toBe(0.8)
    expect(result.policy.canExecute).toBe(true)
    expect(result.policy.dailyCreditsRemainingAfterEstimate).toBe(2.2)
    expect(await repository.listUsageRecords()).toHaveLength(0)
    expect(JSON.stringify(result)).not.toContain("iy_live_secret")
  })

  it("falls back to demo data with an explicit warning when the backend search fails", async () => {
    const result = await runBuyerIntelligenceSearch({
      query: "small appliance importers in California",
    }, {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: async () => new Response(JSON.stringify({
        ok: false,
        error: { category: "provider_unavailable", message: "Provider temporarily unavailable." },
      }), { status: 503, headers: { "Content-Type": "application/json" } }),
    })

    expect(result.executionMode).toBe("backend_fallback_demo")
    expect(result.run.sourceMode).toBe("mock")
    expect(result.run.interpretedProduct).toContain("appliance")
    expect(result.warning).toContain("Provider temporarily unavailable.")
  })

  it("classifies API base URL configuration without leaking implementation details", () => {
    expect(resolveBuyerIntelligenceClientMode({ apiBaseUrl: "" })).toBe("local_demo")
    expect(resolveBuyerIntelligenceClientMode({ apiBaseUrl: "  https://api.aivoya.test/ " })).toBe("backend_api")
  })

  it("calls backend buyer action routes for trade profile enrichment and outreach", async () => {
    const repository = createInMemoryBuyerIntelligenceStore()
    const context = createBuyerIntelligenceServerContext({
      env: { TRADE_DATA_PROVIDER: "mock" },
      repository,
      now: () => "2026-07-22T09:00:00.000Z",
    })
    const fetchViaHandler = (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      return handleBuyerIntelligenceApiRequest(request, context)
    }
    const config = {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: fetchViaHandler,
    }
    const search = await runBuyerIntelligenceSearch({
      query: "automotive control arm importers in California",
      maxResults: 5,
      searchJobId: "client-action-search",
    }, config)
    const buyerId = search.run.results[0].id ?? search.run.results[0].name

    const trade = await loadBuyerTradeProfile({ buyerId, idempotencyKey: "trade-profile-1" }, config)
    const enrichment = await generateBuyerEnrichmentPack({ buyerId, idempotencyKey: "enrichment-1" }, config)
    const outreach = await generateBuyerOutreach({ buyerId, idempotencyKey: "outreach-1" }, config)

    expect(trade.cacheState).toBe("miss")
    expect(trade.tradeProfile.buyerId).toBe(buyerId)
    expect(trade.tradeProfile.evidence.length).toBeGreaterThan(0)
    expect(enrichment.enrichmentPack.apollo.company.name).toBe(search.run.results[0].name)
    expect(enrichment.enrichmentPack.google.groups.identity.length).toBeGreaterThan(0)
    expect(enrichment.enrichmentPack.linkedin.titleQuery.toLowerCase()).toContain("procurement")
    expect(outreach.outreach.compliance.unsupportedClaimsExcluded).toBe(true)
    expect(outreach.outreach.firstEmail.body.toLowerCase()).not.toContain("replace your supplier")

    const usageRecords = await repository.listUsageRecords()
    expect(usageRecords).toHaveLength(6)
  })

  it("does not fabricate buyer action responses without a backend API base URL", async () => {
    await expect(loadBuyerTradeProfile({
      buyerId: "demo-buyer",
    }, {
      apiBaseUrl: "",
    })).rejects.toThrow("Buyer action API base URL is required.")
  })

  it("creates a backend campaign handoff for selected buyer intelligence", async () => {
    const repository = createInMemoryBuyerIntelligenceStore()
    const context = createBuyerIntelligenceServerContext({
      env: { TRADE_DATA_PROVIDER: "mock" },
      repository,
      now: () => "2026-07-22T09:00:00.000Z",
    })
    const fetchViaHandler = (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      return handleBuyerIntelligenceApiRequest(request, context)
    }
    const config = {
      apiBaseUrl: "https://api.aivoya.test",
      fetch: fetchViaHandler,
    }
    const search = await runBuyerIntelligenceSearch({
      query: "industrial bearing importers in Ohio",
      maxResults: 5,
      searchJobId: "client-campaign-search",
    }, config)
    const buyer = search.run.results[0]
    const buyerId = buyer.id ?? buyer.name

    const first = await createBuyerCampaignHandoff({ buyerId, idempotencyKey: "handoff-1" }, config)
    const second = await createBuyerCampaignHandoff({ buyerId, idempotencyKey: "handoff-2" }, config)

    expect(first.cacheState).toBe("miss")
    expect(second.cacheState).toBe("idempotency_hit")
    expect(first.handoff.buyer.name).toBe(buyer.name)
    expect(first.handoff.score.opportunityScore).toBe(buyer.opportunityScore)
    expect(first.handoff.evidence.length).toBeGreaterThan(0)
    expect(first.handoff.providerUsageRecords.length).toBeGreaterThan(0)
  })
})
