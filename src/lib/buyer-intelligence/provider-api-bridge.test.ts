import { describe, expect, it } from "vitest"
import {
  BUYER_INTELLIGENCE_API_ENDPOINTS,
  buildBuyerProviderDiagnosticRequest,
  buildBuyerSearchApiRequest,
  buildBuyerSearchEstimateApiRequest,
  classifyBuyerProviderBridge,
} from "./provider-api-bridge"

describe("buyer provider API bridge", () => {
  it("defines backend endpoints without embedding provider secrets", () => {
    expect(BUYER_INTELLIGENCE_API_ENDPOINTS.providerStatus).toBe("/api/v1/buyer-intelligence/providers/status")
    expect(BUYER_INTELLIGENCE_API_ENDPOINTS.importYetiTest).toBe("/api/v1/buyer-intelligence/providers/importyeti/test")
    expect(BUYER_INTELLIGENCE_API_ENDPOINTS.searchEstimate).toBe("/api/v1/buyer-intelligence/searches/estimate")
    expect(BUYER_INTELLIGENCE_API_ENDPOINTS.tradeProfile("buyer 1")).toBe("/api/v1/buyer-intelligence/buyers/buyer%201/load-trade-profile")
    expect(BUYER_INTELLIGENCE_API_ENDPOINTS.enrichmentPack("buyer 1")).toBe("/api/v1/buyer-intelligence/buyers/buyer%201/generate-enrichment-pack")
    expect(BUYER_INTELLIGENCE_API_ENDPOINTS.outreach("buyer 1")).toBe("/api/v1/buyer-intelligence/buyers/buyer%201/generate-outreach")
    expect(JSON.stringify(BUYER_INTELLIGENCE_API_ENDPOINTS)).not.toContain("API_KEY")
  })

  it("builds idempotent buyer search requests for future backend routes", () => {
    const request = buildBuyerSearchApiRequest({
      query: "HVAC distributors in Little Rock Arkansas",
      searchJobId: "buyer-search-123",
      maxResults: 20,
    })

    expect(request.url).toBe("/api/v1/buyer-intelligence/searches")
    expect(request.method).toBe("POST")
    expect(request.headers["Idempotency-Key"]).toBe("buyer-search-123")
    expect(request.body).toEqual({
      query: "HVAC distributors in Little Rock Arkansas",
      maxResults: 20,
      mode: "provider_or_demo",
    })
  })

  it("builds buyer search estimate requests without consuming provider credits", () => {
    const request = buildBuyerSearchEstimateApiRequest({
      query: "industrial bearings distributors in Ohio",
      searchJobId: "estimate-bearing-1",
      maxResults: 25,
    })

    expect(request.url).toBe("/api/v1/buyer-intelligence/searches/estimate")
    expect(request.method).toBe("POST")
    expect(request.headers["Idempotency-Key"]).toBe("estimate-bearing-1")
    expect(request.body).toEqual({
      query: "industrial bearings distributors in Ohio",
      maxResults: 25,
      mode: "estimate_only",
    })
  })

  it("builds diagnostics requests without leaking configured keys", () => {
    const request = buildBuyerProviderDiagnosticRequest({
      provider: "importyeti",
      idempotencyKey: "diag-1",
      envPreview: {
        IMPORTYETI_API_KEY: "live_secret",
        IMPORTYETI_BASE_URL: "https://api.importyeti.example",
      },
    })

    expect(request.url).toBe("/api/v1/buyer-intelligence/providers/importyeti/test")
    expect(request.body.envPreview.IMPORTYETI_API_KEY).toBe("[configured]")
    expect(JSON.stringify(request)).not.toContain("live_secret")
  })

  it("classifies frontend-only bridges as demo capable but live blocked", () => {
    expect(classifyBuyerProviderBridge({
      runtime: "browser",
      hasBackendBaseUrl: false,
      tradeDataProvider: "importyeti",
      hasImportYetiKey: true,
    })).toMatchObject({
      canUseDemo: true,
      canUseLive: false,
      reason: "No backend API base URL is configured for provider calls.",
    })

    expect(classifyBuyerProviderBridge({
      runtime: "server",
      hasBackendBaseUrl: true,
      tradeDataProvider: "importyeti",
      hasImportYetiKey: true,
    }).canUseLive).toBe(true)
  })
})
