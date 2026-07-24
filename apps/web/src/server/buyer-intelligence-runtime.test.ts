import { describe, expect, it } from "vitest"
import { BUYER_INTELLIGENCE_API_ENDPOINTS } from "../lib/buyer-intelligence/provider-api-bridge"
import { createBuyerIntelligenceRuntime } from "./buyer-intelligence-runtime"

describe("buyer intelligence runtime", () => {
  it("keeps an in-memory repository across routed API requests", async () => {
    const runtime = createBuyerIntelligenceRuntime({
      env: { TRADE_DATA_PROVIDER: "mock" },
      now: () => "2026-07-22T09:00:00.000Z",
    })

    const searchResponse = await runtime.handle(new Request(`https://api.aivoya.test${BUYER_INTELLIGENCE_API_ENDPOINTS.searches}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "runtime-search-1",
      },
      body: JSON.stringify({
        query: "industrial bearing importers in Ohio",
        maxResults: 5,
      }),
    }))
    const searchBody = await searchResponse.json() as { search?: { searchJobId?: string } }
    const searchJobId = searchBody.search?.searchJobId

    expect(searchResponse.status).toBe(201)
    expect(searchJobId).toMatch(/^buyer-search-/)

    const resultsResponse = await runtime.handle(new Request(`https://api.aivoya.test${BUYER_INTELLIGENCE_API_ENDPOINTS.searchResults(searchJobId ?? "")}`))
    const resultsBody = await resultsResponse.json() as { results?: unknown[] }

    expect(resultsResponse.status).toBe(200)
    expect(resultsBody.results?.length).toBeGreaterThan(0)
  })
})
