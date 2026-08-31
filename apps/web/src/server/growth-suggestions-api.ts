/**
 * 增长建议（growth-suggestions）——复盘（fupan）Agent 常驻建议流
 *
 * 工作台「AI 增长建议」的真实后端。不再写死 mock：复盘 Agent 基于近 30 天的**真实**
 * 经营快照（触达活动指标 + 会话询盘分布 + 线索池状态）产出结构化增长建议，按租户缓存。
 *
 * 路由（挂载于 /api/v1/growth-suggestions）：
 *   GET  /api/v1/growth-suggestions           读按租户的内存缓存；无缓存返回空（不编造）
 *   POST /api/v1/growth-suggestions/generate  采集真实快照 → 复盘 OpenAI → 严格 JSON → 写缓存
 *
 * 数据来源采集：转发浏览器请求的 Cookie 做同源自调用，复用各模块已鉴权的聚合口径，
 * 不重写 prisma 查询：
 *   - 触达活动  GET {web}/api/v1/campaigns
 *   - 会话询盘  GET {web}/api/v1/conversations?category=all_valid
 *   - 线索池    GET {canonical}/api/v1/leads
 * 任一源失败仅从快照剔除该维度，不整体失败。无 OPENAI_API_KEY 或数据不足 → 空建议（绝不编造）。
 */

import type { ActorResolver } from "./request-actor"

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
const DEFAULT_OPENAI_MODEL = "gpt-4o-mini"
/** 同源 web 内嵌服务器（campaigns/conversations）。127.0.0.1 在 NO_PROXY 中，不走代理。 */
const DEFAULT_WEB_SELF_BASE_URL = "http://127.0.0.1:3344"
/** canonical API（线索池）。 */
const DEFAULT_CANONICAL_BASE_URL = "http://127.0.0.1:3355"
/** 建议缓存新鲜期：超过则标记 stale，前端会后台重算。 */
const STALE_MS = 6 * 60 * 60 * 1000
/** 复盘只看近 30 天的会话。 */
const WINDOW_DAYS = 30
/** 单批建议上限，避免模型返回过多卡片。 */
const MAX_SUGGESTIONS = 6

/* ============================== 类型 ============================== */

export const GROWTH_SUGGESTION_TYPES = [
  "市场窗口",
  "内容优化",
  "线索补全",
  "触达优化",
  "响应提醒",
] as const
export type GrowthSuggestionType = (typeof GROWTH_SUGGESTION_TYPES)[number]

export const GROWTH_SUGGESTION_ROUTES = [
  "/search",
  "/campaigns",
  "/analytics",
  "/inbox",
  "/content",
] as const
export type GrowthSuggestionRoute = (typeof GROWTH_SUGGESTION_ROUTES)[number]

export interface GrowthSuggestionDto {
  id: string
  type: GrowthSuggestionType
  title: string
  desc: string
  /** 一句话数据点，须引用快照中的真实数字。 */
  dataPoint: string
  /** 该建议引用的真实指标条数（1-3）。 */
  evidenceCount: number
  primaryLabel: string
  primaryRoute: GrowthSuggestionRoute
  secondaryLabel: string
  secondaryAction: "dismiss" | "navigate"
}

export interface GrowthSuggestionsBatch {
  generatedAt: string
  suggestions: GrowthSuggestionDto[]
}

export interface GrowthSuggestionsEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
  /** web 自身基址（campaigns/conversations 自调用），默认 127.0.0.1:3344。 */
  WEB_SELF_BASE_URL?: string
  /** canonical API 基址（线索池），默认 127.0.0.1:3355。 */
  AIVO_API_BASE_URL?: string
}

export interface GrowthSuggestionsContext {
  env: GrowthSuggestionsEnv
  fetch?: typeof fetch
  now: () => string
  actorResolver: ActorResolver
  /** 按租户缓存最近一批建议。 */
  cache: Map<string, GrowthSuggestionsBatch>
}

export function createGrowthSuggestionsContext(input: {
  env?: GrowthSuggestionsEnv
  fetch?: typeof fetch
  now?: () => string
  actorResolver: ActorResolver
}): GrowthSuggestionsContext {
  return {
    env: input.env ?? {},
    ...(input.fetch ? { fetch: input.fetch } : {}),
    now: input.now ?? (() => new Date().toISOString()),
    actorResolver: input.actorResolver,
    cache: new Map<string, GrowthSuggestionsBatch>(),
  }
}

export function isGrowthSuggestionsApiPath(pathname: string): boolean {
  return (
    pathname === "/api/v1/growth-suggestions" ||
    pathname === "/api/v1/growth-suggestions/generate"
  )
}

/* ============================== 路由 ============================== */

export async function handleGrowthSuggestionsRequest(
  request: Request,
  context: GrowthSuggestionsContext,
): Promise<Response> {
  const url = new URL(request.url)
  const pathname = url.pathname.replace(/\/+$/, "") || "/api/v1/growth-suggestions"
  try {
    if (pathname === "/api/v1/growth-suggestions" && request.method === "GET") {
      return await handleGet(request, context)
    }
    if (pathname === "/api/v1/growth-suggestions/generate" && request.method === "POST") {
      return await handleGenerate(request, context)
    }
    return json({ ok: false, error: { message: "增长建议接口不存在。" } }, 404)
  } catch (error) {
    console.warn("[growth-suggestions] unexpected error:", error)
    return json({ ok: false, error: { message: "增长建议服务暂时不可用，请稍后重试。" } }, 500)
  }
}

async function resolveTenantId(
  request: Request,
  context: GrowthSuggestionsContext,
): Promise<string | null> {
  try {
    const actor = await context.actorResolver.resolve(request)
    return actor.tenantId?.trim() || null
  } catch {
    return null
  }
}

async function handleGet(
  request: Request,
  context: GrowthSuggestionsContext,
): Promise<Response> {
  const tenantId = await resolveTenantId(request, context)
  if (!tenantId) return json({ ok: false, error: { message: "未识别到有效登录。" } }, 401)
  const batch = context.cache.get(tenantId)
  if (!batch) {
    return json({ ok: true, generatedAt: null, stale: true, suggestions: [] })
  }
  return json({
    ok: true,
    generatedAt: batch.generatedAt,
    stale: isStale(batch.generatedAt, context.now()),
    suggestions: batch.suggestions,
  })
}

async function handleGenerate(
  request: Request,
  context: GrowthSuggestionsContext,
): Promise<Response> {
  const tenantId = await resolveTenantId(request, context)
  if (!tenantId) return json({ ok: false, error: { message: "未识别到有效登录。" } }, 401)

  const apiKey = stringValue(context.env.OPENAI_API_KEY)
  const fetchImpl = context.fetch
  if (!apiKey || !fetchImpl) {
    // 无模型能力：诚实返回既有缓存（可能为空），绝不编造。
    const cached = context.cache.get(tenantId)
    return json({
      ok: false,
      error: { message: "未配置 OpenAI，无法生成增长建议。" },
      generatedAt: cached?.generatedAt ?? null,
      suggestions: cached?.suggestions ?? [],
    }, 503)
  }

  // 转发登录 Cookie 做同源自调用，复用各模块已鉴权的聚合口径。
  const cookie = request.headers.get("cookie") ?? ""
  const snapshot = await gatherSnapshot(context, fetchImpl, cookie)

  if (isSnapshotEmpty(snapshot)) {
    // 近 30 天没有任何真实经营数据：返回空建议，不编造。
    const batch: GrowthSuggestionsBatch = { generatedAt: context.now(), suggestions: [] }
    context.cache.set(tenantId, batch)
    return json({ ok: true, generatedAt: batch.generatedAt, stale: false, suggestions: [] })
  }

  let raw: string | null
  try {
    raw = await callOpenAiJson({
      baseUrl: resolveOpenAiBaseUrl(context.env.OPENAI_BASE_URL),
      model: stringValue(context.env.OPENAI_MODEL) ?? DEFAULT_OPENAI_MODEL,
      apiKey,
      fetchImpl,
      system: FUPAN_SYSTEM_PROMPT,
      userContent: buildUserContent(snapshot),
    })
  } catch (error) {
    console.warn("[growth-suggestions] OpenAI error:", error)
    const cached = context.cache.get(tenantId)
    return json({
      ok: false,
      error: { message: "复盘 Agent 生成失败，请稍后重试。" },
      generatedAt: cached?.generatedAt ?? null,
      suggestions: cached?.suggestions ?? [],
    }, 502)
  }

  const suggestions = parseSuggestions(raw)
  const batch: GrowthSuggestionsBatch = { generatedAt: context.now(), suggestions }
  context.cache.set(tenantId, batch)
  return json({ ok: true, generatedAt: batch.generatedAt, stale: false, suggestions })
}

/* ============================== 快照采集 ============================== */

interface CampaignsSnapshot {
  activeCampaigns: number
  totalCampaigns: number
  totalSent: number
  totalReplied: number
  replyRatePct: number | null
  perCampaign: Array<{ name: string; status: string; sent: number; replyRatePct: number | null }>
}

interface ConversationsSnapshot {
  windowDays: number
  count: number
  unansweredCount: number
  newInquiries: number
  byCountry: Array<{ country: string; count: number }>
  byIntent: Array<{ intent: string; count: number }>
}

interface LeadsSnapshot {
  leadCount: number
  pendingCount: number
  highRiskCount: number
  fullyVerifiedCount: number
  verificationPassRate: number
}

interface GrowthSnapshot {
  generatedAt: string
  windowDays: number
  campaigns: CampaignsSnapshot | null
  conversations: ConversationsSnapshot | null
  leads: LeadsSnapshot | null
}

async function gatherSnapshot(
  context: GrowthSuggestionsContext,
  fetchImpl: typeof fetch,
  cookie: string,
): Promise<GrowthSnapshot> {
  const webBase = normalizeBaseUrl(context.env.WEB_SELF_BASE_URL) || DEFAULT_WEB_SELF_BASE_URL
  const canonicalBase = normalizeBaseUrl(context.env.AIVO_API_BASE_URL) || DEFAULT_CANONICAL_BASE_URL
  const nowIso = context.now()

  const [campaigns, conversations, leads] = await Promise.all([
    fetchCampaigns(fetchImpl, webBase, cookie),
    fetchConversations(fetchImpl, webBase, cookie, nowIso),
    fetchLeads(fetchImpl, canonicalBase, cookie),
  ])

  return { generatedAt: nowIso, windowDays: WINDOW_DAYS, campaigns, conversations, leads }
}

async function fetchJson(
  fetchImpl: typeof fetch,
  urlStr: string,
  cookie: string,
): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetchImpl(urlStr, {
      method: "GET",
      headers: cookie ? { cookie, accept: "application/json" } : { accept: "application/json" },
    })
    if (!response.ok) return null
    const body = await response.json().catch(() => null)
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

async function fetchCampaigns(
  fetchImpl: typeof fetch,
  webBase: string,
  cookie: string,
): Promise<CampaignsSnapshot | null> {
  const body = await fetchJson(fetchImpl, `${webBase}/api/v1/campaigns`, cookie)
  if (!body || body.ok === false) return null
  const list = asArray(body.campaigns)
  if (list.length === 0) return null

  let activeCampaigns = 0
  let totalSent = 0
  let totalReplied = 0
  const perCampaign: CampaignsSnapshot["perCampaign"] = []
  for (const item of list) {
    if (!isRecord(item)) continue
    const status = stringValue(item.status) ?? "draft"
    if (status === "running") activeCampaigns += 1
    const metrics = isRecord(item.metrics) ? item.metrics : {}
    const sent = numberValue(metrics.sent) ?? 0
    const replied = numberValue(metrics.replied) ?? 0
    totalSent += sent
    totalReplied += replied
    perCampaign.push({
      name: stringValue(item.name) ?? "未命名活动",
      status,
      sent,
      replyRatePct: sent > 0 ? round1((replied / sent) * 100) : null,
    })
  }
  // 逐活动回复率对比只保留有发送量的，按回复率降序，供「内容优化」。
  perCampaign.sort((a, b) => (b.replyRatePct ?? -1) - (a.replyRatePct ?? -1))
  return {
    activeCampaigns,
    totalCampaigns: list.length,
    totalSent,
    totalReplied,
    replyRatePct: totalSent > 0 ? round1((totalReplied / totalSent) * 100) : null,
    perCampaign: perCampaign.slice(0, 8),
  }
}

async function fetchConversations(
  fetchImpl: typeof fetch,
  webBase: string,
  cookie: string,
  nowIso: string,
): Promise<ConversationsSnapshot | null> {
  const body = await fetchJson(
    fetchImpl,
    `${webBase}/api/v1/conversations?category=all_valid`,
    cookie,
  )
  if (!body || body.ok === false) return null
  const list = asArray(body.conversations)
  if (list.length === 0) return null

  const cutoff = Date.parse(nowIso) - WINDOW_DAYS * 24 * 60 * 60 * 1000
  const countryCounts = new Map<string, number>()
  const intentCounts = new Map<string, number>()
  let count = 0
  let unansweredCount = 0
  let newInquiries = 0

  for (const item of list) {
    if (!isRecord(item)) continue
    const lastAt = Date.parse(stringValue(item.lastMessageAt) ?? "")
    if (Number.isFinite(lastAt) && lastAt < cutoff) continue
    count += 1

    const customer = isRecord(item.customer) ? item.customer : undefined
    const country = stringValue(customer?.country) ?? "未知"
    countryCounts.set(country, (countryCounts.get(country) ?? 0) + 1)

    const intent = stringValue(item.intent) ?? "一般沟通"
    intentCounts.set(intent, (intentCounts.get(intent) ?? 0) + 1)

    const messages = asArray(item.messages)
    const hasOutgoing = messages.some(
      (m) => isRecord(m) && stringValue(m.direction) === "outgoing",
    )
    if (!hasOutgoing) unansweredCount += 1
    if (stringValue(item.salesCategory) === "customer_buyer" || (numberValue(item.unread) ?? 0) > 0) {
      newInquiries += 1
    }
  }

  if (count === 0) return null
  return {
    windowDays: WINDOW_DAYS,
    count,
    unansweredCount,
    newInquiries,
    byCountry: topEntries(countryCounts, 5).map(([country, c]) => ({ country, count: c })),
    byIntent: topEntries(intentCounts, 6).map(([intent, c]) => ({ intent, count: c })),
  }
}

async function fetchLeads(
  fetchImpl: typeof fetch,
  canonicalBase: string,
  cookie: string,
): Promise<LeadsSnapshot | null> {
  const body = await fetchJson(fetchImpl, `${canonicalBase}/api/v1/leads`, cookie)
  if (!body || body.ok === false) return null
  const summary = isRecord(body.summary) ? body.summary : null
  if (!summary) return null
  const leadCount = numberValue(summary.leadCount) ?? 0
  if (leadCount === 0) return null
  return {
    leadCount,
    pendingCount: numberValue(summary.pendingCount) ?? 0,
    highRiskCount: numberValue(summary.highRiskCount) ?? 0,
    fullyVerifiedCount: numberValue(summary.fullyVerifiedCount) ?? 0,
    verificationPassRate: numberValue(summary.verificationPassRate) ?? 0,
  }
}

function isSnapshotEmpty(snapshot: GrowthSnapshot): boolean {
  return !snapshot.campaigns && !snapshot.conversations && !snapshot.leads
}

/* ============================== 复盘 Agent ============================== */

const FUPAN_SYSTEM_PROMPT =
  "你是「复盘」——增长闭环复盘与策略迭代专家。你会收到一个租户近 30 天的真实经营快照" +
  "（触达活动指标、会话询盘分布、线索池状态）。请只依据快照中的真实数字，产出可执行的增长建议卡片。" +
  "严格要求：" +
  "1) 每条建议的 dataPoint 必须引用快照里的具体真实数字（如回复率、待验证线索数、某国询盘数），禁止编造未提供的数据；" +
  "2) 只在快照指标确实支撑该建议时才产出，宁缺毋滥；快照数据不足以支撑任何建议时返回空数组；" +
  "3) evidenceCount 为该建议用到的真实指标条数（1-3）；" +
  "4) type 只能取：市场窗口 | 内容优化 | 线索补全 | 触达优化 | 响应提醒；" +
  "5) primaryRoute 只能取：/search | /campaigns | /analytics | /inbox | /content" +
  "（线索补全/市场窗口→/search；内容优化/触达优化→/campaigns 或 /analytics；响应提醒→/inbox）；" +
  "6) primaryLabel/secondaryLabel 为简短中文动作词；secondaryAction 取 dismiss 或 navigate。" +
  "只输出严格 JSON 对象，不要 markdown、不要多余文字。" +
  '输出结构：{ "suggestions": [ { "type": string, "title": string, "desc": string, "dataPoint": string, ' +
  '"evidenceCount": int, "primaryLabel": string, "primaryRoute": string, "secondaryLabel": string, ' +
  '"secondaryAction": "dismiss"|"navigate" } ] }'

function buildUserContent(snapshot: GrowthSnapshot): string {
  return (
    "以下是该租户近 30 天的真实经营快照（JSON）。请据此产出增长建议：\n" +
    JSON.stringify(snapshot)
  )
}

function parseSuggestions(raw: string | null): GrowthSuggestionDto[] {
  if (!raw) return []
  const obj = parseJson(raw)
  const list = asArray(obj.suggestions)
  const out: GrowthSuggestionDto[] = []
  for (const item of list) {
    if (!isRecord(item)) continue
    const type = coerceType(item.type)
    const primaryRoute = coerceRoute(item.primaryRoute)
    const title = stringValue(item.title)
    const desc = stringValue(item.desc)
    const dataPoint = stringValue(item.dataPoint)
    if (!type || !primaryRoute || !title || !desc || !dataPoint) continue
    const evidenceCount = clampInt(numberValue(item.evidenceCount) ?? 1, 1, 3)
    const secondaryAction = stringValue(item.secondaryAction) === "navigate" ? "navigate" : "dismiss"
    out.push({
      id: `gs-${out.length + 1}`,
      type,
      title,
      desc,
      dataPoint,
      evidenceCount,
      primaryLabel: stringValue(item.primaryLabel) ?? "查看",
      primaryRoute,
      secondaryLabel: stringValue(item.secondaryLabel) ?? (secondaryAction === "navigate" ? "查看详情" : "忽略"),
      secondaryAction,
    })
    if (out.length >= MAX_SUGGESTIONS) break
  }
  return out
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
        // 与 growth-run 一致：GPT-5.x（如 gpt-5.6-luna）拒绝 max_tokens，须用 max_completion_tokens，
        // 且只接受默认 temperature。
        max_completion_tokens: 2000,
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
  const choices = asArray(payload.choices)
  for (const choice of choices) {
    if (!isRecord(choice)) continue
    const message = isRecord(choice.message) ? choice.message : {}
    const content = stringValue(message.content)
    if (content) return content
  }
  return null
}

/* ============================== 工具 ============================== */

function isStale(generatedAt: string, nowIso: string): boolean {
  const then = Date.parse(generatedAt)
  const now = Date.parse(nowIso)
  if (!Number.isFinite(then) || !Number.isFinite(now)) return true
  return now - then > STALE_MS
}

function coerceType(value: unknown): GrowthSuggestionType | null {
  const s = stringValue(value)
  return s && (GROWTH_SUGGESTION_TYPES as readonly string[]).includes(s)
    ? (s as GrowthSuggestionType)
    : null
}

function coerceRoute(value: unknown): GrowthSuggestionRoute | null {
  const s = stringValue(value)
  return s && (GROWTH_SUGGESTION_ROUTES as readonly string[]).includes(s)
    ? (s as GrowthSuggestionRoute)
    : null
}

function topEntries(counts: Map<string, number>, limit: number): Array<[string, number]> {
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit)
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)))
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function normalizeBaseUrl(value: string | undefined): string {
  return value?.trim().replace(/\/+$/, "") ?? ""
}

/**
 * 解析 OpenAI 基址。与 growth-run 等模块保持一致：OPENAI_BASE_URL 通常写成主机根
 * （https://api.openai.com），/v1 由这里补；若用户已写到 /v1 则不重复拼接。两种写法都兼容。
 */
function resolveOpenAiBaseUrl(value: string | undefined): string {
  const raw = normalizeBaseUrl(value) || DEFAULT_OPENAI_BASE_URL
  return raw.endsWith("/v1") ? raw : `${raw}/v1`
}

function parseJson(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw)
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}
