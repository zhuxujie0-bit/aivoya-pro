/**
 * 多渠道触达（multi-channel outreach）→ 逐线索、逐语言的 B2B 外呼文案生成
 *
 * 自包含的 apps/web 同源特性：给定产品 + 单条线索 + 渠道 + 目标角色 + 语气 →
 * 由 lead.country 推断书写语言 → 调用 OpenAI 生成「真实的、已填充公司/联系人/产品」的外呼文案。
 *
 * 路由（挂载于 /api/v1/campaign-content）：
 *   POST /generate   body: { product, lead, channel, role, tone }
 *                    同步返回 { ok, language, subject?, body }（非作业/轮询模型）
 */

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
const DEFAULT_OPENAI_MODEL = "gpt-4o-mini"

export type CampaignChannel = "email" | "linkedin" | "whatsapp"

export interface CampaignContentEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
}

export interface CampaignContentContext {
  env: CampaignContentEnv
  fetch?: typeof fetch
  now: () => string
}

export function createCampaignContentContext(input: {
  env?: CampaignContentEnv
  fetch?: typeof fetch
  now?: () => string
} = {}): CampaignContentContext {
  return {
    env: input.env ?? {},
    ...(input.fetch ? { fetch: input.fetch } : {}),
    now: input.now ?? (() => new Date().toISOString()),
  }
}

export function isCampaignContentApiPath(pathname: string): boolean {
  return pathname === "/api/v1/campaign-content" || pathname.startsWith("/api/v1/campaign-content/")
}

export async function handleCampaignContentRequest(
  request: Request,
  context: CampaignContentContext,
): Promise<Response> {
  const url = new URL(request.url)
  const pathname = url.pathname.replace(/\/+$/, "")
  try {
    if (pathname === "/api/v1/campaign-content/generate" && request.method === "POST") {
      return await handleGenerate(request, context)
    }
    return json({ ok: false, error: { message: "多渠道触达文案接口不存在。" } }, 404)
  } catch (error) {
    console.warn("[campaign-content] unexpected error:", error)
    return json({ ok: false, error: { message: "文案生成服务暂时不可用，请稍后重试。" } }, 500)
  }
}

interface ProductInput {
  productName: string
  summary?: string
  knowledge?: Record<string, unknown>
}

interface LeadInput {
  company: string
  contactName?: string
  contactTitle?: string
  country?: string
  website?: string
}

async function handleGenerate(request: Request, context: CampaignContentContext): Promise<Response> {
  const body = parseJson(await request.text())

  const productRaw = body.product && typeof body.product === "object" ? (body.product as Record<string, unknown>) : {}
  const leadRaw = body.lead && typeof body.lead === "object" ? (body.lead as Record<string, unknown>) : {}

  const productName = stringValue(productRaw.productName)
  if (!productName) {
    return json({ ok: false, error: { message: "缺少产品名称（product.productName）。" } }, 400)
  }
  const company = stringValue(leadRaw.company)
  if (!company) {
    return json({ ok: false, error: { message: "缺少目标公司名称（lead.company）。" } }, 400)
  }

  const channel = normalizeChannel(body.channel)
  if (!channel) {
    return json({ ok: false, error: { message: "channel 必须是 email、linkedin 或 whatsapp。" } }, 400)
  }

  const role = stringValue(body.role) ?? "采购负责人"
  const tone = stringValue(body.tone) ?? "正式商务"
  const sequenceIndex = intValue(body.sequenceIndex) ?? 0
  const totalSteps = intValue(body.totalSteps) ?? 1
  const touch = buildTouchGuidance(sequenceIndex, totalSteps)

  const product: ProductInput = {
    productName,
    ...(stringValue(productRaw.summary) ? { summary: stringValue(productRaw.summary) } : {}),
    ...(productRaw.knowledge && typeof productRaw.knowledge === "object"
      ? { knowledge: productRaw.knowledge as Record<string, unknown> }
      : {}),
  }
  const lead: LeadInput = {
    company,
    ...(stringValue(leadRaw.contactName) ? { contactName: stringValue(leadRaw.contactName) } : {}),
    ...(stringValue(leadRaw.contactTitle) ? { contactTitle: stringValue(leadRaw.contactTitle) } : {}),
    ...(stringValue(leadRaw.country) ? { country: stringValue(leadRaw.country) } : {}),
    ...(stringValue(leadRaw.website) ? { website: stringValue(leadRaw.website) } : {}),
  }

  const language = detectLanguage(lead.country)

  const apiKey = stringValue(context.env.OPENAI_API_KEY)
  if (!apiKey) {
    return json({ ok: false, error: { message: "未配置 OpenAI，无法生成外呼文案。" } }, 503)
  }
  if (!context.fetch) {
    return json({ ok: false, error: { message: "服务器无法访问 OpenAI，请稍后重试。" } }, 502)
  }

  const generated = await runContentGeneration({ product, lead, channel, role, tone, touch, language, apiKey, context })

  return json({
    ok: true,
    language,
    ...(channel === "email" && generated.subject ? { subject: generated.subject } : {}),
    body: generated.body,
  })
}

/* ============================== 语言推断 ============================== */

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  de: "German (Deutsch)",
  es: "Spanish (Español)",
  fr: "French (Français)",
  ja: "Japanese (日本語)",
  pl: "Polish (Polski)",
  cs: "Czech (Čeština)",
  pt: "Portuguese (Português)",
}

/** 由 lead.country 推断书写语言（BCP-47-ish）；未命中默认 en。 */
function detectLanguage(country: string | undefined): string {
  const raw = (country ?? "").trim().toLowerCase()
  if (!raw) return "en"
  const has = (...needles: string[]) => needles.some((n) => raw.includes(n))

  if (has("germany", "德国", "deutschland")) return "de"
  if (has("mexico", "墨西哥", "méxico", "spain", "西班牙", "españa")) return "es"
  if (has("france", "法国", "français")) return "fr"
  if (has("japan", "日本")) return "ja"
  if (has("poland", "波兰", "polska")) return "pl"
  if (has("czech", "捷克", "česk")) return "cs"
  if (has("brazil", "巴西", "brasil")) return "pt"
  if (has("united states", "usa", "u.s.", "america", "美国", "united kingdom", "uk", "britain", "england", "英国")) {
    return "en"
  }
  // 独立处理裸 "us"（避免误伤 "russia" 等含 "us" 的词），采用词边界匹配。
  if (/\bus\b/.test(raw)) return "en"
  return "en"
}

/* ============================== OpenAI 文案生成 ============================== */

interface GeneratedContent {
  subject?: string
  body: string
}

const CHANNEL_LABELS: Record<CampaignChannel, string> = {
  email: "email",
  linkedin: "LinkedIn message",
  whatsapp: "WhatsApp message",
}

async function runContentGeneration(input: {
  product: ProductInput
  lead: LeadInput
  channel: CampaignChannel
  role: string
  tone: string
  touch: string
  language: string
  apiKey: string
  context: CampaignContentContext
}): Promise<GeneratedContent> {
  const { product, lead, channel, role, tone, touch, language, apiKey, context } = input
  const model = stringValue(context.env.OPENAI_MODEL) ?? DEFAULT_OPENAI_MODEL
  // 与其它模块保持一致：OPENAI_BASE_URL 是主机根（https://api.openai.com），
  // /v1 由这里补；若用户已写到 /v1 则不重复拼接（两种写法都兼容）。
  const rawBaseUrl = (stringValue(context.env.OPENAI_BASE_URL) ?? DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, "")
  const baseUrl = rawBaseUrl.endsWith("/v1") ? rawBaseUrl : `${rawBaseUrl}/v1`

  const system = buildSystemPrompt(channel, language, pickVariation())
  const userContent = buildUserContent({ product, lead, channel, role, tone, touch, language })

  const first = await callOpenAiJson({ baseUrl, model, apiKey, fetchImpl: context.fetch!, system, userContent })
  let parsed = coerceContent(first, channel)
  if (!parsed) {
    const retry = await callOpenAiJson({
      baseUrl,
      model,
      apiKey,
      fetchImpl: context.fetch!,
      system:
        system +
        '\n\n重要：上一次输出无法被解析为合法 JSON。请只输出一个合法的 JSON 对象 {"subject": string|null, "body": string}，不要任何多余字符、不要代码块围栏。',
      userContent,
    })
    parsed = coerceContent(retry, channel)
  }
  if (!parsed) {
    throw new Error("OpenAI 返回结果无法解析为外呼文案 JSON。")
  }
  return parsed
}

// Per-message structural variation. Cold-email spam filters cluster a campaign by
// content fingerprint, so even good copy gets batch-flagged when every message shares
// the same shape. Picking a different opening + CTA structure per generation breaks
// that sameness without hurting quality (better than mechanical spintax).
const OPENING_VARIANTS = [
  "open with a short, specific observation about the recipient's company, market, or website",
  "open with a direct, genuine question tied to the recipient's role or current situation",
  "open by referencing one concrete detail about their business, then say plainly why you are reaching out",
  "open with the single pain point they most likely face, then introduce yourself in one line",
]
const CTA_VARIANTS = [
  "end with a yes/no question offering to send one useful thing (a catalog, a datasheet, or samples for a single item)",
  "end by offering to compare price or spec on one item they already source",
  "end with a low-key ask for a short reply if it is relevant — no meeting pressure",
  "end by offering a one-item trial or a short product overview, only if they reply",
]

function pickVariation(): string {
  const opening = OPENING_VARIANTS[Math.floor(Math.random() * OPENING_VARIANTS.length)]
  const cta = CTA_VARIANTS[Math.floor(Math.random() * CTA_VARIANTS.length)]
  return `For THIS message specifically, ${opening}; ${cta}. Do not reuse a fixed template shape.`
}

function buildSystemPrompt(channel: CampaignChannel, language: string, variation: string): string {
  const languageName = LANGUAGE_NAMES[language] ?? "English"
  const label = CHANNEL_LABELS[channel]
  const lengthHint =
    channel === "email"
      ? "Keep the first-touch email SHORT and human: aim for roughly 60-110 words in the body (never exceed ~150). Short, specific emails out-reply long ones; do not list the whole product range."
      : "The message should be short, approximately 30-60 words."
  const subjectHint =
    channel === "email"
      ? 'Provide a "subject" line in the target language: 25-45 characters, specific, reads like a real business question (e.g. "question about {company} sourcing"). No fake Re:/Fwd: prefixes, no ALL CAPS, no spam words (free, guarantee, 100%).'
      : 'This channel has no subject line: set "subject" to null and put the whole short message in "body".'

  return [
    "You are a senior B2B export-sales copywriter writing a real, ready-to-send cold outreach message (外贸开发信). The goal is to START A CONVERSATION, not to deliver an advertisement — write like one specific business person reaching out to another.",
    `Write a ${label} that is genuinely personalized to the specific target company and contact.`,
    `You MUST write the message entirely in ${languageName}. Do not use any other language for the message text.`,
    subjectHint,
    lengthHint,
    "Greeting: if a contact name is provided, address the person by their FIRST name only (e.g. 'Hi Susan,' or 'Dear Susan,') — never the full name or title, and never invent a name. If NO contact name is provided, use a light natural greeting like 'Hi there,' rather than a stiff 'Dear [Company] Team,'.",
    "Structure for a first touch:",
    "- Open with ONE concrete, personalized line about THIS company/contact (their business, city, role, market, or website) and why they are relevant. Never open with a generic 'We are a professional manufacturer with N years...'.",
    "- One empathetic line naming a pain or goal that someone in this buyer's role/market actually has.",
    "- One sentence introducing the product with ONE most-relevant, concrete benefit for this buyer.",
    "- End with ONE low-friction soft CTA — a yes/no question or a one-item trial (e.g. 'Would it help if I sent our catalog?' / 'Open to comparing price on one item?'). Never 'please reply to discuss in detail'.",
    "Sound like a human, NOT AI-generated (spam filters and buyers both score this):",
    "- Plain text only: no bullet lists, no markdown, no headings, normal sentence case. Do NOT over-format or make it look like a brochure.",
    "- Vary sentence length — mix short and slightly longer sentences. Do not make every sentence the same smooth, even length; natural, slightly imperfect phrasing reads more human than over-polished copy.",
    "- BANNED AI/marketing words: delve, robust, seamless, leverage, unlock, circle back, synergy, elevate, streamline, cutting-edge, revolutionize, empower, tailored solution.",
    "- BANNED opening clichés: 'I hope this email finds you well', 'I came across your...', 'I noticed you are the [title] at [company]', 'We are a professional manufacturer of...', 'Just checking in'.",
    "- One-sentence test: NO sentence may be one you could send verbatim to 1000 other companies. Replace any generic line with something true only of THIS recipient.",
    "Hard rules:",
    "1) Fill in the ACTUAL company name, contact name/title, and product provided — NEVER leave placeholders like {公司名}/{产品线}/[Company]/[Name]. If a value is missing, write naturally without it.",
    "2) Exactly ONE pain point and ONE value point per message.",
    "3) Stay truthful to the product info given; do NOT fabricate specific numbers, certifications, client names, or claims not implied by the input. Prefer a qualitative benefit over an invented figure.",
    "4) Match the requested tone.",
    "5) Close with a simple professional sign-off (e.g. 'Best regards'). Do NOT invent a sender name and do NOT leave any placeholder token such as '[Your Name]' — the sender's real signature is appended later.",
    "6) A first-touch message must contain NO links, NO images, and NO attachments (they hurt inbox placement) — offer to send materials on reply instead.",
    "7) Output MUST be a strict JSON object only (no markdown, no code fences, no extra prose).",
    `Vary the shape of this message so a campaign does not look mass-produced: ${variation}`,
    'JSON shape: {"subject": string|null, "body": string}',
  ].join("\n")
}

/**
 * Per-touch guidance so each node of a multi-step cadence produces DISTINCT
 * copy instead of repeating the first message. index 0 = cold intro; the last
 * index = polite close; middle = a fresh-angle follow-up.
 */
function buildTouchGuidance(sequenceIndex: number, totalSteps: number): string {
  const total = Math.max(1, totalSteps)
  const idx = Math.max(0, Math.min(sequenceIndex, total - 1))
  if (total <= 1 || idx === 0) {
    return "This is the FIRST touch (cold intro). Lead with the personalized hook and one value point, and end with a low-friction soft call-to-action. Keep it fresh and specific."
  }
  if (idx >= total - 1) {
    return `This is the FINAL follow-up (touch #${idx + 1} of ${total}). Keep it short and polite, acknowledge the earlier messages, remove pressure, and leave ONE specific re-engagement hook (a concrete offer or an easy 'reply later' option). Do NOT repeat earlier wording.`
  }
  return `This is follow-up #${idx + 1} of ${total}. Do NOT repeat the first message and NEVER write a bare "just checking in / circling back" — every follow-up must carry NEW value: a customer case study, a concrete proof point, a different benefit, or a specific question. Assume the recipient already saw the earlier touches.`
}

function buildUserContent(input: {
  product: ProductInput
  lead: LeadInput
  channel: CampaignChannel
  role: string
  tone: string
  touch: string
  language: string
}): string {
  const { product, lead, channel, role, tone, touch, language } = input
  const languageName = LANGUAGE_NAMES[language] ?? "English"
  const lines: string[] = []

  lines.push(`Channel: ${CHANNEL_LABELS[channel]}`)
  lines.push(`Write in language: ${languageName} (code: ${language})`)
  lines.push(`Target buyer role (角色): ${role}`)
  lines.push(`Tone (语气): ${tone}`)
  if (touch) lines.push(`Sequence step: ${touch}`)
  lines.push("")
  lines.push("Product:")
  lines.push(`- Name: ${product.productName}`)
  if (product.summary) lines.push(`- Summary: ${product.summary}`)
  if (product.knowledge) {
    const knowledgeText = summarizeKnowledge(product.knowledge)
    if (knowledgeText) lines.push(`- Knowledge highlights: ${knowledgeText}`)
  }
  lines.push("")
  lines.push("Target lead:")
  lines.push(`- Company: ${lead.company}`)
  if (lead.contactName) lines.push(`- Contact name: ${lead.contactName}`)
  if (lead.contactTitle) lines.push(`- Contact title: ${lead.contactTitle}`)
  if (lead.country) lines.push(`- Country: ${lead.country}`)
  if (lead.website) lines.push(`- Website: ${lead.website}`)
  lines.push("")
  lines.push(
    `Now write the ${CHANNEL_LABELS[channel]} in ${languageName}, addressed to this specific company/contact, referencing the product. Return only the JSON object.`,
  )
  return lines.join("\n")
}

function summarizeKnowledge(knowledge: Record<string, unknown>): string {
  const parts: string[] = []
  for (const [key, value] of Object.entries(knowledge)) {
    const items = toStringArray(value)
    if (items.length > 0) {
      parts.push(`${key}: ${items.slice(0, 4).join("; ")}`)
    } else {
      const single = stringValue(value)
      if (single) parts.push(`${key}: ${single}`)
    }
    if (parts.length >= 7) break
  }
  return truncate(parts.join(" | "), 4000)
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
        // gpt-5.6-luna / GPT-5.x quirk: only the default temperature is allowed (sending any → HTTP 400),
        // and `max_tokens` is rejected in favour of `max_completion_tokens`.
        max_completion_tokens: 1200,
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

function coerceContent(content: string | null, channel: CampaignChannel): GeneratedContent | null {
  if (!content) return null
  const obj = extractJsonObject(content)
  if (!obj) return null

  const bodyText = stringValue(obj.body)
  if (!bodyText) return null

  if (channel === "email") {
    const subject = stringValue(obj.subject)
    return { body: bodyText, ...(subject ? { subject } : {}) }
  }
  return { body: bodyText }
}

function extractJsonObject(content: string): Record<string, unknown> | null {
  const direct = parseJson(content)
  if (Object.keys(direct).length > 0) return direct
  const start = content.indexOf("{")
  const end = content.lastIndexOf("}")
  if (start >= 0 && end > start) {
    const slice = content.slice(start, end + 1)
    const parsed = parseJson(slice)
    if (Object.keys(parsed).length > 0) return parsed
  }
  return null
}

/* ============================== 工具 ============================== */

function normalizeChannel(value: unknown): CampaignChannel | null {
  const raw = stringValue(value)?.toLowerCase()
  if (raw === "email" || raw === "linkedin" || raw === "whatsapp") return raw
  return null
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

/** Parses a non-negative integer from JSON (number or numeric string); undefined otherwise. */
function intValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.trunc(value))
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Math.max(0, Math.trunc(Number(value)))
  }
  return undefined
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}
