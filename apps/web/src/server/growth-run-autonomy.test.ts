import { readFileSync } from "node:fs"

import { afterEach, describe, expect, it, vi } from "vitest"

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

function growthProductBody() {
  return {
    product: {
      productId: "product-a",
      productName: "Industrial component",
      confidence: 90,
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
  }
}

type AutonomyRecord = {
  id: string
  tenantId: string
  actorId: string
  status: string
  stopReason: string | null
  product: unknown
  intervalSeconds: number
  maxRounds: number
  maxBudgetMicros: bigint
  roundBudgetMicros: bigint
  maxContacts: number
  maxDurationSeconds: number
  roundsStarted: number
  roundsCompleted: number
  budgetReservedMicros: bigint
  contactsUsed: number
  startedAt: Date
  deadlineAt: Date
  nextRunAt: Date | null
  lastRunId: string | null
  stoppedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

function prismaStub() {
  const autonomies = new Map<string, AutonomyRecord>()
  const growthRunAutonomy = {
    findMany: vi.fn(async ({ where }: { where?: { status?: string } } = {}) =>
      [...autonomies.values()].filter((record) => !where?.status || record.status === where.status)),
    findUnique: vi.fn(async ({ where }: { where: { tenantId: string } }) =>
      autonomies.get(where.tenantId) ?? null),
    upsert: vi.fn(async (input: {
      where: { tenantId: string }
      create: Omit<AutonomyRecord, "id" | "createdAt" | "updatedAt">
      update: Partial<AutonomyRecord>
    }) => {
      const existing = autonomies.get(input.where.tenantId)
      const now = new Date()
      const record = existing
        ? { ...existing, ...input.update, updatedAt: now }
        : { ...input.create, id: `auto-${input.where.tenantId}`, createdAt: now, updatedAt: now }
      autonomies.set(input.where.tenantId, record as AutonomyRecord)
      return record
    }),
    update: vi.fn(async (input: {
      where: { tenantId: string }
      data: Partial<AutonomyRecord> & {
        roundsStarted?: { increment: number }
        roundsCompleted?: { increment: number }
        budgetReservedMicros?: { increment: bigint }
        contactsUsed?: { increment: number }
      }
    }) => {
      const existing = autonomies.get(input.where.tenantId)
      if (!existing) throw new Error("missing autonomy")
      const data = input.data
      const record: AutonomyRecord = {
        ...existing,
        ...data,
        roundsStarted: typeof data.roundsStarted === "object"
          ? existing.roundsStarted + data.roundsStarted.increment
          : data.roundsStarted ?? existing.roundsStarted,
        roundsCompleted: typeof data.roundsCompleted === "object"
          ? existing.roundsCompleted + data.roundsCompleted.increment
          : data.roundsCompleted ?? existing.roundsCompleted,
        budgetReservedMicros: typeof data.budgetReservedMicros === "object"
          ? existing.budgetReservedMicros + data.budgetReservedMicros.increment
          : data.budgetReservedMicros ?? existing.budgetReservedMicros,
        contactsUsed: typeof data.contactsUsed === "object"
          ? existing.contactsUsed + data.contactsUsed.increment
          : data.contactsUsed ?? existing.contactsUsed,
        updatedAt: new Date(),
      }
      autonomies.set(input.where.tenantId, record)
      return record
    }),
    updateMany: vi.fn(async (input: {
      where: { tenantId: string; status: string; nextRunAt: Date }
      data: Partial<AutonomyRecord> & {
        roundsStarted?: { increment: number }
        budgetReservedMicros?: { increment: bigint }
      }
    }) => {
      const existing = autonomies.get(input.where.tenantId)
      if (
        !existing
        || existing.status !== input.where.status
        || existing.nextRunAt?.getTime() !== input.where.nextRunAt.getTime()
      ) return { count: 0 }
      await growthRunAutonomy.update({ where: { tenantId: input.where.tenantId }, data: input.data })
      return { count: 1 }
    }),
  }
  const growthRunRecord = {
    create: vi.fn(async ({ data }: { data: unknown }) => data),
    update: vi.fn(async ({ data }: { data: unknown }) => data),
  }
  const growthRunStepRecord = {
    createMany: vi.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
    update: vi.fn(async ({ data }: { data: unknown }) => data),
  }
  return {
    prisma: { growthRunAutonomy, growthRunRecord, growthRunStepRecord } as never,
    autonomies,
  }
}

function providerFetch(options: { buyers?: Array<Record<string, unknown>> } = {}) {
  const buyers = options.buyers ?? [{
    id: "buyer-real-1",
    company: {
      name: "Real Industrial Buyer",
      country: "United States",
      category: "Industrial distributor",
      website: "https://real-buyer.example",
    },
    scores: { priority: 88 },
  }]
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/api/v1/search-jobs")) {
      return new Response(JSON.stringify({ ok: true, results: buyers }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      })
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
        : system.includes("知音")
          ? { scored: [{ company: "Real Industrial Buyer", score: 88 }] }
          : system.includes("执笔")
            ? { outreach: [{ channel: "email", subject: "Hello", body: "Evidence-based", citesEvidence: ["Made to drawing"] }] }
            : system.includes("守衡")
              ? { verdict: "pass", checks: [], blockers: [] }
              : system.includes("拾节")
                ? { plan: [{ channel: "email", audienceCount: 1, scheduleHint: "tomorrow", cadence: "once" }], note: "plan only" }
                : { loopSummary: "complete", expectedReplyRate: "unknown", nextActions: [] }
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(content) } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } })
  })
}

async function waitForState(
  context: ReturnType<typeof createGrowthRunContext>,
  predicate: (state: Record<string, unknown>) => boolean,
  timeoutMs = 3_000,
) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const response = await handleGrowthRunRequest(request("/api/v1/growth-run/autonomy"), context)
    const body = await response.json() as { autonomy?: Record<string, unknown> }
    if (body.autonomy && predicate(body.autonomy)) return body.autonomy
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error("autonomy state did not reach the expected condition")
}

function createHarness(options: { buyers?: Array<Record<string, unknown>> } = {}) {
  const database = prismaStub()
  const quota = {
    reserve: vi.fn(async () => undefined),
    commit: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
  }
  const context = createGrowthRunContext({
    env: { OPENAI_API_KEY: "openai_test" },
    fetch: providerFetch(options),
    actorResolver: actorResolverForTenant("tenant-a"),
    quota,
    prisma: database.prisma,
  })
  return { context, database, quota }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("growth-run autonomy", () => {
  it("使用宽松但有限的默认边界，并允许立即手动停止", async () => {
    const { context } = createHarness()
    const response = await handleGrowthRunRequest(request("/api/v1/growth-run/autonomy/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(growthProductBody()),
    }), context)
    const body = await response.json() as {
      autonomy: { boundaries: Array<{ label: string; limit: number }> }
    }
    expect(body.autonomy.boundaries).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "最大轮次", limit: 20 }),
      expect.objectContaining({ label: "最大预算", limit: 25 }),
      expect.objectContaining({ label: "最大联系人数", limit: 1000 }),
      expect.objectContaining({ label: "运行时长", limit: 28_800 }),
    ]))

    const stop = await handleGrowthRunRequest(request("/api/v1/growth-run/autonomy/stop", { method: "POST" }), context)
    expect(stop.status).toBe(200)
  })

  it.each([
    ["maxRounds", { maxRounds: 1, maxBudgetUsd: 100, maxContacts: 100, maxDurationSeconds: 60 }, "最大轮次"],
    ["maxBudget", { maxRounds: 5, maxBudgetUsd: 1.25, maxContacts: 100, maxDurationSeconds: 60 }, "最大预算"],
    ["maxContacts", { maxRounds: 5, maxBudgetUsd: 100, maxContacts: 1, maxDurationSeconds: 60 }, "最大联系人数"],
  ])("stops visibly at the %s boundary without exposing internal enum values", async (_name, boundaries, expectedBoundary) => {
    const { context } = createHarness()
    const response = await handleGrowthRunRequest(request("/api/v1/growth-run/autonomy/start", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: "session=demo" },
      body: JSON.stringify({ ...growthProductBody(), boundaries, intervalSeconds: 1 }),
    }), context)
    expect(response.status).toBe(200)

    const state = await waitForState(context, (value) => value.isRunning === false)
    expect(state.statusLabel).toBe("已停止")
    expect(state.triggeredBoundaryLabel).toBe(expectedBoundary)
    expect(state.stopReasonLabel).toContain(expectedBoundary)
    expect(JSON.stringify(state)).not.toMatch(/max_rounds|max_budget|max_contacts/)
  })

  it("达到总时长上限时停止，并返回中文边界文案", async () => {
    const { context } = createHarness()
    const response = await handleGrowthRunRequest(request("/api/v1/growth-run/autonomy/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...growthProductBody(),
        boundaries: { maxRounds: 5, maxBudgetUsd: 100, maxContacts: 100, maxDurationSeconds: 1 },
        intervalSeconds: 5,
      }),
    }), context)
    expect(response.status).toBe(200)

    const state = await waitForState(context, (value) => value.isRunning === false, 2_500)
    expect(state.triggeredBoundaryLabel).toBe("运行时长")
    expect(state.stopReasonLabel).toContain("运行时长")
  })

  it("手动停止不中断当前轮，但不再发起新轮次", async () => {
    let releaseGuanlan!: () => void
    const guanlanBlocked = new Promise<void>((resolve) => {
      releaseGuanlan = resolve
    })
    const { context, quota } = createHarness()
    const originalFetch = context.fetch!
    let blocked = false
    context.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).endsWith("/api/v1/search-jobs") && !blocked) {
        const body = JSON.parse(String(init?.body)) as { messages?: Array<{ role: string; content: string }> }
        const system = body.messages?.find((message) => message.role === "system")?.content ?? ""
        if (system.includes("观澜")) {
          blocked = true
          await guanlanBlocked
        }
      }
      return originalFetch(input, init)
    })

    await handleGrowthRunRequest(request("/api/v1/growth-run/autonomy/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...growthProductBody(),
        boundaries: { maxRounds: 3, maxBudgetUsd: 100, maxContacts: 100, maxDurationSeconds: 60 },
        intervalSeconds: 1,
      }),
    }), context)
    await waitForState(context, (value) => value.roundInProgress === true)

    const stopResponse = await handleGrowthRunRequest(request("/api/v1/growth-run/autonomy/stop", {
      method: "POST",
    }), context)
    expect(stopResponse.status).toBe(200)
    const prematureRestart = await handleGrowthRunRequest(request("/api/v1/growth-run/autonomy/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(growthProductBody()),
    }), context)
    expect(prematureRestart.status).toBe(409)
    releaseGuanlan()

    const state = await waitForState(context, (value) => value.roundsCompleted === 1)
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    expect(state.isRunning).toBe(false)
    expect(state.stopReasonLabel).toBe("用户已手动停止")
    expect(quota.reserve).toHaveBeenCalledOnce()
  })

  it("真实买家为空时记录本轮无产出，不用模型伪造买家", async () => {
    const { context } = createHarness({ buyers: [] })
    const startResponse = await handleGrowthRunRequest(request("/api/v1/growth-run/autonomy/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...growthProductBody(),
        boundaries: { maxRounds: 1, maxBudgetUsd: 100, maxContacts: 100, maxDurationSeconds: 60 },
      }),
    }), context)
    const started = await startResponse.json() as { autonomy: { lastRunId: string | null } }
    const state = await waitForState(context, (value) => value.isRunning === false)
    const runId = String(state.lastRunId ?? started.autonomy.lastRunId)
    const pollResponse = await handleGrowthRunRequest(request(`/api/v1/growth-run/jobs/${runId}`), context)
    const poll = await pollResponse.json() as {
      agents: Array<{ key: string; output?: unknown; summary?: string }>
    }
    const lieying = poll.agents.find((agent) => agent.key === "lieying")!
    const zhiyin = poll.agents.find((agent) => agent.key === "zhiyin")!
    expect(lieying.output).toBeUndefined()
    expect(lieying.summary).toContain("本轮没有产出")
    expect(zhiyin.output).toBeUndefined()
    expect(zhiyin.summary).toContain("本轮没有产出")
  })
})

describe("growth-run autonomy migration contract", () => {
  it("可离线验证自主运行表和索引的幂等创建", () => {
    const migration = readFileSync(new URL(
      "../../prisma/migrations/20260907153000_growth_run_autonomy/migration.sql",
      import.meta.url,
    ), "utf8")
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS "GrowthRunAutonomy"')
    expect(migration).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "GrowthRunAutonomy_tenantId_key"')
    expect(migration).toContain('CREATE INDEX IF NOT EXISTS "GrowthRunAutonomy_status_nextRunAt_idx"')
    for (const column of [
      "maxRounds",
      "maxBudgetMicros",
      "maxContacts",
      "maxDurationSeconds",
      "stopReason",
      "nextRunAt",
    ]) {
      expect(migration).toContain(`"${column}"`)
    }
  })
})
