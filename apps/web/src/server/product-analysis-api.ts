/**
 * 产品资料上传 → 析微(xiwei) AI 分析
 *
 * 自包含的 apps/web 同源特性：上传文件 → 抽取文本(PDF/图片视觉/文本) →
 * 调用 OpenAI 做「析微七维知识」结构化抽取 → 在内存作业里跟踪阶段进度。
 *
 * 路由（挂载于 /api/v1/product-analysis）：
 *   POST /jobs           创建作业，body: { fileName, mimeType, dataBase64 }，立即返回 { jobId } 并异步处理
 *   GET  /jobs/{id}      返回 { status, progress, stage, result?, error? }
 */

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
const DEFAULT_OPENAI_MODEL = "gpt-4o-mini"
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024

export type ProductAnalysisStage =
  | "text_extraction"
  | "structuring"
  | "value_extraction"
  | "evidence_binding"
  | "done"

export type ProductAnalysisStatus = "parsing" | "done" | "failed"

/** 析微七维知识 */
export interface XiweiKnowledge {
  /** 事实证据 */
  facts: string[]
  /** 能力优势 */
  advantages: string[]
  /** 客户收益 */
  benefits: string[]
  /** 适用角色 */
  roles: string[]
  /** 应用场景 */
  scenarios: string[]
  /** 限制条件 */
  limits: string[]
  /** 可信度依据 */
  credibility: string[]
}

export interface ProductAnalysisResult {
  productName: string
  confidence: number
  summary: string
  knowledge: XiweiKnowledge
  /** 七维知识点总数 */
  knowledgeCount: number
}

interface ProductAnalysisJob {
  id: string
  fileName: string
  mimeType: string
  status: ProductAnalysisStatus
  stage: ProductAnalysisStage
  progress: number
  result?: ProductAnalysisResult
  error?: string
  createdAt: string
}

export interface ProductAnalysisEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
}

export interface ProductAnalysisContext {
  env: ProductAnalysisEnv
  fetch?: typeof fetch
  now: () => string
  jobs: Map<string, ProductAnalysisJob>
}

export function createProductAnalysisContext(input: {
  env?: ProductAnalysisEnv
  fetch?: typeof fetch
  now?: () => string
} = {}): ProductAnalysisContext {
  return {
    env: input.env ?? {},
    ...(input.fetch ? { fetch: input.fetch } : {}),
    now: input.now ?? (() => new Date().toISOString()),
    jobs: new Map<string, ProductAnalysisJob>(),
  }
}

export function isProductAnalysisApiPath(pathname: string): boolean {
  return pathname === "/api/v1/product-analysis" || pathname.startsWith("/api/v1/product-analysis/")
}

export async function handleProductAnalysisRequest(
  request: Request,
  context: ProductAnalysisContext,
): Promise<Response> {
  const url = new URL(request.url)
  const pathname = url.pathname.replace(/\/+$/, "")
  try {
    if (pathname === "/api/v1/product-analysis/jobs" && request.method === "POST") {
      return await handleJobCreate(request, context)
    }
    const match = pathname.match(/^\/api\/v1\/product-analysis\/jobs\/([^/]+)$/)
    if (match && request.method === "GET") {
      return handleJobPoll(decodeURIComponent(match[1]!), context)
    }
    return json({ ok: false, error: { message: "析微分析接口不存在。" } }, 404)
  } catch (error) {
    console.warn("[product-analysis] unexpected error:", error)
    return json({ ok: false, error: { message: "析微分析服务暂时不可用，请稍后重试。" } }, 500)
  }
}

async function handleJobCreate(request: Request, context: ProductAnalysisContext): Promise<Response> {
  const body = parseJson(await request.text())
  const fileName = stringValue(body.fileName) ?? "未命名资料"
  const mimeType = stringValue(body.mimeType) ?? "application/octet-stream"
  const dataBase64 = stringValue(body.dataBase64)
  if (!dataBase64) {
    return json({ ok: false, error: { message: "缺少上传文件内容（dataBase64）。" } }, 400)
  }

  let buffer: Buffer
  try {
    buffer = Buffer.from(dataBase64, "base64")
  } catch {
    return json({ ok: false, error: { message: "上传内容解码失败。" } }, 400)
  }
  if (buffer.byteLength === 0) {
    return json({ ok: false, error: { message: "上传内容为空。" } }, 400)
  }
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    return json({ ok: false, error: { message: "文件过大，请上传 15MB 以内的资料。" } }, 413)
  }

  const apiKey = stringValue(context.env.OPENAI_API_KEY)
  if (!apiKey) {
    return json({ ok: false, error: { message: "未配置 OpenAI，无法运行析微分析。" } }, 503)
  }
  if (!context.fetch) {
    return json({ ok: false, error: { message: "服务器无法访问 OpenAI，请稍后重试。" } }, 502)
  }

  const jobId = `pa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const job: ProductAnalysisJob = {
    id: jobId,
    fileName,
    mimeType,
    status: "parsing",
    stage: "text_extraction",
    progress: 5,
    createdAt: context.now(),
  }
  context.jobs.set(jobId, job)

  // 异步处理，立即返回 jobId
  void processJob(job, buffer, apiKey, context).catch((error) => {
    console.warn("[product-analysis] job failed:", error)
    job.status = "failed"
    job.error = error instanceof Error ? error.message : "析微分析失败。"
  })

  return json({ ok: true, jobId })
}

function handleJobPoll(jobId: string, context: ProductAnalysisContext): Response {
  const job = context.jobs.get(jobId)
  if (!job) return json({ ok: false, error: { message: "未找到该析微分析任务。" } }, 404)
  return json({
    ok: true,
    status: job.status,
    progress: job.progress,
    stage: job.stage,
    ...(job.result ? { result: job.result } : {}),
    ...(job.error ? { error: job.error } : {}),
  })
}

/* ============================== 处理流程 ============================== */

async function processJob(
  job: ProductAnalysisJob,
  buffer: Buffer,
  apiKey: string,
  context: ProductAnalysisContext,
): Promise<void> {
  // 阶段 1：文本提取
  job.stage = "text_extraction"
  job.progress = 10
  const extracted = await extractContent(job.mimeType, job.fileName, buffer)
  job.progress = 30

  // 阶段 2：结构化（发起 OpenAI 抽取）
  job.stage = "structuring"
  job.progress = 45
  const result = await runXiweiExtraction({ job, extracted, apiKey, context })
  job.progress = 70

  // 阶段 3：价值提炼（结果已从模型获得，此处做规整/校验）
  job.stage = "value_extraction"
  job.progress = 85

  // 阶段 4：证据绑定
  job.stage = "evidence_binding"
  job.progress = 95

  job.result = result
  job.stage = "done"
  job.status = "done"
  job.progress = 100
}

interface ExtractedContent {
  /** 抽取到的文本（PDF / txt / doc 等） */
  text: string
  /** 视觉输入：图片 data URL（png/jpg/webp） */
  imageDataUrl?: string
}

async function extractContent(mimeType: string, fileName: string, buffer: Buffer): Promise<ExtractedContent> {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? ""
  const isPdf = mimeType.includes("pdf") || ext === "pdf"
  const isImage = mimeType.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "gif"].includes(ext)

  if (isPdf) {
    const text = await extractPdfText(buffer).catch((error) => {
      console.warn("[product-analysis] pdf extraction failed:", error)
      return ""
    })
    return { text }
  }

  if (isImage) {
    const imageMime = mimeType.startsWith("image/") ? mimeType : `image/${ext === "jpg" ? "jpeg" : ext}`
    return { text: "", imageDataUrl: `data:${imageMime};base64,${buffer.toString("base64")}` }
  }

  // txt / doc / docx / 其它：尽力按文本处理（doc/docx 二进制会含少量可读文本，仍然照常送模型）
  // 用 split/join 去掉 NUL 字节：正则写法 /\x00/ 会触发 ESLint no-control-regex
  const text = buffer.toString("utf-8").split("\u0000").join(" ")
  return { text }
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  // 使用 legacy 构建以在 Node 环境运行
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs")
  const data = new Uint8Array(buffer)
  const loadingTask = pdfjs.getDocument({ data, useSystemFonts: true })
  const doc = await loadingTask.promise
  const parts: string[] = []
  const pageCount = Math.min(doc.numPages, 30)
  for (let i = 1; i <= pageCount; i += 1) {
    const page = await doc.getPage(i)
    const content = await page.getTextContent()
    const pageText = content.items
      .map((item) => (typeof (item as { str?: unknown }).str === "string" ? (item as { str: string }).str : ""))
      .join(" ")
    if (pageText.trim()) parts.push(pageText)
  }
  await loadingTask.destroy().catch(() => undefined)
  return parts.join("\n").replace(/\s+/g, " ").trim()
}

/* ============================== OpenAI 析微抽取 ============================== */

const XIWEI_SYSTEM_PROMPT = [
  "你是「析微」——资深 B2B 外贸产品知识分析专家。",
  "你的任务：阅读用户提供的产品资料（文本或图片），抽取结构化的「析微七维知识档案」。",
  "严格要求：",
  "1) 只依据资料本身的内容进行抽取，禁止编造资料中不存在的信息；无法确定的维度返回空数组。",
  "2) 输出必须是严格 JSON 对象（不要 markdown、不要额外说明文字）。",
  "3) 每个维度是「简洁的中文要点字符串数组」，每条要点尽量短、可核查、贴合原文。",
  "JSON 结构如下：",
  "{",
  '  "productName": string,           // 产品名称（中文优先，若原文英文可保留）',
  '  "confidence": int,               // 0-100，抽取的整体可信度/资料充分度',
  '  "summary": string,               // 一句话中文摘要',
  '  "knowledge": {',
  '    "facts": string[],             // 事实证据：材质/规格/参数/认证等客观事实',
  '    "advantages": string[],        // 能力优势：相较竞品/行业的能力与差异化优势',
  '    "benefits": string[],          // 客户收益：给客户带来的价值与收益',
  '    "roles": string[],             // 适用角色：适合的采购/决策/使用角色',
  '    "scenarios": string[],         // 应用场景：典型应用行业与场景',
  '    "limits": string[],            // 限制条件：适用边界/约束/不适用情况',
  '    "credibility": string[]        // 可信度依据：认证/资质/案例/数据等佐证',
  "  }",
  "}",
].join("\n")

async function runXiweiExtraction(input: {
  job: ProductAnalysisJob
  extracted: ExtractedContent
  apiKey: string
  context: ProductAnalysisContext
}): Promise<ProductAnalysisResult> {
  const { job, extracted, apiKey, context } = input
  const model = stringValue(context.env.OPENAI_MODEL) ?? DEFAULT_OPENAI_MODEL
  // 与其它模块保持一致：OPENAI_BASE_URL 是主机根（https://api.openai.com），
  // /v1 由这里补；若用户已写到 /v1 则不重复拼接（两种写法都兼容）。
  const rawBaseUrl = (stringValue(context.env.OPENAI_BASE_URL) ?? DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, "")
  const baseUrl = rawBaseUrl.endsWith("/v1") ? rawBaseUrl : `${rawBaseUrl}/v1`

  const userContent = buildUserContent(job.fileName, extracted)

  const first = await callOpenAiJson({
    baseUrl,
    model,
    apiKey,
    fetchImpl: context.fetch!,
    system: XIWEI_SYSTEM_PROMPT,
    userContent,
  })
  let parsed = coerceResult(first, job.fileName)
  if (!parsed) {
    // 解析失败：以更严格的指令重试一次
    const retry = await callOpenAiJson({
      baseUrl,
      model,
      apiKey,
      fetchImpl: context.fetch!,
      system:
        XIWEI_SYSTEM_PROMPT +
        "\n\n重要：上一次输出无法被解析为合法 JSON。请只输出一个合法的 JSON 对象，不要任何多余字符、不要代码块围栏。",
      userContent,
    })
    parsed = coerceResult(retry, job.fileName)
  }
  if (!parsed) {
    throw new Error("OpenAI 返回结果无法解析为析微知识 JSON。")
  }
  return parsed
}

type UserContent = string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>

function buildUserContent(fileName: string, extracted: ExtractedContent): UserContent {
  const head = `资料文件名：${fileName}\n请对以下产品资料进行「析微七维知识」抽取。`
  if (extracted.imageDataUrl) {
    const parts: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> = [
      { type: "text", text: `${head}\n（以下为产品资料图片，请从图片内容中识别并抽取）` },
      { type: "image_url", image_url: { url: extracted.imageDataUrl } },
    ]
    if (extracted.text.trim()) {
      parts.push({ type: "text", text: `附加文本：\n${truncate(extracted.text, 12000)}` })
    }
    return parts
  }
  const text = extracted.text.trim()
  const body = text ? truncate(text, 16000) : "（资料未能抽取到有效文本，请基于文件名与常识谨慎推断，confidence 应偏低。）"
  return `${head}\n\n资料内容：\n${body}`
}

async function callOpenAiJson(input: {
  baseUrl: string
  model: string
  apiKey: string
  fetchImpl: typeof fetch
  system: string
  userContent: UserContent
}): Promise<string | null> {
  let response: Response
  try {
    response = await input.fetchImpl(`${input.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${input.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: input.model,
        // gpt-5.6-luna and GPT-5.x models only allow the default temperature (1); sending 0.2 → HTTP 400.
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
    throw new Error(`OpenAI 返回错误 HTTP ${response.status}：${raw.slice(0, 300)}`)
  }
  return readChatCompletion(parseJson(raw))
}

function readChatCompletion(payload: Record<string, unknown>): string | null {
  const choices = Array.isArray(payload.choices) ? payload.choices : []
  for (const choice of choices) {
    const record = choice && typeof choice === "object" ? (choice as Record<string, unknown>) : {}
    const message = record.message && typeof record.message === "object" ? (record.message as Record<string, unknown>) : {}
    const content = stringValue(message.content)
    if (content) return content
  }
  return null
}

const DIMENSIONS: Array<keyof XiweiKnowledge> = [
  "facts",
  "advantages",
  "benefits",
  "roles",
  "scenarios",
  "limits",
  "credibility",
]

function coerceResult(content: string | null, fallbackName: string): ProductAnalysisResult | null {
  if (!content) return null
  const obj = extractJsonObject(content)
  if (!obj) return null

  const knowledgeRaw = obj.knowledge && typeof obj.knowledge === "object" ? (obj.knowledge as Record<string, unknown>) : {}
  const knowledge = {} as XiweiKnowledge
  let count = 0
  for (const dim of DIMENSIONS) {
    const list = toStringArray(knowledgeRaw[dim])
    knowledge[dim] = list
    count += list.length
  }

  const productName = stringValue(obj.productName) ?? deriveName(fallbackName)
  const summary = stringValue(obj.summary) ?? ""
  const confidence = clampInt(obj.confidence, 0, 100, count > 0 ? 60 : 20)

  // 至少要有一点内容或名称，否则视为失败
  if (count === 0 && !stringValue(obj.productName) && !summary) return null

  return { productName, confidence, summary, knowledge, knowledgeCount: count }
}

function extractJsonObject(content: string): Record<string, unknown> | null {
  const direct = parseJson(content)
  if (Object.keys(direct).length > 0) return direct
  // 尝试从围栏/多余文本中截取首个 JSON 对象
  const start = content.indexOf("{")
  const end = content.lastIndexOf("}")
  if (start >= 0 && end > start) {
    const slice = content.slice(start, end + 1)
    const parsed = parseJson(slice)
    if (Object.keys(parsed).length > 0) return parsed
  }
  return null
}

function deriveName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "").replace(/[《》]/g, "").trim() || "未命名产品"
}

/* ============================== 工具 ============================== */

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
  return text.length <= max ? text : `${text.slice(0, max)}…（内容过长已截断）`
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
