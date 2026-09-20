/**
 * growth-run 的创建/轮询/历史/统计接口，以及链式处理主流程与持久化。
 *
 * 从 growth-run-api.ts 纯搬迁而来，不改变任何逻辑。
 */

import { QuotaError } from "@aivoya/database"
import {
  isWorkerFindCustomersEnabled,
  runFindCustomersViaWorker,
} from "../growth-run-worker-bridge"
import { AGENT_DEFS } from "./agent-defs"
import { buildAgentUserContent, runAgentJson } from "./openai-agent"
import { autonomousNoOutputReason, runLieyingDiscovery } from "./lieying-discovery"
import {
  coerceProduct,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  enforceAutonomyContactLimit,
  isRecord,
  json,
  parseJson,
  resolveActor,
  stringValue,
} from "./shared"
import type { AgentRunState, GrowthAgentKey, GrowthProduct, GrowthRun, GrowthRunContext } from "./types"

export async function handleRunCreate(request: Request, context: GrowthRunContext): Promise<Response> {
  const actor = await resolveActor(request, context)
  if (!actor) {
    return json({
      ok: false,
      error: { message: "未识别到有效登录租户，无法创建增长工作流。" },
    }, 401)
  }

  const body = parseJson(await request.text())
  const product = coerceProduct(body.product)
  if (!product) {
    return json({ ok: false, error: { message: "缺少有效的产品数据（product）。" } }, 400)
  }

  const apiKey = stringValue(context.env.OPENAI_API_KEY)
  if (!apiKey) {
    return json({ ok: false, error: { message: "未配置 OpenAI，无法运行增长工作流。" } }, 503)
  }
  if (!context.fetch) {
    return json({ ok: false, error: { message: "服务器无法访问 OpenAI，请稍后重试。" } }, 502)
  }

  try {
    const execution = await createGrowthRunExecution({
      actor,
      product,
      apiKey,
      context,
      sessionCookie: request.headers.get("cookie") ?? undefined,
    })
    return json({ ok: true, runId: execution.run.id })
  } catch (error) {
    return growthRunQuotaFailureResponse(error)
  }
}

export async function createGrowthRunExecution(input: {
  actor: { tenantId: string; userId: string }
  product: GrowthProduct
  apiKey: string
  context: GrowthRunContext
  sessionCookie?: string
  autonomy?: GrowthRun["autonomy"]
}): Promise<{ run: GrowthRun; completion: Promise<void> }> {
  const { actor, product, apiKey, context, sessionCookie, autonomy } = input
  const runId = `gr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  await context.quota.reserve({ tenantId: actor.tenantId, actorId: actor.userId, runId })

  // 析微为已完成的第 0 步；其余步骤初始为 pending。
  const xiweiState: AgentRunState = {
    key: "xiwei",
    name: "Product Analysis",
    cnName: "析微",
    status: "done",
    output: {
      productName: product.productName,
      confidence: product.confidence,
      summary: product.summary,
      knowledge: product.knowledge,
    },
    summary: `已完成产品「${product.productName}」的七维知识抽取，可信度 ${product.confidence}%。`,
  }
  const agents: AgentRunState[] = [
    xiweiState,
    ...AGENT_DEFS.map<AgentRunState>((def) => ({
      key: def.key,
      name: def.name,
      cnName: def.cnName,
      status: "pending",
    })),
  ]

  const run: GrowthRun = {
    id: runId,
    tenantId: actor.tenantId,
    actorId: actor.userId,
    status: "running",
    agents,
    startedAt: context.now(),
    product,
    ...(autonomy ? { autonomy } : {}),
  }
  context.runs.set(runId, run)
  await persistGrowthRunCreated(run, context)

  const completion = processRun(run, apiKey, context, sessionCookie).catch((error) => {
    console.warn("[growth-run] run failed:", error)
    run.status = "failed"
  })
  return { run, completion }
}

export async function handleRunPoll(
  request: Request,
  runId: string,
  context: GrowthRunContext,
): Promise<Response> {
  const actor = await resolveActor(request, context)
  if (!actor) {
    return json({ ok: false, error: { message: "未识别到有效登录租户。" } }, 401)
  }

  const run = context.runs.get(runId)
  if (!run || run.tenantId !== actor.tenantId) return growthRunNotFoundResponse()
  return json({
    ok: true,
    status: run.status,
    startedAt: run.startedAt,
    agents: run.agents.map((a) => ({
      key: a.key,
      name: a.name,
      cnName: a.cnName,
      status: a.status,
      ...(a.output !== undefined ? { output: a.output } : {}),
      ...(a.summary ? { summary: a.summary } : {}),
      ...(a.error ? { error: a.error } : {}),
    })),
  })
}

export async function handleRunHistory(request: Request, context: GrowthRunContext): Promise<Response> {
  const actor = await resolveActor(request, context)
  if (!actor) {
    return json({ ok: false, error: { message: "未识别到有效登录租户。" } }, 401)
  }

  const url = new URL(request.url)
  const limit = parseGrowthRunLimit(url.searchParams.get("limit"))

  try {
    const runs = await context.prisma.growthRunRecord.findMany({
      where: { tenantId: actor.tenantId },
      orderBy: { startedAt: "desc" },
      take: limit,
      select: {
        id: true,
        productId: true,
        productName: true,
        status: true,
        startedAt: true,
        finishedAt: true,
      },
    })
    const runIds = runs.map((run) => run.id)
    const steps = runIds.length === 0
      ? []
      : await context.prisma.growthRunStepRecord.findMany({
          where: { tenantId: actor.tenantId, runId: { in: runIds } },
          orderBy: { stepIndex: "asc" },
          select: {
            runId: true,
            agentKey: true,
            status: true,
            summary: true,
            startedAt: true,
            finishedAt: true,
          },
        })
    const stepsByRunId = new Map<string, typeof steps>()
    for (const step of steps) {
      const existing = stepsByRunId.get(step.runId)
      if (existing) existing.push(step)
      else stepsByRunId.set(step.runId, [step])
    }

    return json({
      ok: true,
      runs: runs.map((run) => ({
        id: run.id,
        productId: run.productId,
        productName: run.productName,
        status: run.status,
        startedAt: run.startedAt.toISOString(),
        finishedAt: run.finishedAt?.toISOString() ?? null,
        steps: (stepsByRunId.get(run.id) ?? []).map((step) => ({
          agentKey: step.agentKey,
          status: step.status,
          summary: step.summary,
          startedAt: step.startedAt?.toISOString() ?? null,
          finishedAt: step.finishedAt?.toISOString() ?? null,
        })),
      })),
    })
  } catch (error) {
    console.error("[growth-run] history query failed:", error)
    return json({ ok: false, error: { message: "增长工作流运行记录暂时不可用，请稍后重试。" } }, 500)
  }
}

const GROWTH_AGENT_KEYS: readonly GrowthAgentKey[] = [
  "xiwei",
  "guanlan",
  "lieying",
  "zhiyin",
  "zhibi",
  "shouheng",
  "feishu",
  "fupan",
]

export async function handleAgentStats(request: Request, context: GrowthRunContext): Promise<Response> {
  const actor = await resolveActor(request, context)
  if (!actor) {
    return json({ ok: false, error: { message: "未识别到有效登录租户。" } }, 401)
  }

  try {
    const steps = await context.prisma.growthRunStepRecord.findMany({
      where: { tenantId: actor.tenantId },
      select: {
        agentKey: true,
        status: true,
        summary: true,
        startedAt: true,
        finishedAt: true,
      },
    })
    const now = new Date(context.now())
    const last24Hours = new Date(now.getTime() - 24 * 60 * 60 * 1_000)
    const todayStart = new Date(now)
    todayStart.setHours(0, 0, 0, 0)
    const tomorrowStart = new Date(todayStart)
    tomorrowStart.setDate(tomorrowStart.getDate() + 1)

    const byAgent = new Map<GrowthAgentKey, typeof steps>()
    for (const key of GROWTH_AGENT_KEYS) byAgent.set(key, [])
    for (const step of steps) {
      const key = step.agentKey as GrowthAgentKey
      const list = byAgent.get(key)
      if (list) list.push(step)
    }

    let running = 0
    let todayExecutionCount = 0
    let todaySucceeded = 0
    const todayDurations: number[] = []

    for (const step of steps) {
      if (step.status === "running") running += 1
      const finishedAt = step.finishedAt
      if (!finishedAt || finishedAt < todayStart || finishedAt >= tomorrowStart) continue
      todayExecutionCount += 1
      if (step.status === "done") todaySucceeded += 1
      if (step.startedAt) {
        const durationMs = finishedAt.getTime() - step.startedAt.getTime()
        if (durationMs >= 0) todayDurations.push(durationMs)
      }
    }

    return json({
      ok: true,
      agents: GROWTH_AGENT_KEYS.map((agentKey) => {
        const agentSteps = byAgent.get(agentKey) ?? []
        const latest = [...agentSteps].sort((a, b) => stepSortTime(b) - stepSortTime(a))[0]
        return {
          agentKey,
          running: agentSteps.filter((step) => step.status === "running").length,
          succeededLast24Hours: agentSteps.filter(
            (step) => step.status === "done" && step.finishedAt !== null && step.finishedAt >= last24Hours && step.finishedAt <= now,
          ).length,
          failedLast24Hours: agentSteps.filter(
            (step) => step.status === "failed" && step.finishedAt !== null && step.finishedAt >= last24Hours && step.finishedAt <= now,
          ).length,
          latest: latest
            ? {
                status: latest.status,
                summary: latest.summary,
                finishedAt: latest.finishedAt?.toISOString() ?? null,
              }
            : null,
        }
      }),
      today: {
        executionCount: todayExecutionCount,
        successRate: todayExecutionCount > 0 ? todaySucceeded / todayExecutionCount : null,
        averageDurationMs: todayDurations.length > 0
          ? todayDurations.reduce((sum, duration) => sum + duration, 0) / todayDurations.length
          : null,
      },
      running,
    })
  } catch (error) {
    console.error("[growth-run] agent stats query failed:", error)
    return json({ ok: false, error: { message: "增长工作流 Agent 统计暂时不可用，请稍后重试。" } }, 500)
  }
}

function stepSortTime(step: { finishedAt: Date | null; startedAt: Date | null }): number {
  return (step.finishedAt ?? step.startedAt)?.getTime() ?? 0
}

function parseGrowthRunLimit(value: string | null): number {
  if (value === null || value.trim() === "") return 10
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return 10
  return Math.min(50, Math.max(1, parsed))
}


function growthRunQuotaFailureResponse(error: unknown): Response {
  const code = error instanceof QuotaError
    ? error.code
    : isRecord(error) && typeof error.code === "string" ? error.code : undefined
  if (code === "QUOTA_EXCEEDED") {
    return json({ ok: false, error: { message: "本期增长工作流额度已用尽，请联系管理员调整额度。" } }, 429)
  }
  if (code === "QUOTA_BUCKET_NOT_FOUND") {
    return json({ ok: false, error: { message: "当前租户未开通增长工作流额度，请联系管理员开通。" } }, 403)
  }
  return json({ ok: false, error: { message: "额度服务暂不可用，请稍后重试。" } }, 503)
}

function growthRunNotFoundResponse(): Response {
  return json({ ok: false, error: { message: "未找到该增长工作流任务。" } }, 404)
}

/* ============================== 链式处理 ============================== */
async function processRun(
  run: GrowthRun,
  apiKey: string,
  context: GrowthRunContext,
  sessionCookie?: string,
): Promise<void> {
  try {
    const model = stringValue(context.env.OPENAI_MODEL) ?? DEFAULT_OPENAI_MODEL
    // 与其它模块保持一致：OPENAI_BASE_URL 是主机根（https://api.openai.com），
    // /v1 由这里补；若用户已写到 /v1 则不重复拼接（两种写法都兼容）。
    const rawBaseUrl = (stringValue(context.env.OPENAI_BASE_URL) ?? DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, "")
    const baseUrl = rawBaseUrl.endsWith("/v1") ? rawBaseUrl : `${rawBaseUrl}/v1`

    // 已完成的上游输出集合（供后续 Agent 消费）；以析微为起点
    const priorOutputs: Array<{ cnName: string; name: string; output: unknown }> = [
      { cnName: "析微", name: "Product Analysis", output: run.agents[0]!.output },
    ]

    // worker 模式：把 观澜/猎影/知音 委托给 canonical worker 链（入队 + 轮询）。
    // 成功后这三步的 state 已被桥接写为 done/failed；把其产出注入 priorOutputs，
    // 并在下面的 AGENT_DEFS 循环中跳过它们的 in-process LLM 调用。析微(第0步，已完成)
    // 不重复执行，其余尾部 Agent 继续由本循环处理。
    const workerAgentKeys = new Set<GrowthAgentKey>()
    if (isWorkerFindCustomersEnabled(context.env) && context.fetch) {
      for (const key of ["guanlan", "lieying", "zhiyin"] as const) workerAgentKeys.add(key)
      for (const key of ["guanlan", "lieying", "zhiyin"] as const) {
        const state = run.agents.find((a) => a.key === key)
        if (state) {
          state.status = "running"
          await persistGrowthRunStepStarted(run, state, context)
        }
      }
      const took = await runFindCustomersViaWorker(
        run,
        { env: context.env, fetch: context.fetch },
        sessionCookie,
      )
      if (took) enforceAutonomyContactLimit(run)
      for (const key of ["guanlan", "lieying", "zhiyin"] as const) {
        const state = run.agents.find((a) => a.key === key)
        if (state) await persistGrowthRunStepFinished(run, state, context)
      }
      if (took) {
        // 按链路顺序把三步产出注入 priorOutputs，供下游尾部 agent 消费。
        for (const key of ["guanlan", "lieying", "zhiyin"] as const) {
          const state = run.agents.find((a) => a.key === key)
          const def = AGENT_DEFS.find((d) => d.key === key)
          if (state && state.status === "done" && def) {
            priorOutputs.push({ cnName: def.cnName, name: def.name, output: state.output })
          }
        }
      }
      // 无论成功与否都跳过这三步的 in-process 调用（失败时 state 已被标为 failed，
      // 沿用 growth-run 语义：失败也继续链路，下游拿到已有上游输出）。
    }

    for (const def of AGENT_DEFS) {
      if (workerAgentKeys.has(def.key)) continue
      const state = run.agents.find((a) => a.key === def.key)!
      state.status = "running"
      await persistGrowthRunStepStarted(run, state, context)
      try {
        const noOutputReason = run.autonomy?.realDataOnly
          ? autonomousNoOutputReason(def.key, run, priorOutputs)
          : undefined
        if (noOutputReason) {
          state.status = "done"
          state.summary = `本轮没有产出：${noOutputReason}`
          continue
        }
        // 猎影(lieying)：优先调用真实买家情报（ImportYeti 海关数据），失败/超时/空结果再回退 OpenAI。
        if (def.key === "lieying") {
          const discovery = await runLieyingDiscovery({
            def,
            run,
            priorOutputs,
            baseUrl,
            model,
            apiKey,
            context,
            sessionCookie,
          })
          if (discovery.output === undefined) {
            state.status = "done"
            state.summary = discovery.summary
            continue
          }
          state.output = discovery.output
          state.summary = discovery.summary
          state.status = "done"
          priorOutputs.push({ cnName: def.cnName, name: def.name, output: discovery.output })
          continue
        }
        const userContent = buildAgentUserContent(def, run.product, priorOutputs)
        const parsed = await runAgentJson({ def, baseUrl, model, apiKey, fetchImpl: context.fetch!, userContent })
        state.output = parsed.output
        state.summary = parsed.summary
        state.status = "done"
        priorOutputs.push({ cnName: def.cnName, name: def.name, output: parsed.output })
      } catch (error) {
        state.status = "failed"
        state.error = error instanceof Error ? error.message : "该 Agent 执行失败。"
        // 失败也继续链路，下游拿到已有的上游输出
      } finally {
        await persistGrowthRunStepFinished(run, state, context)
      }
    }

    // 析微是调用方传进来的、预置为 done 的第 0 步，不是这条链路跑出来的产出。
    // 判定「这次运行有没有产出」必须把它排除，否则 every(!== "done") 永远为 false，
    // 整体状态永远不可能是 failed——release 那条路就是不可达的。
    //
    // 判据是「一个都没跑成」而不是「有人失败」：单步失败不阻断链路（见上面的 catch），
    // 所以有人失败不等于这次运行白跑。这条判定同时决定额度怎么结算——
    // 改成「任一失败即 failed」会让八步里挂了一步的运行整单退额度，
    // 而其余几步的模型调用已经真实发生过了。
    const executed = run.agents.filter((a) => a.key !== "xiwei")
    const anyFailed = executed.some((a) => a.status === "failed")
    run.status = anyFailed && executed.every((a) => a.status !== "done") ? "failed" : "done"
  } catch (error) {
    run.status = "failed"
    throw error
  } finally {
    await settleGrowthRunQuota(run, context)
    await persistGrowthRunFinished(run, context)
  }
}

async function settleGrowthRunQuota(run: GrowthRun, context: GrowthRunContext): Promise<void> {
  try {
    const input = { tenantId: run.tenantId, actorId: run.actorId, runId: run.id }
    if (run.status === "done") await context.quota.commit(input)
    if (run.status === "failed") await context.quota.release(input)
  } catch (error) {
    console.error("[growth-run] quota settlement failed:", error)
  }
}

async function persistGrowthRunCreated(run: GrowthRun, context: GrowthRunContext): Promise<void> {
  try {
    await context.prisma.growthRunRecord.create({
      data: {
        id: run.id,
        tenantId: run.tenantId,
        actorId: run.actorId,
        productId: run.product.productId ?? null,
        productName: run.product.productName,
        status: run.status,
        startedAt: new Date(run.startedAt),
      },
    })
    await context.prisma.growthRunStepRecord.createMany({
      data: run.agents.map((agent, stepIndex) => {
        // 析微在运行创建之前就已完成（产品解析阶段），不会再走 StepStarted / StepFinished，
        // 所以它的时间要在这里补。记的是「进入本次运行时它已是完成态」的时刻，不是解析耗时。
        // 不补的话它永远不计入近 24h 成功，任务流里也只能显示 --:--:--。
        const terminal = agent.status === "done" || agent.status === "failed" || agent.status === "unavailable"
        return {
          runId: run.id,
          tenantId: run.tenantId,
          agentKey: agent.key,
          stepIndex,
          status: agent.status === "unavailable" ? "failed" : agent.status,
          summary: agent.summary ?? null,
          ...(terminal
            ? { startedAt: new Date(run.startedAt), finishedAt: new Date(run.startedAt) }
            : {}),
        }
      }),
    })
  } catch (error) {
    console.error("[growth-run] run record persistence failed:", error)
  }
}

async function persistGrowthRunStepStarted(
  run: GrowthRun,
  agent: AgentRunState,
  context: GrowthRunContext,
): Promise<void> {
  try {
    await context.prisma.growthRunStepRecord.update({
      where: { runId_agentKey: { runId: run.id, agentKey: agent.key } },
      data: { status: "running", startedAt: new Date(context.now()), error: null },
    })
  } catch (error) {
    console.error("[growth-run] step start persistence failed:", error)
  }
}

async function persistGrowthRunStepFinished(
  run: GrowthRun,
  agent: AgentRunState,
  context: GrowthRunContext,
): Promise<void> {
  try {
    await context.prisma.growthRunStepRecord.update({
      where: { runId_agentKey: { runId: run.id, agentKey: agent.key } },
      data: {
        status: agent.status === "unavailable" ? "failed" : agent.status,
        summary: agent.summary ?? null,
        error: agent.error ?? null,
        finishedAt: new Date(context.now()),
      },
    })
  } catch (error) {
    console.error("[growth-run] step finish persistence failed:", error)
  }
}

async function persistGrowthRunFinished(run: GrowthRun, context: GrowthRunContext): Promise<void> {
  try {
    await context.prisma.growthRunRecord.update({
      where: { id: run.id },
      data: { status: run.status, finishedAt: new Date(context.now()) },
    })
  } catch (error) {
    console.error("[growth-run] run finish persistence failed:", error)
  }
}

