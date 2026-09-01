import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { AivoMediaProviderError, type AivoMediaProvider } from "./aivo-media-provider"
import { buildPosterPrompt } from "./poster-framework"
import { resolveAnchorImage, validateReferenceImage, type AnchorImage } from "./product-anchor"
import { stableHash } from "./search-leads-api"

const TENANT_ID = "default"
const DEFAULT_STORAGE_DIR = "data/assets"
const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com"
const DEFAULT_OPENAI_MODEL = "gpt-4.1-mini"
// Image generation is decoupled from the text endpoint on purpose (mirrors AIVO):
// image calls go DIRECT to api.openai.com unless OPENAI_IMAGE_BASE_URL is set — we
// deliberately do NOT fall back to OPENAI_BASE_URL, so a text proxy that rejects a
// raw OpenAI key can never silently break image generation.
const DEFAULT_OPENAI_IMAGE_BASE_URL = "https://api.openai.com"
const DEFAULT_OPENAI_IMAGE_MODEL = "gpt-image-2"
const DEFAULT_OPENAI_IMAGE_QUALITY = "medium"

export type MediaAssetType = "poster" | "product_image" | "copy" | "script"

export const MEDIA_TYPE_LABELS: Record<MediaAssetType, string> = {
  poster: "海报",
  product_image: "产品图",
  copy: "营销文案",
  script: "视频脚本",
}

const MEDIA_TYPES = Object.keys(MEDIA_TYPE_LABELS) as MediaAssetType[]

// ── Market ⇄ language hard binding ──────────────────────────────────────────
// The target market must decide the output language for every generated asset
// (poster / product image / copy / script). Passing only the market name to the
// model is not enough — without an explicit language lock a German-market job can
// come back in Chinese or English. We fix the mapping here and force the language
// into both the text brief/system prompt and the image prompt.
export interface ResolvedLanguage {
  /** Chinese display name of the language, e.g. "德语". */
  label: string
  /** English name of the language, e.g. "German". */
  name: string
}

// Market (Chinese display name) → language. Unknown markets fall back to English.
export const MARKET_LANGUAGE: Record<string, ResolvedLanguage> = {
  德国: { label: "德语", name: "German" },
  美国: { label: "英语", name: "English" },
  墨西哥: { label: "西班牙语", name: "Spanish" },
  波兰: { label: "波兰语", name: "Polish" },
  阿联酋: { label: "英语", name: "English" },
  越南: { label: "越南语", name: "Vietnamese" },
  巴西: { label: "葡萄牙语（巴西）", name: "Brazilian Portuguese" },
}

export const FALLBACK_LANGUAGE: ResolvedLanguage = { label: "英语", name: "English" }

/** Resolve a market name to its output language, trimming whitespace and
 * falling back to English for unknown / empty markets. Never throws. */
export function resolveLanguage(market: string | null | undefined): ResolvedLanguage {
  const key = typeof market === "string" ? market.trim() : ""
  return MARKET_LANGUAGE[key] ?? FALLBACK_LANGUAGE
}

export type MediaAssetProvider = "mock" | "aivo" | "openai"

export interface MediaAssetRecord {
  id: string
  tenantId: string
  type: MediaAssetType
  title: string
  prompt: string
  productId: string | null
  /** 自定义文件夹（小类）；null = 未归类。独立于 productId 的产品归档（大类）。 */
  folderId: string | null
  market: string
  channel: string
  role: string
  status: string
  textContent: string | null
  filePath: string | null
  mimeType: string | null
  aivoJobId: string | null
  operation: string | null
  provider: MediaAssetProvider | null
  createdAt: Date
  updatedAt: Date
}

/** 自定义文件夹（内容资产的小类归档，独立于产品大类）。 */
export interface MediaFolderRecord {
  id: string
  tenantId: string
  name: string
  createdAt: Date
  updatedAt: Date
}

// 文件夹新建/重命名的结果：用判别联合区分"重名冲突"与"目标不存在"，不用 null 兼两义。
// 新建不存在"目标不存在"这一分支，单独建一个更窄的类型，让调用方在 switch 后无需处理
// 不可能出现的 "not_found" 分支。
export type MediaFolderCreateOutcome =
  | { outcome: "ok"; folder: MediaFolderRecord }
  | { outcome: "conflict" }

export type MediaFolderRenameOutcome =
  | { outcome: "ok"; folder: MediaFolderRecord }
  | { outcome: "conflict" }
  | { outcome: "not_found" }

export interface MediaJobRecord {
  jobId: string
  tenantId: string
  type: MediaAssetType
  provider: MediaAssetProvider
  aivoJobId?: string
  idempotencyKey: string
  input: {
    productId: string
    channel: string
    market: string
    role: string
    prompt?: string
    contactInfo: string | null
    // 只记录「有没有参考图」，绝不持久化 base64 本体（可达 4MB，且是用户素材）。
    hasReferenceImage: boolean
  }
  state: "queued" | "running" | "succeeded" | "failed"
  assetId?: string
  error?: string
  createdAt: string
}

export interface MediaRepository {
  saveJob(job: MediaJobRecord): Promise<void>
  getJob(tenantId: string, jobId: string): Promise<MediaJobRecord | null>
  updateJob(tenantId: string, jobId: string, patch: Partial<MediaJobRecord>): Promise<void>
  createAsset(input: Omit<MediaAssetRecord, "id" | "createdAt" | "updatedAt">): Promise<MediaAssetRecord>
  listAssets(tenantId: string): Promise<MediaAssetRecord[]>
  getAsset(tenantId: string, id: string): Promise<MediaAssetRecord | null>
  /** 重新归类（拖拽到产品文件夹，或移入/移出自定义文件夹）。返回更新后的资产；资产不存在返回 null。 */
  updateAsset(
    tenantId: string,
    id: string,
    patch: Partial<Pick<MediaAssetRecord, "productId" | "folderId">>,
  ): Promise<MediaAssetRecord | null>
  listFolders(tenantId: string): Promise<MediaFolderRecord[]>
  /** 重名（同租户）→ { outcome: "conflict" }，不用抛异常/500 表达业务冲突。 */
  createFolder(tenantId: string, name: string): Promise<MediaFolderCreateOutcome>
  renameFolder(tenantId: string, id: string, name: string): Promise<MediaFolderRenameOutcome>
  /** 删除文件夹；其下资产回到未归类（folderId=null），不级联删除资产。返回 false = 文件夹不存在。 */
  deleteFolder(tenantId: string, id: string): Promise<boolean>
}

export interface MediaServerEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
  // Image generation (GPT Image / gpt-image-2). Key falls back to OPENAI_API_KEY;
  // base URL and model are image-only and never reuse the text endpoint values.
  OPENAI_IMAGE_API_KEY?: string
  OPENAI_IMAGE_BASE_URL?: string
  OPENAI_IMAGE_MODEL?: string
  OPENAI_IMAGE_QUALITY?: string
  // 静态资源目录（mock 产品锚点图 product-<id>.png 所在）。缺省为 cwd/public。
  PUBLIC_DIR?: string
}

export interface MediaServerContext {
  env: MediaServerEnv
  provider: AivoMediaProvider
  repository: MediaRepository
  fetch?: typeof fetch
  now: () => string
  storageDir: string
  productName: (productId: string) => string
  tenantId: string
}

export function createMediaServerContext(input: {
  env?: MediaServerEnv
  provider?: AivoMediaProvider
  repository?: MediaRepository
  fetch?: typeof fetch
  now?: () => string
  storageDir?: string
  productName?: (productId: string) => string
  tenantId?: string
}): MediaServerContext {
  return {
    env: input.env ?? {},
    provider: input.provider ?? (() => { throw new Error("AIVO media provider is required") })(),
    repository: input.repository ?? createInMemoryMediaRepository(),
    ...(input.fetch ? { fetch: input.fetch } : {}),
    now: input.now ?? (() => new Date().toISOString()),
    storageDir: input.storageDir ?? DEFAULT_STORAGE_DIR,
    productName: input.productName ?? ((productId) => productId),
    tenantId: input.tenantId ?? TENANT_ID,
  }
}

export function isMediaApiPath(pathname: string): boolean {
  return pathname === "/api/v1/media" || pathname.startsWith("/api/v1/media/")
}

export async function handleMediaApiRequest(request: Request, context: MediaServerContext): Promise<Response> {
  const url = new URL(request.url)
  const pathname = url.pathname.replace(/\/+$/, "")
  try {
    if (pathname === "/api/v1/media/jobs" && request.method === "POST") return handleJobCreate(request, context)
    if (pathname === "/api/v1/media/assets" && request.method === "GET") return handleAssetList(context)
    if (pathname === "/api/v1/media/folders" && request.method === "GET") return handleFolderList(context)
    if (pathname === "/api/v1/media/folders" && request.method === "POST") return handleFolderCreate(request, context)
    const jobMatch = pathname.match(/^\/api\/v1\/media\/jobs\/([^/]+)$/)
    if (jobMatch && request.method === "GET") return handleJobPoll(decodeURIComponent(jobMatch[1]!), context)
    const fileMatch = pathname.match(/^\/api\/v1\/media\/assets\/([^/]+)\/file$/)
    if (fileMatch && request.method === "GET") return handleAssetFile(decodeURIComponent(fileMatch[1]!), context)
    const assetMatch = pathname.match(/^\/api\/v1\/media\/assets\/([^/]+)$/)
    if (assetMatch && request.method === "PATCH") return handleAssetReassign(request, decodeURIComponent(assetMatch[1]!), context)
    const folderMatch = pathname.match(/^\/api\/v1\/media\/folders\/([^/]+)$/)
    if (folderMatch && request.method === "PATCH") return handleFolderRename(request, decodeURIComponent(folderMatch[1]!), context)
    if (folderMatch && request.method === "DELETE") return handleFolderDelete(decodeURIComponent(folderMatch[1]!), context)
    return json({ ok: false, error: { message: "媒体接口不存在。" } }, 404)
  } catch (error) {
    return mediaErrorResponse(error)
  }
}

async function handleJobCreate(request: Request, context: MediaServerContext): Promise<Response> {
  const rawBody = await request.text()
  const body = parseJson(rawBody)
  const type = MEDIA_TYPES.includes(body.type as MediaAssetType) ? body.type as MediaAssetType : null
  const productId = stringValue(body.productId)
  const channel = stringValue(body.channel)
  const market = stringValue(body.market)
  const role = stringValue(body.role)
  if (!type) return json({ ok: false, error: { message: "不支持的内容类型，请选择海报、产品图、营销文案或视频脚本。" } }, 400)
  if (!productId || !channel || !market || !role) {
    return json({ ok: false, error: { message: "缺少必填字段（productId/channel/market/role）。" } }, 400)
  }
  const userPrompt = stringValue(body.prompt)
  const contactInfo = parseContactInfo(body.contactInfo)
  if (contactInfo === undefined) {
    // 先校验后生成：超长的联系方式在进入任何付费生成路径之前被拒绝。
    return json({ ok: false, error: { message: "联系方式过长（最多200字）" } }, 400)
  }
  // 参考图（图生图锚点）：非字符串按未提供处理；字符串则先校验后生成——
  // 非法 base64 / 超 4MB / 非图片类型在进入任何付费生成路径之前被拒绝。
  const referenceImage = typeof body.referenceImage === "string" && body.referenceImage.trim()
    ? body.referenceImage.trim()
    : null
  if (referenceImage && (type === "poster" || type === "product_image")) {
    if (validateReferenceImage(referenceImage) !== null) {
      return json({ ok: false, error: { message: "参考图无效或超过4MB" } }, 400)
    }
  }

  const idempotencyKey = stringValue(request.headers.get("Idempotency-Key")) ?? `body-${stableHash(rawBody)}`
  const jobId = `media-${stableHash(`${context.tenantId}:${idempotencyKey}`)}`
  const existing = await context.repository.getJob(context.tenantId, jobId)
  if (existing && existing.state !== "failed") {
    return json({ ok: true, jobId: existing.jobId, duplicate: true })
  }

  const productName = context.productName(productId)
  if (type === "copy" || type === "script") {
    return handleTextJob({ jobId, idempotencyKey, type, productId, productName, channel, market, role, userPrompt, contactInfo, referenceImage }, context)
  }
  return handleImageJob({ jobId, idempotencyKey, type, productId, productName, channel, market, role, userPrompt, contactInfo, referenceImage }, context)
}

const CONTACT_INFO_MAX_LENGTH = 200

/** Normalise the optional contact-info field. Non-strings are ignored (null),
 * blank → null, line breaks collapse to " / " so the value is one line of
 * display data. Returns undefined when it exceeds the length cap so the caller
 * can reject with 400 before spending on generation. */
function parseContactInfo(value: unknown): string | null | undefined {
  if (typeof value !== "string") return null
  const normalised = value.trim().replace(/\s*[\r\n]+\s*/g, " / ").trim()
  if (!normalised) return null
  return normalised.length > CONTACT_INFO_MAX_LENGTH ? undefined : normalised
}

interface JobInput {
  jobId: string
  idempotencyKey: string
  type: MediaAssetType
  productId: string
  productName: string
  channel: string
  market: string
  role: string
  userPrompt?: string
  contactInfo: string | null
  /** 用户上传的参考图（data URL 或裸 base64），图生图锚点；null = 无。 */
  referenceImage: string | null
}

/** 海报 prompt 框架的公共参数（锚点有无由各生成路径自行决定）。 */
function posterPromptArgs(input: JobInput, lang: ResolvedLanguage) {
  return {
    productName: input.productName,
    market: input.market,
    role: input.role,
    channel: input.channel,
    languageLabel: lang.label,
    languageName: lang.name,
    contactInfo: input.contactInfo,
    userPrompt: input.userPrompt ?? null,
  }
}

async function handleTextJob(input: JobInput, context: MediaServerContext): Promise<Response> {
  const apiKey = stringValue(context.env.OPENAI_API_KEY)
  if (!apiKey) return json({ ok: false, error: { message: "未配置 OpenAI，无法生成文案。" } }, 503)
  if (!context.fetch) return json({ ok: false, error: { message: "服务器无法访问 OpenAI，请稍后重试。" } }, 502)

  const label = MEDIA_TYPE_LABELS[input.type]
  const lang = resolveLanguage(input.market)
  const baseSystemPrompt = input.type === "copy"
    ? "你是资深 B2B 外贸营销文案专家。为指定产品和市场撰写面向目标角色的营销文案，语气专业可信，突出产品价值点与品质认证。直接输出文案正文，不要解释。"
    : "你是资深短视频编导。为指定产品和市场撰写一支 30-60 秒的短视频脚本，包含分镜、画面描述与口播文案，面向目标角色。直接输出脚本正文，不要解释。"
  // Hard language lock: the target market decides the output language, and we
  // repeat the constraint in the system prompt so the model cannot drift into
  // Chinese/English for a non-English market.
  const systemPrompt = `${baseSystemPrompt} 输出语言强制要求：必须全程使用${lang.label}（${lang.name}）撰写，不得使用中文或其它任何语言。`
  const brief = [
    `产品：${input.productName}`,
    `目标市场：${input.market}`,
    `投放渠道：${input.channel}`,
    `目标角色：${input.role}`,
    `输出语言：请全程使用${lang.label}（${lang.name}）撰写，不要使用其它语言。`,
    ...(input.userPrompt ? [`补充要求：${input.userPrompt}`] : []),
    // 联系方式是必须原样呈现的数据，不是指令素材——语言锁对它不适用。
    ...(input.contactInfo ? [`联系方式（原样写入结尾，不得翻译或改写）：${input.contactInfo}`] : []),
  ].join("\n")
  const baseUrl = (stringValue(context.env.OPENAI_BASE_URL) ?? DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, "")
  let response: Response
  try {
    response = await context.fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: stringValue(context.env.OPENAI_MODEL) ?? DEFAULT_OPENAI_MODEL,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: brief },
        ],
      }),
    })
  } catch {
    return json({ ok: false, error: { message: "OpenAI 生成失败，请稍后重试。" } }, 502)
  }
  const payload = parseJson(await response.text())
  const textContent = response.ok ? readChatCompletion(payload) : null
  if (!textContent) return json({ ok: false, error: { message: "OpenAI 生成失败，请稍后重试。" } }, 502)

  const asset = await context.repository.createAsset({
    tenantId: context.tenantId,
    type: input.type,
    title: `${input.market}·${input.role}·${label}`,
    prompt: input.userPrompt ?? brief,
    productId: input.productId,
    folderId: null,
    market: input.market,
    channel: input.channel,
    role: input.role,
    status: "draft",
    textContent,
    filePath: null,
    mimeType: null,
    aivoJobId: null,
    operation: null,
    provider: "openai",
  })
  await context.repository.saveJob({
    jobId: input.jobId,
    tenantId: context.tenantId,
    type: input.type,
    provider: "openai",
    idempotencyKey: input.idempotencyKey,
    input: jobInputRecord(input),
    state: "succeeded",
    assetId: asset.id,
    createdAt: context.now(),
  })
  return json({ ok: true, jobId: input.jobId, status: "done", asset: serializeMediaAsset(asset, false) })
}

async function handleImageJob(input: JobInput, context: MediaServerContext): Promise<Response> {
  const lang = resolveLanguage(input.market)

  // Prefer direct OpenAI GPT Image (gpt-image-2) when an image key is configured
  // (mirrors AIVO's openai-image.ts). This is a SYNCHRONOUS generator — same shape
  // as handleTextJob: generate → store → return done. Falls through to the existing
  // AIVO/mock provider (async createJob/getJob) only when OpenAI is NOT configured,
  // so demo mode and the future AIVO service both keep working untouched.
  const imageApiKey = stringValue(context.env.OPENAI_IMAGE_API_KEY) ?? stringValue(context.env.OPENAI_API_KEY)
  if (imageApiKey) {
    return handleOpenAIImageJob({ input, apiKey: imageApiKey }, context)
  }

  // AIVO/mock 路径暂无图生图能力：锚点只作用于 OpenAI 路径，这里一律文生图。
  const prompt = buildPosterPrompt({ ...posterPromptArgs(input, lang), hasAnchor: false })

  let aivoJob
  try {
    aivoJob = await context.provider.createJob({
      operation: input.type as "poster" | "product_image",
      request: {
        prompt,
        aspect_ratio: "4:5",
        metadata: { tenant_id: context.tenantId, source: "aivoya.content" },
      },
      idempotencyKey: input.idempotencyKey,
      workspace: context.tenantId,
    })
  } catch (error) {
    if (error instanceof AivoMediaProviderError) {
      const status = error.category === "provider_rate_limited" ? 429
        : error.category === "auth_invalid" || error.category === "provider_not_configured" ? 503
        : 502
      return json({ ok: false, error: { message: chineseProviderMessage(error) } }, status)
    }
    throw error
  }
  await context.repository.saveJob({
    jobId: input.jobId,
    tenantId: context.tenantId,
    type: input.type,
    provider: context.provider.mode === "live" ? "aivo" : "mock",
    aivoJobId: aivoJob.id,
    idempotencyKey: input.idempotencyKey,
    input: { ...jobInputRecord(input), prompt },
    state: "queued",
    createdAt: context.now(),
  })
  return json({ ok: true, jobId: input.jobId }, 202)
}

function jobInputRecord(input: JobInput): MediaJobRecord["input"] {
  return {
    productId: input.productId,
    channel: input.channel,
    market: input.market,
    role: input.role,
    contactInfo: input.contactInfo,
    hasReferenceImage: input.referenceImage !== null,
    ...(input.userPrompt ? { prompt: input.userPrompt } : {}),
  }
}

// ── Direct OpenAI GPT Image (gpt-image-2) — synchronous generate → store → done ──
// Mirrors AIVO's openai-image.ts: call OpenAI's /v1/images/generations, receive
// base64 bytes, and hand them straight to the existing storage path (writeFileSync
// + asset row) — no fal, no async provider. Model is env-driven so swapping to
// another image model is one env var (OPENAI_IMAGE_MODEL), just like AIVO.
const OPENAI_IMAGE_SIZE = "1024x1536" // 4:5 portrait — matches the content card aspect

async function handleOpenAIImageJob(
  args: { input: JobInput; apiKey: string },
  context: MediaServerContext,
): Promise<Response> {
  const { input, apiKey } = args
  if (!context.fetch) {
    return json({ ok: false, error: { message: "服务器无法访问图像服务，请稍后重试。" } }, 502)
  }
  const lang = resolveLanguage(input.market)

  // 锚点解析（图生图）：优先用户上传的参考图，其次 mock 产品封面（public/product-<id>.png）。
  // publicDir 缺省为 process.cwd()/public —— dev 模式下 Vite 的工作目录就是 apps/web，
  // 所以 cwd/public 即应用静态目录；生产/测试可用 PUBLIC_DIR 覆盖。
  const publicDir = stringValue(context.env.PUBLIC_DIR) ?? path.resolve(process.cwd(), "public")
  const anchorResult = resolveAnchorImage({
    referenceImageBase64: input.referenceImage,
    productId: input.productId,
    publicDir,
  })
  if (anchorResult.kind === "error") {
    // 双保险：handleJobCreate 已校验过用户参考图，这里兜底（例如未来调用方跳过前置校验）。
    return json({ ok: false, error: { message: "参考图无效或超过4MB" } }, 400)
  }
  const anchor: AnchorImage | null = anchorResult.kind === "image" ? anchorResult.image : null
  // 有锚点 → 图生图，prompt 注入产品外观锁定子句；无锚点 → 文生图，绝不含锁定子句。
  const prompt = buildPosterPrompt({ ...posterPromptArgs(input, lang), hasAnchor: anchor !== null })

  const baseUrl = (stringValue(context.env.OPENAI_IMAGE_BASE_URL) ?? DEFAULT_OPENAI_IMAGE_BASE_URL).replace(/\/+$/, "")
  const model = stringValue(context.env.OPENAI_IMAGE_MODEL) ?? DEFAULT_OPENAI_IMAGE_MODEL
  const quality = imageQuality(stringValue(context.env.OPENAI_IMAGE_QUALITY))

  let response: Response
  try {
    if (anchor) {
      // 图生图：multipart/form-data，image=锚点图。不要手动设 Content-Type——
      // fetch 会自动带 boundary。
      const form = new FormData()
      form.append(
        "image",
        new Blob([new Uint8Array(anchor.bytes)], { type: anchor.mimeType }),
        `anchor${extensionForMimeType(anchor.mimeType)}`,
      )
      form.append("model", model)
      form.append("prompt", prompt)
      form.append("size", OPENAI_IMAGE_SIZE)
      form.append("quality", quality)
      response = await context.fetch(`${baseUrl}/v1/images/edits`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      })
    } else {
      response = await context.fetch(`${baseUrl}/v1/images/generations`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          prompt,
          size: OPENAI_IMAGE_SIZE,
          quality,
          n: 1,
          output_format: "png",
        }),
      })
    }
  } catch {
    return json({ ok: false, error: { message: "图像生成失败，请稍后重试。" } }, 502)
  }

  const payload = parseJson(await response.text())
  if (!response.ok) {
    // Map OpenAI failure shapes onto the same Chinese messages the rest of the
    // media API uses, and never echo the raw provider error to the client.
    const status = response.status === 429 ? 429 : response.status === 401 ? 503 : 502
    const message = status === 429 ? "图像生成限流，请稍后重试"
      : status === 503 ? "图像服务未就绪（密钥无效）"
      : "图像生成失败，请稍后重试。"
    console.warn("[media] OpenAI image generation failed: HTTP %d", response.status)
    return json({ ok: false, error: { message } }, status)
  }

  const b64 = readImageB64(payload)
  if (!b64) {
    return json({ ok: false, error: { message: "图像服务未返回结果，请重试。" } }, 502)
  }

  const bytes = Buffer.from(b64, "base64")
  const mimeType = "image/png"
  const fileName = `${input.jobId}${extensionForMimeType(mimeType)}`
  mkdirSync(context.storageDir, { recursive: true })
  writeFileSync(path.join(context.storageDir, fileName), bytes)
  const filePath = path.join(context.storageDir, fileName)

  const asset = await context.repository.createAsset({
    tenantId: context.tenantId,
    type: input.type,
    title: `${input.market}·${input.role}·${MEDIA_TYPE_LABELS[input.type]}`,
    prompt,
    productId: input.productId,
    folderId: null,
    market: input.market,
    channel: input.channel,
    role: input.role,
    status: "draft",
    textContent: null,
    filePath,
    mimeType,
    aivoJobId: null,
    operation: input.type,
    provider: "openai",
  })
  await context.repository.saveJob({
    jobId: input.jobId,
    tenantId: context.tenantId,
    type: input.type,
    provider: "openai",
    idempotencyKey: input.idempotencyKey,
    input: { ...jobInputRecord(input), prompt },
    state: "succeeded",
    assetId: asset.id,
    createdAt: context.now(),
  })
  return json({ ok: true, jobId: input.jobId, status: "done", asset: serializeMediaAsset(asset, false) })
}

function imageQuality(value: string | undefined): string {
  return value === "high" || value === "low" || value === "medium" ? value : DEFAULT_OPENAI_IMAGE_QUALITY
}

// OpenAI image responses carry base64 in data[0].b64_json.
function readImageB64(payload: Record<string, unknown>): string | null {
  const data = Array.isArray(payload.data) ? payload.data : []
  for (const item of data) {
    const record = item && typeof item === "object" ? item as Record<string, unknown> : {}
    const b64 = stringValue(record.b64_json)
    if (b64) return b64
  }
  return null
}

async function handleJobPoll(jobId: string, context: MediaServerContext): Promise<Response> {
  const job = await context.repository.getJob(context.tenantId, jobId)
  if (!job) return json({ ok: false, error: { message: "未找到该生成任务。" } }, 404)
  if (job.state === "failed") return json({ ok: true, status: "failed", error: job.error ?? "生成失败，请重试。" })
  if (job.state === "succeeded") {
    const asset = job.assetId ? await context.repository.getAsset(context.tenantId, job.assetId) : null
    if (!asset) return json({ ok: false, error: { message: "生成结果缺失，请重新生成。" } }, 404)
    return json({ ok: true, status: "done", asset: serializeMediaAsset(asset, job.provider === "mock") })
  }
  if (!job.aivoJobId) {
    await context.repository.updateJob(context.tenantId, jobId, { state: "failed", error: "生成任务缺少平台任务号。" })
    return json({ ok: true, status: "failed", error: "生成任务缺少平台任务号。" })
  }

  let remote
  try {
    remote = await context.provider.getJob(job.aivoJobId)
  } catch (error) {
    if (error instanceof AivoMediaProviderError) {
      const message = error.category === "job_not_found"
        ? "生成任务不存在或已过期"
        : chineseProviderMessage(error)
      await context.repository.updateJob(context.tenantId, jobId, { state: "failed", error: message })
      return json({ ok: true, status: "failed", error: message })
    }
    throw error
  }

  if (remote.state === "queued" || remote.state === "running") {
    await context.repository.updateJob(context.tenantId, jobId, { state: remote.state })
    return json({ ok: true, status: "pending" })
  }
  if (remote.state !== "succeeded") {
    const message = remote.error?.code === "PROVIDER_RATE_LIMITED"
      ? "AIVO 生成限流，请稍后重试"
      : remote.error?.code === "AIVO_SERVICE_AUTH_INVALID" || remote.error?.code === "PROVIDER_NOT_CONFIGURED"
        ? "AIVO 媒体服务未就绪"
        : "AIVO 生成失败，请稍后重试。"
    await context.repository.updateJob(context.tenantId, jobId, { state: "failed", error: message })
    return json({ ok: true, status: "failed", error: message })
  }

  const outputUrl = remote.result?.outputUrls[0]
  if (!outputUrl) {
    const message = "AIVO 未返回生成结果，请重试。"
    await context.repository.updateJob(context.tenantId, jobId, { state: "failed", error: message })
    return json({ ok: true, status: "failed", error: message })
  }
  let downloaded: { bytes: Buffer; mimeType: string }
  try {
    downloaded = await downloadOutput(outputUrl, remote.result?.mimeType, context)
  } catch {
    const message = "生成结果下载失败，请稍后重试。"
    await context.repository.updateJob(context.tenantId, jobId, { state: "failed", error: message })
    return json({ ok: true, status: "failed", error: message })
  }

  const fileName = `${job.jobId}${extensionForMimeType(downloaded.mimeType)}`
  mkdirSync(context.storageDir, { recursive: true })
  writeFileSync(path.join(context.storageDir, fileName), downloaded.bytes)
  const filePath = path.join(context.storageDir, fileName)

  const asset = await context.repository.createAsset({
    tenantId: context.tenantId,
    type: job.type,
    title: `${job.input.market}·${job.input.role}·${MEDIA_TYPE_LABELS[job.type]}`,
    prompt: job.input.prompt ?? "",
    productId: job.input.productId,
    folderId: null,
    market: job.input.market,
    channel: job.input.channel,
    role: job.input.role,
    status: "draft",
    textContent: null,
    filePath,
    mimeType: downloaded.mimeType,
    aivoJobId: job.aivoJobId,
    operation: remote.operation || job.type,
    provider: job.provider,
  })
  await context.repository.updateJob(context.tenantId, jobId, { state: "succeeded", assetId: asset.id })
  return json({ ok: true, status: "done", asset: serializeMediaAsset(asset, job.provider === "mock") })
}

async function downloadOutput(
  outputUrl: string,
  resultMimeType: string | undefined,
  context: MediaServerContext,
): Promise<{ bytes: Buffer; mimeType: string }> {
  const dataMatch = outputUrl.match(/^data:([^;,]*)(;base64)?,(.*)$/s)
  if (dataMatch) {
    const mimeType = dataMatch[1] || resultMimeType || "application/octet-stream"
    const bytes = dataMatch[2]
      ? Buffer.from(dataMatch[3]!, "base64")
      : Buffer.from(decodeURIComponent(dataMatch[3]!), "utf-8")
    return { bytes, mimeType }
  }
  if (!context.fetch) throw new Error("No fetch available to download media output.")
  const response = await context.fetch(outputUrl)
  if (!response.ok) throw new Error(`Media output download failed with HTTP ${response.status}.`)
  const mimeType = resultMimeType ?? response.headers.get("Content-Type")?.split(";")[0]?.trim() ?? "application/octet-stream"
  return { bytes: Buffer.from(await response.arrayBuffer()), mimeType }
}

function extensionForMimeType(mimeType: string): string {
  switch (mimeType) {
    case "image/svg+xml": return ".svg"
    case "image/png": return ".png"
    case "image/jpeg": return ".jpg"
    case "image/gif": return ".gif"
    case "image/webp": return ".webp"
    default: return ".webp"
  }
}

async function handleAssetList(context: MediaServerContext): Promise<Response> {
  const assets = await context.repository.listAssets(context.tenantId)
  // The demo badge reflects where the asset was generated, not the current mode,
  // so mock-generated assets keep their 演示 badge after the server flips to live.
  return json({ ok: true, assets: assets.map((asset) => serializeMediaAsset(asset, asset.provider === "mock")) })
}

/**
 * PATCH /api/v1/media/assets/:id — 重新归类。body 可携带 productId（大类/产品文件夹）
 * 和/或 folderId（小类/自定义文件夹），两者互相独立、按 key 是否存在于 body 中决定是否
 * 更新——缺省的 key 保持原值不变（不是"清空"）。值为 null / 空串表示移出该维度归类。
 */
async function handleAssetReassign(request: Request, id: string, context: MediaServerContext): Promise<Response> {
  const body = parseJson(await request.text())
  const patch: Partial<Pick<MediaAssetRecord, "productId" | "folderId">> = {}

  if ("productId" in body) {
    const raw = body.productId
    if (raw !== null && typeof raw !== "string") {
      return json({ ok: false, error: { message: "productId 必须是字符串或 null。" } }, 400)
    }
    const productId = typeof raw === "string" ? raw.trim() || null : null
    if (productId && productId.length > 100) {
      return json({ ok: false, error: { message: "productId 过长（最多100字符）。" } }, 400)
    }
    patch.productId = productId
  }

  if ("folderId" in body) {
    const raw = body.folderId
    if (raw !== null && typeof raw !== "string") {
      return json({ ok: false, error: { message: "folderId 必须是字符串或 null。" } }, 400)
    }
    const folderId = typeof raw === "string" ? raw.trim() || null : null
    if (folderId && folderId.length > 100) {
      return json({ ok: false, error: { message: "folderId 过长（最多100字符）。" } }, 400)
    }
    patch.folderId = folderId
  }

  if (Object.keys(patch).length === 0) {
    return json({ ok: false, error: { message: "请提供要更新的字段（productId 或 folderId）。" } }, 400)
  }

  // 目标文件夹必须属于当前租户。数据库那道 FK 只保证 id 全局存在，不保证同租户
  // （ContentAsset.folderId 是单列 FK，没带 tenantId），所以这层校验不能省：
  // 少了它，调用方可以把自己的资产挂到别的租户的文件夹上。
  // 顺带把"文件夹不存在"从 P2003 外键异常（会兜底成通用的服务不可用文案）
  // 变成明确的 404。用 listFolders 而不是新增 getFolder：单租户文件夹数量由
  // 用户手动创建，量级很小，且这个列表本来每次进页面就要拉一遍。
  if (patch.folderId) {
    const folders = await context.repository.listFolders(context.tenantId)
    if (!folders.some((folder) => folder.id === patch.folderId)) {
      return json({ ok: false, error: { message: "文件夹不存在。" } }, 404)
    }
  }

  const updated = await context.repository.updateAsset(context.tenantId, id, patch)
  if (!updated) {
    return json({ ok: false, error: { message: "资产不存在。" } }, 404)
  }
  return json({ ok: true, asset: serializeMediaAsset(updated, updated.provider === "mock") })
}

const FOLDER_NAME_MAX_LENGTH = 60 // 与「新建文件夹」弹窗输入框的实际展示宽度匹配

function normalizeFolderName(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

/** GET /api/v1/media/folders — 列出当前租户下全部自定义文件夹。 */
async function handleFolderList(context: MediaServerContext): Promise<Response> {
  const folders = await context.repository.listFolders(context.tenantId)
  return json({ ok: true, folders: folders.map(serializeMediaFolder) })
}

/** POST /api/v1/media/folders — 新建文件夹。body: { name: string }。重名返回 409，不是 500。 */
async function handleFolderCreate(request: Request, context: MediaServerContext): Promise<Response> {
  const body = parseJson(await request.text())
  const name = normalizeFolderName(body.name)
  if (!name) return json({ ok: false, error: { message: "文件夹名称不能为空。" } }, 400)
  if (name.length > FOLDER_NAME_MAX_LENGTH) {
    return json({ ok: false, error: { message: `文件夹名称过长（最多${FOLDER_NAME_MAX_LENGTH}字符）。` } }, 400)
  }
  const outcome = await context.repository.createFolder(context.tenantId, name)
  if (outcome.outcome === "conflict") {
    return json({ ok: false, error: { message: `文件夹「${name}」已存在。` } }, 409)
  }
  return json({ ok: true, folder: serializeMediaFolder(outcome.folder) })
}

/** PATCH /api/v1/media/folders/:id — 重命名。body: { name: string }。 */
async function handleFolderRename(request: Request, id: string, context: MediaServerContext): Promise<Response> {
  const body = parseJson(await request.text())
  const name = normalizeFolderName(body.name)
  if (!name) return json({ ok: false, error: { message: "文件夹名称不能为空。" } }, 400)
  if (name.length > FOLDER_NAME_MAX_LENGTH) {
    return json({ ok: false, error: { message: `文件夹名称过长（最多${FOLDER_NAME_MAX_LENGTH}字符）。` } }, 400)
  }
  const outcome = await context.repository.renameFolder(context.tenantId, id, name)
  if (outcome.outcome === "not_found") return json({ ok: false, error: { message: "文件夹不存在。" } }, 404)
  if (outcome.outcome === "conflict") {
    return json({ ok: false, error: { message: `文件夹「${name}」已存在。` } }, 409)
  }
  return json({ ok: true, folder: serializeMediaFolder(outcome.folder) })
}

/** DELETE /api/v1/media/folders/:id — 删除；其下资产解除关联回到未归类，不级联删除资产。 */
async function handleFolderDelete(id: string, context: MediaServerContext): Promise<Response> {
  const deleted = await context.repository.deleteFolder(context.tenantId, id)
  if (!deleted) return json({ ok: false, error: { message: "文件夹不存在。" } }, 404)
  return json({ ok: true })
}

async function handleAssetFile(id: string, context: MediaServerContext): Promise<Response> {
  const asset = await context.repository.getAsset(context.tenantId, id)
  if (!asset || !asset.filePath) return json({ ok: false, error: { message: "未找到该内容资产。" } }, 404)
  // Only ever read the recorded file name inside storageDir — never trust the
  // stored path verbatim, so a tampered record cannot escape the asset folder.
  const filePath = path.join(context.storageDir, path.basename(asset.filePath))
  let bytes: Buffer
  try {
    bytes = readFileSync(filePath)
  } catch {
    return json({ ok: false, error: { message: "生成文件不存在或已被清理。" } }, 404)
  }
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": asset.mimeType ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    },
  })
}

export function serializeMediaAsset(asset: MediaAssetRecord, demo: boolean): Record<string, unknown> {
  return {
    id: asset.id,
    type: asset.type,
    title: asset.title,
    prompt: asset.prompt,
    productId: asset.productId,
    folderId: asset.folderId,
    market: asset.market,
    channel: asset.channel,
    role: asset.role,
    status: asset.status,
    textContent: asset.textContent,
    ...(asset.filePath ? { fileUrl: `/api/v1/media/assets/${asset.id}/file` } : {}),
    mimeType: asset.mimeType,
    demo,
    createdAt: asset.createdAt.toISOString(),
  }
}

function serializeMediaFolder(folder: MediaFolderRecord): Record<string, unknown> {
  return {
    id: folder.id,
    name: folder.name,
    createdAt: folder.createdAt.toISOString(),
  }
}

function chineseProviderMessage(error: AivoMediaProviderError): string {
  switch (error.category) {
    case "provider_rate_limited": return "AIVO 生成限流，请稍后重试"
    case "auth_invalid":
    case "provider_not_configured":
    case "provider_unavailable":
    case "job_not_found": return "AIVO 媒体服务未就绪"
    default: return "AIVO 生成失败，请稍后重试。"
  }
}

function mediaErrorResponse(error: unknown): Response {
  if (error instanceof AivoMediaProviderError) {
    const status = error.category === "provider_rate_limited" ? 429
      : error.category === "auth_invalid" || error.category === "provider_not_configured" ? 503
      : 502
    return json({ ok: false, error: { message: chineseProviderMessage(error) } }, status)
  }
  // Never echo raw error messages to the client — log server-side instead.
  console.warn("[media] unexpected media API error:", error)
  return json({ ok: false, error: { message: "内容生成服务暂时不可用，请稍后重试。" } }, 500)
}

function readChatCompletion(payload: Record<string, unknown>): string | null {
  const choices = Array.isArray(payload.choices) ? payload.choices : []
  for (const choice of choices) {
    const record = choice && typeof choice === "object" ? choice as Record<string, unknown> : {}
    const message = record.message && typeof record.message === "object" ? record.message as Record<string, unknown> : {}
    const content = stringValue(message.content)
    if (content) return content
  }
  return null
}

export function createInMemoryMediaRepository(): MediaRepository {
  const jobs = new Map<string, MediaJobRecord>()
  const assets = new Map<string, MediaAssetRecord>()
  const folders = new Map<string, MediaFolderRecord>()
  let counter = 0
  let folderCounter = 0
  return {
    async saveJob(job) {
      jobs.set(`${job.tenantId}:${job.jobId}`, { ...job })
    },
    async getJob(tenantId, jobId) {
      const job = jobs.get(`${tenantId}:${jobId}`)
      return job ? { ...job } : null
    },
    async updateJob(tenantId, jobId, patch) {
      const key = `${tenantId}:${jobId}`
      const existing = jobs.get(key)
      if (existing) jobs.set(key, { ...existing, ...patch })
    },
    async createAsset(input) {
      counter += 1
      const now = new Date()
      const asset: MediaAssetRecord = { ...input, id: `asset-${counter}`, createdAt: now, updatedAt: now }
      assets.set(`${input.tenantId}:${asset.id}`, asset)
      return { ...asset }
    },
    async listAssets(tenantId) {
      return [...assets.values()]
        .filter((asset) => asset.tenantId === tenantId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
        .map((asset) => ({ ...asset }))
    },
    async getAsset(tenantId, id) {
      const asset = assets.get(`${tenantId}:${id}`)
      return asset ? { ...asset } : null
    },
    async updateAsset(tenantId, id, patch) {
      const key = `${tenantId}:${id}`
      const existing = assets.get(key)
      if (!existing) return null
      const updated: MediaAssetRecord = { ...existing, ...patch, updatedAt: new Date() }
      assets.set(key, updated)
      return { ...updated }
    },
    async listFolders(tenantId) {
      return [...folders.values()]
        .filter((folder) => folder.tenantId === tenantId)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
        .map((folder) => ({ ...folder }))
    },
    async createFolder(tenantId, name) {
      const conflict = [...folders.values()].some((f) => f.tenantId === tenantId && f.name === name)
      if (conflict) return { outcome: "conflict" }
      folderCounter += 1
      const now = new Date()
      const folder: MediaFolderRecord = { id: `folder-${folderCounter}`, tenantId, name, createdAt: now, updatedAt: now }
      folders.set(`${tenantId}:${folder.id}`, folder)
      return { outcome: "ok", folder: { ...folder } }
    },
    async renameFolder(tenantId, id, name) {
      const key = `${tenantId}:${id}`
      const existing = folders.get(key)
      if (!existing) return { outcome: "not_found" }
      const conflict = [...folders.values()].some((f) => f.tenantId === tenantId && f.id !== id && f.name === name)
      if (conflict) return { outcome: "conflict" }
      const updated: MediaFolderRecord = { ...existing, name, updatedAt: new Date() }
      folders.set(key, updated)
      return { outcome: "ok", folder: { ...updated } }
    },
    async deleteFolder(tenantId, id) {
      const key = `${tenantId}:${id}`
      if (!folders.has(key)) return false
      folders.delete(key)
      // 镜像 DB 侧 ON DELETE SET NULL：文件夹删除后，其下资产回到未归类，不级联删除资产。
      for (const [assetKey, asset] of assets) {
        if (asset.tenantId === tenantId && asset.folderId === id) {
          assets.set(assetKey, { ...asset, folderId: null, updatedAt: new Date() })
        }
      }
      return true
    },
  }
}

function parseJson(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw)
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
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
