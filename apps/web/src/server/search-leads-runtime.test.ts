import { describe, expect, it, vi } from "vitest"

import { createSearchLeadsRuntime, isSearchLeadsApiPath } from "./search-leads-runtime"
import { AuthRequiredError } from "./request-actor"
import { createInMemorySearchLeadsRepositoryFactory } from "./search-leads-api"
import { createInMemoryImportYetiCompanyProfileRepositoryFactory } from "./importyeti-company-profile-repository"

function apiRequest(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

describe("Task 3 search leads runtime", () => {
  it("登录失效回 401 而不是 500，不把认证问题说成服务故障", async () => {
    // 这条 catch 原先不分青红皂白：AuthRequiredError 被裹成 500「客户搜索服务暂时不可用」，
    // 于是"你的登录过期了"被说成"系统挂了"——用户会去刷新、重试、报障，唯独不会重新登录，
    // 前端也无从判断该跳登录页还是提示稍后再试。线上实测该路由族未认证时全部 500，
    // 而 canonical 的 /api/v1/products 同样情况返回 401。
    const runtime = createSearchLeadsRuntime({
      repositoryFactory: { forTenant: () => { throw new Error("不该走到仓储层") } } as never,
      actorResolver: { async resolve() { throw new AuthRequiredError() } },
    })

    const response = await runtime.handle(apiRequest("/api/v1/leads"))

    expect(response.status).toBe(401)
    expect((await response.json() as { error: { code: string } }).error.code).toBe("unauthorized")
  })

  it("真正的故障仍然回 500，不被误报成登录问题", async () => {
    // 反向守住：别为了修上一条就把所有异常都当成认证失败，那会让真故障变得不可见。
    const runtime = createSearchLeadsRuntime({
      repositoryFactory: { forTenant: () => { throw new Error("数据库连接断了") } } as never,
      actorResolver: {
        async resolve() { return { tenantId: "t", userId: "u", role: "sales" as const } },
      },
    })

    const response = await runtime.handle(apiRequest("/api/v1/leads"))

    expect(response.status).toBe(500)
    expect((await response.json() as { error: { code: string } }).error.code).toBe("unavailable")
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
