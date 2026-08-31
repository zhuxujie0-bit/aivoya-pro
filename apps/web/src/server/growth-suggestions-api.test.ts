import { describe, expect, it, vi } from "vitest"

import {
  createGrowthSuggestionsContext,
  handleGrowthSuggestionsRequest,
  isGrowthSuggestionsApiPath,
  type GrowthSuggestionsContext,
} from "./growth-suggestions-api"
import type { ActorResolver } from "./request-actor"

const NOW = "2026-08-31T00:00:00.000Z"
const RECENT = "2026-08-29T00:00:00.000Z" // 近 30 天内
const OLD = "2026-06-01T00:00:00.000Z" // 30 天以前

function request(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

function resolverFor(tenantId: string | null): ActorResolver {
  return {
    async resolve() {
      if (!tenantId) throw new Error("no actor")
      return { tenantId }
    },
  }
}

interface SnapshotSources {
  campaigns?: unknown
  conversations?: unknown
  leads?: unknown
  suggestions?: unknown
}

/** 构造一个按 URL 分流的 fetch mock：campaigns / conversations / leads / OpenAI。 */
function makeFetch(sources: SnapshotSources, options: {
  onOpenAi?: (body: Record<string, unknown>) => void
  failCampaigns?: boolean
} = {}) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const jsonResponse = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

    if (url.includes("/api/v1/campaigns")) {
      if (options.failCampaigns) return jsonResponse({ ok: false }, 500)
      return jsonResponse({ ok: true, campaigns: sources.campaigns ?? [] })
    }
    if (url.includes("/api/v1/conversations")) {
      return jsonResponse({ ok: true, conversations: sources.conversations ?? [] })
    }
    if (url.includes("/api/v1/leads")) {
      return jsonResponse({ ok: true, summary: sources.leads ?? null })
    }
    if (url.includes("/chat/completions")) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      options.onOpenAi?.(body)
      const content = JSON.stringify({ suggestions: sources.suggestions ?? [] })
      return jsonResponse({ choices: [{ message: { content } }] })
    }
    return jsonResponse({ ok: false }, 404)
  })
}

const FULL_SOURCES: SnapshotSources = {
  campaigns: [
    { name: "德国座椅系统", status: "running", metrics: { sent: 200, replied: 24 } },
    { name: "北美内饰件", status: "paused", metrics: { sent: 100, replied: 4 } },
  ],
  conversations: [
    { intent: "询盘", lastMessageAt: RECENT, unread: 1, customer: { country: "德国" }, messages: [{ direction: "incoming" }] },
    { intent: "要资料", lastMessageAt: RECENT, salesCategory: "customer_buyer", customer: { country: "美国" }, messages: [{ direction: "incoming" }, { direction: "outgoing" }] },
    { intent: "询盘", lastMessageAt: OLD, customer: { country: "法国" }, messages: [] }, // 应被 30 天窗口剔除
  ],
  leads: { leadCount: 120, pendingCount: 30, highRiskCount: 5, fullyVerifiedCount: 62, verificationPassRate: 0.8 },
}

function contextWith(overrides: {
  tenantId?: string | null
  fetch?: typeof fetch
  apiKey?: string | null
  now?: string
}): GrowthSuggestionsContext {
  return createGrowthSuggestionsContext({
    env: overrides.apiKey === null ? {} : { OPENAI_API_KEY: overrides.apiKey ?? "openai_test" },
    ...(overrides.fetch ? { fetch: overrides.fetch } : {}),
    now: () => overrides.now ?? NOW,
    actorResolver: resolverFor(overrides.tenantId === undefined ? "tenant-1" : overrides.tenantId),
  })
}

describe("isGrowthSuggestionsApiPath", () => {
  it("matches the collection and generate paths only", () => {
    expect(isGrowthSuggestionsApiPath("/api/v1/growth-suggestions")).toBe(true)
    expect(isGrowthSuggestionsApiPath("/api/v1/growth-suggestions/generate")).toBe(true)
    expect(isGrowthSuggestionsApiPath("/api/v1/growth-suggestions/other")).toBe(false)
    expect(isGrowthSuggestionsApiPath("/api/v1/campaigns")).toBe(false)
  })
})

describe("GET /api/v1/growth-suggestions", () => {
  it("returns an empty stale batch when nothing is cached", async () => {
    const context = contextWith({})
    const response = await handleGrowthSuggestionsRequest(request("/api/v1/growth-suggestions"), context)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, generatedAt: null, stale: true, suggestions: [] })
  })

  it("returns 401 when no tenant can be resolved", async () => {
    const context = contextWith({ tenantId: null })
    const response = await handleGrowthSuggestionsRequest(request("/api/v1/growth-suggestions"), context)
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ ok: false })
  })
})

describe("POST /api/v1/growth-suggestions/generate", () => {
  it("returns 503 with an empty batch when OpenAI is not configured", async () => {
    const context = contextWith({ apiKey: null })
    const response = await handleGrowthSuggestionsRequest(
      request("/api/v1/growth-suggestions/generate", { method: "POST" }),
      context,
    )
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ ok: false, suggestions: [] })
  })

  it("caches an empty batch (no fabrication) when there is no real data in the window", async () => {
    const fetchSpy = makeFetch({ campaigns: [], conversations: [], leads: null })
    const context = contextWith({ fetch: fetchSpy })
    const response = await handleGrowthSuggestionsRequest(
      request("/api/v1/growth-suggestions/generate", { method: "POST" }),
      context,
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, generatedAt: NOW, stale: false, suggestions: [] })
    // OpenAI 不应被调用（快照为空直接短路）。
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes("/chat/completions"))).toBe(false)
  })

  it("feeds a real snapshot to 复盘 and returns validated suggestions", async () => {
    let openAiBody: Record<string, unknown> | undefined
    const suggestions = [
      {
        type: "线索补全", title: "补全 30 条缺邮箱线索", desc: "待验证线索较多，补全后可直接触达",
        dataPoint: "待验证线索 30 条 / 共 120 条", evidenceCount: 2,
        primaryLabel: "去补全", primaryRoute: "/search", secondaryLabel: "忽略", secondaryAction: "dismiss",
      },
    ]
    const fetchSpy = makeFetch({ ...FULL_SOURCES, suggestions }, {
      onOpenAi: (body) => { openAiBody = body },
    })
    const context = contextWith({ fetch: fetchSpy })

    const response = await handleGrowthSuggestionsRequest(
      request("/api/v1/growth-suggestions/generate", { method: "POST", headers: { Cookie: "aivoya_session=s" } }),
      context,
    )
    expect(response.status).toBe(200)
    const body = await response.json() as { ok: boolean; suggestions: Array<Record<string, unknown>> }
    expect(body.ok).toBe(true)
    expect(body.suggestions).toHaveLength(1)
    expect(body.suggestions[0]).toMatchObject({ id: "gs-1", type: "线索补全", primaryRoute: "/search", evidenceCount: 2 })

    // Prompt 组装：system 用复盘人设，user 带真实快照数字。
    const messages = openAiBody?.messages as Array<{ role: string; content: string }>
    const system = messages.find((m) => m.role === "system")?.content ?? ""
    const user = messages.find((m) => m.role === "user")?.content ?? ""
    expect(system).toContain("复盘")
    expect(user).toContain('"leadCount":120')
    expect(user).toContain('"pendingCount":30')
    // 综合回复率 = (24+4)/(200+100) = 9.3%
    expect(user).toContain('"replyRatePct":9.3')
    // 30 天窗口：只计入 2 条会话（法国那条被剔除）。
    expect(user).toContain('"count":2')

    // 转发了登录 Cookie 做自调用。
    const campaignsCall = fetchSpy.mock.calls.find(([u]) => String(u).includes("/api/v1/campaigns"))
    expect(new Headers(campaignsCall?.[1]?.headers).get("cookie")).toBe("aivoya_session=s")
  })

  it("drops invalid entries, clamps evidenceCount, and caps the batch", async () => {
    const suggestions = [
      { type: "无效类型", title: "x", desc: "y", dataPoint: "z", primaryRoute: "/search" }, // 非法 type → 丢弃
      { type: "内容优化", title: "有效", desc: "d", dataPoint: "回复率 9.3%", primaryRoute: "/bogus" }, // 非法 route → 丢弃
      { type: "内容优化", title: "保留", desc: "d", dataPoint: "回复率 9.3%", primaryRoute: "/campaigns", evidenceCount: 99 },
    ]
    const fetchSpy = makeFetch({ ...FULL_SOURCES, suggestions })
    const context = contextWith({ fetch: fetchSpy })
    const response = await handleGrowthSuggestionsRequest(
      request("/api/v1/growth-suggestions/generate", { method: "POST" }),
      context,
    )
    const body = await response.json() as { suggestions: Array<Record<string, unknown>> }
    expect(body.suggestions).toHaveLength(1)
    expect(body.suggestions[0]).toMatchObject({ title: "保留", type: "内容优化", primaryRoute: "/campaigns", evidenceCount: 3 })
  })

  it("degrades gracefully when one source fails", async () => {
    const suggestions = [
      { type: "线索补全", title: "t", desc: "d", dataPoint: "待验证 30 条", evidenceCount: 1, primaryRoute: "/search", primaryLabel: "去", secondaryLabel: "忽略", secondaryAction: "dismiss" },
    ]
    let openAiBody: Record<string, unknown> | undefined
    const fetchSpy = makeFetch({ ...FULL_SOURCES, suggestions }, {
      failCampaigns: true,
      onOpenAi: (body) => { openAiBody = body },
    })
    const context = contextWith({ fetch: fetchSpy })
    const response = await handleGrowthSuggestionsRequest(
      request("/api/v1/growth-suggestions/generate", { method: "POST" }),
      context,
    )
    expect(response.status).toBe(200)
    const user = (openAiBody?.messages as Array<{ role: string; content: string }>).find((m) => m.role === "user")?.content ?? ""
    // campaigns 维度被剔除，其余仍在。
    expect(user).toContain('"campaigns":null')
    expect(user).toContain('"leadCount":120')
  })

  it("caches per tenant and GET reads the freshly generated batch back", async () => {
    const suggestions = [
      { type: "线索补全", title: "t", desc: "d", dataPoint: "待验证 30 条", evidenceCount: 1, primaryRoute: "/search", primaryLabel: "去", secondaryLabel: "忽略", secondaryAction: "dismiss" },
    ]
    const context = contextWith({ fetch: makeFetch({ ...FULL_SOURCES, suggestions }) })

    // tenant-1 生成 → GET 命中
    await handleGrowthSuggestionsRequest(request("/api/v1/growth-suggestions/generate", { method: "POST" }), context)
    const get1 = await handleGrowthSuggestionsRequest(request("/api/v1/growth-suggestions"), context)
    const body1 = await get1.json() as { suggestions: unknown[]; generatedAt: string; stale: boolean }
    expect(body1.suggestions).toHaveLength(1)
    expect(body1.generatedAt).toBe(NOW)
    expect(body1.stale).toBe(false)

    // 另一租户共享同一 context.cache，但键不同 → 未命中，返回空。
    context.actorResolver = resolverFor("tenant-2")
    const get2 = await handleGrowthSuggestionsRequest(request("/api/v1/growth-suggestions"), context)
    expect(await get2.json()).toMatchObject({ suggestions: [], generatedAt: null })
  })

  it("appends /v1 to a host-root OPENAI_BASE_URL when calling OpenAI", async () => {
    const suggestions = [
      { type: "线索补全", title: "t", desc: "d", dataPoint: "待验证 30 条", evidenceCount: 1, primaryRoute: "/search", primaryLabel: "去", secondaryLabel: "忽略", secondaryAction: "dismiss" },
    ]
    let openAiUrl = ""
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const jr = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } })
      if (url.includes("/api/v1/campaigns")) return jr({ ok: true, campaigns: FULL_SOURCES.campaigns })
      if (url.includes("/api/v1/conversations")) return jr({ ok: true, conversations: FULL_SOURCES.conversations })
      if (url.includes("/api/v1/leads")) return jr({ ok: true, summary: FULL_SOURCES.leads })
      if (url.includes("/chat/completions")) { openAiUrl = url; return jr({ choices: [{ message: { content: JSON.stringify({ suggestions }) } }] }) }
      return jr({ ok: false }, 404)
    })
    const context = createGrowthSuggestionsContext({
      env: { OPENAI_API_KEY: "openai_test", OPENAI_BASE_URL: "https://api.openai.com" },
      fetch: fetchSpy,
      now: () => NOW,
      actorResolver: resolverFor("tenant-1"),
    })
    await handleGrowthSuggestionsRequest(request("/api/v1/growth-suggestions/generate", { method: "POST" }), context)
    // 主机根须补 /v1，避免 404。
    expect(openAiUrl).toBe("https://api.openai.com/v1/chat/completions")
  })

  it("does not double-append /v1 when OPENAI_BASE_URL already includes it", async () => {
    const suggestions = [
      { type: "线索补全", title: "t", desc: "d", dataPoint: "待验证 30 条", evidenceCount: 1, primaryRoute: "/search", primaryLabel: "去", secondaryLabel: "忽略", secondaryAction: "dismiss" },
    ]
    let openAiUrl = ""
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const jr = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } })
      if (url.includes("/api/v1/campaigns")) return jr({ ok: true, campaigns: FULL_SOURCES.campaigns })
      if (url.includes("/api/v1/conversations")) return jr({ ok: true, conversations: FULL_SOURCES.conversations })
      if (url.includes("/api/v1/leads")) return jr({ ok: true, summary: FULL_SOURCES.leads })
      if (url.includes("/chat/completions")) { openAiUrl = url; return jr({ choices: [{ message: { content: JSON.stringify({ suggestions }) } }] }) }
      return jr({ ok: false }, 404)
    })
    const context = createGrowthSuggestionsContext({
      env: { OPENAI_API_KEY: "openai_test", OPENAI_BASE_URL: "https://proxy.example/v1/" },
      fetch: fetchSpy,
      now: () => NOW,
      actorResolver: resolverFor("tenant-1"),
    })
    await handleGrowthSuggestionsRequest(request("/api/v1/growth-suggestions/generate", { method: "POST" }), context)
    expect(openAiUrl).toBe("https://proxy.example/v1/chat/completions")
  })

  it("keeps existing cache and reports a soft error when OpenAI fails", async () => {
    const suggestions = [
      { type: "线索补全", title: "t", desc: "d", dataPoint: "待验证 30 条", evidenceCount: 1, primaryRoute: "/search", primaryLabel: "去", secondaryLabel: "忽略", secondaryAction: "dismiss" },
    ]
    const context = contextWith({ fetch: makeFetch({ ...FULL_SOURCES, suggestions }) })
    // 先成功生成一批并缓存
    await handleGrowthSuggestionsRequest(request("/api/v1/growth-suggestions/generate", { method: "POST" }), context)

    // OpenAI 报错的 fetch
    const failingFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("/chat/completions")) return new Response("boom", { status: 500 })
      if (url.includes("/api/v1/campaigns")) return new Response(JSON.stringify({ ok: true, campaigns: FULL_SOURCES.campaigns }), { status: 200 })
      if (url.includes("/api/v1/conversations")) return new Response(JSON.stringify({ ok: true, conversations: FULL_SOURCES.conversations }), { status: 200 })
      if (url.includes("/api/v1/leads")) return new Response(JSON.stringify({ ok: true, summary: FULL_SOURCES.leads }), { status: 200 })
      return new Response(JSON.stringify({ ok: false }), { status: 404 })
    })
    context.fetch = failingFetch
    const response = await handleGrowthSuggestionsRequest(request("/api/v1/growth-suggestions/generate", { method: "POST" }), context)
    expect(response.status).toBe(502)
    const body = await response.json() as { ok: boolean; suggestions: unknown[] }
    expect(body.ok).toBe(false)
    // 保留既有缓存内容。
    expect(body.suggestions).toHaveLength(1)
  })
})
