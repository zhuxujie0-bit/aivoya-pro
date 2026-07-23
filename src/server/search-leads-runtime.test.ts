import { describe, expect, it } from "vitest"

import { createSearchLeadsRuntime, isSearchLeadsApiPath } from "./search-leads-runtime"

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
})
