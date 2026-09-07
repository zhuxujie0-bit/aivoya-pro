import { describe, expect, it, vi } from "vitest"

import { createSearchLeadsRuntime, isSearchLeadsApiPath } from "./search-leads-runtime"
import { createInMemorySearchLeadsRepositoryFactory } from "./search-leads-api"
import { createInMemoryImportYetiCompanyProfileRepositoryFactory } from "./importyeti-company-profile-repository"

function apiRequest(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

describe("Task 3 search leads runtime", () => {
  it("composes the local V2 runner only for complete development loopback configuration", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("/v1/search-orchestration/shadow/run")) return new Response(JSON.stringify({ handle: "run-local-1", companies: [], providerOutcomes: [], tradeSnapshots: [] }), { status: 200 })
      if (url.includes("/v1/search-orchestration/shadow/persist")) return new Response(JSON.stringify({ ok: true }), { status: 200 })
      return new Response(JSON.stringify({ data: [[]] }), { status: 200 })
    })
    const runtime = createSearchLeadsRuntime({
      repositoryFactory: createInMemorySearchLeadsRepositoryFactory(),
      env: {
        NODE_ENV: "development",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "test-only",
        SEARCH_ORCHESTRATION_V2_SHADOW: "true",
        SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
        SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
        SEARCH_ORCHESTRATION_V2_LOCAL_RUNNER: "true",
        SEARCH_ORCHESTRATION_V2_WORKER_URL: "http://127.0.0.1:8787",
        SEARCH_ORCHESTRATION_V2_WORKER_TOKEN: "local-test-token",
      },
      fetch,
    })

    const response = await runtime.handle(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "tire businesses in Chicago", limit: 2 }),
    }))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(response.status).toBe(201)
    expect(fetch.mock.calls.map(([input]) => String(input))).toEqual(expect.arrayContaining([
      expect.stringContaining("127.0.0.1:8787/v1/search-orchestration/shadow/run"),
      expect.stringContaining("127.0.0.1:8787/v1/search-orchestration/shadow/persist"),
    ]))
  })

  it("does not compose the local V2 runner for remote worker configuration", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      void input
      return new Response(JSON.stringify({ data: [[]] }), { status: 200 })
    })
    const runtime = createSearchLeadsRuntime({
      repositoryFactory: createInMemorySearchLeadsRepositoryFactory(),
      env: {
        NODE_ENV: "development",
        LEAD_SEARCH_PROVIDER: "outscraper",
        OUTSCRAPER_API_KEY: "test-only",
        SEARCH_ORCHESTRATION_V2_SHADOW: "true",
        SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
        SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
        SEARCH_ORCHESTRATION_V2_LOCAL_RUNNER: "true",
        SEARCH_ORCHESTRATION_V2_WORKER_URL: "https://worker.test",
        SEARCH_ORCHESTRATION_V2_WORKER_TOKEN: "local-test-token",
      },
      fetch,
    })

    const response = await runtime.handle(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "tire businesses in Chicago", limit: 2 }),
    }))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(response.status).toBe(201)
    expect(fetch.mock.calls.map(([input]) => String(input))).not.toEqual(expect.arrayContaining([
      expect.stringContaining("search-orchestration/shadow/run"),
      expect.stringContaining("search-orchestration/shadow/persist"),
    ]))
  })

  it("keeps the legacy response byte-for-byte unchanged when the local runner succeeds or fails", async () => {
    const environment = {
      NODE_ENV: "development",
      LEAD_SEARCH_PROVIDER: "outscraper",
      OUTSCRAPER_API_KEY: "test-only",
      SEARCH_ORCHESTRATION_V2_SHADOW: "true",
      SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS: "true",
      SEARCH_ORCHESTRATION_V2_TELEMETRY: "true",
      SEARCH_ORCHESTRATION_V2_LOCAL_RUNNER: "true",
      SEARCH_ORCHESTRATION_V2_WORKER_URL: "http://127.0.0.1:8787",
      SEARCH_ORCHESTRATION_V2_WORKER_TOKEN: "local-test-token",
    }
    const responseFor = async (workerStatus?: number) => {
      const runtime = createSearchLeadsRuntime({
        repositoryFactory: createInMemorySearchLeadsRepositoryFactory(),
        env: environment,
        now: () => "2026-08-21T00:00:00.000Z",
        fetch: async (input) => {
          if (String(input).includes("/v1/search-orchestration/shadow/run")) {
            return workerStatus
              ? new Response(JSON.stringify({ error: "unavailable" }), { status: workerStatus })
              : new Response(JSON.stringify({ handle: "run-local-1", companies: [], providerOutcomes: [], tradeSnapshots: [] }), { status: 200 })
          }
          if (String(input).includes("/v1/search-orchestration/shadow/persist")) return new Response(JSON.stringify({ ok: true }), { status: 200 })
          return new Response(JSON.stringify({ data: [[]] }), { status: 200 })
        },
      })
      const response = await runtime.handle(apiRequest("/api/v1/search-jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "runtime-local-invariance" },
        body: JSON.stringify({ query: "tire businesses in Chicago", limit: 2 }),
      }))
      await new Promise((resolve) => setTimeout(resolve, 0))
      return { status: response.status, body: await response.text() }
    }

    const baseline = await responseFor()
    expect(await responseFor()).toEqual(baseline)
    expect(await responseFor(503)).toEqual(baseline)
  })

  it("injects the configured V2 runner so enabled legacy requests dispatch shadow work", async () => {
    const run = vi.fn(async () => undefined)
    const runtime = createSearchLeadsRuntime({
      repositoryFactory: createInMemorySearchLeadsRepositoryFactory(),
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
      repositoryFactory: createInMemorySearchLeadsRepositoryFactory(),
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
      repositoryFactory: createInMemorySearchLeadsRepositoryFactory(),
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
      createdByUserId: "sales-a",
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

  it("selects isolated durable ImportYeti profile repositories for each resolved tenant", async () => {
    const profileFactory = createInMemoryImportYetiCompanyProfileRepositoryFactory()
    const fetch = vi.fn(async () => new Response(JSON.stringify({
      data: { title: "Tenant Scoped Supply", total_shipments: 3 },
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const runtime = createSearchLeadsRuntime({
      repositoryFactory: createInMemorySearchLeadsRepositoryFactory(),
      importYetiProfileRepositoryFactory: profileFactory,
      env: { TRADE_DATA_PROVIDER: "importyeti", IMPORTYETI_API_KEY: "test-only" },
      fetch,
      now: () => "2026-09-01T10:00:00.000Z",
      actorResolver: {
        async resolve(request) {
          const tenantId = request.headers.get("x-tenant") ?? "tenant-a"
          return { tenantId, userId: `sales-${tenantId}`, role: "sales" as const }
        },
      },
    })
    const detail = (tenantId: string) => runtime.handle(apiRequest("/api/v1/companies/tenant-scoped-supply/trade-detail", {
      headers: { "x-tenant": tenantId },
    }))

    const tenantAFirst = await detail("tenant-a")
    const tenantBFirst = await detail("tenant-b")
    const tenantARepeat = await detail("tenant-a")

    expect(tenantAFirst.status).toBe(200)
    expect(tenantBFirst.status).toBe(200)
    expect((await tenantARepeat.json() as { cacheState: string }).cacheState).toBe("durable_hit")
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("shares cached provider results across resolved tenants", async () => {
    const repositoryFactory = createInMemorySearchLeadsRepositoryFactory()
    const fetch = vi.fn(async () => new Response(JSON.stringify({
      data: [[{
        place_id: "maps-shared-1",
        name: "Little Rock HVAC Supply",
        full_address: "1200 Industrial Dr, Little Rock, AR 72201, United States",
        city: "Little Rock",
        state: "Arkansas",
        country: "United States",
        site: "https://littlerockhvacsupply.example",
        type: "HVAC distributor",
      }]],
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const runtime = createSearchLeadsRuntime({
      repositoryFactory,
      env: { LEAD_SEARCH_PROVIDER: "outscraper", OUTSCRAPER_API_KEY: "test-only" },
      fetch,
      now: () => "2026-08-24T04:00:00.000Z",
      actorResolver: {
        async resolve(request) {
          const tenantId = request.headers.get("x-tenant") ?? "tenant-a"
          return { tenantId, userId: `sales-${tenantId}`, role: "sales" as const }
        },
      },
    })
    const request = (tenantId: string, query: string) => runtime.handle(apiRequest("/api/v1/search-jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `${tenantId}-${query}`,
        "x-tenant": tenantId,
      },
      body: JSON.stringify({ query, limit: 1 }),
    }))

    const first = await request("tenant-a", "HVAC distributors in Little Rock Arkansas")
    const reused = await request("tenant-b", "Little Rock Arkansas HVAC distributor")

    expect(first.status).toBe(201)
    expect(reused.status).toBe(200)
    expect(fetch).toHaveBeenCalledTimes(1)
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
