/**
 * Web → canonical API bridge for the find-customers agent chain.
 *
 * The web embedded server runs on the aivoya_web store and per AGENTS.md must
 * NEVER write the canonical background_jobs/outbox directly. So enqueuing the
 * 观澜→猎影→知音 worker chain goes over HTTP to the canonical API (apps/api,
 * default http://127.0.0.1:3355) at:
 *
 *   POST /api/v1/agent-runs/find-customers      → { jobId, findCustomersRunId, status, ... }
 *   GET  /api/v1/agent-runs/find-customers/:id   → { status, result, ... }
 *
 * The browser session cookie is forwarded so the API's SessionAuthGuard/
 * TenantGuard resolve the same tenant the SPA is logged into. pollFindCustomersRun
 * adapts the canonical job result into the existing growth-run agent shape so the
 * SPA rendering is unchanged.
 */

const DEFAULT_API_BASE_URL = "http://127.0.0.1:3355"

/* ============================== 类型 ============================== */

/** 析微(xiwei) 七维知识，web 已算出，原样透传给 worker 作为链路种子（不重算）。 */
export interface FindCustomersKnowledge {
  facts: string[]
  advantages: string[]
  benefits: string[]
  roles: string[]
  scenarios: string[]
  limits: string[]
  credibility: string[]
}

export interface FindCustomersProduct {
  productName: string
  confidence: number
  summary: string
  knowledge: FindCustomersKnowledge
}

export interface FindCustomersStrategy {
  targetMarkets?: Array<{ country: string; reason: string }>
  searchKeywords?: string[]
}

export interface FindCustomersEnqueueResult {
  jobId: string
  findCustomersRunId: string
  status: string
}

/** 观澜产出 */
export interface GuanlanOutput {
  targetMarkets: Array<{ country: string; reason: string }>
  buyerArchetypes: unknown[]
  searchKeywords: string[]
  timingSignals: string[]
}

/** 猎影产出 */
export interface LieyingOutput {
  buyers: Array<{
    company: string
    country: string
    role: string
    whyFit: string
    contactHint: string
  }>
  source: "apollo-live" | "openai-fallback" | string
  count: number
  queries: string[]
}

/** 知音产出 */
export interface ZhiyinOutput {
  scored: Array<{
    company: string
    score: number
    credibility: string
    purchaseMaturity: string
    priority: string
    valueHypothesis: string
  }>
}

/** worker 写回 background_jobs.result 的完整结果（findCustomersJobResultSchema 校验）。 */
export interface FindCustomersResult {
  findCustomersRunId: string
  guanlan: GuanlanOutput
  lieying: LieyingOutput
  zhiyin: ZhiyinOutput
  agentRuns?: Array<{ agentId: string; runId: string; status: string }>
  memory?: { recalledCounts?: { guanlan?: number; lieying?: number; zhiyin?: number } }
}

/** 规范化后的轮询结果：把 worker 三步产出映射为 SPA 已有的 agent 卡片形状。 */
export interface FindCustomersPollResult {
  /** 后台任务状态：ACCEPTED/QUEUED/RUNNING/SUCCEEDED/DEAD/CANCELLED/BLOCKED */
  status: string
  /** 三步是否已产出（result 非空）。 */
  done: boolean
  /** 是否终态失败。 */
  failed: boolean
  errorCode: string | null
  /** 每个 agent 的 { key, output, summary } —— 供 growth-run-worker-bridge 填充 run.agents。 */
  agents: Array<{
    key: "guanlan" | "lieying" | "zhiyin"
    output: unknown
    summary: string
  }>
  /** worker 返回的原始 result（可能为 null，任务未完成时）。 */
  result: FindCustomersResult | null
}

export interface FindCustomersEnqueueEnv {
  AIVO_API_BASE_URL?: string
}

export interface FindCustomersEnqueueContext {
  env: FindCustomersEnqueueEnv
  fetch: typeof fetch
}

export class FindCustomersEnqueueError extends Error {
  readonly status?: number
  readonly code?: string
  constructor(message: string, status?: number, code?: string) {
    super(message)
    this.name = "FindCustomersEnqueueError"
    this.status = status
    this.code = code
  }
}

/* ============================== 路径匹配 ============================== */

/**
 * 可选：若希望在 web 嵌入式服务器上暴露一个专门的转发端点（而非 SPA 直连 API），
 * Integrate agent 可在 vite.config 中间件链里加一个
 *   isFindCustomersApiPath(pathname) ? findCustomersRuntime
 * 分支，紧挨现有的 isGrowthRunApiPath 分支。默认流程（growth-run-worker-bridge
 * 在进程内调用 enqueue/poll）不需要它。
 */
export function isFindCustomersApiPath(pathname: string): boolean {
  return (
    pathname === "/api/v1/agent-runs/find-customers" ||
    pathname.startsWith("/api/v1/agent-runs/find-customers/")
  )
}

/* ============================== 工具 ============================== */

function baseUrlOf(context: FindCustomersEnqueueContext): string {
  const raw = (context.env.AIVO_API_BASE_URL ?? DEFAULT_API_BASE_URL).trim() || DEFAULT_API_BASE_URL
  return raw.replace(/\/+$/, "")
}

function authHeaders(sessionCookie: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  }
  if (sessionCookie) headers.Cookie = sessionCookie
  return headers
}

async function safeJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const value = await response.json()
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/* ============================== enqueue ============================== */

/**
 * 向 canonical API 提交 find-customers 运行（写入 background_jobs + outbox，worker 拾取）。
 * @param sessionCookie 浏览器会话 Cookie，用于让 API 解析同一租户。
 */
export async function enqueueFindCustomersRun(
  context: FindCustomersEnqueueContext,
  input: { product: FindCustomersProduct; strategy?: FindCustomersStrategy },
  sessionCookie: string | undefined,
): Promise<FindCustomersEnqueueResult> {
  const url = `${baseUrlOf(context)}/api/v1/agent-runs/find-customers`
  const body: { product: FindCustomersProduct; strategy?: FindCustomersStrategy } = {
    product: input.product,
    ...(input.strategy ? { strategy: input.strategy } : {}),
  }
  let response: Response
  try {
    response = await context.fetch(url, {
      method: "POST",
      headers: authHeaders(sessionCookie),
      body: JSON.stringify(body),
    })
  } catch (error) {
    throw new FindCustomersEnqueueError(
      `无法连接到 canonical API（${url}）：${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (!response.ok) {
    const payload = await safeJson(response)
    const code = typeof payload.code === "string" ? payload.code : undefined
    throw new FindCustomersEnqueueError(
      `find-customers 入队失败（HTTP ${response.status}${code ? ` ${code}` : ""}）。`,
      response.status,
      code,
    )
  }
  const payload = await safeJson(response)
  const jobId = typeof payload.jobId === "string" ? payload.jobId : undefined
  const findCustomersRunId =
    typeof payload.findCustomersRunId === "string" ? payload.findCustomersRunId : jobId
  if (!jobId || !findCustomersRunId) {
    throw new FindCustomersEnqueueError("canonical API 未返回有效的 jobId/findCustomersRunId。")
  }
  return {
    jobId,
    findCustomersRunId,
    status: typeof payload.status === "string" ? payload.status : "ACCEPTED",
  }
}

/* ============================== poll ============================== */

const SUCCESS_STATUS = "SUCCEEDED"
const TERMINAL_FAILURE_STATUSES = new Set(["DEAD", "CANCELLED", "BLOCKED"])

/**
 * 轮询一次 find-customers 运行，并把 worker 结果规范化为 SPA agent 卡片形状。
 * @param jobId 由 enqueue 返回（等于 findCustomersRunId，job.id === run.id）。
 */
export async function pollFindCustomersRun(
  context: FindCustomersEnqueueContext,
  jobId: string,
  sessionCookie: string | undefined,
): Promise<FindCustomersPollResult> {
  const url = `${baseUrlOf(context)}/api/v1/agent-runs/find-customers/${encodeURIComponent(jobId)}`
  let response: Response
  try {
    response = await context.fetch(url, { method: "GET", headers: authHeaders(sessionCookie) })
  } catch (error) {
    throw new FindCustomersEnqueueError(
      `无法连接到 canonical API（${url}）：${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (!response.ok) {
    const payload = await safeJson(response)
    const code = typeof payload.code === "string" ? payload.code : undefined
    throw new FindCustomersEnqueueError(
      `find-customers 轮询失败（HTTP ${response.status}${code ? ` ${code}` : ""}）。`,
      response.status,
      code,
    )
  }
  const payload = await safeJson(response)
  const status = typeof payload.status === "string" ? payload.status : "RUNNING"
  const errorCode = typeof payload.errorCode === "string" ? payload.errorCode : null
  const result = coerceResult(payload.result)
  return {
    status,
    done: status === SUCCESS_STATUS && result !== null,
    failed: TERMINAL_FAILURE_STATUSES.has(status),
    errorCode,
    agents: result ? adaptAgents(result) : [],
    result,
  }
}

/* ============================== 结果适配 ============================== */

/** 把 worker result 映射为 SPA 需要的 agents[]（guanlan/lieying/zhiyin）。 */
export function adaptAgents(
  result: FindCustomersResult,
): FindCustomersPollResult["agents"] {
  const marketCount = result.guanlan?.targetMarkets?.length ?? 0
  const buyerCount = result.lieying?.count ?? result.lieying?.buyers?.length ?? 0
  const scoredCount = result.zhiyin?.scored?.length ?? 0
  return [
    {
      key: "guanlan",
      output: result.guanlan,
      summary: `观澜识别 ${marketCount} 个目标市场，产出搜索关键词与时机信号。`,
    },
    {
      key: "lieying",
      output: result.lieying,
      summary:
        `猎影发现 ${buyerCount} 家候选买家` +
        (result.lieying?.source === "apollo-live"
          ? "（Apollo 实时数据）。"
          : result.lieying?.source === "openai-fallback"
            ? "（OpenAI 回退）。"
            : "。"),
    },
    {
      key: "zhiyin",
      output: result.zhiyin,
      summary: `知音完成 ${scoredCount} 家买家的价值匹配打分与优先级排序。`,
    },
  ]
}

function coerceResult(raw: unknown): FindCustomersResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  if (!record.guanlan && !record.lieying && !record.zhiyin) return null
  return record as unknown as FindCustomersResult
}
