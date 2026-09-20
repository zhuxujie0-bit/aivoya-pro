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
 *
 * 本文件是薄壳（barrel）：实现按职责拆分到 ./growth-run/*（types / shared /
 * agent-defs / openai-agent / lieying-discovery / autonomy / runs），
 * 这里只保留路由入口与对外类型的重新导出，保持外部导入路径不变。
 */

import {
  handleAgentStats,
  handleRunCreate,
  handleRunHistory,
  handleRunPoll,
} from "./growth-run/runs"
import {
  handleAutonomyStart,
  handleAutonomyState,
  handleAutonomyStop,
} from "./growth-run/autonomy"
import { json } from "./growth-run/shared"
import type { GrowthRunContext } from "./growth-run/types"

export { createGrowthRunContext } from "./growth-run/types"
export type {
  AgentRunState,
  AgentRunStatus,
  GrowthAgentKey,
  GrowthKnowledge,
  GrowthProduct,
  GrowthRunContext,
  GrowthRunEnv,
  RunStatus,
} from "./growth-run/types"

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
