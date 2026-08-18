/**
 * 8-Agent 自主增长工作流编排器（growth-run）
 *
 * 上传产品 → 析微(xiwei) 分析完成后，剩余 7 个 Agent 自动链式运行，
 * 每个 Agent 都做真实工作：以 OpenAI 调用产出严格 JSON 结构化结果，
 * 每一步都喂入「产品七维知识 + 之前所有 Agent 的输出」，串行推进。
 *
 * 路由（挂载于 /api/v1/growth-run）：
 *   POST /jobs        创建运行，body: { product: { productName, confidence, summary, knowledge{...7} } }
 *                     立即返回 { runId } 并异步处理整条链路
 *   GET  /jobs/{id}   返回 { status, agents:[{ key, name, cnName, status, output?, summary?, error? }], startedAt }
 */

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
const DEFAULT_OPENAI_MODEL = "gpt-4o-mini"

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
  productName: string
  confidence: number
  summary: string
  knowledge: GrowthKnowledge
}

export type AgentRunStatus = "pending" | "running" | "done" | "failed"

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

interface GrowthRun {
  id: string
  status: RunStatus
  agents: AgentRunState[]
  startedAt: string
  product: GrowthProduct
}

export interface GrowthRunEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
}

export interface GrowthRunContext {
  env: GrowthRunEnv
  fetch?: typeof fetch
  now: () => string
  runs: Map<string, GrowthRun>
}

export function createGrowthRunContext(input: {
  env?: GrowthRunEnv
  fetch?: typeof fetch
  now?: () => string
} = {}): GrowthRunContext {
  return {
    env: input.env ?? {},
    ...(input.fetch ? { fetch: input.fetch } : {}),
    now: input.now ?? (() => new Date().toISOString()),
    runs: new Map<string, GrowthRun>(),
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
    const match = pathname.match(/^\/api\/v1\/growth-run\/jobs\/([^/]+)$/)
    if (match && request.method === "GET") {
      return handleRunPoll(decodeURIComponent(match[1]!), context)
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
    cnName: "飞书",
    system:
      "你是「飞书」——多渠道触达执行编排专家。基于知音买家分层、执笔文案与守衡合规结论，" +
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

/* ============================== 创建 & 轮询 ============================== */

async function handleRunCreate(request: Request, context: GrowthRunContext): Promise<Response> {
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

  const runId = `gr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

  // 析微为已完成的第 0 步，展示产品知识；其余 7 步初始为 pending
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
    status: "running",
    agents,
    startedAt: context.now(),
    product,
  }
  context.runs.set(runId, run)

  void processRun(run, apiKey, context).catch((error) => {
    console.warn("[growth-run] run failed:", error)
    run.status = "failed"
  })

  return json({ ok: true, runId })
}

function handleRunPoll(runId: string, context: GrowthRunContext): Response {
  const run = context.runs.get(runId)
  if (!run) return json({ ok: false, error: { message: "未找到该增长工作流任务。" } }, 404)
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

/* ============================== 链式处理 ============================== */

async function processRun(run: GrowthRun, apiKey: string, context: GrowthRunContext): Promise<void> {
  const model = stringValue(context.env.OPENAI_MODEL) ?? DEFAULT_OPENAI_MODEL
  const baseUrl = (stringValue(context.env.OPENAI_BASE_URL) ?? DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, "")

  // 已完成的上游输出集合（供后续 Agent 消费）；以析微为起点
  const priorOutputs: Array<{ cnName: string; name: string; output: unknown }> = [
    { cnName: "析微", name: "Product Analysis", output: run.agents[0]!.output },
  ]

  for (const def of AGENT_DEFS) {
    const state = run.agents.find((a) => a.key === def.key)!
    state.status = "running"
    try {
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
    }
  }

  const anyFailed = run.agents.some((a) => a.status === "failed")
  run.status = anyFailed && run.agents.every((a) => a.status !== "done") ? "failed" : "done"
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
        temperature: 0.3,
        max_tokens: 1100,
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
