/**
 * growth-run 的共享常量与工具函数。
 *
 * 从 growth-run-api.ts 纯搬迁而来：把不依赖 autonomy.ts 的通用逻辑（常量、
 * resolveActor、联系人数边界裁剪、JSON/校验工具）集中到这里，
 * 使 runs.ts 不必反过来依赖 autonomy.ts。
 */

import type { GrowthKnowledge, GrowthProduct, GrowthRun, GrowthRunContext } from "./types"

/* ============================== 常量 ============================== */

export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini"

/** 同服务器买家情报（真实 ImportYeti 海关数据）搜索接口。127.0.0.1 在 NO_PROXY 中，不走代理。 */
export const BUYER_INTEL_BASE_URL = "http://127.0.0.1:3344"
/** 猎影真实买家搜索的整体超时（毫秒），超时则回退 OpenAI。 */
export const LIEYING_SEARCH_TIMEOUT_MS = 30_000
/** 猎影多路查询上限（关键词 × 市场），避免过多 OutScraper 调用。 */
export const LIEYING_MAX_QUERIES = 15
/** 猎影目标真实买家数量（聚合去重后）。 */
export const LIEYING_TARGET_BUYERS = 1000

export const DEFAULT_AUTONOMY_MAX_ROUNDS = 20
export const DEFAULT_AUTONOMY_MAX_BUDGET_USD = 25
export const DEFAULT_AUTONOMY_MAX_CONTACTS = 1000
export const DEFAULT_AUTONOMY_MAX_DURATION_SECONDS = 8 * 60 * 60
export const DEFAULT_AUTONOMY_INTERVAL_SECONDS = 60
export const DEFAULT_AUTONOMY_ROUND_BUDGET_USD = 1.25
export const DEFAULT_AUTONOMY_CONTACTS_PER_ROUND = 100
export const USD_MICROS = 1_000_000

/* ============================== resolveActor ============================== */

export async function resolveActor(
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

/* ============================== 自主运行联系人数边界 ============================== */

export function countAutonomyContacts(run: GrowthRun): number {
  const output = run.agents.find((agent) => agent.key === "lieying")?.output
  return isRecord(output) ? asArray(output.buyers).length : 0
}

export function enforceAutonomyContactLimit(run: GrowthRun): void {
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

/* ============================== 解析工具 ============================== */

export function coerceProduct(value: unknown): GrowthProduct | null {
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

export function extractJsonObject(content: string | null): Record<string, unknown> | null {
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

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    const single = stringValue(value)
    return single ? [single] : []
  }
  return value
    .map((entry) => stringValue(entry))
    .filter((entry): entry is string => Boolean(entry))
    .slice(0, 20)
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, Math.round(num)))
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

export function parseJson(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw)
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}
