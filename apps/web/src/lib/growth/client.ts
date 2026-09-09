import { markLocalError } from '@/i18n/local-error'

/**
 * 工作台「AI 增长建议」前端客户端。对接 web 内嵌服务器的 growth-suggestions 模块：
 * 复盘 Agent 基于近 30 天真实经营数据产出的建议。GET 读缓存，POST 触发一次真实生成。
 */

export type GrowthSuggestionType =
  | "市场窗口"
  | "内容优化"
  | "线索补全"
  | "触达优化"
  | "响应提醒"

export type GrowthSuggestionRoute =
  | "/search"
  | "/campaigns"
  | "/analytics"
  | "/inbox"
  | "/content"

export interface GrowthSuggestionDto {
  id: string
  type: GrowthSuggestionType
  title: string
  desc: string
  dataPoint: string
  evidenceCount: number
  primaryLabel: string
  primaryRoute: GrowthSuggestionRoute
  secondaryLabel: string
  secondaryAction: "dismiss" | "navigate"
}

export interface GrowthSuggestionsClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
  signal?: AbortSignal
}

export type GrowthSuggestionsApiResponse = {
  ok: boolean
  generatedAt: string | null
  stale?: boolean
  suggestions: GrowthSuggestionDto[]
  error?: { message?: string }
}

export function normalizeGrowthApiBaseUrl(value: string | undefined): string {
  return value?.trim().replace(/\/+$/, "") ?? ""
}

/** 读取按租户缓存的最近一批建议；无缓存时返回空（后端不编造）。 */
export async function getGrowthSuggestions(
  config: GrowthSuggestionsClientConfig = {},
): Promise<GrowthSuggestionsApiResponse> {
  return requestGrowthApi("/api/v1/growth-suggestions", { method: "GET" }, config)
}

/** 触发复盘 Agent 基于近 30 天真实快照生成一批新建议并回写缓存。 */
export async function generateGrowthSuggestions(
  config: GrowthSuggestionsClientConfig = {},
): Promise<GrowthSuggestionsApiResponse> {
  return requestGrowthApi(
    "/api/v1/growth-suggestions/generate",
    { method: "POST" },
    config,
  )
}

async function requestGrowthApi(
  path: string,
  init: RequestInit,
  config: GrowthSuggestionsClientConfig,
): Promise<GrowthSuggestionsApiResponse> {
  const requestFetch = config.fetch ?? fetch
  const base = normalizeGrowthApiBaseUrl(config.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL)
  try {
    const response = await requestFetch(`${base}${path}`, {
      ...init,
      signal: config.signal ?? init.signal,
    })
    const body = await response.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return { ok: false, generatedAt: null, suggestions: [], error: markLocalError({ message: "增长建议接口返回了无法识别的响应。" }, { key: 'dashboard.growthMalformedResponse' }) }
    }
    const record = body as Record<string, unknown>
    return {
      ok: record.ok === true,
      generatedAt: typeof record.generatedAt === "string" ? record.generatedAt : null,
      stale: record.stale === true,
      suggestions: Array.isArray(record.suggestions)
        ? (record.suggestions as GrowthSuggestionDto[])
        : [],
      ...(record.error && typeof record.error === "object"
        ? { error: record.error as { message?: string } }
        : {}),
    }
  } catch {
    return {
      ok: false,
      generatedAt: null,
      suggestions: [],
      error: markLocalError({ message: "无法连接增长建议服务，请稍后重试。" }, { key: 'dashboard.growthServiceUnavailable' }),
    }
  }
}
