import { describe, expect, it } from "vitest"
import {
  createBuyerIntelligenceServerContext,
  createInMemoryBuyerIntelligenceStore,
  handleBuyerIntelligenceApiRequest,
} from "../../server/buyer-intelligence-api"
import {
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
})
