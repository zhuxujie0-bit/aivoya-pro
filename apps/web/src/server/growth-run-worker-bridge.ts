/**
 * growth-run 的「worker 模式」桥接：当 WORKER_FIND_CUSTOMERS=true 时，把
 * 观澜(guanlan)/猎影(lieying)/知音(zhiyin) 三步委托给 canonical worker 链
 * （通过 canonical API 入队 + 轮询），而不是在 web 进程内跑这三步的 LLM 调用。
 *
 * 析微(xiwei，第 0 步，已完成) 与尾部 执笔/守衡/拾节/复盘 仍留在 web 内（见 design
 * risks #6：本设计只把这三步路由到 worker）。growth-run-runtime.ts / processRun 在
 * AGENT_DEFS 循环之前调用本桥接来填充这三个 agent 的状态。
 *
 * 本文件只依赖 growth-run-api.ts 的「已导出」类型（GrowthProduct/AgentRunState/...）
 * 与结构化的 run 形状（GrowthRunLike），因此无需修改 growth-run-api.ts（其 GrowthRun
 * 接口未导出）——由 Integrate agent 在 processRun 里接线本桥接。
 */

import type {
  AgentRunState,
  GrowthAgentKey,
  GrowthProduct,
  RunStatus,
} from "./growth-run/types"
import {
  enqueueFindCustomersRun,
  pollFindCustomersRun,
  type FindCustomersEnqueueContext,
  type FindCustomersPollResult,
  type FindCustomersProduct,
  type FindCustomersStrategy,
} from "./find-customers-enqueue"

/** 本桥接需要读写的最小 run 形状（与 growth-run-api.ts 的内部 GrowthRun 结构兼容）。 */
export interface GrowthRunLike {
  status: RunStatus
  agents: AgentRunState[]
  product: GrowthProduct
}

/** worker 委托的三个 agent（按链路顺序）。 */
const WORKER_AGENT_KEYS: readonly GrowthAgentKey[] = ["guanlan", "lieying", "zhiyin"]

export interface WorkerBridgeEnv {
  /** 真值时启用 worker 模式（否则回退 in-web）。 */
  WORKER_FIND_CUSTOMERS?: string
  /** canonical API 基址，默认 http://127.0.0.1:3355。 */
  AIVO_API_BASE_URL?: string
}

export interface WorkerBridgeOptions {
  env: WorkerBridgeEnv
  fetch: typeof fetch
  /** 轮询间隔（毫秒），默认 2000。 */
  pollIntervalMs?: number
  /** 轮询总超时（毫秒），默认 180000（与多步内容管线一致，见 risks #8）。 */
  pollTimeoutMs?: number
  /** 可注入的 sleep（测试用）。 */
  sleep?: (ms: number) => Promise<void>
  /** 可选的观澜预置策略（若 SPA 已有目标市场/关键词）。 */
  strategy?: FindCustomersStrategy
}

const DEFAULT_POLL_INTERVAL_MS = 2_000
const DEFAULT_POLL_TIMEOUT_MS = 180_000

/** 判定 WORKER_FIND_CUSTOMERS 是否为真值。 */
export function isWorkerFindCustomersEnabled(env: WorkerBridgeEnv): boolean {
  const raw = env.WORKER_FIND_CUSTOMERS?.trim().toLowerCase()
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on"
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

function toFindCustomersProduct(product: GrowthProduct): FindCustomersProduct {
  return {
    productName: product.productName,
    confidence: product.confidence,
    summary: product.summary,
    knowledge: {
      facts: [...product.knowledge.facts],
      advantages: [...product.knowledge.advantages],
      benefits: [...product.knowledge.benefits],
      roles: [...product.knowledge.roles],
      scenarios: [...product.knowledge.scenarios],
      limits: [...product.knowledge.limits],
      credibility: [...product.knowledge.credibility],
    },
  }
}

/**
 * 通过 worker 运行 观澜→猎影→知音，并把结果写回 run.agents 对应状态。
 *
 * 契约：调用方（processRun）应在 AGENT_DEFS 循环之前调用本函数；成功后应「跳过」
 * 这三步的 in-process LLM 调用（它们的 state.status 已被设为 done/failed）。析微与
 * 尾部 agent 不受影响。
 *
 * 返回是否成功接管这三步；失败时返回 false，调用方可回退 in-web 路径。
 */
export async function runFindCustomersViaWorker(
  run: GrowthRunLike,
  options: WorkerBridgeOptions,
  sessionCookie: string | undefined,
): Promise<boolean> {
  const enqueueContext: FindCustomersEnqueueContext = {
    env: { ...(options.env.AIVO_API_BASE_URL ? { AIVO_API_BASE_URL: options.env.AIVO_API_BASE_URL } : {}) },
    fetch: options.fetch,
  }
  const sleep = options.sleep ?? defaultSleep
  const intervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  const timeoutMs = options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS

  // 三步置为 running（UI 反映 worker 正在处理）。
  markStatus(run, WORKER_AGENT_KEYS, "running")

  let enqueued
  try {
    enqueued = await enqueueFindCustomersRun(
      enqueueContext,
      {
        product: toFindCustomersProduct(run.product),
        ...(options.strategy ? { strategy: options.strategy } : {}),
      },
      sessionCookie,
    )
  } catch (error) {
    failAll(run, WORKER_AGENT_KEYS, error)
    return false
  }

  const deadline = Date.now() + timeoutMs
  let last: FindCustomersPollResult | null = null
  try {
    // 首次轮询前稍等，给 worker 拾取的时间；随后按间隔轮询直至终态或超时。
    while (Date.now() < deadline) {
      await sleep(intervalMs)
      const poll = await pollFindCustomersRun(enqueueContext, enqueued.jobId, sessionCookie)
      last = poll
      if (poll.done) {
        applyResult(run, poll)
        return true
      }
      if (poll.failed) {
        failAll(
          run,
          WORKER_AGENT_KEYS,
          new Error(poll.errorCode ? `worker 失败：${poll.errorCode}` : "worker 任务失败。"),
        )
        return false
      }
    }
  } catch (error) {
    failAll(run, WORKER_AGENT_KEYS, error)
    return false
  }

  // 超时：标记失败（沿用 growth-run 语义：失败也继续链路，下游拿到已有上游输出）。
  failAll(
    run,
    WORKER_AGENT_KEYS,
    new Error(
      last ? `worker 任务未在超时内完成（末次状态 ${last.status}）。` : "worker 任务轮询超时。",
    ),
  )
  return false
}

/** 把 poll 结果写回 run.agents 的三步状态。 */
function applyResult(run: GrowthRunLike, poll: FindCustomersPollResult): void {
  for (const agent of poll.agents) {
    const state = run.agents.find((a) => a.key === agent.key)
    if (!state) continue
    state.output = agent.output
    state.summary = agent.summary
    state.status = "done"
  }
  // 若某步在 result 中缺失，则标记失败而非悬挂在 running。
  for (const key of WORKER_AGENT_KEYS) {
    const state = run.agents.find((a) => a.key === key)
    if (state && state.status === "running") {
      state.status = "failed"
      state.error = "worker 未返回该步骤的输出。"
    }
  }
}

function markStatus(
  run: GrowthRunLike,
  keys: readonly GrowthAgentKey[],
  status: AgentRunState["status"],
): void {
  for (const key of keys) {
    const state = run.agents.find((a) => a.key === key)
    if (state) state.status = status
  }
}

function failAll(run: GrowthRunLike, keys: readonly GrowthAgentKey[], error: unknown): void {
  const message = error instanceof Error ? error.message : "worker 委托失败。"
  for (const key of keys) {
    const state = run.agents.find((a) => a.key === key)
    if (state && state.status !== "done") {
      state.status = "failed"
      state.error = message
    }
  }
}
