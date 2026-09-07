import { describe, expect, it, vi } from "vitest"

import { QuotaError } from "@aivoya/database"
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

function growthRunQuotaStub() {
  return {
    reserve: vi.fn(async () => undefined),
    commit: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
  }
}

function growthRunPrismaStub() {
  const runRecords: Array<Record<string, unknown>> = []
  const stepRecords: Array<Record<string, unknown>> = []
  const runUpdates: Array<Record<string, unknown>> = []
  const stepUpdates: Array<Record<string, unknown>> = []
  const prisma = {
    growthRunRecord: {
      create: vi.fn(async (input: { data: Record<string, unknown> }) => {
        runRecords.push(input.data)
        return input.data
      }),
      update: vi.fn(async (input: { data: Record<string, unknown> }) => {
        runUpdates.push(input.data)
        return input.data
      }),
      findMany: vi.fn(async () => runRecords),
    },
    growthRunStepRecord: {
      createMany: vi.fn(async (input: { data: Array<Record<string, unknown>> }) => {
        stepRecords.push(...input.data)
        return { count: input.data.length }
      }),
      update: vi.fn(async (input: { data: Record<string, unknown> }) => {
        stepUpdates.push(input.data)
        return input.data
      }),
      findMany: vi.fn(async () => stepRecords),
    },
  }
  return {
    prisma: prisma as never,
    runRecords,
    stepRecords,
    runUpdates,
    stepUpdates,
    calls: prisma,
  }
}

function growthProductBody(productId = "product-a") {
  return {
    product: {
      productId,
      productName: "Industrial component",
      confidence: 80,
      summary: "Precision industrial component",
      knowledge: { facts: [], advantages: [], benefits: [], roles: [], scenarios: [], limits: [], credibility: [] },
    },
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
    const quota = growthRunQuotaStub()
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: fetchSpy,
      actorResolver: actorResolverForTenant("tenant-a"),
      quota,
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
    expect(quota.reserve).toHaveBeenCalledOnce()
    expect(quota.commit).toHaveBeenCalledOnce()
    expect(quota.release).not.toHaveBeenCalled()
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
      quota: growthRunQuotaStub(),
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
      quota: growthRunQuotaStub(),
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
      quota: growthRunQuotaStub(),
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
      quota: growthRunQuotaStub(),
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

  it.each([
    ["QUOTA_EXCEEDED", 429, "本期增长工作流额度已用尽，请联系管理员调整额度。"],
    ["QUOTA_BUCKET_NOT_FOUND", 403, "当前租户未开通增长工作流额度，请联系管理员开通。"],
    ["DATABASE_UNAVAILABLE", 503, "额度服务暂不可用，请稍后重试。"],
  ] as const)("maps quota reservation error %s without creating a run", async (code, status, message) => {
    const quota = growthRunQuotaStub()
    quota.reserve.mockRejectedValueOnce(code === "DATABASE_UNAVAILABLE" ? new Error("database details") : new QuotaError(code))
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: vi.fn(),
      actorResolver: actorResolverForTenant("tenant-a"),
      quota,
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

    expect(response.status).toBe(status)
    expect(await response.json()).toEqual({ ok: false, error: { message } })
    expect(context.runs.size).toBe(0)
    expect(quota.reserve).toHaveBeenCalledOnce()
  })

  it("releases the reservation when every model step fails", async () => {
    const quota = growthRunQuotaStub()
    const fetchSpy = vi.fn(async () => new Response("upstream failed", { status: 500 }))
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: fetchSpy,
      actorResolver: actorResolverForTenant("tenant-a"),
      quota,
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
    const created = await response.json() as { runId: string }

    let state: { status: string } | undefined
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const poll = await handleGrowthRunRequest(request(`/api/v1/growth-run/jobs/${created.runId}`), context)
      state = await poll.json() as { status: string }
      if (state.status === "failed") break
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    expect(state?.status).toBe("failed")
    expect(quota.release).toHaveBeenCalledOnce()
    expect(quota.commit).not.toHaveBeenCalled()
  })

  it("commits — not releases — when only some steps fail", async () => {
    // 单步失败不阻断链路，所以「有人失败」不等于这次运行没产出。若把整体状态判成
    // failed，一次八步里挂了一步的运行会整单退额度，而那几步的模型调用已经真实发生。
    const quota = growthRunQuotaStub()
    const fetchSpy = vi.fn(async () => new Response("upstream failed", { status: 500 }))
    fetchSpy.mockImplementationOnce(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: fetchSpy,
      actorResolver: actorResolverForTenant("tenant-a"),
      quota,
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
    const created = await response.json() as { runId: string }

    let state: { status: string; agents: Array<{ status: string }> } | undefined
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const poll = await handleGrowthRunRequest(request(`/api/v1/growth-run/jobs/${created.runId}`), context)
      state = await poll.json() as { status: string; agents: Array<{ status: string }> }
      if (state.status === "done" || state.status === "failed") break
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    // 前提：这一趟确实是「部分成功、部分失败」，否则这条测试测不到它想测的东西。
    expect(state?.agents.some((a) => a.status === "done")).toBe(true)
    expect(state?.agents.some((a) => a.status === "failed")).toBe(true)
    expect(state?.status).toBe("done")
    expect(quota.commit).toHaveBeenCalledOnce()
    expect(quota.release).not.toHaveBeenCalled()
  })

  it("keeps a done run done when quota commit fails", async () => {
    const quota = growthRunQuotaStub()
    quota.commit.mockRejectedValueOnce(new Error("ledger unavailable"))
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: fetchSpy,
      actorResolver: actorResolverForTenant("tenant-a"),
      quota,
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
    const created = await response.json() as { runId: string }

    let state: { status: string } | undefined
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const poll = await handleGrowthRunRequest(request(`/api/v1/growth-run/jobs/${created.runId}`), context)
      state = await poll.json() as { status: string }
      if (state.status === "done" || state.status === "failed") break
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    expect(state?.status).toBe("done")
    expect(quota.commit).toHaveBeenCalledOnce()
    expect(quota.release).not.toHaveBeenCalled()
  })
})

describe("growth-run persistence and history", () => {
  it("persists one run and eight steps at creation, with xiwei already done", async () => {
    let releaseFirstFetch!: () => void
    const firstFetchBlocked = new Promise<void>((resolve) => {
      releaseFirstFetch = resolve
    })
    const fetchSpy = vi.fn(async () => {
      await firstFetchBlocked
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } })
    })
    const persisted = growthRunPrismaStub()
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: fetchSpy,
      actorResolver: actorResolverForTenant("tenant-a"),
      quota: growthRunQuotaStub(),
      prisma: persisted.prisma,
    })

    const response = await handleGrowthRunRequest(request("/api/v1/growth-run/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(growthProductBody()),
    }), context)
    const created = await response.json() as { runId: string }

    expect(persisted.runRecords).toHaveLength(1)
    expect(persisted.runRecords[0]).toMatchObject({
      id: created.runId,
      tenantId: "tenant-a",
      actorId: "user-tenant-a",
      productId: "product-a",
      status: "running",
    })
    expect(persisted.stepRecords).toHaveLength(8)
    expect(persisted.stepRecords.find((step) => step.agentKey === "xiwei")).toMatchObject({
      runId: created.runId,
      stepIndex: 0,
      status: "done",
    })
    expect(persisted.stepRecords.filter((step) => step.status === "pending")).toHaveLength(7)

    // 析微不会再走 StepStarted / StepFinished，时间必须在创建时就补上——否则它永远
    // 不计入近 24h 成功，任务流里也只能显示 --:--:--。pending 的步骤则不该有时间。
    const xiweiStep = persisted.stepRecords.find((step) => step.agentKey === "xiwei")
    expect(xiweiStep?.finishedAt).toBeInstanceOf(Date)
    expect(xiweiStep?.startedAt).toBeInstanceOf(Date)
    for (const step of persisted.stepRecords.filter((s) => s.status === "pending")) {
      expect(step.finishedAt).toBeUndefined()
    }

    releaseFirstFetch()
  })

  it("records a failed step without stopping the remaining agents", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    fetchSpy.mockImplementationOnce(async () => new Response("upstream failed", { status: 500 }))
    const persisted = growthRunPrismaStub()
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: fetchSpy,
      actorResolver: actorResolverForTenant("tenant-a"),
      quota: growthRunQuotaStub(),
      prisma: persisted.prisma,
    })

    const response = await handleGrowthRunRequest(request("/api/v1/growth-run/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(growthProductBody()),
    }), context)
    const created = await response.json() as { runId: string }
    let state: { status: string } | undefined
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const poll = await handleGrowthRunRequest(request(`/api/v1/growth-run/jobs/${created.runId}`), context)
      state = await poll.json() as { status: string }
      if (state.status === "done" || state.status === "failed") break
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    const guanlanFinish = persisted.stepUpdates.findLast((update) => update.status === "failed")
    expect(guanlanFinish).toMatchObject({ status: "failed", finishedAt: expect.any(Date) })
    expect(guanlanFinish?.error).toEqual(expect.any(String))
    expect(persisted.stepUpdates.filter((update) => update.status === "done")).toHaveLength(6)
    expect(state?.status).toBe("done")
    expect(persisted.runUpdates.findLast((update) => update.finishedAt)).toMatchObject({ status: state?.status })
  })

  it("persists the final run status and keeps it unchanged when persistence fails", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    const persistenceError = new Error("database unavailable")
    const prisma = {
      growthRunRecord: {
        create: vi.fn().mockRejectedValue(persistenceError),
        update: vi.fn().mockRejectedValue(persistenceError),
        findMany: vi.fn(),
      },
      growthRunStepRecord: {
        createMany: vi.fn().mockRejectedValue(persistenceError),
        update: vi.fn().mockRejectedValue(persistenceError),
        findMany: vi.fn(),
      },
    } as never
    const context = createGrowthRunContext({
      env: { OPENAI_API_KEY: "openai_test" },
      fetch: fetchSpy,
      actorResolver: actorResolverForTenant("tenant-a"),
      quota: growthRunQuotaStub(),
      prisma,
    })

    const response = await handleGrowthRunRequest(request("/api/v1/growth-run/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(growthProductBody()),
    }), context)
    const created = await response.json() as { ok: boolean; runId: string }
    expect(response.status).toBe(200)
    expect(created.ok).toBe(true)
    expect(context.runs.get(created.runId)?.status).toBe("running")

    let state: { status: string } | undefined
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const poll = await handleGrowthRunRequest(request(`/api/v1/growth-run/jobs/${created.runId}`), context)
      state = await poll.json() as { status: string }
      if (state.status === "done" || state.status === "failed") break
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    expect(state?.status).toBe("done")
    expect(context.runs.get(created.runId)?.status).toBe("done")
    expect(context.runs.get(created.runId)?.agents.every((agent) => agent.status === "done")).toBe(true)
  })

  it("lists only the actor tenant's runs and clamps limit to fifty", async () => {
    const tenantARuns = Array.from({ length: 60 }, (_, index) => ({
      id: `run-${index}`,
      productId: `product-${index}`,
      productName: `Product ${index}`,
      status: "done",
      startedAt: new Date(`2026-09-06T00:${String(index % 60).padStart(2, "0")}:00.000Z`),
      finishedAt: new Date(`2026-09-06T01:${String(index % 60).padStart(2, "0")}:00.000Z`),
    }))
    const actorResolver = {
      resolve: vi.fn(async (request: Request) => {
        const tenantId = request.headers.get("x-test-tenant") ?? "tenant-a"
        return { tenantId, userId: `user-${tenantId}`, role: "sales" as const }
      }),
    }
    const runFindMany = vi.fn(async (input: { where: { tenantId: string }; take: number }) =>
      input.where.tenantId === "tenant-a" ? tenantARuns.slice(0, input.take) : [])
    const stepFindMany = vi.fn(async (input: { where: { tenantId: string } }) =>
      input.where.tenantId === "tenant-a"
        ? [{
            runId: "run-0",
            agentKey: "xiwei",
            status: "done",
            summary: "已完成产品分析。",
            startedAt: null,
            finishedAt: new Date("2026-09-06T01:00:00.000Z"),
            error: "provider secret should not be returned",
          }]
        : [])
    const prisma = {
      growthRunRecord: {
        findMany: runFindMany,
      },
      growthRunStepRecord: {
        findMany: stepFindMany,
      },
    } as never
    const context = createGrowthRunContext({
      actorResolver,
      quota: growthRunQuotaStub(),
      prisma,
    })

    const response = await handleGrowthRunRequest(request("/api/v1/growth-run/runs?limit=999", {
      headers: { "x-test-tenant": "tenant-a" },
    }), context)
    const body = await response.json() as { runs: Array<{ steps: Array<Record<string, unknown>> }> }
    expect(response.status).toBe(200)
    expect(runFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: "tenant-a" },
      take: 50,
    }))
    expect(body.runs).toHaveLength(50)
    expect(body.runs[0]?.steps[0]).toEqual({
      agentKey: "xiwei",
      status: "done",
      summary: "已完成产品分析。",
      startedAt: null,
      finishedAt: "2026-09-06T01:00:00.000Z",
    })
    expect(JSON.stringify(body)).not.toContain("provider secret")

    const otherTenantResponse = await handleGrowthRunRequest(request("/api/v1/growth-run/runs", {
      headers: { "x-test-tenant": "tenant-b" },
    }), context)
    expect(otherTenantResponse.status).toBe(200)
    expect((await otherTenantResponse.json()).runs).toEqual([])
    expect(runFindMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { tenantId: "tenant-b" }, take: 10 }))
    expect(stepFindMany).toHaveBeenCalledTimes(1)
  })
})

describe("growth-run Agent stats", () => {
  it("scopes stats to the actor tenant and returns all eight Agent keys", async () => {
    const rows = [
      {
        tenantId: "tenant-a",
        agentKey: "xiwei",
        status: "done",
        summary: "今天完成产品分析",
        startedAt: new Date("2026-09-07T09:00:00+08:00"),
        finishedAt: new Date("2026-09-07T09:01:00+08:00"),
      },
      {
        tenantId: "tenant-a",
        agentKey: "lieying",
        status: "failed",
        summary: "买家搜索失败",
        startedAt: new Date("2026-09-07T10:00:00+08:00"),
        finishedAt: new Date("2026-09-07T10:02:00+08:00"),
      },
      {
        tenantId: "tenant-a",
        agentKey: "zhibi",
        status: "running",
        summary: null,
        startedAt: new Date("2026-09-07T14:00:00+08:00"),
        finishedAt: null,
      },
      {
        tenantId: "tenant-a",
        agentKey: "guanlan",
        status: "done",
        summary: "超过 24 小时的旧记录",
        startedAt: new Date("2026-09-05T10:00:00+08:00"),
        finishedAt: new Date("2026-09-05T10:01:00+08:00"),
      },
      {
        tenantId: "tenant-b",
        agentKey: "xiwei",
        status: "done",
        summary: "其他租户记录",
        startedAt: new Date("2026-09-07T09:00:00+08:00"),
        finishedAt: new Date("2026-09-07T09:01:00+08:00"),
      },
    ]
    const findMany = vi.fn(async (input: { where: { tenantId: string } }) =>
      rows.filter((row) => row.tenantId === input.where.tenantId),
    )
    const context = createGrowthRunContext({
      now: () => "2026-09-07T15:00:00+08:00",
      actorResolver: actorResolverForTenant("tenant-a"),
      quota: growthRunQuotaStub(),
      prisma: { growthRunStepRecord: { findMany } } as never,
    })

    const response = await handleGrowthRunRequest(request("/api/v1/growth-run/agent-stats"), context)
    const body = await response.json() as {
      agents: Array<{ agentKey: string; running: number; succeededLast24Hours: number; failedLast24Hours: number; latest: { summary: string | null } | null }>
      today: { executionCount: number; successRate: number | null; averageDurationMs: number | null }
      running: number
    }

    expect(response.status).toBe(200)
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: "tenant-a" } }))
    expect(body.agents.map((agent) => agent.agentKey)).toEqual([
      "xiwei", "guanlan", "lieying", "zhiyin", "zhibi", "shouheng", "feishu", "fupan",
    ])
    expect(body.agents.find((agent) => agent.agentKey === "xiwei")).toMatchObject({
      running: 0,
      succeededLast24Hours: 1,
      failedLast24Hours: 0,
      latest: { summary: "今天完成产品分析" },
    })
    expect(body.agents.find((agent) => agent.agentKey === "lieying")).toMatchObject({
      succeededLast24Hours: 0,
      failedLast24Hours: 1,
      latest: { summary: "买家搜索失败" },
    })
    expect(body.agents.find((agent) => agent.agentKey === "zhibi")).toMatchObject({ running: 1, latest: { summary: null } })
    expect(body.agents.find((agent) => agent.agentKey === "fupan")).toEqual({
      agentKey: "fupan",
      running: 0,
      succeededLast24Hours: 0,
      failedLast24Hours: 0,
      latest: null,
    })
    expect(body.running).toBe(1)
    expect(body.today).toMatchObject({ executionCount: 2, successRate: 0.5, averageDurationMs: 90_000 })

    const otherTenantResponse = await handleGrowthRunRequest(request("/api/v1/growth-run/agent-stats"), {
      ...context,
      actorResolver: actorResolverForTenant("tenant-b"),
    })
    const otherTenantBody = await otherTenantResponse.json() as typeof body
    expect(otherTenantResponse.status).toBe(200)
    expect(otherTenantBody.agents.find((agent) => agent.agentKey === "xiwei")).toMatchObject({
      succeededLast24Hours: 1,
      latest: { summary: "其他租户记录" },
    })
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { tenantId: "tenant-b" } }))
  })

  it("returns null daily metrics when the tenant has no steps today", async () => {
    const context = createGrowthRunContext({
      now: () => "2026-09-07T15:00:00+08:00",
      actorResolver: actorResolverForTenant("tenant-empty"),
      quota: growthRunQuotaStub(),
      prisma: { growthRunStepRecord: { findMany: vi.fn(async () => []) } } as never,
    })

    const response = await handleGrowthRunRequest(request("/api/v1/growth-run/agent-stats"), context)
    const body = await response.json() as { today: { executionCount: number; successRate: number | null; averageDurationMs: number | null } }
    expect(response.status).toBe(200)
    expect(body.today).toEqual({ executionCount: 0, successRate: null, averageDurationMs: null })
  })
})
