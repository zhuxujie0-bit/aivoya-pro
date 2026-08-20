import { describe, expect, it, vi } from "vitest"

import { createSearchLeadsRuntime, isSearchLeadsApiPath } from "./search-leads-runtime"
import { createInMemorySearchLeadsRepositoryFactory } from "./search-leads-api"

function apiRequest(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

describe("Task 3 search leads runtime", () => {
  it("injects the configured V2 runner so enabled legacy requests dispatch shadow work", async () => {
    const run = vi.fn(async () => undefined)
    const runtime = createSearchLeadsRuntime({
      env: {
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "test-only",
        SEARCH_ORCHESTRATION_V2_SHADOW: "true",
        SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
        SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
      },
      shadowRunner: { run },
      fetch: async () => new Response(JSON.stringify({ data: [[]] }), { status: 200 }),
    })

    const response = await runtime.handle(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "tire businesses in Chicago", limit: 2 }),
    }))
    await Promise.resolve()

    expect(response.status).toBe(201)
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      intent: expect.objectContaining({ sourcePolicy: "all_enabled_required" }),
      plan: expect.objectContaining({ requests: expect.any(Array) }),
    }))
  })

  it("does not dispatch to an undeployed worker bridge from configuration alone", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("search-orchestration/shadow/run")) return new Response(JSON.stringify({ companies: [], providerOutcomes: [], tradeSnapshots: [] }), { status: 200 })
      if (url.includes("search-orchestration/shadow/persist")) return new Response(JSON.stringify({ ok: true }), { status: 200 })
      return new Response(JSON.stringify({ data: [[]] }), { status: 200 })
    })
    const runtime = createSearchLeadsRuntime({
      env: { LEAD_SEARCH_PROVIDER: "outscraper", OUTSCRAPER_API_KEY: "test-only", SEARCH_ORCHESTRATION_V2_SHADOW: "true", SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true", SEARCH_ORCHESTRATION_V2_TELEMETRY: "true", SEARCH_ORCHESTRATION_V2_WORKER_URL: "https://worker.test" },
      fetch,
    })
    const response = await runtime.handle(apiRequest("/api/v1/search-jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: "tire businesses in Chicago", limit: 2 }) }))
    await Promise.resolve()
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(response.status).toBe(201)
    expect(fetch.mock.calls.map(([input]) => String(input))).not.toEqual(expect.arrayContaining([expect.stringContaining("search-orchestration/shadow/run"), expect.stringContaining("search-orchestration/shadow/persist")]))
  })

  it("matches only Task 3 search, lead, and usage API paths", () => {
    expect(isSearchLeadsApiPath("/api/v1/search-jobs")).toBe(true)
    expect(isSearchLeadsApiPath("/api/v1/search-jobs/search-1/results")).toBe(true)
    expect(isSearchLeadsApiPath("/api/v1/leads/imports")).toBe(true)
    expect(isSearchLeadsApiPath("/api/v1/provider-usage")).toBe(true)
    expect(isSearchLeadsApiPath("/api/v1/buyer-intelligence/searches")).toBe(false)
    expect(isSearchLeadsApiPath("/api/v1/leadership")).toBe(false)
  })

  it("keeps imported leads available across API requests", async () => {
    const runtime = createSearchLeadsRuntime({
      now: () => "2026-07-22T08:00:00.000Z",
    })

    const importResponse = await runtime.handle(apiRequest("/api/v1/leads/imports", {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: [
        "company,website,contact,email,title,country,city,state",
        "Little Rock HVAC Supply,https://littlerockhvacsupply.example,Morgan Chen,morgan.chen@littlerockhvacsupply.example,Procurement Manager,United States,Little Rock,Arkansas",
      ].join("\n"),
    }))

    expect(importResponse.status).toBe(201)

    const leadsResponse = await runtime.handle(apiRequest("/api/v1/leads"))
    const leadsBody = await leadsResponse.json() as { leads: unknown[] }

    expect(leadsResponse.status).toBe(200)
    expect(leadsBody.leads).toHaveLength(1)
  })

  it("selects a stable tenant repository after resolving each request actor", async () => {
    const repositoryFactory = createInMemorySearchLeadsRepositoryFactory()
    const tenantA = repositoryFactory.forTenant("tenant-a")
    const company = (await tenantA.upsertCompany({
      name: "Tenant A Supply",
      normalizedName: "tenant a supply",
      sourceIds: [],
    })).company
    await tenantA.upsertLead({
      companyId: company.id,
      stage: "new",
      sourceIds: [],
      evidenceIds: [],
      scores: { credibility: 1, maturity: 1, priority: 1, reasons: [] },
      verificationStatus: "unknown",
    })
    const runtime = createSearchLeadsRuntime({
      repositoryFactory,
      actorResolver: {
        async resolve(request) {
          return request.headers.get("x-tenant") === "tenant-a"
            ? { tenantId: "tenant-a", userId: "sales-a", role: "sales" as const }
            : { tenantId: "tenant-b", userId: "sales-b", role: "sales" as const }
        },
      },
    })

    const tenantAResponse = await runtime.handle(apiRequest("/api/v1/leads", {
      headers: { "x-tenant": "tenant-a" },
    }))
    const tenantBResponse = await runtime.handle(apiRequest("/api/v1/leads", {
      headers: { "x-tenant": "tenant-b" },
    }))

    expect((await tenantAResponse.json() as { leads: unknown[] }).leads).toHaveLength(1)
    expect((await tenantBResponse.json() as { leads: unknown[] }).leads).toEqual([])
  })

  it("sanitizes actor-resolution rejection before selecting a repository", async () => {
    const runtime = createSearchLeadsRuntime({
      actorResolver: {
        async resolve() {
          throw new Error("session token secret at /Users/winston/private")
        },
      },
      repositoryFactory: {
        forTenant() {
          throw new Error("repository must not be selected")
        },
      },
    })

    const response = await runtime.handle(apiRequest("/api/v1/leads"))
    const serialized = JSON.stringify(await response.json())

    expect(response.status).toBe(500)
    expect(serialized).toContain("客户搜索服务暂时不可用")
    expect(serialized).not.toContain("session token")
    expect(serialized).not.toContain("/Users/winston")
  })
})
