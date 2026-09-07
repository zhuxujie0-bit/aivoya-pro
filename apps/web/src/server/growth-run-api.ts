/**
 * 8-Agent 自主增长工作流编排器（growth-run）
 *
 * 用户确认启动后，析微(xiwei) 已完成；其余 Agent 依次执行，
 * 观澜/猎影/知音可按配置交给 canonical worker 链，其余步骤由本编排器通过 OpenAI 调用完成。
 * 每一步都产出严格 JSON 结构化结果，并喂入产品知识与上游输出。
 *
 * 路由（挂载于 /api/v1/growth-run）：
 *   POST /jobs        创建运行，body: { product: { productName, confidence, summary, knowledge{...7} } }
 *                     立即返回 { runId } 并异步处理整条链路
 *   GET  /jobs/{id}   返回 { status, agents:[{ key, name, cnName, status, output?, summary?, error? }], startedAt }
 *   GET  /runs        返回当前租户最近的持久化运行记录及步骤摘要
 *   POST /autonomy/start  按产品与四项边界启动持续运行
 *   POST /autonomy/stop   立即停止调度新轮次（已起跑轮次可收尾）
 *   GET  /autonomy        返回对外文案映射后的自主运行状态与边界占用
 */

import {
  isWorkerFindCustomersEnabled,
  runFindCustomersViaWorker,
} from "./growth-run-worker-bridge"
import { QuotaError } from "@aivoya/database"
import type { GrowthRunAutonomy, Prisma, PrismaClient } from "@prisma/client"
import type { ActorResolver } from "./request-actor"
import { prisma as defaultPrisma } from "./db"
import type { GrowthRunQuota } from "./growth-run-quota"

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
const DEFAULT_OPENAI_MODEL = "gpt-4o-mini"

/** 同服务器买家情报（真实 ImportYeti 海关数据）搜索接口。127.0.0.1 在 NO_PROXY 中，不走代理。 */
const BUYER_INTEL_BASE_URL = "http://127.0.0.1:3344"
/** 猎影真实买家搜索的整体超时（毫秒），超时则回退 OpenAI。 */
const LIEYING_SEARCH_TIMEOUT_MS = 30_000
/** 猎影多路查询上限（关键词 × 市场），避免过多 OutScraper 调用。 */
const LIEYING_MAX_QUERIES = 15
/** 猎影目标真实买家数量（聚合去重后）。 */
const LIEYING_TARGET_BUYERS = 1000

const DEFAULT_AUTONOMY_MAX_ROUNDS = 20
const DEFAULT_AUTONOMY_MAX_BUDGET_USD = 25
const DEFAULT_AUTONOMY_MAX_CONTACTS = 1000
const DEFAULT_AUTONOMY_MAX_DURATION_SECONDS = 8 * 60 * 60
const DEFAULT_AUTONOMY_INTERVAL_SECONDS = 60
const DEFAULT_AUTONOMY_ROUND_BUDGET_USD = 1.25
const DEFAULT_AUTONOMY_CONTACTS_PER_ROUND = 100
const USD_MICROS = 1_000_000

/* ============================== 类型 ============================== */

export interface GrowthKnowledge {
  facts: string[]
  advantages: string[]
  benefits: string[]
  roles: string[]
  scenarios: string[]
  limits: string[]
  credibility: string[]
}

export interface GrowthProduct {
  productId?: string
  productName: string
  confidence: number
  summary: string
  knowledge: GrowthKnowledge
}

export type AgentRunStatus = "pending" | "running" | "done" | "failed" | "unavailable"

export type GrowthAgentKey =
  | "xiwei"
  | "guanlan"
  | "lieying"
  | "zhiyin"
  | "zhibi"
  | "shouheng"
  | "feishu"
  | "fupan"

export interface AgentRunState {
  key: GrowthAgentKey
  /** 英文角色 */
  name: string
  /** 中文代号 */
  cnName: string
  status: AgentRunStatus
  /** 该 Agent 产出的结构化 JSON（object） */
  output?: unknown
  /** 1-2 句中文摘要 */
  summary?: string
  error?: string
}

export type RunStatus = "running" | "done" | "failed"

type AutonomyStopReason =
  | "manual"
  | "max_rounds"
  | "max_budget"
  | "max_contacts"
  | "time_window"
  | "system_error"

interface AutonomyConfig {
  intervalSeconds: number
  maxRounds: number
  maxBudgetMicros: bigint
  roundBudgetMicros: bigint
  maxContacts: number
  maxDurationSeconds: number
}

interface GrowthRun {
  id: string
  tenantId: string
  actorId: string
  status: RunStatus
  agents: AgentRunState[]
  startedAt: string
  product: GrowthProduct
  autonomy?: {
    realDataOnly: true
    contactLimit: number
  }
}

export interface GrowthRunEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
  /** 真值时把 观澜/猎影/知音 委托给 canonical worker 链（见 growth-run-worker-bridge）。 */
  WORKER_FIND_CUSTOMERS?: string
  /** canonical API 基址，默认 http://127.0.0.1:3355。worker 桥接入队/轮询用。 */
  AIVO_API_BASE_URL?: string
  /** 自主运行每轮的保守预算占用（美元）；用于在供应商账单尚未统一前 fail closed。 */
  GROWTH_RUN_ROUND_BUDGET_USD?: string
}

export interface GrowthRunContext {
  env: GrowthRunEnv
  fetch?: typeof fetch
  now: () => string
  actorResolver: ActorResolver
  quota: GrowthRunQuota
  prisma: PrismaClient
  runs: Map<string, GrowthRun>
  autonomyTimers: Map<string, ReturnType<typeof setTimeout>>
  autonomyCookies: Map<string, string>
  autonomyOperations: Map<string, Promise<void>>
  autonomyInitialization?: Promise<void>
}

export function createGrowthRunContext(input: {
  env?: GrowthRunEnv
  fetch?: typeof fetch
  now?: () => string
  actorResolver: ActorResolver
  quota: GrowthRunQuota
  prisma?: PrismaClient
}): GrowthRunContext {
  return {
    env: input.env ?? {},
    ...(input.fetch ? { fetch: input.fetch } : {}),
    now: input.now ?? (() => new Date().toISOString()),
    actorResolver: input.actorResolver,
    quota: input.quota,
    prisma: input.prisma ?? defaultPrisma,
    runs: new Map<string, GrowthRun>(),
    autonomyTimers: new Map(),
    autonomyCookies: new Map(),
    autonomyOperations: new Map(),
  }
}

export function isGrowthRunApiPath(pathname: string): boolean {
  return pathname === "/api/v1/growth-run" || pathname.startsWith("/api/v1/growth-run/")
}

/* ============================== 路由 ============================== */

export async function handleGrowthRunRequest(
  request: Request,
  context: GrowthRunContext,
): Promise<Response> {
  const url = new URL(request.url)
  const pathname = url.pathname.replace(/\/+$/, "")
  try {
    if (pathname === "/api/v1/growth-run/jobs" && request.method === "POST") {
      return await handleRunCreate(request, context)
    }
    if (pathname === "/api/v1/growth-run/runs" && request.method === "GET") {
      return await handleRunHistory(request, context)
    }
    if (pathname === "/api/v1/growth-run/agent-stats" && request.method === "GET") {
      return await handleAgentStats(request, context)
    }
    if (pathname === "/api/v1/growth-run/autonomy/start" && request.method === "POST") {
      return await handleAutonomyStart(request, context)
    }
    if (pathname === "/api/v1/growth-run/autonomy/stop" && request.method === "POST") {
      return await handleAutonomyStop(request, context)
    }
    if (pathname === "/api/v1/growth-run/autonomy" && request.method === "GET") {
      return await handleAutonomyState(request, context)
    }
    const match = pathname.match(/^\/api\/v1\/growth-run\/jobs\/([^/]+)$/)
    if (match && request.method === "GET") {
      return await handleRunPoll(request, decodeURIComponent(match[1]!), context)
    }
    return json({ ok: false, error: { message: "增长工作流接口不存在。" } }, 404)
  } catch (error) {
    console.warn("[growth-run] unexpected error:", error)
    return json({ ok: false, error: { message: "增长工作流服务暂时不可用，请稍后重试。" } }, 500)
  }
}

/* ============================== Agent 定义 ============================== */

interface AgentDef {
  key: GrowthAgentKey
  name: string
  cnName: string
  system: string
  /** 该 Agent 期望的输出 JSON 结构说明（供提示词与解析参考） */
  schemaHint: string
}

const AGENT_DEFS: readonly AgentDef[] = [
  {
    key: "guanlan",
    name: "Market Research",
    cnName: "观澜",
    system:
      "你是「观澜」——资深 B2B 外贸市场研究专家。基于给定产品的七维知识，输出目标市场研判。" +
      "要求：结论要具体、可执行，贴合产品事实；只输出严格 JSON 对象，不要 markdown、不要多余文字。",
    schemaHint:
      '{ "targetMarkets":[{"country":string,"reason":string}], "buyerArchetypes":[{"role":string,"industry":string,"need":string}], "searchKeywords":[string], "timingSignals":[string] }',
  },
  {
    key: "lieying",
    name: "Buyer Discovery",
    cnName: "猎影",
    system:
      "你是「猎影」——B2B 海外买家发现专家。基于产品知识与观澜的市场关键词/目标市场，" +
      "提出真实可信的候选买家公司（贴合行业与国别，给出为何匹配与联系线索）。" +
      "只输出严格 JSON 对象，不要 markdown、不要多余文字。",
    schemaHint:
      '{ "buyers":[{"company":string,"country":string,"role":string,"whyFit":string,"contactHint":string}] }',
  },
  {
    key: "zhiyin",
    name: "Value Matching",
    cnName: "知音",
    system:
      "你是「知音」——买家价值匹配与打分专家。基于产品知识、观澜市场研判与猎影候选买家，" +
      "对每个买家做 0-100 打分并给出可信度、采购成熟度、优先级与价值假设。" +
      "只输出严格 JSON 对象，不要 markdown、不要多余文字。",
    schemaHint:
      '{ "scored":[{"company":string,"score":int,"credibility":string,"purchaseMaturity":string,"priority":string,"valueHypothesis":string}] }',
  },
  {
    key: "zhibi",
    name: "Content Generation",
    cnName: "执笔",
    system:
      "你是「执笔」——外贸多渠道触达内容创作专家。基于产品事实（禁止编造未提供的数据）、" +
      "知音的高优先级买家与价值假设，产出可直接使用的触达文案，并标注引用了哪些产品证据。" +
      "文案语言可用英文（面向海外买家），但结构字段与说明为 JSON。只输出严格 JSON 对象，不要 markdown。",
    schemaHint:
      '{ "outreach":[{"channel":"email"|"linkedin"|"whatsapp","subject":string,"body":string,"citesEvidence":[string]}] }',
  },
  {
    key: "shouheng",
    name: "Compliance Check",
    cnName: "守衡",
    system:
      "你是「守衡」——外贸内容与数据合规审查专家。审查执笔产出的触达文案与整体流程，" +
      "检查是否存在夸大宣称、不可核查数据、隐私/反垃圾邮件（如 CAN-SPAM/GDPR）风险等。" +
      "给出通过或需修正的结论。只输出严格 JSON 对象，不要 markdown、不要多余文字。",
    schemaHint:
      '{ "verdict":"pass"|"flagged", "checks":[{"item":string,"ok":boolean,"note":string}], "blockers":[string] }',
  },
  {
    key: "feishu",
    name: "Outreach Execution",
    cnName: "拾节",
    system:
      "你是「拾节」——多渠道触达执行编排专家。基于知音买家分层、执笔文案与守衡合规结论，" +
      "制定分渠道的触达执行计划（仅计划，不实际发送），包含受众数量、时机建议与节奏。" +
      "只输出严格 JSON 对象，不要 markdown、不要多余文字。",
    schemaHint:
      '{ "plan":[{"channel":string,"audienceCount":int,"scheduleHint":string,"cadence":string}], "note":string }',
  },
  {
    key: "fupan",
    name: "Outcome Review",
    cnName: "复盘",
    system:
      "你是「复盘」——增长闭环复盘与策略迭代专家。基于整条链路（市场、买家、匹配、内容、合规、执行计划），" +
      "输出闭环总结、预期回复率与下一步行动建议。只输出严格 JSON 对象，不要 markdown、不要多余文字。",
    schemaHint:
      '{ "loopSummary":string, "expectedReplyRate":string, "nextActions":[string] }',
  },
]

/* ============================== 自主运行 ============================== */

async function handleAutonomyStart(request: Request, context: GrowthRunContext): Promise<Response> {
  await ensureAutonomyInitialized(context)
  const actor = await resolveActor(request, context)
  if (!actor) {
    return json({ ok: false, error: { message: "未识别到有效登录租户，无法启动自主运行。" } }, 401)
  }

  const body = parseJson(await request.text())
  const product = coerceProduct(body.product)
  if (!product) {
    return json({ ok: false, error: { message: "缺少有效的产品数据（product）。" } }, 400)
  }
  const parsedConfig = parseAutonomyConfig(body, context.env)
  if ("error" in parsedConfig) {
    return json({ ok: false, error: { message: parsedConfig.error } }, 400)
  }
  const apiKey = stringValue(context.env.OPENAI_API_KEY)
  if (!apiKey) {
    return json({ ok: false, error: { message: "未配置 OpenAI，无法启动自主运行。" } }, 503)
  }
  if (!context.fetch) {
    return json({ ok: false, error: { message: "服务器无法访问模型或数据服务，请稍后重试。" } }, 502)
  }

  return withAutonomyLock(actor.tenantId, context, async () => {
    const existing = await context.prisma.growthRunAutonomy.findUnique({
      where: { tenantId: actor.tenantId },
    })
    if (existing?.status === "running") {
      return json({
        ok: false,
        error: { message: "当前租户的增长工作流已在自主运行。" },
        autonomy: toPublicAutonomyState(existing, context),
      }, 409)
    }
    if (existing && existing.roundsStarted > existing.roundsCompleted) {
      return json({
        ok: false,
        error: { message: "当前轮次仍在收尾，请在收尾完成后重新启动。" },
        autonomy: toPublicAutonomyState(existing, context),
      }, 409)
    }

    clearAutonomyTimer(actor.tenantId, context)
    const startedAt = autonomyNow(context)
    const deadlineAt = new Date(startedAt.getTime() + parsedConfig.config.maxDurationSeconds * 1_000)
    const productJson = product as unknown as Prisma.InputJsonValue
    const record = await context.prisma.growthRunAutonomy.upsert({
      where: { tenantId: actor.tenantId },
      create: {
        tenantId: actor.tenantId,
        actorId: actor.userId,
        status: "running",
        stopReason: null,
        product: productJson,
        ...parsedConfig.config,
        roundsStarted: 0,
        roundsCompleted: 0,
        budgetReservedMicros: 0n,
        contactsUsed: 0,
        startedAt,
        deadlineAt,
        nextRunAt: startedAt,
        lastRunId: null,
        stoppedAt: null,
      },
      update: {
        actorId: actor.userId,
        status: "running",
        stopReason: null,
        product: productJson,
        ...parsedConfig.config,
        roundsStarted: 0,
        roundsCompleted: 0,
        budgetReservedMicros: 0n,
        contactsUsed: 0,
        startedAt,
        deadlineAt,
        nextRunAt: startedAt,
        lastRunId: null,
        stoppedAt: null,
      },
    })
    const sessionCookie = request.headers.get("cookie")
    if (sessionCookie) context.autonomyCookies.set(actor.tenantId, sessionCookie)
    else context.autonomyCookies.delete(actor.tenantId)
    scheduleAutonomyRound(actor.tenantId, startedAt, context)
    return json({ ok: true, autonomy: toPublicAutonomyState(record, context) })
  })
}

async function handleAutonomyStop(request: Request, context: GrowthRunContext): Promise<Response> {
  await ensureAutonomyInitialized(context)
  const actor = await resolveActor(request, context)
  if (!actor) {
    return json({ ok: false, error: { message: "未识别到有效登录租户。" } }, 401)
  }

  return withAutonomyLock(actor.tenantId, context, async () => {
    const existing = await context.prisma.growthRunAutonomy.findUnique({
      where: { tenantId: actor.tenantId },
    })
    if (!existing) {
      return json({ ok: false, error: { message: "当前租户尚未启动自主增长工作流。" } }, 404)
    }
    if (existing.status !== "running") {
      clearAutonomyTimer(actor.tenantId, context)
      return json({ ok: true, autonomy: toPublicAutonomyState(existing, context) })
    }
    const stopped = await stopAutonomy(existing, "manual", context)
    return json({ ok: true, autonomy: toPublicAutonomyState(stopped, context) })
  })
}

async function handleAutonomyState(request: Request, context: GrowthRunContext): Promise<Response> {
  await ensureAutonomyInitialized(context)
  const actor = await resolveActor(request, context)
  if (!actor) {
    return json({ ok: false, error: { message: "未识别到有效登录租户。" } }, 401)
  }
  const record = await context.prisma.growthRunAutonomy.findUnique({
    where: { tenantId: actor.tenantId },
  })
  if (!record) {
    return json({
      ok: true,
      autonomy: {
        configured: false,
        isRunning: false,
        statusLabel: "尚未启动",
        stopReasonLabel: null,
        triggeredBoundaryLabel: null,
        roundsStarted: 0,
        roundsCompleted: 0,
        roundInProgress: false,
        nextRunAt: null,
        lastRunId: null,
      },
    })
  }
  return json({ ok: true, autonomy: toPublicAutonomyState(record, context) })
}

async function ensureAutonomyInitialized(context: GrowthRunContext): Promise<void> {
  if (!context.autonomyInitialization) {
    context.autonomyInitialization = (async () => {
      try {
        const running = await context.prisma.growthRunAutonomy.findMany({ where: { status: "running" } })
        for (const record of running) {
          // A process restart destroys the in-memory promise for an in-flight round. Replaying it
          // could double-charge providers or duplicate outreach, so recovery fails closed.
          if (record.roundsStarted > record.roundsCompleted) {
            await stopAutonomy(record, "system_error", context)
            continue
          }
          scheduleAutonomyRound(record.tenantId, record.nextRunAt ?? autonomyNow(context), context)
        }
      } catch (error) {
        // The one-shot /jobs API must remain usable even if the autonomy migration has not landed.
        console.error("[growth-run] autonomy initialization failed:", error)
      }
    })()
  }
  await context.autonomyInitialization
}

async function executeAutonomyRound(tenantId: string, context: GrowthRunContext): Promise<void> {
  let execution: { run: GrowthRun; completion: Promise<void> } | undefined
  try {
    execution = await withAutonomyLock(tenantId, context, async () => {
      const record = await context.prisma.growthRunAutonomy.findUnique({ where: { tenantId } })
      if (!record || record.status !== "running") return undefined
      // null 表示某个 Web 进程已领取该轮；多实例下不得重复起跑。
      if (record.nextRunAt === null) return undefined
      const boundary = autonomyBoundaryReached(record, autonomyNow(context), true)
      if (boundary) {
        await stopAutonomy(record, boundary, context)
        return undefined
      }

      const product = coerceProduct(record.product)
      const apiKey = stringValue(context.env.OPENAI_API_KEY)
      if (!product || !apiKey || !context.fetch) {
        await stopAutonomy(record, "system_error", context)
        return undefined
      }
      const remainingContacts = Math.max(0, record.maxContacts - record.contactsUsed)
      const claimed = await context.prisma.growthRunAutonomy.updateMany({
        where: { tenantId, status: "running", nextRunAt: record.nextRunAt },
        data: {
          roundsStarted: { increment: 1 },
          budgetReservedMicros: { increment: record.roundBudgetMicros },
          nextRunAt: null,
        },
      })
      if (claimed.count !== 1) return undefined
      const reserved = await context.prisma.growthRunAutonomy.findUnique({ where: { tenantId } })
      if (!reserved) return undefined
      if (reserved.status !== "running") {
        await context.prisma.growthRunAutonomy.update({
          where: { tenantId },
          data: {
            roundsCompleted: { increment: 1 },
            budgetReservedMicros: { increment: -record.roundBudgetMicros },
          },
        })
        return undefined
      }
      const created = await createGrowthRunExecution({
        actor: { tenantId, userId: reserved.actorId },
        product,
        apiKey,
        context,
        sessionCookie: context.autonomyCookies.get(tenantId),
        autonomy: {
          realDataOnly: true,
          contactLimit: Math.min(DEFAULT_AUTONOMY_CONTACTS_PER_ROUND, remainingContacts),
        },
      })
      await context.prisma.growthRunAutonomy.update({
        where: { tenantId },
        data: { lastRunId: created.run.id },
      })
      return created
    })
  } catch (error) {
    console.error("[growth-run] autonomous round launch failed:", error)
    await stopAutonomyForSystemError(tenantId, context)
    return
  }
  if (!execution) return

  await execution.completion
  await completeAutonomyRound(tenantId, execution.run, context)
}

async function completeAutonomyRound(
  tenantId: string,
  run: GrowthRun,
  context: GrowthRunContext,
): Promise<void> {
  try {
    await withAutonomyLock(tenantId, context, async () => {
      const record = await context.prisma.growthRunAutonomy.update({
        where: { tenantId },
        data: {
          roundsCompleted: { increment: 1 },
          contactsUsed: { increment: countAutonomyContacts(run) },
        },
      })
      if (record.status !== "running") return

      const now = autonomyNow(context)
      const boundary = autonomyBoundaryReached(record, now, false)
      if (boundary) {
        await stopAutonomy(record, boundary, context)
        return
      }
      const intervalAt = new Date(now.getTime() + record.intervalSeconds * 1_000)
      const nextRunAt = intervalAt < record.deadlineAt ? intervalAt : record.deadlineAt
      await context.prisma.growthRunAutonomy.update({
        where: { tenantId },
        data: { nextRunAt },
      })
      scheduleAutonomyRound(tenantId, nextRunAt, context)
    })
  } catch (error) {
    console.error("[growth-run] autonomous round completion failed:", error)
    await stopAutonomyForSystemError(tenantId, context)
  }
}

function scheduleAutonomyRound(tenantId: string, dueAt: Date, context: GrowthRunContext): void {
  clearAutonomyTimer(tenantId, context)
  const delay = Math.max(0, Math.min(2_147_483_647, dueAt.getTime() - autonomyNow(context).getTime()))
  const timer = setTimeout(() => {
    context.autonomyTimers.delete(tenantId)
    void executeAutonomyRound(tenantId, context)
  }, delay)
  context.autonomyTimers.set(tenantId, timer)
}

function clearAutonomyTimer(tenantId: string, context: GrowthRunContext): void {
  const timer = context.autonomyTimers.get(tenantId)
  if (timer) clearTimeout(timer)
  context.autonomyTimers.delete(tenantId)
}

async function stopAutonomy(
  record: GrowthRunAutonomy,
  reason: AutonomyStopReason,
  context: GrowthRunContext,
): Promise<GrowthRunAutonomy> {
  clearAutonomyTimer(record.tenantId, context)
  context.autonomyCookies.delete(record.tenantId)
  return context.prisma.growthRunAutonomy.update({
    where: { tenantId: record.tenantId },
    data: {
      status: "stopped",
      stopReason: reason,
      nextRunAt: null,
      stoppedAt: autonomyNow(context),
      ...(reason === "system_error" && record.roundsStarted > record.roundsCompleted
        ? { roundsCompleted: record.roundsStarted }
        : {}),
    },
  })
}

async function stopAutonomyForSystemError(tenantId: string, context: GrowthRunContext): Promise<void> {
  try {
    await withAutonomyLock(tenantId, context, async () => {
      const record = await context.prisma.growthRunAutonomy.findUnique({ where: { tenantId } })
      if (record?.status === "running") await stopAutonomy(record, "system_error", context)
    })
  } catch (error) {
    clearAutonomyTimer(tenantId, context)
    console.error("[growth-run] failed to persist autonomous stop:", error)
  }
}

function autonomyBoundaryReached(
  record: GrowthRunAutonomy,
  now: Date,
  beforeRound: boolean,
): AutonomyStopReason | undefined {
  // Budget is deliberately first: when several limits coincide, the most safety-critical
  // boundary is the one shown to the operator.
  const budgetAtLimit = beforeRound
    ? record.budgetReservedMicros + record.roundBudgetMicros > record.maxBudgetMicros
    : record.budgetReservedMicros >= record.maxBudgetMicros
  if (budgetAtLimit) return "max_budget"
  if (record.contactsUsed >= record.maxContacts) return "max_contacts"
  if (record.roundsStarted >= record.maxRounds) return "max_rounds"
  if (now >= record.deadlineAt) return "time_window"
  return undefined
}

function countAutonomyContacts(run: GrowthRun): number {
  const output = run.agents.find((agent) => agent.key === "lieying")?.output
  return isRecord(output) ? asArray(output.buyers).length : 0
}

function enforceAutonomyContactLimit(run: GrowthRun): void {
  const limit = run.autonomy?.contactLimit
  if (limit === undefined) return
  const lieying = run.agents.find((agent) => agent.key === "lieying")
  if (!lieying || !isRecord(lieying.output) || !Array.isArray(lieying.output.buyers)) return
  const originalCount = lieying.output.buyers.length
  const buyers = lieying.output.buyers.slice(0, limit)
  lieying.output = { ...lieying.output, buyers, count: buyers.length }
  if (buyers.length === 0) {
    lieying.output = undefined
    lieying.summary = "本轮没有产出：联系人数边界已无剩余额度。"
  } else if (buyers.length < originalCount) {
    lieying.summary = `本轮按联系人数边界保留 ${buyers.length} 家真实买家。`
  }

  // worker 模式会一次返回猎影和知音。两者必须使用同一个剩余联系人数上限，
  // 否则下游仍可能基于被猎影截掉的买家生成触达内容。
  const zhiyin = run.agents.find((agent) => agent.key === "zhiyin")
  if (zhiyin && isRecord(zhiyin.output) && Array.isArray(zhiyin.output.scored)) {
    const scored = zhiyin.output.scored.slice(0, buyers.length)
    if (scored.length === 0) {
      zhiyin.output = undefined
      zhiyin.summary = "本轮没有产出：没有边界内的真实买家可做价值匹配。"
    } else {
      zhiyin.output = { ...zhiyin.output, scored }
    }
  }
}

function toPublicAutonomyState(record: GrowthRunAutonomy, context: GrowthRunContext): Record<string, unknown> {
  const reason = asAutonomyStopReason(record.stopReason)
  const roundInProgress = record.roundsStarted > record.roundsCompleted
  const isRunning = record.status === "running"
  const now = autonomyNow(context)
  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - record.startedAt.getTime()) / 1_000))
  return {
    configured: true,
    isRunning,
    statusLabel: isRunning ? "自主运行中" : roundInProgress ? "已停止，当前轮次收尾中" : "已停止",
    stopReasonLabel: reason ? AUTONOMY_STOP_REASON_COPY[reason] : null,
    triggeredBoundaryLabel: reason ? AUTONOMY_BOUNDARY_COPY[reason] : null,
    roundsStarted: record.roundsStarted,
    roundsCompleted: record.roundsCompleted,
    roundInProgress,
    nextRunAt: record.nextRunAt?.toISOString() ?? null,
    lastRunId: record.lastRunId,
    startedAt: record.startedAt.toISOString(),
    deadlineAt: record.deadlineAt.toISOString(),
    stoppedAt: record.stoppedAt?.toISOString() ?? null,
    intervalSeconds: record.intervalSeconds,
    boundaries: [
      { label: "最大轮次", limit: record.maxRounds, used: record.roundsStarted, unit: "轮" },
      {
        label: "最大预算",
        limit: microsToUsd(record.maxBudgetMicros),
        used: microsToUsd(record.budgetReservedMicros),
        unit: "美元",
        accountingLabel: "按单轮估算成本预留",
      },
      { label: "最大联系人数", limit: record.maxContacts, used: record.contactsUsed, unit: "人" },
      {
        label: "运行时长",
        limit: record.maxDurationSeconds,
        used: Math.min(elapsedSeconds, record.maxDurationSeconds),
        unit: "秒",
      },
    ],
  }
}

const AUTONOMY_STOP_REASON_COPY: Record<AutonomyStopReason, string> = {
  manual: "用户已手动停止",
  max_rounds: "已达到最大轮次",
  max_budget: "已达到最大预算",
  max_contacts: "已达到最大联系人数",
  time_window: "已达到运行时长上限",
  system_error: "系统异常，已安全停止",
}

const AUTONOMY_BOUNDARY_COPY: Record<AutonomyStopReason, string | null> = {
  manual: null,
  max_rounds: "最大轮次",
  max_budget: "最大预算",
  max_contacts: "最大联系人数",
  time_window: "运行时长",
  system_error: null,
}

function asAutonomyStopReason(value: string | null): AutonomyStopReason | undefined {
  return value && value in AUTONOMY_STOP_REASON_COPY ? value as AutonomyStopReason : undefined
}

function parseAutonomyConfig(
  body: Record<string, unknown>,
  env: GrowthRunEnv,
): { config: AutonomyConfig } | { error: string } {
  const boundaries = isRecord(body.boundaries) ? body.boundaries : {}
  const envRoundBudget = numericValue(env.GROWTH_RUN_ROUND_BUDGET_USD) ?? DEFAULT_AUTONOMY_ROUND_BUDGET_USD
  const fields = [
    parseBoundedNumber(boundaries.maxRounds, DEFAULT_AUTONOMY_MAX_ROUNDS, 1, 1000, true, "最大轮次"),
    parseBoundedNumber(boundaries.maxBudgetUsd, DEFAULT_AUTONOMY_MAX_BUDGET_USD, 0.01, 100_000, false, "最大预算"),
    parseBoundedNumber(boundaries.maxContacts, DEFAULT_AUTONOMY_MAX_CONTACTS, 1, 100_000, true, "最大联系人数"),
    parseBoundedNumber(boundaries.maxDurationSeconds, DEFAULT_AUTONOMY_MAX_DURATION_SECONDS, 1, 7 * 24 * 60 * 60, true, "运行时长"),
    parseBoundedNumber(body.intervalSeconds, DEFAULT_AUTONOMY_INTERVAL_SECONDS, 1, 24 * 60 * 60, true, "轮次间隔"),
    parseBoundedNumber(body.estimatedRoundCostUsd, envRoundBudget, 0.01, 10_000, false, "单轮估算成本"),
  ] as const
  const invalid = fields.find((field) => "error" in field)
  if (invalid && "error" in invalid) return { error: invalid.error }
  const [maxRounds, maxBudgetUsd, maxContacts, maxDurationSeconds, intervalSeconds, roundBudgetUsd] = fields
    .map((field) => "value" in field ? field.value : 0)
  if (roundBudgetUsd > maxBudgetUsd) {
    return { error: "最大预算不得低于单轮估算成本。" }
  }
  return {
    config: {
      intervalSeconds,
      maxRounds,
      maxBudgetMicros: usdToMicros(maxBudgetUsd),
      roundBudgetMicros: usdToMicros(roundBudgetUsd),
      maxContacts,
      maxDurationSeconds,
    },
  }
}

function parseBoundedNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  integer: boolean,
  label: string,
): { value: number } | { error: string } {
  if (value === undefined || value === null || value === "") return { value: fallback }
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed < min || parsed > max || (integer && !Number.isInteger(parsed))) {
    return { error: `${label}配置无效，允许范围为 ${min} 至 ${max}${integer ? " 的整数" : ""}。` }
  }
  return { value: parsed }
}

function numericValue(value: string | undefined): number | undefined {
  if (!value) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function usdToMicros(value: number): bigint {
  return BigInt(Math.round(value * USD_MICROS))
}

function microsToUsd(value: bigint): number {
  return Number(value) / USD_MICROS
}

function autonomyNow(context: GrowthRunContext): Date {
  const now = new Date(context.now())
  return Number.isNaN(now.getTime()) ? new Date() : now
}

async function withAutonomyLock<T>(
  tenantId: string,
  context: GrowthRunContext,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = context.autonomyOperations.get(tenantId) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const queued = previous.catch(() => undefined).then(() => gate)
  context.autonomyOperations.set(tenantId, queued)
  await previous.catch(() => undefined)
  try {
    return await operation()
  } finally {
    release()
    if (context.autonomyOperations.get(tenantId) === queued) {
      context.autonomyOperations.delete(tenantId)
    }
  }
}

/* ============================== 创建 & 轮询 ============================== */

async function handleRunCreate(request: Request, context: GrowthRunContext): Promise<Response> {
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

async function createGrowthRunExecution(input: {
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

async function handleRunPoll(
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

async function handleRunHistory(request: Request, context: GrowthRunContext): Promise<Response> {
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

async function handleAgentStats(request: Request, context: GrowthRunContext): Promise<Response> {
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

async function resolveActor(
  request: Request,
  context: GrowthRunContext,
): Promise<{ tenantId: string; userId: string } | null> {
  try {
    const actor = await context.actorResolver.resolve(request)
    const tenantId = actor.tenantId?.trim()
    const userId = actor.userId?.trim()
    return tenantId && userId ? { tenantId, userId } : null
  } catch {
    return null
  }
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

/* ==================== 猎影：真实买家情报（ImportYeti 海关数据） ==================== */

/**
 * 中文（及常见英文）国家名 → ISO 国家码映射。用于把观澜的目标市场翻译为
 * 买家搜索可识别的国别信号；已是国家码则原样返回。
 */
const COUNTRY_NAME_TO_CODE: Record<string, string> = {
  德国: "DE", 日本: "JP", 美国: "US", 英国: "GB", 法国: "FR",
  意大利: "IT", 西班牙: "ES", 荷兰: "NL", 加拿大: "CA", 墨西哥: "MX",
  巴西: "BR", 印度: "IN", 韩国: "KR", 澳大利亚: "AU", 波兰: "PL",
  土耳其: "TR", 越南: "VN", 泰国: "TH", 印度尼西亚: "ID", 俄罗斯: "RU",
  瑞士: "CH", 瑞典: "SE", 比利时: "BE", 奥地利: "AT", 阿联酋: "AE",
  沙特阿拉伯: "SA", 南非: "ZA", 新加坡: "SG", 马来西亚: "MY",
  germany: "DE", japan: "JP", usa: "US", "united states": "US",
  uk: "GB", "united kingdom": "GB", france: "FR", italy: "IT",
  spain: "ES", netherlands: "NL", canada: "CA", mexico: "MX",
}

/** 把观澜给出的国家名（中/英文或国家码）规范为 ISO 国家码；无法识别则返回 undefined。 */
function toCountryCode(raw: string | undefined): string | undefined {
  const value = stringValue(raw)
  if (!value) return undefined
  if (/^[A-Za-z]{2}$/.test(value)) return value.toUpperCase()
  const key = value.trim().toLowerCase()
  return COUNTRY_NAME_TO_CODE[value.trim()] ?? COUNTRY_NAME_TO_CODE[key]
}

/** ISO 码 → 英文国名（OutScraper/Google Maps 用英文国名召回率远高于中文）。 */
const COUNTRY_CODE_TO_EN: Record<string, string> = {
  DE: "Germany", JP: "Japan", US: "United States", GB: "United Kingdom", FR: "France",
  IT: "Italy", ES: "Spain", NL: "Netherlands", CA: "Canada", MX: "Mexico",
  BR: "Brazil", IN: "India", KR: "South Korea", AU: "Australia", PL: "Poland",
  TR: "Turkey", VN: "Vietnam", TH: "Thailand", ID: "Indonesia", RU: "Russia",
  CH: "Switzerland", SE: "Sweden", BE: "Belgium", AT: "Austria", AE: "United Arab Emirates",
  SA: "Saudi Arabia", ZA: "South Africa", SG: "Singapore", MY: "Malaysia",
}

/** 把观澜给出的国家名转为英文国名供 OutScraper 使用；已是英文则原样返回。 */
function toCountryEnglish(raw: string | undefined): string {
  const value = stringValue(raw) ?? ""
  const code = toCountryCode(value)
  if (code && COUNTRY_CODE_TO_EN[code]) return COUNTRY_CODE_TO_EN[code]
  return value
}

interface LieyingResult {
  output?: Record<string, unknown>
  summary: string
}

/**
 * 猎影买家发现：
 * 1. 从观澜输出提取搜索关键词与目标国家，构建买家情报查询；
 * 2. 调用同服务器真实买家搜索接口（ImportYeti live 海关数据）；
 * 3. 将真实买家映射为猎影输出结构，标注 source:'importyeti-live'；
 * 4. 若 0 结果 / 报错 / 超时，回退 OpenAI（标注 source:'openai-fallback'）。
 */
async function runLieyingDiscovery(input: {
  def: AgentDef
  run: GrowthRun
  priorOutputs: Array<{ cnName: string; name: string; output: unknown }>
  baseUrl: string
  model: string
  apiKey: string
  context: GrowthRunContext
  sessionCookie?: string
}): Promise<LieyingResult> {
  const { def, run, priorOutputs, baseUrl, model, apiKey, context, sessionCookie } = input
  const fetchImpl = context.fetch
  if (!fetchImpl) {
    if (run.autonomy?.realDataOnly) return { summary: "本轮没有产出：真实买家数据服务不可用。" }
    return lieyingOpenAiFallback({ def, run, priorOutputs, baseUrl, model, apiKey, fetchImpl: fetch, reason: "无可用 fetch" })
  }

  // 观澜(guanlan) 的输出（在猎影之前已产出）。
  const guanlan = priorOutputs.find((p) => p.cnName === "观澜")?.output
  const g = isRecord(guanlan) ? guanlan : {}
  const keywords = asArray(g.searchKeywords)
    .map((k) => stringValue(k))
    .filter((k): k is string => Boolean(k))
  const marketCountries = asArray(g.targetMarkets)
    .filter(isRecord)
    .map((m) => stringValue(m.country))
    .filter((c): c is string => Boolean(c))
  const countryCode = toCountryCode(marketCountries[0])

  // 组合「关键词 × 目标市场」多路查询，聚合去重以拿到 100+ 真实买家（单次 Google Maps 查询仅 ~20-30 条）。
  // Google Maps 对中文关键词召回≈0，故用 OpenAI 从产品派生英文检索词（不依赖观澜关键词质量）。
  const kwList = (await deriveEnglishSearchTerms({ product: run.product, guanlanKeywords: keywords, baseUrl, model, apiKey, fetchImpl })).slice(0, 6)
  // OutScraper 用英文国名召回率远高于中文；观澜无市场则默认几个主要汽车/制造业市场。
  const marketEn = (marketCountries.length ? marketCountries.map(toCountryEnglish) : []).filter(Boolean)
  const marketList = (marketEn.length ? marketEn : ["Germany", "United States", "Japan"]).slice(0, 3)
  const queries: Array<{ query: string; country: string }> = []
  for (const kw of kwList) {
    for (const country of marketList) {
      if (queries.length >= LIEYING_MAX_QUERIES) break
      queries.push({ query: kw, country })
    }
    if (queries.length >= LIEYING_MAX_QUERIES) break
  }

  try {
    const buyers = await aggregateRealBuyers({
      fetchImpl,
      queries,
      perQueryLimit: 200,
      targetTotal: Math.min(LIEYING_TARGET_BUYERS, run.autonomy?.contactLimit ?? LIEYING_TARGET_BUYERS),
      sessionCookie,
    })
    if (buyers.length === 0) {
      if (run.autonomy?.realDataOnly) return { summary: "本轮没有产出：真实买家搜索没有返回可核验结果。" }
      return lieyingOpenAiFallback({ def, run, priorOutputs, baseUrl, model, apiKey, fetchImpl, reason: "真实搜索返回 0 家买家" })
    }
    const mapped = buyers.map((b) => mapBuyerToLieying(b, countryCode))
    const output: Record<string, unknown> = {
      buyers: mapped,
      source: "apollo-live",
      count: mapped.length,
      queries: queries.map((q) => `${q.query}${q.country ? " · " + q.country : ""}`),
    }
    const names = mapped.map((m) => m.company).filter(Boolean)
    const summary = `通过企业数据库跨 ${queries.length} 组查询发现 ${mapped.length} 家真实买家${names.length ? `（如 ${names.slice(0, 2).join("、")}）` : ""}，已写入线索池。`
    return { output, summary }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    if (run.autonomy?.realDataOnly) {
      console.warn(`[growth-run] 自主运行未取得真实买家数据：${reason}`)
      return { summary: "本轮没有产出：真实买家数据服务暂时不可用。" }
    }
    return lieyingOpenAiFallback({ def, run, priorOutputs, baseUrl, model, apiKey, fetchImpl, reason })
  }
}

function autonomousNoOutputReason(
  key: GrowthAgentKey,
  run: GrowthRun,
  priorOutputs: Array<{ cnName: string; name: string; output: unknown }>,
): string | undefined {
  if (key === "guanlan") {
    const evidenceCount = run.product.knowledge.facts.length + run.product.knowledge.credibility.length
    return evidenceCount > 0 ? undefined : "产品没有可核验的事实证据。"
  }
  const outputOf = (cnName: string) => priorOutputs.find((item) => item.cnName === cnName)?.output
  const hasArray = (cnName: string, field: string) => {
    const output = outputOf(cnName)
    return isRecord(output) && asArray(output[field]).length > 0
  }
  if (key === "lieying" && !hasArray("观澜", "searchKeywords")) return "市场研判没有形成真实搜索条件。"
  if (key === "zhiyin" && !hasArray("猎影", "buyers")) return "没有取得真实买家数据，无法做价值匹配。"
  if (key === "zhibi" && !hasArray("知音", "scored")) return "没有基于真实买家的匹配结果，无法生成触达内容。"
  if (key === "shouheng" && !hasArray("执笔", "outreach")) return "没有真实依据的触达内容可供审查。"
  if (key === "feishu" && !hasArray("执笔", "outreach")) return "没有通过真实数据链路形成可执行内容。"
  if (key === "fupan" && !hasArray("拾节", "plan")) return "本轮没有形成真实数据支撑的触达计划。"
  return undefined
}

/** 用 OpenAI 从产品派生 3-5 个英文 Google Maps 检索词（中文关键词在地图检索几乎无召回）。 */
async function deriveEnglishSearchTerms(input: {
  product: GrowthProduct
  guanlanKeywords: string[]
  baseUrl: string
  model: string
  apiKey: string
  fetchImpl: typeof fetch
}): Promise<string[]> {
  const { product, guanlanKeywords, baseUrl, model, apiKey, fetchImpl } = input
  const system =
    "你是 B2B 采购检索专家。基于产品信息，给出用于 Google Maps 检索潜在买家/经销商/制造商的【英文】行业检索词。" +
    "只输出 JSON：{\"terms\":[string]}，包含 6-8 个多样化的简短英文检索词（覆盖 distributor/supplier/manufacturer/importer/wholesaler 等不同买家角色，例：'automotive stamping supplier'、'precision metal parts distributor'、'tier 1 auto parts manufacturer'、'metal components importer'）。禁止出现中文。"
  const k = product.knowledge
  const userContent =
    `产品名：${product.productName}\n概要：${product.summary}\n` +
    `适用角色：${JSON.stringify(k.roles)}\n应用场景：${JSON.stringify(k.scenarios)}\n能力优势：${JSON.stringify(k.advantages)}\n` +
    `观澜关键词（可能含中文，仅供参考）：${JSON.stringify(guanlanKeywords)}`
  try {
    const raw = await callOpenAiJson({ baseUrl, model, apiKey, fetchImpl, system, userContent })
    const obj = raw ? extractJsonObject(raw) : null
    const terms = obj
      ? asArray(obj.terms).map((t) => stringValue(t)).filter((t): t is string => typeof t === "string" && /[A-Za-z]/.test(t))
      : []
    if (terms.length) return terms
  } catch {
    /* 忽略，走兜底 */
  }
  const base = /[A-Za-z]/.test(product.productName) ? product.productName.replace(/[^\p{ASCII}]+/gu, "").trim() || "precision metal parts" : "precision metal parts"
  return [base, `${base} distributor`, `${base} supplier`, `${base} manufacturer`, `${base} importer`, "auto parts wholesaler"]
}

/** 多路 OutScraper 查询并发聚合、按公司名去重，直到达到目标数量或查询用尽。 */
async function aggregateRealBuyers(input: {
  fetchImpl: typeof fetch
  queries: Array<{ query: string; country: string }>
  perQueryLimit: number
  targetTotal: number
  sessionCookie?: string
}): Promise<Array<Record<string, unknown>>> {
  const { fetchImpl, queries, perQueryLimit, targetTotal, sessionCookie } = input
  const byName = new Map<string, Record<string, unknown>>()
  const CONCURRENCY = 4
  for (let i = 0; i < queries.length; i += CONCURRENCY) {
    const batch = queries.slice(i, i + CONCURRENCY)
    const settled = await Promise.allSettled(
      batch.map((q) => fetchRealBuyers({
        fetchImpl,
        query: q.query,
        country: q.country,
        limit: perQueryLimit,
        sessionCookie,
      })),
    )
    for (const s of settled) {
      if (s.status !== "fulfilled") continue
      for (const buyer of s.value) {
        // search-jobs 结果结构：{ id, company:{name,phone,country,city,category,rating}, scores, evidence, ... }
        const company = isRecord(buyer.company) ? buyer.company : buyer
        const name = stringValue(company.name) ?? stringValue(company.normalizedName)
        if (!name) continue
        const key = name.trim().toLowerCase()
        if (!byName.has(key)) byName.set(key, buyer)
      }
    }
    if (byName.size >= targetTotal) break
  }
  return [...byName.values()].slice(0, targetTotal)
}

/** 调用真实 OutScraper（Google Maps/Search）搜索并取回公司列表；带 ~30s 超时。 */
async function fetchRealBuyers(input: {
  fetchImpl: typeof fetch
  query: string
  country: string
  limit: number
  sessionCookie?: string
}): Promise<Array<Record<string, unknown>>> {
  const { fetchImpl, query, country, limit, sessionCookie } = input
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LIEYING_SEARCH_TIMEOUT_MS)
  try {
    const createRes = await fetchImpl(`${BUYER_INTEL_BASE_URL}/api/v1/search-jobs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(sessionCookie ? { Cookie: sessionCookie } : {}),
      },
      body: JSON.stringify({
        query,
        ...(country ? { country } : {}),
        limit,
        // 猎影只需要真实企业发现；联系人补全、邮箱验证和逐条 AI 解读
        // 属于后续步骤，不能阻塞这一阶段返回真实买家。
        detailLevel: "discovery",
      }),
      signal: controller.signal,
    })
    const createRaw = await createRes.text()
    if (!createRes.ok) {
      throw new Error(`企业数据搜索失败 HTTP ${createRes.status}：${createRaw.slice(0, 200)}`)
    }
    const created = parseJson(createRaw)
    // /api/v1/search-jobs 的创建响应同步内联 results。
    let buyers = asArray(created.results).filter(isRecord)
    if (buyers.length === 0) {
      const job = isRecord(created.job) ? created.job : {}
      const jobId = stringValue(job.id)
      if (jobId) {
        const resultsRes = await fetchImpl(
          `${BUYER_INTEL_BASE_URL}/api/v1/search-jobs/${encodeURIComponent(jobId)}/results`,
          {
            method: "GET",
            headers: sessionCookie ? { Cookie: sessionCookie } : undefined,
            signal: controller.signal,
          },
        )
        const resultsRaw = await resultsRes.text()
        if (resultsRes.ok) {
          const resultsBody = parseJson(resultsRaw)
          buyers = asArray(resultsBody.results).filter(isRecord)
        }
      }
    }
    return buyers
  } finally {
    clearTimeout(timer)
  }
}

/** 把一条真实买家记录映射为猎影输出的 buyer 结构。 */
function mapBuyerToLieying(
  buyer: Record<string, unknown>,
  fallbackCountry: string | undefined,
): { company: string; country: string; role: string; whyFit: string; contactHint: string } {
  // search-jobs 结果：真实公司数据在 buyer.company（OutScraper/Google Maps），外层 buyer.scores 为评分。
  const c = isRecord(buyer.company) ? buyer.company : buyer
  const scores = isRecord(buyer.scores) ? buyer.scores : {}
  const company = stringValue(c.name) ?? "（未命名买家）"
  const country = stringValue(c.country) ?? fallbackCountry ?? "未知"
  const city = stringValue(c.city)
  const state = stringValue(c.state)
  const category = stringValue(c.category)
  const role = category ?? "distributor"
  const rating = typeof c.rating === "number" ? c.rating : undefined
  const reviewCount = typeof c.reviewCount === "number" ? c.reviewCount : undefined
  const priority = typeof scores.priority === "number" ? scores.priority : undefined
  const locality = [city, state].filter(Boolean).join("，")
  const whyFit =
    [
      category ? `主营「${category}」` : "",
      locality ? `位于 ${locality}` : "",
      rating ? `Google 评分 ${rating}${reviewCount ? `（${reviewCount} 条评价）` : ""}` : "",
      priority ? `优先级评分 ${priority}` : "",
    ]
      .filter(Boolean)
      .join(" · ") || "Google Maps 匹配到的相关企业"

  // contactHint：优先用公司电话；否则用公司名做官网/LinkedIn 检索。
  const phone = stringValue(c.phone)
  const website = stringValue(c.website) ?? stringValue(c.site)
  const contactHint = phone
    ? `电话 ${phone}${website ? ` · 官网 ${website}` : ""}`
    : website
      ? `官网 ${website}`
      : "可据公司名做官网/LinkedIn 检索"

  return { company, country, role, whyFit, contactHint }
}

/** 猎影 OpenAI 回退：沿用原 runAgentJson，但在输出上标注 source:'openai-fallback'。 */
async function lieyingOpenAiFallback(input: {
  def: AgentDef
  run: GrowthRun
  priorOutputs: Array<{ cnName: string; name: string; output: unknown }>
  baseUrl: string
  model: string
  apiKey: string
  fetchImpl: typeof fetch
  reason: string
}): Promise<LieyingResult> {
  const { def, run, priorOutputs, baseUrl, model, apiKey, fetchImpl, reason } = input
  console.warn(`[growth-run] 猎影真实买家搜索不可用，回退 OpenAI：${reason}`)
  const userContent = buildAgentUserContent(def, run.product, priorOutputs)
  const parsed = await runAgentJson({ def, baseUrl, model, apiKey, fetchImpl, userContent })
  const output: Record<string, unknown> = { ...parsed.output, source: "openai-fallback" }
  return { output, summary: parsed.summary }
}

function buildAgentUserContent(
  def: AgentDef,
  product: GrowthProduct,
  priorOutputs: Array<{ cnName: string; name: string; output: unknown }>,
): string {
  const knowledgeLines = [
    `产品名称：${product.productName}`,
    `一句话摘要：${product.summary}`,
    `整体可信度：${product.confidence}`,
    "析微七维知识：",
    `- 事实证据 facts: ${fmtArr(product.knowledge.facts)}`,
    `- 能力优势 advantages: ${fmtArr(product.knowledge.advantages)}`,
    `- 客户收益 benefits: ${fmtArr(product.knowledge.benefits)}`,
    `- 适用角色 roles: ${fmtArr(product.knowledge.roles)}`,
    `- 应用场景 scenarios: ${fmtArr(product.knowledge.scenarios)}`,
    `- 限制条件 limits: ${fmtArr(product.knowledge.limits)}`,
    `- 可信度依据 credibility: ${fmtArr(product.knowledge.credibility)}`,
  ].join("\n")

  const priorLines = priorOutputs
    .map((p) => `【${p.cnName} ${p.name} 的输出】\n${truncate(JSON.stringify(p.output), 3500)}`)
    .join("\n\n")

  return [
    knowledgeLines,
    "",
    "===== 上游 Agent 已产出的结果（请充分利用，保持一致） =====",
    priorLines,
    "",
    `===== 你的任务（${def.cnName} · ${def.name}） =====`,
    `请严格输出如下结构的 JSON 对象（只输出 JSON 本体）：`,
    def.schemaHint,
  ].join("\n")
}

function fmtArr(arr: string[]): string {
  return arr.length ? arr.join("；") : "（无）"
}

/* ============================== OpenAI 调用 ============================== */

async function runAgentJson(input: {
  def: AgentDef
  baseUrl: string
  model: string
  apiKey: string
  fetchImpl: typeof fetch
  userContent: string
}): Promise<{ output: Record<string, unknown>; summary: string }> {
  const { def, baseUrl, model, apiKey, fetchImpl, userContent } = input

  const first = await callOpenAiJson({ baseUrl, model, apiKey, fetchImpl, system: def.system, userContent })
  let obj = extractJsonObject(first)
  if (!obj) {
    const retry = await callOpenAiJson({
      baseUrl,
      model,
      apiKey,
      fetchImpl,
      system:
        def.system +
        "\n\n重要：上一次输出无法被解析为合法 JSON。请只输出一个合法的 JSON 对象，不要任何多余字符、不要代码块围栏。",
      userContent,
    })
    obj = extractJsonObject(retry)
  }
  if (!obj) {
    throw new Error(`${def.cnName} 返回结果无法解析为 JSON。`)
  }

  const summary = deriveSummary(def.key, obj)
  return { output: obj, summary }
}

async function callOpenAiJson(input: {
  baseUrl: string
  model: string
  apiKey: string
  fetchImpl: typeof fetch
  system: string
  userContent: string
}): Promise<string | null> {
  let response: Response
  try {
    response = await input.fetchImpl(`${input.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${input.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: input.model,
        // GPT-5.x models (e.g. gpt-5.6-luna) reject `max_tokens` (require `max_completion_tokens`)
        // and only allow the default temperature — using either broke every LLM agent with HTTP 400.
        // 4000 gives scoring agents (知音) room to emit many buyers without truncating the JSON.
        max_completion_tokens: 4000,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.userContent },
        ],
      }),
    })
  } catch (error) {
    throw new Error(`无法连接 OpenAI：${error instanceof Error ? error.message : String(error)}`)
  }
  const raw = await response.text()
  if (!response.ok) {
    throw new Error(`OpenAI 返回错误 HTTP ${response.status}：${raw.slice(0, 200)}`)
  }
  return readChatCompletion(parseJson(raw))
}

function readChatCompletion(payload: Record<string, unknown>): string | null {
  const choices = Array.isArray(payload.choices) ? payload.choices : []
  for (const choice of choices) {
    const record = choice && typeof choice === "object" ? (choice as Record<string, unknown>) : {}
    const message =
      record.message && typeof record.message === "object" ? (record.message as Record<string, unknown>) : {}
    const content = stringValue(message.content)
    if (content) return content
  }
  return null
}

/* ============================== 摘要提炼 ============================== */

function deriveSummary(key: GrowthAgentKey, obj: Record<string, unknown>): string {
  switch (key) {
    case "guanlan": {
      const markets = asArray(obj.targetMarkets)
        .map((m) => (isRecord(m) ? stringValue(m.country) : undefined))
        .filter(Boolean)
      const kw = asArray(obj.searchKeywords).length
      return `锁定 ${markets.length} 个目标市场（${markets.slice(0, 3).join("、")}），提炼 ${kw} 组搜索关键词。`
    }
    case "lieying": {
      const buyers = asArray(obj.buyers)
      const names = buyers.map((b) => (isRecord(b) ? stringValue(b.company) : undefined)).filter(Boolean)
      return `发现 ${buyers.length} 家候选买家${names.length ? `（如 ${names.slice(0, 2).join("、")}）` : ""}。`
    }
    case "zhiyin": {
      const scored = asArray(obj.scored)
      const top = scored
        .map((s) => (isRecord(s) && typeof s.score === "number" ? s.score : 0))
        .sort((a, b) => b - a)[0]
      return `完成 ${scored.length} 家买家的价值匹配打分${top ? `，最高分 ${top}` : ""}。`
    }
    case "zhibi": {
      const n = asArray(obj.outreach).length
      return `生成 ${n} 条渠道原生触达文案（含产品证据引用）。`
    }
    case "shouheng": {
      const verdict = stringValue(obj.verdict) ?? "unknown"
      const blockers = asArray(obj.blockers).length
      return `合规审查结论：${verdict === "pass" ? "通过" : "需修正"}${blockers ? `，${blockers} 项阻断` : ""}。`
    }
    case "feishu": {
      const plan = asArray(obj.plan)
      return `制定 ${plan.length} 条渠道触达执行计划（仅计划，未实际发送）。`
    }
    case "fupan": {
      const rate = stringValue(obj.expectedReplyRate)
      const next = asArray(obj.nextActions).length
      return `完成闭环复盘${rate ? `，预期回复率 ${rate}` : ""}，给出 ${next} 项下一步行动。`
    }
    default:
      return "已完成。"
  }
}

/* ============================== 解析工具 ============================== */

function coerceProduct(value: unknown): GrowthProduct | null {
  if (!isRecord(value)) return null
  const productName = stringValue(value.productName)
  if (!productName) return null
  const k = isRecord(value.knowledge) ? value.knowledge : {}
  const knowledge: GrowthKnowledge = {
    facts: toStringArray(k.facts),
    advantages: toStringArray(k.advantages),
    benefits: toStringArray(k.benefits),
    roles: toStringArray(k.roles),
    scenarios: toStringArray(k.scenarios),
    limits: toStringArray(k.limits),
    credibility: toStringArray(k.credibility),
  }
  return {
    ...(stringValue(value.productId) ? { productId: stringValue(value.productId) } : {}),
    productName,
    confidence: clampInt(value.confidence, 0, 100, 60),
    summary: stringValue(value.summary) ?? "",
    knowledge,
  }
}

function extractJsonObject(content: string | null): Record<string, unknown> | null {
  if (!content) return null
  const direct = parseJson(content)
  if (Object.keys(direct).length > 0) return direct
  const start = content.indexOf("{")
  const end = content.lastIndexOf("}")
  if (start >= 0 && end > start) {
    const parsed = parseJson(content.slice(start, end + 1))
    if (Object.keys(parsed).length > 0) return parsed
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    const single = stringValue(value)
    return single ? [single] : []
  }
  return value
    .map((entry) => stringValue(entry))
    .filter((entry): entry is string => Boolean(entry))
    .slice(0, 20)
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, Math.round(num)))
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

function parseJson(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw)
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}
