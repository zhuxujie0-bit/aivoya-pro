import { describe, expect, it, vi } from "vitest"
import type { BuyerIntelligenceProviderFetch } from "./buyer-intelligence-provider"
import {
  BuyerProviderSearchError,
  createBuyerIntelligenceProvider,
  normalizeImportYetiBuyerSearchResponse,
} from "./buyer-intelligence-provider"

const fixedNow = "2026-07-22T08:00:00.000Z"

describe("buyer intelligence provider execution", () => {
  it("uses the mock provider without external fetch when live ImportYeti is not configured", async () => {
    const fetchSpy = vi.fn()
    const provider = createBuyerIntelligenceProvider({
      env: { TRADE_DATA_PROVIDER: "mock" },
      fetch: fetchSpy,
      now: () => fixedNow,
    })

    const result = await provider.search({
      query: "HVAC distributors in Little Rock Arkansas",
      maxResults: 3,
      requestId: "mock-search-1",
    })

    expect(provider.mode).toBe("mock")
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(result.run.sourceMode).toBe("mock")
    expect(result.run.results).toHaveLength(3)
    expect(result.run.usage.providerId).toBe("importyeti-demo")
  })

  it("normalizes live ImportYeti buyer search responses without leaking raw provider shape", () => {
    const buyers = normalizeImportYetiBuyerSearchResponse({
      requestId: "iy-search-1",
      results: [{
        id: "iy-company-1",
        companyName: "Great Lakes HVAC Supply",
        legalName: "Great Lakes HVAC Supply LLC",
        domain: "glhvac.example",
        city: "Cleveland",
        state: "Ohio",
        country: "United States",
        buyerType: "distributor",
        latestShipmentDate: "2026-06-15",
        shipmentCount12Months: 16,
        previousShipmentCount12Months: 9,
        chinaShipmentCount12Months: 12,
        supplierCount: 3,
        topSupplierShare: 0.52,
        productDescriptions: ["air conditioning replacement components", "HVAC condenser parts"],
        hsCodes: ["841590"],
      }],
    }, {
      query: "HVAC distributors in Ohio",
      searchJobId: "buyer-search-live-1",
      interpretedProduct: "HVAC distributors in Ohio",
      now: fixedNow,
    })

    expect(buyers).toHaveLength(1)
    expect(buyers[0]).toMatchObject({
      id: "iy-company-1",
      name: "Great Lakes HVAC Supply",
      legalAliases: ["Great Lakes HVAC Supply LLC"],
      domain: "glhvac.example",
      location: { city: "Cleveland", state: "Ohio", country: "United States" },
      buyerType: "distributor",
      sourceMode: "live",
      source: { provider: "importyeti", recordIds: ["iy-company-1"], searchId: "buyer-search-live-1" },
    })
    expect(buyers[0].topProducts).toEqual([
      "air conditioning replacement components",
      "HVAC condenser parts",
    ])
    expect(JSON.stringify(buyers[0])).not.toContain("requestCost")
  })

  it("calls the configured live ImportYeti search endpoint server-side and records provider usage", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      requestId: "iy-request-body-1",
      requestCost: 0.4,
      creditsRemaining: 22.6,
      results: [{
        id: "iy-company-2",
        company_name: "Ozark HVAC Distribution",
        website: "ozarkhvac.example",
        city: "Little Rock",
        region: "Arkansas",
        country: "United States",
        type: "wholesaler",
        last_shipment_date: "2026-07-01",
        shipments_12m: 11,
        previous_shipments_12m: 7,
        china_shipments_12m: 8,
        supplier_count: 2,
        top_supplier_share: 0.68,
        product_descriptions: ["HVAC service parts"],
        hs_codes: ["841590"],
      }],
    }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "x-request-id": "iy-header-request-1",
      },
    }))
    const provider = createBuyerIntelligenceProvider({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "iy_live_secret",
        IMPORTYETI_SEARCH_URL: "https://data.importyeti.test/v1.0/powerquery/us-import/companies",
        IMPORTYETI_SEARCH_CREDIT_COST: "0.2",
      },
      fetch: fetchSpy,
      now: () => fixedNow,
    })

    const result = await provider.search({
      query: "HVAC distributors in Little Rock Arkansas",
      maxResults: 10,
      requestId: "live-search-1",
    })

    expect(provider.mode).toBe("importyeti")
    expect(fetchSpy).toHaveBeenCalledOnce()
    const fetchCall = fetchSpy.mock.calls[0] as unknown as Parameters<BuyerIntelligenceProviderFetch>
    const url = new URL(String(fetchCall[0]))
    expect(url.origin + url.pathname).toBe("https://data.importyeti.test/v1.0/powerquery/us-import/companies")
    expect(url.searchParams.get("product_description")).toBe("HVAC distributors in Little Rock Arkansas")
    expect(url.searchParams.get("page_size")).toBe("10")
    expect(fetchCall[1]).toMatchObject({
      method: "GET",
      headers: expect.objectContaining({
        "Accept": "application/json",
        "IYApiKey": "iy_live_secret",
      }),
    })
    expect(fetchCall[1]?.body).toBeUndefined()
    expect(result.run).toMatchObject({
      query: "HVAC distributors in Little Rock Arkansas",
      sourceMode: "live",
      usage: {
        providerId: "importyeti",
        credits: 0.4,
        requestId: "iy-header-request-1",
      },
    })
    expect(result.run.results[0]).toMatchObject({
      name: "Ozark HVAC Distribution",
      sourceMode: "live",
      location: { city: "Little Rock", state: "Arkansas" },
    })
    expect(JSON.stringify(result.run)).not.toContain("iy_live_secret")
  })

  it("uses the documented ImportYeti PowerQuery companies endpoint for default live search", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      requestCost: 1,
      creditsRemaining: 98,
      data: [{
        key: "Great Lakes HVAC Supply",
        company_link: "/company/great-lakes-hvac-supply",
        company_website: [{ key: "greatlakeshvac.example", doc_count: 7 }],
        company_country: "United States",
        company_country_code: "US",
        doc_count: 14,
        total_shipments: 38,
        total_suppliers: 4,
        product_description: [{ key: "air conditioning replacement parts", doc_count: 9 }],
        hs_code: [{ key: "841590", doc_count: 5 }],
        supplier_country: [{ key: "China", doc_count: 11 }],
      }],
    }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "x-request-id": "iy-powerquery-request-1",
      },
    }))
    const provider = createBuyerIntelligenceProvider({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "iy_live_secret",
        IMPORTYETI_BASE_URL: "https://data.importyeti.test",
      },
      fetch: fetchSpy,
      now: () => fixedNow,
    })

    const result = await provider.search({
      query: "HVAC distributors in Arkansas",
      maxResults: 5,
      requestId: "live-powerquery-search-1",
    })

    const fetchCall = fetchSpy.mock.calls[0] as unknown as Parameters<BuyerIntelligenceProviderFetch>
    const url = new URL(String(fetchCall[0]))
    expect(url.origin + url.pathname).toBe("https://data.importyeti.test/v1.0/powerquery/us-import/companies")
    expect(url.searchParams.get("page_size")).toBe("5")
    expect(url.searchParams.get("product_description")).toBe("HVAC distributors in Arkansas")
    expect(url.searchParams.get("supplier_country")).toBe("China")
    expect(fetchCall[1]).toMatchObject({
      method: "GET",
      headers: expect.objectContaining({
        "Accept": "application/json",
        "IYApiKey": "iy_live_secret",
      }),
    })
    expect(fetchCall[1]?.body).toBeUndefined()
    expect(result.run.results[0]).toMatchObject({
      id: "great-lakes-hvac-supply",
      name: "Great Lakes HVAC Supply",
      domain: "greatlakeshvac.example",
      topProducts: ["air conditioning replacement parts"],
      topHsCodes: ["841590"],
      shipmentFrequency: { shipmentCount: 14 },
      chinaSourcing: { status: "confirmed", shipmentCount: 11 },
    })
  })

  it("maps ImportYeti authentication failures to safe provider errors", async () => {
    const provider = createBuyerIntelligenceProvider({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "iy_live_secret",
        IMPORTYETI_SEARCH_URL: "https://data.importyeti.test/v1.0/powerquery/us-import/companies",
      },
      fetch: vi.fn(async () => new Response(JSON.stringify({ message: "bad key" }), {
        status: 401,
        headers: { "x-request-id": "iy-auth-failed" },
      })),
      now: () => fixedNow,
    })

    await expect(provider.search({
      query: "HVAC distributors",
      maxResults: 5,
      requestId: "auth-fail-1",
    })).rejects.toMatchObject({
      category: "authentication_failed",
      retryable: false,
      requestId: "iy-auth-failed",
    })

    await expect(provider.search({
      query: "HVAC distributors",
      maxResults: 5,
      requestId: "auth-fail-2",
    })).rejects.toBeInstanceOf(BuyerProviderSearchError)
  })
})
