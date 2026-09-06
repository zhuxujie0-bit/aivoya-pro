import { describe, expect, it, vi } from "vitest"

import { createGrowthRunContext, handleGrowthRunRequest } from "./growth-run-api"

function request(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

function actorResolverForTenant(tenantId: string) {
  return {
    resolve: vi.fn(async () => ({
      tenantId,
      userId: `user-${tenantId}`,
      role: "sales" as const,
    })),
  }
}

describe("growth-run buyer discovery", () => {
  it("initializes the tail agents as pending and executes the complete growth chain", async () => {
    let releaseFirstFetch!: () => void
    const firstFetchBlocked = new Promise<void>((resolve) => {
      releaseFirstFetch = resolve
    })
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    fetchSpy.mockImplementationOnce(async () => {
      await firstFetchBlocked
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } })
    })
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: fetchSpy,
      actorResolver: actorResolverForTenant("tenant-a"),
    })

    const createResponse = await handleGrowthRunRequest(request("/api/v1/growth-run/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        product: {
          productName: "Industrial component",
          confidence: 80,
          summary: "Precision industrial component",
          knowledge: { facts: [], advantages: [], benefits: [], roles: [], scenarios: [], limits: [], credibility: [] },
        },
      }),
    }), context)
    const created = await createResponse.json() as { runId: string }

    const initialPoll = await handleGrowthRunRequest(request(`/api/v1/growth-run/jobs/${created.runId}`), context)
    const initialState = await initialPoll.json() as { agents: Array<{ key: string; status: string }> }
    expect(initialState.agents.some(({ status }) => status === "unavailable")).toBe(false)
    expect(initialState.agents
      .filter(({ key }) => ["zhibi", "shouheng", "feishu", "fupan"].includes(key))
      .every(({ status }) => status === "pending"))
      .toBe(true)

    releaseFirstFetch()

    let state: { status: string; agents: Array<{ key: string; status: string; output?: unknown }> } | undefined
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const poll = await handleGrowthRunRequest(request(`/api/v1/growth-run/jobs/${created.runId}`), context)
      state = await poll.json() as { status: string; agents: Array<{ key: string; status: string; output?: unknown }> }
      if (state.status === "done" || state.status === "failed") break
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    expect(state).toBeDefined()
    expect(state!.agents).toHaveLength(8)
    expect(state!.agents.some(({ status }) => status === "unavailable")).toBe(false)
    expect(state!.agents
      .filter(({ key }) => ["zhibi", "shouheng", "feishu", "fupan"].includes(key))
      .every(({ status, output }) => status === "done" && output !== undefined))
      .toBe(true)
  })

  it("forwards the originating session to the internal buyer search", async () => {
    const sessionCookie = "aivoya_session=production-session"
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith("/api/v1/search-jobs")) {
        const cookie = new Headers(init?.headers).get("cookie")
        if (cookie !== sessionCookie) {
          return new Response(JSON.stringify({ ok: false, error: { code: "unavailable" } }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          })
        }
        return new Response(JSON.stringify({
          ok: true,
          results: [{
            id: "buyer-real-1",
            company: {
              name: "Real Industrial Buyer",
              country: "United States",
              category: "Industrial distributor",
              website: "https://real-buyer.example",
            },
            scores: { priority: 88 },
          }],
        }), { status: 201, headers: { "Content-Type": "application/json" } })
      }

      const body = JSON.parse(String(init?.body)) as {
        messages?: Array<{ role: string; content: string }>
      }
      const system = body.messages?.find((message) => message.role === "system")?.content ?? ""
      const content = system.includes("B2B 采购检索专家")
        ? { terms: ["industrial parts distributor"] }
        : system.includes("观澜")
          ? {
              targetMarkets: [{ country: "United States", reason: "market fit" }],
              buyerArchetypes: [],
              searchKeywords: ["industrial parts"],
              timingSignals: [],
            }
          : { buyers: [{ company: "Model Guess", country: "United States" }] }
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(content) } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } })
    })
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: fetchSpy,
      now: () => "2026-08-19T02:00:00.000Z",
      actorResolver: actorResolverForTenant("tenant-a"),
    })

    const createResponse = await handleGrowthRunRequest(request("/api/v1/growth-run/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: sessionCookie },
      body: JSON.stringify({
        product: {
          productName: "Industrial component",
          confidence: 80,
          summary: "Precision industrial component",
          knowledge: {
            facts: ["Made to drawing"],
            advantages: ["Precision"],
            benefits: ["Stable supply"],
            roles: ["Distributor"],
            scenarios: ["Industrial sourcing"],
            limits: [],
            credibility: ["Technical drawing"],
          },
        },
      }),
    }), context)
    const created = await createResponse.json() as { runId: string }

    let lieying: { status: string; output?: Record<string, unknown> } | undefined
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const poll = await handleGrowthRunRequest(request(`/api/v1/growth-run/jobs/${created.runId}`), context)
      const state = await poll.json() as {
        agents: Array<{ key: string; status: string; output?: Record<string, unknown> }>
      }
      lieying = state.agents.find((agent) => agent.key === "lieying")
      if (lieying?.status === "done") break
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    expect(lieying?.output).toMatchObject({
      source: "apollo-live",
      buyers: [expect.objectContaining({ company: "Real Industrial Buyer" })],
    })
  })

  it("requests discovery-only buyer searches so optional enrichment cannot block Hunter", async () => {
    const searchBodies: Array<Record<string, unknown>> = []
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith("/api/v1/search-jobs")) {
        searchBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        return new Response(JSON.stringify({
          ok: true,
          results: Array.from({ length: 30 }, (_, index) => ({
            id: `buyer-${searchBodies.length}-${index}`,
            company: {
              name: `Buyer ${searchBodies.length}-${index}`,
              country: "United States",
              category: "Industrial distributor",
              website: `https://buyer-${searchBodies.length}-${index}.example`,
            },
            scores: { priority: 70 },
          })),
        }), { status: 201, headers: { "Content-Type": "application/json" } })
      }

      const body = JSON.parse(String(init?.body)) as {
        messages?: Array<{ role: string; content: string }>
      }
      const system = body.messages?.find((message) => message.role === "system")?.content ?? ""
      const content = system.includes("B2B 采购检索专家")
        ? { terms: ["industrial parts distributor", "industrial components importer"] }
        : system.includes("观澜")
          ? {
              targetMarkets: [{ country: "United States", reason: "market fit" }],
              buyerArchetypes: [],
              searchKeywords: ["industrial parts"],
              timingSignals: [],
            }
          : {}
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(content) } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } })
    })
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: fetchSpy,
      now: () => "2026-08-19T02:00:00.000Z",
      actorResolver: actorResolverForTenant("tenant-a"),
    })

    const createResponse = await handleGrowthRunRequest(request("/api/v1/growth-run/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        product: {
          productName: "Industrial component",
          confidence: 80,
          summary: "Precision industrial component",
          knowledge: {
            facts: ["Made to drawing"],
            advantages: ["Precision"],
            benefits: ["Stable supply"],
            roles: ["Distributor"],
            scenarios: ["Industrial sourcing"],
            limits: [],
            credibility: ["Technical drawing"],
          },
        },
      }),
    }), context)
    const created = await createResponse.json() as { runId: string }

    for (let attempt = 0; attempt < 50; attempt += 1) {
      const poll = await handleGrowthRunRequest(request(`/api/v1/growth-run/jobs/${created.runId}`), context)
      const state = await poll.json() as { agents: Array<{ key: string; status: string }> }
      if (state.agents.find((agent) => agent.key === "lieying")?.status === "done") break
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    expect(searchBodies.length).toBeGreaterThan(0)
    expect(searchBodies.every((body) => body.detailLevel === "discovery")).toBe(true)
  })

  it("returns the same 404 for a different tenant as for a missing run", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const actorResolver = {
      resolve: vi.fn(async (request: Request) => {
        const tenantId = request.headers.get("x-test-tenant") ?? "tenant-a"
        return { tenantId, userId: `user-${tenantId}`, role: "sales" as const }
      }),
    }
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: fetchSpy,
      actorResolver,
    })

    const createResponse = await handleGrowthRunRequest(request("/api/v1/growth-run/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-tenant": "tenant-a" },
      body: JSON.stringify({
        product: {
          productName: "Industrial component",
          confidence: 80,
          summary: "Precision industrial component",
          knowledge: { facts: [], advantages: [], benefits: [], roles: [], scenarios: [], limits: [], credibility: [] },
        },
      }),
    }), context)
    const created = await createResponse.json() as { runId: string }

    const otherTenantResponse = await handleGrowthRunRequest(request(
      `/api/v1/growth-run/jobs/${created.runId}`,
      { headers: { "x-test-tenant": "tenant-b" } },
    ), context)
    const missingResponse = await handleGrowthRunRequest(request(
      "/api/v1/growth-run/jobs/does-not-exist",
      { headers: { "x-test-tenant": "tenant-a" } },
    ), context)

    expect(otherTenantResponse.status).toBe(404)
    expect(await otherTenantResponse.json()).toEqual(await missingResponse.json())
  })

  it("rejects creation when the actor has no tenant id", async () => {
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: vi.fn(),
      actorResolver: actorResolverForTenant(""),
    })

    const response = await handleGrowthRunRequest(request("/api/v1/growth-run/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        product: {
          productName: "Industrial component",
          confidence: 80,
          summary: "Precision industrial component",
          knowledge: { facts: [], advantages: [], benefits: [], roles: [], scenarios: [], limits: [], credibility: [] },
        },
      }),
    }), context)

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({
      ok: false,
      error: { message: "未识别到有效登录租户，无法创建增长工作流。" },
    })
  })
})
