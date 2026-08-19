import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { AivoMediaProviderError, type AivoMediaProvider } from "./aivo-media-provider"
import { stableHash } from "./search-leads-api"

const TENANT_ID = "default"
const DEFAULT_STORAGE_DIR = "data/assets"
const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com"
const DEFAULT_OPENAI_MODEL = "gpt-4.1-mini"

export type MediaAssetType = "poster" | "product_image" | "copy" | "script"

export const MEDIA_TYPE_LABELS: Record<MediaAssetType, string> = {
  poster: "海报",
  product_image: "产品图",
  copy: "营销文案",
  script: "视频脚本",
}

const MEDIA_TYPES = Object.keys(MEDIA_TYPE_LABELS) as MediaAssetType[]

/**
 * 目标市场 → 画面文案语言。AIVO 的 language 参数实测不生效，
 * 图像模型只认 prompt 里的显式语言指令，所以语言必须在拼 prompt 时写明。
 * 与前端 mapMediaAsset.ts 的 MARKET_LANGUAGE 保持同一口径。
 */
const MARKET_COPY_LANGUAGE: Record<string, string> = {
  德国: "德语",
  美国: "英语",
  墨西哥: "西班牙语",
  波兰: "英语",
  阿联酋: "阿拉伯语",
  越南: "越南语",
  巴西: "葡萄牙语",
}

export type MediaAssetProvider = "mock" | "aivo" | "openai"

export interface MediaAssetRecord {
  id: string
  tenantId: string
  type: MediaAssetType
  title: string
  prompt: string
  productId: string | null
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

export interface MediaJobRecord {
  jobId: string
  tenantId: string
  type: MediaAssetType
  provider: MediaAssetProvider
  aivoJobId?: string
  idempotencyKey: string
  input: { productId: string; channel: string; market: string; role: string; prompt?: string }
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
}

export interface MediaServerEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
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
    const jobMatch = pathname.match(/^\/api\/v1\/media\/jobs\/([^/]+)$/)
    if (jobMatch && request.method === "GET") return handleJobPoll(decodeURIComponent(jobMatch[1]!), context)
    const fileMatch = pathname.match(/^\/api\/v1\/media\/assets\/([^/]+)\/file$/)
    if (fileMatch && request.method === "GET") return handleAssetFile(decodeURIComponent(fileMatch[1]!), context)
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

  const idempotencyKey = stringValue(request.headers.get("Idempotency-Key")) ?? `body-${stableHash(rawBody)}`
  const jobId = `media-${stableHash(`${context.tenantId}:${idempotencyKey}`)}`
  const existing = await context.repository.getJob(context.tenantId, jobId)
  if (existing && existing.state !== "failed") {
    return json({ ok: true, jobId: existing.jobId, duplicate: true })
  }

  const productName = context.productName(productId)
  if (type === "copy" || type === "script") {
    return handleTextJob({ jobId, idempotencyKey, type, productId, productName, channel, market, role, userPrompt }, context)
  }
  return handleImageJob({ jobId, idempotencyKey, type, productId, productName, channel, market, role, userPrompt }, context)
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
}

async function handleTextJob(input: JobInput, context: MediaServerContext): Promise<Response> {
  const apiKey = stringValue(context.env.OPENAI_API_KEY)
  if (!apiKey) return json({ ok: false, error: { message: "未配置 OpenAI，无法生成文案。" } }, 503)
  if (!context.fetch) return json({ ok: false, error: { message: "服务器无法访问 OpenAI，请稍后重试。" } }, 502)

  const label = MEDIA_TYPE_LABELS[input.type]
  const systemPrompt = input.type === "copy"
    ? "你是资深 B2B 外贸营销文案专家。为指定产品和市场撰写面向目标角色的营销文案，语气专业可信，突出产品价值点与品质认证。直接输出文案正文，不要解释。"
    : "你是资深短视频编导。为指定产品和市场撰写一支 30-60 秒的短视频脚本，包含分镜、画面描述与口播文案，面向目标角色。直接输出脚本正文，不要解释。"
  const brief = [
    `产品：${input.productName}`,
    `目标市场：${input.market}`,
    `投放渠道：${input.channel}`,
    `目标角色：${input.role}`,
    ...(input.userPrompt ? [`补充要求：${input.userPrompt}`] : []),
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
  const label = MEDIA_TYPE_LABELS[input.type]
  const copyLanguage = MARKET_COPY_LANGUAGE[input.market]
  const prompt = [
    `为产品「${input.productName}」创作一张面向${input.market}市场、目标受众为${input.role}的${label}，突出工业品质与精密制造，画面专业可信。`,
    ...(copyLanguage ? [`画面上的所有文案（标题、正文、按钮）必须使用${copyLanguage}。`] : []),
    ...(input.userPrompt ? [`额外要求：${input.userPrompt}`] : []),
  ].join(" ")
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
    ...(input.userPrompt ? { prompt: input.userPrompt } : {}),
  }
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
  let counter = 0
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
