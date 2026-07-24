import { describe, expect, it, vi } from "vitest"

import {
  createInMemorySearchLeadsRepository,
  createSearchLeadsServerContext,
  handleSearchLeadsApiRequest,
} from "./search-leads-api"
import type { SearchLeadsFetch } from "./search-leads-api"

function apiRequest(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

async function readJson(response: Response) {
  return response.json() as Promise<Record<string, unknown>>
}

function outscraperResponse() {
  return {
    data: [[
      {
        place_id: "maps-1",
        name: "Little Rock HVAC Supply",
        full_address: "1200 Industrial Dr, Little Rock, AR 72201, United States",
        city: "Little Rock",
        state: "Arkansas",
        country: "United States",
        site: "https://littlerockhvacsupply.example",
        phone: "+1 501-555-0100",
        type: "HVAC distributor",
        rating: 4.7,
        reviews: 86,
      },
      {
        place_id: "maps-2",
        name: "Little Rock HVAC Supply",
        full_address: "1200 Industrial Dr, Little Rock, AR 72201, United States",
        city: "Little Rock",
        state: "Arkansas",
        country: "United States",
        site: "https://littlerockhvacsupply.example",
        phone: "+1 501-555-0100",
        type: "HVAC distributor",
      },
    ]],
  }
}

function apolloResponse() {
  return {
    people: [{
      id: "apollo-person-1",
      name: "Morgan Chen",
      first_name: "Morgan",
      last_name: "Chen",
      title: "Procurement Manager",
      email: "morgan.chen@littlerockhvacsupply.example",
      email_status: "verified",
      linkedin_url: "https://www.linkedin.com/in/morgan-chen-procurement",
      city: "Little Rock",
      state: "Arkansas",
      country: "United States",
      organization: {
        id: "apollo-org-1",
        name: "Little Rock HVAC Supply",
        primary_domain: "littlerockhvacsupply.example",
        website_url: "https://littlerockhvacsupply.example",
        industry: "Wholesale HVAC distribution",
      },
    }],
  }
}

function importYetiCompanyResponse() {
  return {
    data: [{
      key: "great-lakes-hvac-supply",
      title: "Great Lakes HVAC Supply",
      company_link: "https://data.importyeti.com/company/great-lakes-hvac-supply",
      company_website: "https://greatlakeshvacsupply.example",
      company_address: "1200 Industrial Dr, Little Rock, Arkansas, United States",
      company_country: "United States",
      product_description: "HVAC equipment, condenser parts, air conditioning components",
      hs_code: "8415",
      doc_count: 18,
      total_shipments: 18,
      total_suppliers: 3,
      supplier_country: "China",
    }],
  }
}

describe("Task 3 search and leads API", () => {
  it("chains ImportYeti buyer discovery through Outscraper verification, Apollo contacts, ZeroBounce email verification, and outreach intelligence", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify(importYetiCompanyResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-request-1" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-request-1" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify(apolloResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-request-1" },
        })
      }
      if (url.includes("zerobounce.net/v2/validate")) {
        return new Response(JSON.stringify({
          status: "valid",
          address: "morgan.chen@littlerockhvacsupply.example",
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "zb-request-1" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
        EMAIL_VERIFICATION_PROVIDER: "zerobounce",
        ZEROBOUNCE_API_KEY: "zerobounce_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-importyeti-hvac",
      },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual(expect.arrayContaining([
      expect.stringContaining("powerquery/us-import/companies"),
      expect.stringContaining("google-maps-search"),
      expect.stringContaining("mixed_people/api_search"),
      expect.stringContaining("zerobounce.net/v2/validate"),
    ]))
    const importYetiCall = fetchSpy.mock.calls.find((call) => String(call[0]).includes("powerquery/us-import/companies")) as unknown as Parameters<SearchLeadsFetch> | undefined
    expect(importYetiCall?.[1]).toMatchObject({
      method: "GET",
      headers: expect.objectContaining({
        "Accept": "application/json",
        "IYApiKey": "importyeti_secret",
      }),
    })
    const importYetiUrl = new URL(String(importYetiCall?.[0]))
    expect(importYetiUrl.searchParams.get("product_description")).toBe("HVAC air conditioning equipment")
    expect(importYetiUrl.searchParams.get("supplier_country")).toBe("China")

    expect(JSON.stringify(body)).not.toContain("importyeti_secret")
    expect(JSON.stringify(body)).not.toContain("outscraper_secret")
    expect(JSON.stringify(body)).not.toContain("apollo_secret")
    expect(JSON.stringify(body)).not.toContain("zerobounce_secret")
    expect(body.job).toMatchObject({
      status: "completed",
      resultCount: 1,
    })
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "Great Lakes HVAC Supply",
          domain: "littlerockhvacsupply.example",
          phone: "+1 501-555-0100",
          city: "Little Rock",
          state: "Arkansas",
        }),
        contact: expect.objectContaining({
          fullName: "Morgan Chen",
          title: "Procurement Manager",
          verificationStatus: "verified",
        }),
        verification: expect.objectContaining({
          phone: "risky",
          email: "verified",
          reverseEvidence: "verified",
        }),
        evidence: expect.arrayContaining([
          expect.objectContaining({ providerId: "importyeti" }),
          expect.objectContaining({ providerId: "outscraper" }),
          expect.objectContaining({ providerId: "apollo" }),
          expect.objectContaining({ providerId: "zerobounce" }),
        ]),
        intelligence: expect.objectContaining({
          fitSummary: expect.stringContaining("Great Lakes HVAC Supply"),
          buyingLikelihood: expect.any(String),
          whoToContact: expect.stringContaining("Morgan Chen"),
          outreachAngle: expect.any(String),
          drafts: expect.objectContaining({
            email: expect.stringContaining("Great Lakes HVAC Supply"),
            linkedin: expect.stringContaining("Morgan"),
            whatsapp: expect.stringContaining("Great Lakes HVAC Supply"),
          }),
        }),
      }),
    ])

    const usageResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-usage"), context)
    const usageBody = await readJson(usageResponse)

    expect(usageBody.summary).toMatchObject({
      totalCallCount: 4,
      newCallCount: 4,
    })
  })

  it("backfills from Outscraper and Apollo when ImportYeti only returns broad non-buyer companies", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify({
          data: [
            {
              key: "wal-mart",
              title: "Wal Mart",
              company_country: "United States",
              company_state: "Arkansas",
              company_city: "Little Rock",
              company_address: "Little Rock, Arkansas, United States",
              company_website: "https://walmart.com",
              buyer_type: "retailer",
              product_description: "Plastic toys and consumer goods",
              total_shipments: 27008,
            },
            {
              key: "dhy-shipping-line",
              title: "Dhy Shipping Line",
              company_country: "United States",
              company_state: "Arkansas",
              company_city: "Little Rock",
              company_address: "Little Rock, Arkansas, United States",
              product_description: "Sofa wood documents",
              total_shipments: 21199,
            },
          ],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-broad-1" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-backfill-1" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify(apolloResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-backfill-1" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-backfill-hvac",
      },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas, need purchasing managers",
        limit: 20,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results).toHaveLength(1)
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "Little Rock HVAC Supply",
          city: "Little Rock",
          state: "Arkansas",
        }),
        contact: expect.objectContaining({
          fullName: "Morgan Chen",
          title: "Procurement Manager",
        }),
      }),
    ])
    expect(JSON.stringify(body)).not.toContain("Wal Mart")
    expect(JSON.stringify(body)).not.toContain("Dhy Shipping Line")
  })

  it("uses OpenAI as an evidence interpretation step when configured without making it the data source", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify(importYetiCompanyResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-request-llm" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-request-llm" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify(apolloResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-request-llm" },
        })
      }
      if (url.includes("api.openai.com/v1/responses")) {
        return new Response(JSON.stringify({
          id: "resp_test_1",
          output_text: JSON.stringify({
            fitSummary: "OpenAI: HVAC 买家与工厂能力高度匹配。",
            buyingLikelihood: "高",
            whyMatches: ["贸易证据显示 HVAC 相关进口", "公开资料确认美国本地业务"],
            evidenceSummary: ["ImportYeti buyer discovery", "Outscraper business verification"],
            whoToContact: "Morgan Chen · Procurement Manager",
            outreachAngle: "用替代供应商、样品速度和 MOQ 切入。",
            drafts: {
              email: "Subject: Great Lakes HVAC Supply HVAC supplier option",
              linkedin: "Hi Morgan, can I share a supplier option?",
              whatsapp: "Hi Morgan, we can share HVAC catalog and lead times.",
            },
          }),
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "openai-request-llm" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
        OPENAI_API_KEY: "openai_secret",
        OPENAI_MODEL: "gpt-test",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-openai-hvac",
      },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    const openAiCall = fetchSpy.mock.calls.find((call) => String(call[0]).includes("api.openai.com/v1/responses")) as unknown as Parameters<SearchLeadsFetch> | undefined
    expect(openAiCall).toBeDefined()
    expect(openAiCall?.[1]).toMatchObject({
      method: "POST",
      headers: expect.objectContaining({
        "Authorization": "Bearer openai_secret",
        "Content-Type": "application/json",
      }),
    })
    expect(JSON.stringify(body)).not.toContain("openai_secret")
    const openAiBody = JSON.parse(String(openAiCall?.[1]?.body))
    expect(JSON.stringify(openAiBody)).toContain("Simplified Chinese")
    expect(body.results).toEqual([
      expect.objectContaining({
        intelligence: expect.objectContaining({
          fitSummary: "OpenAI: HVAC 买家与工厂能力高度匹配。",
          buyingLikelihood: "高",
          dataSources: ["importyeti", "outscraper", "apollo", "openai"],
          drafts: expect.objectContaining({
            email: expect.stringContaining("主题：给 Great Lakes HVAC Supply 的供应商备选方案"),
            linkedin: expect.stringContaining("方便连接后发您一份简短产品资料吗"),
            whatsapp: expect.stringContaining("需要我先发一份简短资料吗"),
          }),
        }),
      }),
    ])
  })

  it("filters obvious logistics intermediaries and location mismatches before showing customer-search results", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify({
          data: [
            {
              key: "tanera-transport",
              title: "Tanera Transport",
              company_country: "United States",
              company_address: "Diamond Bar, California, United States",
              product_description: "HVAC equipment",
              doc_count: 20,
            },
            {
              key: "lg-sourcing",
              title: "LG Sourcing",
              company_country: "United States",
              company_address: "Little Rock, Arkansas, United States",
              company_website: "https://lgsourcing.example",
              product_description: "air conditioning equipment",
              doc_count: 12,
            },
          ],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "iy-filter-1" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify({
          data: [[{
            place_id: "maps-lg",
            name: "LG Sourcing",
            full_address: "Little Rock, AR, United States",
            city: "Little Rock",
            state: "Arkansas",
            country: "United States",
            site: "https://lgsourcing.example",
            phone: "+1 501-555-1100",
            type: "HVAC appliance distributor",
            rating: 4.5,
            reviews: 41,
          }]],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-lg-1" },
        })
      }
      return new Response(JSON.stringify({ people: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json", "x-request-id": "apollo-empty" },
      })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results).toHaveLength(1)
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "LG Sourcing",
          city: "Little Rock",
          state: "Arkansas",
        }),
      }),
    ])
    expect(JSON.stringify(body)).not.toContain("Tanera Transport")
  })

  it("does not crash when a verification provider returns an empty JSON object", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("powerquery/us-import/companies")) {
        return new Response(JSON.stringify({
          data: [{
            key: "lg-sourcing",
            title: "LG Sourcing",
            company_country: "United States",
            company_address: "Little Rock, Arkansas, United States",
            company_website: "https://lgsourcing.example",
            product_description: "air conditioning equipment",
            doc_count: 12,
          }],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      return new Response(JSON.stringify({ people: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    })
    const context = createSearchLeadsServerContext({
      env: {
        TRADE_DATA_PROVIDER: "importyeti",
        IMPORTYETI_API_KEY: "importyeti_secret",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 5,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.results).toHaveLength(1)
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "LG Sourcing",
          state: "Arkansas",
        }),
      }),
    ])
  })

  it("runs an Outscraper-backed search job, enriches contacts with Apollo, dedupes companies, and records usage", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-request-1" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify(apolloResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-request-1" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-hvac-little-rock",
      },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
        radiusMiles: 25,
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.job).toMatchObject({
      status: "completed",
      resultCount: 1,
      cacheState: "miss",
    })
    expect(JSON.stringify(body)).not.toContain("outscraper_secret")
    expect(JSON.stringify(body)).not.toContain("apollo_secret")
    expect(body.results).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({
          name: "Little Rock HVAC Supply",
          domain: "littlerockhvacsupply.example",
        }),
        contact: expect.objectContaining({
          fullName: "Morgan Chen",
          email: "morgan.chen@littlerockhvacsupply.example",
        }),
        scores: expect.objectContaining({
          credibility: expect.any(Number),
          maturity: expect.any(Number),
          priority: expect.any(Number),
        }),
      }),
    ])

    const jobId = (body.job as { id: string }).id
    const resultsResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/search-jobs/${jobId}/results`), context)
    const resultsBody = await readJson(resultsResponse)

    expect(resultsResponse.status).toBe(200)
    expect(resultsBody.results).toHaveLength(1)

    const usageResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-usage"), context)
    const usageBody = await readJson(usageResponse)

    expect(usageResponse.status).toBe(200)
    expect(usageBody.summary).toMatchObject({
      totalCallCount: 2,
      newCallCount: 2,
    })
  })

  it("calls Outscraper Google Maps search with documented query params only", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      id: "outscraper-docs-request-1",
      status: "Success",
      data: [[{
        place_id: "maps-docs-1",
        name: "Arkansas HVAC Supply",
        full_address: "Little Rock, AR, United States",
        city: "Little Rock",
        state: "Arkansas",
        country: "United States",
        site: "https://arkansashvac.example",
        type: "HVAC distributor",
      }]],
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "HVAC distributors",
        limit: 5,
        location: "Little Rock, Arkansas",
        country: "United States",
        radiusMiles: 25,
      }),
    }), context)

    expect(response.status).toBe(201)
    const outscraperCall = fetchSpy.mock.calls[0] as unknown as Parameters<SearchLeadsFetch>
    const url = new URL(String(outscraperCall[0]))
    expect(url.origin + url.pathname).toBe("https://api.outscraper.cloud/google-maps-search")
    expect(url.searchParams.get("query")).toContain("HVAC distributors")
    expect(url.searchParams.get("query")).toContain("Little Rock, Arkansas")
    expect(url.searchParams.get("limit")).toBe("5")
    expect(url.searchParams.get("async")).toBe("false")
    expect(url.searchParams.has("location")).toBe(false)
    expect(url.searchParams.has("radius")).toBe(false)
  })

  it("does not treat pending Outscraper jobs as completed empty searches", async () => {
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
      },
      fetch: vi.fn(async () => new Response(JSON.stringify({
        id: "outscraper-pending-1",
        status: "Pending",
      }), {
        status: 202,
        headers: { "Content-Type": "application/json" },
      })),
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "HVAC distributors", limit: 5 }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(502)
    expect(body.error).toMatchObject({
      providerId: "outscraper",
      category: "provider_unavailable",
      retryable: true,
      requestId: "outscraper-pending-1",
    })
  })

  it("calls Apollo people search with documented query parameters and API-key header", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-request-2" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify(apolloResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-request-2" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "task3-apollo-docs",
      },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 20,
        location: "Little Rock, Arkansas",
      }),
    }), context)

    expect(response.status).toBe(201)
    const apolloCall = fetchSpy.mock.calls.find((call) => String(call[0]).includes("mixed_people")) as unknown as Parameters<SearchLeadsFetch> | undefined
    expect(apolloCall).toBeDefined()
    const url = new URL(String(apolloCall?.[0]))
    expect(url.origin + url.pathname).toBe("https://api.apollo.io/api/v1/mixed_people/api_search")
    expect(url.searchParams.getAll("q_organization_domains_list[]")).toEqual(["littlerockhvacsupply.example"])
    expect(url.searchParams.getAll("person_titles[]")).toEqual(expect.arrayContaining(["Purchasing Manager", "Procurement Manager"]))
    expect(url.searchParams.has("q_keywords")).toBe(false)
    expect(url.searchParams.get("page")).toBe("1")
    expect(url.searchParams.get("per_page")).toBe("5")
    expect(apolloCall?.[1]).toMatchObject({
      method: "POST",
      headers: expect.objectContaining({
        "Accept": "application/json",
        "x-api-key": "apollo_secret",
      }),
    })
    expect(apolloCall?.[1]?.body).toBeUndefined()
  })

  it("optionally enriches an Apollo person result to retrieve a work email before ZeroBounce verification", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("google-maps-search")) {
        return new Response(JSON.stringify(outscraperResponse()), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "maps-apollo-enrich" },
        })
      }
      if (url.includes("mixed_people")) {
        return new Response(JSON.stringify({
          people: [{
            id: "apollo-person-enrich-1",
            name: "Morgan Chen",
            title: "Procurement Manager",
            linkedin_url: "https://www.linkedin.com/in/morgan-chen-procurement",
            organization: {
              primary_domain: "littlerockhvacsupply.example",
            },
          }],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-search-enrich" },
        })
      }
      if (url.includes("people/match")) {
        return new Response(JSON.stringify({
          person: {
            id: "apollo-person-enrich-1",
            name: "Morgan Chen",
            title: "Procurement Manager",
            email: "morgan.chen@littlerockhvacsupply.example",
            email_status: "verified",
            linkedin_url: "https://www.linkedin.com/in/morgan-chen-procurement",
          },
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "apollo-match-enrich" },
        })
      }
      if (url.includes("zerobounce.net/v2/validate")) {
        return new Response(JSON.stringify({
          status: "valid",
          address: "morgan.chen@littlerockhvacsupply.example",
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-request-id": "zb-apollo-enrich" },
        })
      }
      return new Response("unexpected", { status: 500 })
    })
    const context = createSearchLeadsServerContext({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "outscraper_secret",
        LEAD_ENRICHMENT_PROVIDER: "apollo",
        APOLLO_API_KEY: "apollo_secret",
        APOLLO_ENABLE_PERSON_ENRICHMENT: "true",
        EMAIL_VERIFICATION_PROVIDER: "zerobounce",
        ZEROBOUNCE_API_KEY: "zerobounce_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "HVAC distributors in Little Rock Arkansas",
        limit: 5,
        location: "Little Rock, Arkansas",
        country: "United States",
      }),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual(expect.arrayContaining([
      expect.stringContaining("mixed_people/api_search"),
      expect.stringContaining("people/match"),
      expect.stringContaining("zerobounce.net/v2/validate"),
    ]))
    expect(body.results).toEqual([
      expect.objectContaining({
        contact: expect.objectContaining({
          fullName: "Morgan Chen",
          email: "morgan.chen@littlerockhvacsupply.example",
          verificationStatus: "verified",
        }),
      }),
    ])
    const usageResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/provider-usage"), context)
    const usageBody = await readJson(usageResponse)
    expect(usageBody.summary).toMatchObject({
      totalCallCount: 4,
      newCallCount: 4,
    })
  })

  it("returns a clear missing-config error when the requested search provider has no key", async () => {
    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "industrial bearing distributors in Ohio",
      }),
    }), createSearchLeadsServerContext({
      env: { LEAD_SEARCH_PROVIDER: "outscraper" },
    }))
    const body = await readJson(response)

    expect(response.status).toBe(409)
    expect(body.error).toMatchObject({
      category: "missing_config",
      providerId: "outscraper",
      retryable: false,
    })
  })

  it("imports CSV rows through the same company/contact dedupe and lead scoring path", async () => {
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({
      repository,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const response = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/imports", {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: [
        "company,website,contact,email,title,phone,country,city,state,source",
        "Little Rock HVAC Supply,https://littlerockhvacsupply.example,Morgan Chen,morgan.chen@littlerockhvacsupply.example,Procurement Manager,+1 501-555-0100,United States,Little Rock,Arkansas,CSV",
        "Little Rock HVAC Supply,https://littlerockhvacsupply.example,Morgan Chen,morgan.chen@littlerockhvacsupply.example,Procurement Manager,+1 501-555-0100,United States,Little Rock,Arkansas,CSV",
      ].join("\n"),
    }), context)
    const body = await readJson(response)

    expect(response.status).toBe(201)
    expect(body.import).toMatchObject({
      importedCount: 1,
      duplicateCount: 1,
      errorCount: 0,
    })

    const leadsResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads"), context)
    const leadsBody = await readJson(leadsResponse)

    expect(leadsBody.leads).toHaveLength(1)
    expect(leadsBody.leads).toEqual([
      expect.objectContaining({
        company: expect.objectContaining({ name: "Little Rock HVAC Supply" }),
        contact: expect.objectContaining({ fullName: "Morgan Chen" }),
        stage: "new",
      }),
    ])
  })

  it("verifies one lead through the configured email verifier and records stage history", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      status: "valid",
      sub_status: "",
      address: "morgan.chen@littlerockhvacsupply.example",
    }), {
      status: 200,
      headers: { "Content-Type": "application/json", "x-request-id": "verify-request-1" },
    }))
    const context = createSearchLeadsServerContext({
      env: {
        EMAIL_VERIFICATION_PROVIDER: "zerobounce",
        ZEROBOUNCE_API_KEY: "zerobounce_secret",
      },
      fetch: fetchSpy,
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const importResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/imports", {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: [
        "company,website,contact,email,title,country,city,state",
        "Little Rock HVAC Supply,https://littlerockhvacsupply.example,Morgan Chen,morgan.chen@littlerockhvacsupply.example,Procurement Manager,United States,Little Rock,Arkansas",
      ].join("\n"),
    }), context)
    const importBody = await readJson(importResponse)
    const leadId = ((importBody.leads as Array<{ id: string }>)[0]).id

    const verifyResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${leadId}/verify`, {
      method: "POST",
      headers: { "Idempotency-Key": "verify-lead-1" },
    }), context)
    const verifyBody = await readJson(verifyResponse)

    expect(verifyResponse.status).toBe(200)
    expect(verifyBody.verification).toMatchObject({
      providerId: "zerobounce",
      channel: "email",
      status: "verified",
    })
    expect(JSON.stringify(verifyBody)).not.toContain("zerobounce_secret")

    const stageResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${leadId}/stage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: "qualified", reason: "Verified procurement contact" }),
    }), context)
    const stageBody = await readJson(stageResponse)

    expect(stageResponse.status).toBe(200)
    expect(stageBody.lead).toMatchObject({ id: leadId, stage: "qualified" })
    expect(stageBody.history).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fromStage: "new",
        toStage: "qualified",
        reason: "Verified procurement contact",
      }),
    ]))
  })

  it("treats ZeroBounce 2xx error payloads as provider failures", async () => {
    const context = createSearchLeadsServerContext({
      env: {
        EMAIL_VERIFICATION_PROVIDER: "zerobounce",
        ZEROBOUNCE_API_KEY: "zerobounce_secret",
      },
      fetch: vi.fn(async () => new Response(JSON.stringify({
        error: "Invalid API key or disabled account.",
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })),
      now: () => "2026-07-22T08:00:00.000Z",
    })
    const importResponse = await handleSearchLeadsApiRequest(apiRequest("/api/v1/leads/imports", {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: [
        "company,website,contact,email,title,country,city,state",
        "Little Rock HVAC Supply,https://littlerockhvacsupply.example,Morgan Chen,morgan.chen@littlerockhvacsupply.example,Procurement Manager,United States,Little Rock,Arkansas",
      ].join("\n"),
    }), context)
    const importBody = await readJson(importResponse)
    const leadId = ((importBody.leads as Array<{ id: string }>)[0]).id

    const verifyResponse = await handleSearchLeadsApiRequest(apiRequest(`/api/v1/leads/${leadId}/verify`, {
      method: "POST",
    }), context)
    const verifyBody = await readJson(verifyResponse)

    expect(verifyResponse.status).toBe(401)
    expect(verifyBody.error).toMatchObject({
      providerId: "zerobounce",
      category: "authentication_failed",
      retryable: false,
    })
  })
})
