import { describe, expect, it } from "vitest"

import { createSearchLeadsRuntime, isSearchLeadsApiPath } from "./search-leads-runtime"
import { createInMemorySearchLeadsRepositoryFactory } from "./search-leads-api"

function apiRequest(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

describe("Task 3 search leads runtime", () => {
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
