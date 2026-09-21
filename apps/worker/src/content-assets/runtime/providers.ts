import { createHash } from 'node:crypto'
import { fetch as proxiedFetch, FormData as ProxiedFormData, ProxyAgent, type Dispatcher } from 'undici'
import sharp from 'sharp'
import { deflateSync } from 'node:zlib'

import {
  contentAssetStageOneReviewSchema,
  type ContentAssetProductProfile,
  type ContentAssetTextProductProfile,
  type ContentAssetStageOneReview,
} from '@aivoya/contracts'
import type { RegionalCopyModelPort } from '@aivoya/buyer-qualification'

import {
  AivoInternalTerminalError,
  createAivoInternalImageGenerationPort,
  createRegionalCopyPaidProviderPort,
  type AivoInternalImageClient,
  type RegionalCopyModelPortFactory,
} from '../orchestration/adapters.js'
import type {
  ContentAssetImageGenerationPort,
  ContentAssetProviderIdentity,
  ContentAssetRegionalCopyPort,
  ContentAssetVisionProviderPort,
  ContentAssetVisionRequest,
} from '../orchestration/types.js'

const MODEL_VERSION = '2026-08-24'
// vision/2 sends every admitted image. vision/1 fingerprinted every source but silently sent only
// the first four, so retaining that profile could reuse an output produced from a different request.
const VISION_PROFILE_VERSION = 'vision/2'
const IMAGE_PROMPT = 'Studio product photograph on a clean neutral background, faithful to the '
  + 'provided product reference images; realistic materials and proportions, soft even lighting, '
  + 'no added text, no logos, no people.'

// A local, no-network placeholder is a legitimate, deterministic mode (used when no provider key is
// configured, e.g. automated tests) — but it must never be mistaken for a live model result. Every
// offline identity below uses these values, which cannot collide with any real vendor providerId,
// modelId or modelVersion used elsewhere in this file.
const OFFLINE_MODEL_ID = 'offline-placeholder-v1'
const OFFLINE_MODEL_VERSION = 'offline'
const OFFLINE_PLACEHOLDER_PRODUCT_NAME = 'Offline placeholder product (no vision model call was made)'
const OFFLINE_PLACEHOLDER_CATEGORY = 'Offline placeholder category (no vision model call was made)'
const OFFLINE_PLACEHOLDER_FEATURE = 'Offline placeholder feature (no vision model call was made)'
const PLACEHOLDER_IMAGE_RGB: readonly [number, number, number] = [232, 230, 224]

const sha256hex = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex')

/**
 * Shared options for every factory below. `requireProvider` mirrors
 * NodeConfig.contentAssets.requireProvider (packages/config/src/node-config.ts) — when true, a port
 * that would otherwise run in offline/no-key mode must refuse to run (throw) instead of producing
 * placeholder output. The port is still *constructed* in offline mode either way (so worker startup,
 * which builds these ports unconditionally, never crashes just because no key is configured); only
 * `submit()` — the point where output would actually be produced — enforces the refusal. Defaults to
 * false everywhere so existing zero-arg call sites and tests are unaffected.
 */
export type ContentAssetProviderPortOptions = Readonly<{ requireProvider?: boolean }>

const PROVIDER_REQUIRED_ERROR_CODE = {
  vision: 'CONTENT_ASSET_VISION_PROVIDER_REQUIRED',
  image: 'CONTENT_ASSET_IMAGE_PROVIDER_REQUIRED',
  regionalCopy: 'CONTENT_ASSET_REGIONAL_COPY_PROVIDER_REQUIRED',
} as const

// ---------------------------------------------------------------------------
// Mode resolution. Whether a port is a live paid provider or an honest local
// placeholder is decided once, when the port is constructed, from whether a
// key is configured — not per call. This keeps provider identity honest by
// construction: a port built with no key *is* a placeholder port and always
// says so; a port built with a key only ever produces either a real result or
// a hard failure, never a silently-substituted one.
// ---------------------------------------------------------------------------

type OpenAiTextConfig = Readonly<{ apiKey: string; baseUrl: string; model: string }>
type OpenAiImageConfig = Readonly<{ apiKey: string; baseUrl: string; model: string }>
const PRODUCT_MANUAL_IMAGE_MODEL = 'gpt-image-2' as const

/**
 * OpenAI 出网在部分部署环境需要经代理（OPENAI_IMAGE_PROXY_URL / HTTPS_PROXY）。
 * Node 原生 fetch 不读代理环境变量，这里显式构建 undici ProxyAgent。
 *
 * 代理解析是惰性的——每次调用读一次 env，ProxyAgent 按 URL 缓存复用（不是每次新建，
 * 那会泄漏连接池）。之前这段在模块加载时就把传输层定死：只要机器上配了 HTTPS_PROXY，
 * 整个模块此后永远走 undici 的 proxiedFetch，`vi.stubGlobal('fetch')` 根本拦不到它，
 * providers.test.ts 的 live-mode 用例于是带着假 key 真的打到 api.openai.com，拿 401
 * 变红——CI 没有代理所以一直是绿的，任何配了代理的开发机上却一直是红的，而且单元测试
 * 在对外发真实请求。惰性解析让测试可以先清掉代理变量再跑（见该测试的 env 清理列表）。
 * 生产行为不变：有代理照样走代理，没代理照样走 globalThis.fetch。
 */
const openAiProxyAgents = new Map<string, Dispatcher>()
function resolveOpenAiDispatcher(): Dispatcher | undefined {
  const proxyUrl = process.env.OPENAI_IMAGE_PROXY_URL || process.env.HTTPS_PROXY || process.env.https_proxy
  if (!proxyUrl) return undefined
  const cached = openAiProxyAgents.get(proxyUrl)
  if (cached) return cached
  const agent = new ProxyAgent(proxyUrl)
  openAiProxyAgents.set(proxyUrl, agent)
  return agent
}
// node_modules 的 undici 与 Node 内置 fetch 可能版本不一致（dispatcher 接口不互通），
// 因此代理路径整体换用 undici 自带的 fetch，保证 ProxyAgent 与传输层同版本。
const openAiFetch: typeof fetch = (input, init) => {
  const dispatcher = resolveOpenAiDispatcher()
  if (!dispatcher) return globalThis.fetch(input, init)
  return proxiedFetch(input as never, { ...(init as never as Record<string, unknown>), dispatcher } as never) as unknown as Promise<Response>
}

/**
 * Proxy-aware outbound fetch for other worker modules that call OpenAI/HeyGen-class hosts
 * (digital-human script LLM, HeyGen submit/poll, MP4 download). Same proxy resolution and
 * undici pairing as the image path above — Node's built-in fetch ignores proxy env vars.
 */
export const openAiOutboundFetch: typeof fetch = openAiFetch

function resolveOpenAiTextConfig(): OpenAiTextConfig | null {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) return null
  return {
    apiKey,
    baseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com').replace(/\/+$/u, ''),
    model: process.env.OPENAI_MODEL || 'gpt-4o',
  }
}

function resolveOpenAiImageConfig(): OpenAiImageConfig | null {
  const apiKey = process.env.OPENAI_IMAGE_API_KEY || process.env.OPENAI_API_KEY
  if (!apiKey) return null
  return {
    apiKey,
    baseUrl: (process.env.OPENAI_IMAGE_BASE_URL || process.env.OPENAI_BASE_URL || 'https://api.openai.com')
      .replace(/\/+$/u, ''),
    model: process.env.OPENAI_IMAGE_MODEL || PRODUCT_MANUAL_IMAGE_MODEL,
  }
}

// ---------------------------------------------------------------------------
// OpenAI transport helpers. These are only ever invoked once a config has
// been resolved (a key is present) — "no key" is handled entirely by the
// offline branches below and never reaches here. Every failure path (network
// error, non-2xx, empty content, unparseable JSON/response, non-PNG bytes)
// throws; none of them return a fabricated success.
// ---------------------------------------------------------------------------

async function requestOpenAiChatJson(
  config: OpenAiTextConfig,
  failureCode: string,
  system: string,
  userText: string,
  images: readonly Readonly<{ mimeType: string; bytes: Uint8Array }>[] = [],
): Promise<Record<string, unknown>> {
  const content: unknown[] = [{ type: 'text', text: userText }]
  for (const image of images) {
    content.push({
      type: 'image_url',
      image_url: { url: `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString('base64')}` },
    })
  }
  let response: Response
  try {
    response = await openAiFetch(`${config.baseUrl}/v1/chat/completions`, ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'system', content: system }, { role: 'user', content }],
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(30_000),
    }))
  } catch {
    logContentAssetRuntime('CHAT_TRANSPORT', 'UNKNOWN_CHAT_TRANSPORT')
    throw new Error(failureCode)
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    logContentAssetRuntime('CHAT_HTTP', 'CHAT_HTTP_ERROR', { status: response.status })
    throw new Error(failureCode)
  }
  let payload: { choices?: { message?: { content?: string } }[] }
  try {
    payload = await response.json() as { choices?: { message?: { content?: string } }[] }
  } catch {
    logContentAssetRuntime('CHAT_RESPONSE_PARSE', 'INVALID_CHAT_RESPONSE')
    throw new Error(failureCode)
  }
  const text = payload.choices?.[0]?.message?.content
  if (!text) {
    logContentAssetRuntime('CHAT_CONTENT', 'EMPTY_CHAT_CONTENT')
    throw new Error(failureCode)
  }
  try {
    // No success-path log here: `text` is the model's raw output (product name/category/features
    // for the vision provider, title/summary/disclaimer/cta for the copy provider) and nothing in
    // this codebase should be writing model output to logs by default.
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    logContentAssetRuntime('CHAT_JSON_PARSE', 'INVALID_CHAT_CONTENT')
    throw new Error(failureCode)
  }
}

// `/v1/images/generations` is a text-to-image endpoint: it has no field for input images, so any
// reference bytes handed to it are silently discarded rather than rejected — the defect this file
// exists to fix. `/v1/images/edits` is the endpoint that actually accepts input images (as
// multipart/form-data), so every live call goes through requestOpenAiImageEditPng below. Every
// caller of this function is upstream-validated to supply at least one reference (see
// createAivoInternalImageGenerationPort.submit and the offline port's own submit, both of which
// throw on an empty/oversized references array before this is ever reached), so there is no
// text-only branch left to silently fall back to — a request this function cannot honestly satisfy
// must fail closed, never degrade to a prompt-only generation whose result the caller could mistake
// for one that was conditioned on the user's photo.
const IMAGE_EDIT_EXTENSION_BY_MIME_TYPE: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

/**
 * 把参考图重编码成不带 ICC 描述的 sRGB JPEG。
 *
 * 手机拍的照片默认带 Display P3（iPhone）之类的广色域 ICC profile，OpenAI 的 images/edits
 * 对这类输入直接回 400 `Invalid image file or mode`，整条海报/手册生成就挂在 IMAGE_GENERATION
 * 那一步，用户只看到一个 CONTENT_ASSET_IMAGE_GENERATION_CALL_FAILED。实测同一张图：带 P3
 * profile → 400；经这里归一化（丢掉 ICC、像素转 sRGB）→ 200 正常出图。
 *
 * 只改色彩描述与容器，不裁剪、不缩放、不改朝向，所以"产品锁定"的前提（送进去的仍是用户那
 * 张真实产品照）不受影响。转换失败时保留原字节交给上游，让 API 自己给出判断，不在这里吞错。
 */
async function toSrgbReferenceBytes(
  reference: Readonly<{ mimeType: string; bytes: Uint8Array }>,
): Promise<Readonly<{ mimeType: string; bytes: Uint8Array }>> {
  try {
    const normalized = await sharp(Buffer.from(reference.bytes))
      .toColorspace('srgb')
      .jpeg({ quality: 92 })
      .toBuffer()
    return { mimeType: 'image/jpeg', bytes: new Uint8Array(normalized) }
  } catch {
    logContentAssetRuntime('IMAGE_INPUT', 'IMAGE_COLORSPACE_NORMALIZE_FAILED')
    return reference
  }
}

async function requestOpenAiImageEditPng(
  config: OpenAiImageConfig,
  prompt: string,
  references: readonly Readonly<{ mimeType: string; bytes: Uint8Array }>[],
): Promise<Uint8Array> {
  // Defensive: every real caller has already enforced references.length >= 1 upstream (see the
  // block comment above). An empty array here would silently produce a text-only edit call, which
  // is exactly the "lie the fingerprint tells" this task exists to remove — fail closed instead.
  if (references.length < 1) {
    logContentAssetRuntime('IMAGE_INPUT', 'MISSING_IMAGE_REFERENCES')
    throw new Error('OPENAI_IMAGE_CALL_FAILED')
  }
  // 与 openAiFetch 同源的 FormData：跨 undici 实例的 multipart 序列化不互认，所以这里必须和
  // openAiFetch 用同一个判据（都走 resolveOpenAiDispatcher），不能各读各的 env。
  const form = (resolveOpenAiDispatcher() ? new ProxiedFormData() : new FormData()) as FormData
  form.append('model', config.model)
  form.append('prompt', prompt)
  form.append('n', '1')
  form.append('size', '1024x1024')
  for (const [index, original] of references.entries()) {
    // References carry their real uploaded mime type (commonly image/jpeg, not just image/png) —
    // never assume PNG. The edits endpoint accepts png/jpg/webp; anything else fails closed rather
    // than being coerced or silently mislabelled.
    const extension = IMAGE_EDIT_EXTENSION_BY_MIME_TYPE[original.mimeType]
    if (!extension) {
      logContentAssetRuntime('IMAGE_INPUT', 'UNSUPPORTED_IMAGE_REFERENCE_TYPE')
      throw new Error('OPENAI_IMAGE_CALL_FAILED')
    }
    // 归一化到 sRGB 之后再送出；见 toSrgbReferenceBytes 的说明。
    const reference = await toSrgbReferenceBytes(original)
    // "image[]" (not "image") is the multi-image field name for this endpoint — a bare "image"
    // field is a single-image request and would drop every reference after the first.
    form.append(
      'image[]',
      new Blob([new Uint8Array(reference.bytes)], { type: reference.mimeType }),
      `reference-${index}.${IMAGE_EDIT_EXTENSION_BY_MIME_TYPE[reference.mimeType] ?? extension}`,
    )
  }
  let response: Response
  try {
    response = await openAiFetch(`${config.baseUrl}/v1/images/edits`, ({
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(90_000),
    }))
  } catch {
    logContentAssetRuntime('IMAGE_TRANSPORT', 'UNKNOWN_IMAGE_TRANSPORT')
    throw new Error('OPENAI_IMAGE_CALL_FAILED')
  }
  return await parseOpenAiImageResponse(response)
}

async function requestOpenAiImageGenerationPng(
  config: OpenAiImageConfig,
  prompt: string,
): Promise<Uint8Array> {
  let response: Response
  try {
    response = await openAiFetch(`${config.baseUrl}/v1/images/generations`, ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({ model: config.model, prompt, n: 1, size: '1024x1024' }),
      signal: AbortSignal.timeout(90_000),
    }))
  } catch {
    logContentAssetRuntime('IMAGE_TRANSPORT', 'UNKNOWN_IMAGE_TRANSPORT')
    throw new Error('OPENAI_IMAGE_CALL_FAILED')
  }
  return await parseOpenAiImageResponse(response)
}

async function parseOpenAiImageResponse(response: Response): Promise<Uint8Array> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    logContentAssetRuntime('IMAGE_HTTP', 'IMAGE_HTTP_ERROR', { status: response.status })
    throw new Error('OPENAI_IMAGE_CALL_FAILED')
  }
  let payload: { data?: { b64_json?: string; url?: string }[] }
  try {
    payload = await response.json() as { data?: { b64_json?: string; url?: string }[] }
  } catch {
    logContentAssetRuntime('IMAGE_RESPONSE_PARSE', 'INVALID_IMAGE_RESPONSE')
    throw new Error('OPENAI_IMAGE_CALL_FAILED')
  }
  const b64 = payload.data?.[0]?.b64_json
  if (b64) {
    const bytes = Uint8Array.from(Buffer.from(b64, 'base64'))
    if (!isPng(bytes)) {
      logContentAssetRuntime('IMAGE_PAYLOAD', 'INVALID_IMAGE_BYTES', { byteLength: bytes.length })
      throw new Error('OPENAI_IMAGE_CALL_FAILED')
    }
    logContentAssetRuntime('IMAGE_PAYLOAD', 'IMAGE_GENERATED', { byteLength: bytes.length })
    return bytes
  }
  const url = payload.data?.[0]?.url
  if (url) {
    let imageResponse: Response
    try {
      imageResponse = await openAiFetch(url, { signal: AbortSignal.timeout(30_000) })
    } catch {
      logContentAssetRuntime('IMAGE_URL_TRANSPORT', 'UNKNOWN_IMAGE_URL_TRANSPORT')
      throw new Error('OPENAI_IMAGE_CALL_FAILED')
    }
    if (!imageResponse.ok) {
      await imageResponse.body?.cancel().catch(() => undefined)
      logContentAssetRuntime('IMAGE_URL_HTTP', 'IMAGE_URL_HTTP_ERROR', { status: imageResponse.status })
      throw new Error('OPENAI_IMAGE_CALL_FAILED')
    }
    const bytes = new Uint8Array(await imageResponse.arrayBuffer())
    if (!isPng(bytes)) {
      logContentAssetRuntime('IMAGE_PAYLOAD', 'INVALID_IMAGE_BYTES', { byteLength: bytes.length })
      throw new Error('OPENAI_IMAGE_CALL_FAILED')
    }
    logContentAssetRuntime('IMAGE_PAYLOAD', 'IMAGE_GENERATED', { byteLength: bytes.length })
    return bytes
  }
  logContentAssetRuntime('IMAGE_RESPONSE_PARSE', 'EMPTY_IMAGE_RESPONSE')
  throw new Error('OPENAI_IMAGE_CALL_FAILED')
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
}

/**
 * Minimal deterministic solid-colour PNG. Used ONLY by the offline (no-key) image-generation
 * placeholder port below — never as a fallback for a failed live call, and never derived from a
 * user-uploaded reference image.
 */
function solidPng(width: number, height: number, rgb: readonly [number, number, number]): Uint8Array {
  const crcTable = ((): number[] => {
    const table: number[] = []
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c >>> 0
    }
    return table
  })()
  const crc32 = (data: Uint8Array): number => {
    let c = 0xffffffff
    for (const byte of data) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const typeBytes = Buffer.from(type, 'ascii')
    const body = Buffer.concat([typeBytes, data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), out.length - 4)
    return out
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // colour type RGB
  const raw = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 3)
    raw[rowStart] = 0
    for (let x = 0; x < width; x += 1) {
      const p = rowStart + 1 + x * 3
      raw[p] = rgb[0]; raw[p + 1] = rgb[1]; raw[p + 2] = rgb[2]
    }
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Uint8Array.from(Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]))
}

// ---------------------------------------------------------------------------
// Vision provider → ContentAssetStageOneReview
// ---------------------------------------------------------------------------

export function createContentAssetVisionProvider(
  options?: ContentAssetProviderPortOptions,
): ContentAssetVisionProviderPort {
  const requireProvider = options?.requireProvider ?? false
  const textConfig = resolveOpenAiTextConfig()
  const identity: ContentAssetProviderIdentity = textConfig
    ? {
        providerId: 'openai-vision',
        modelId: textConfig.model,
        modelVersion: MODEL_VERSION,
        profileVersion: VISION_PROFILE_VERSION,
        templateVersion: null,
        promptFingerprint: sha256hex('content-asset-vision/1'),
      }
    : {
        providerId: 'local-placeholder-vision',
        modelId: OFFLINE_MODEL_ID,
        modelVersion: OFFLINE_MODEL_VERSION,
        profileVersion: VISION_PROFILE_VERSION,
        templateVersion: null,
        promptFingerprint: sha256hex('content-asset-vision-offline/1'),
      }
  return {
    identity,
    async submit(input) {
      // Refuse rather than silently substitute placeholder output: enforced here (at the point
      // output would actually be produced), not at construction, so worker startup — which builds
      // this port unconditionally regardless of whether a key is configured — never crashes.
      if (!textConfig && requireProvider) throw new Error(PROVIDER_REQUIRED_ERROR_CODE.vision)
      const review = await buildStageOneReview(input.request, textConfig)
      return { status: 'SUCCEEDED', output: review }
    },
    async recover() { return { status: 'NOT_FOUND_SAFE_TO_SUBMIT' } },
    async poll() { return { status: 'FAILED', errorCode: 'VISION_POLL_UNSUPPORTED' } },
    async persist(input) {
      return contentAssetStageOneReviewSchema.parse(input.output)
    },
  }
}

async function buildStageOneReview(
  request: ContentAssetVisionRequest,
  textConfig: OpenAiTextConfig | null,
): Promise<ContentAssetStageOneReview> {
  const sources = request.sources.slice().sort((a, b) => a.sourceId.localeCompare(b.sourceId))
  const primary = sources[0]!

  let productName: string
  let category: string
  let featureValues: string[]
  if (textConfig) {
    // Live mode: a failed call throws out of requestOpenAiChatJson (CONTENT_ASSET_VISION_CALL_FAILED)
    // and propagates out of submit() uncaught, so the paid-provider stage fails the job closed. The
    // '??' fallbacks below only cover a *successful* call whose JSON happens to omit one key — a
    // different, narrower case than a failed call, and not the defect being fixed here.
    const analysis = await requestOpenAiChatJson(
      textConfig,
      'CONTENT_ASSET_VISION_CALL_FAILED',
      'You analyse product photos. Reply as strict JSON with keys productName (string), '
      + 'category (string), features (array of up to 3 short observed feature strings). Only describe '
      + 'what is visibly evident in the images.',
      'Identify the product shown in these reference photos.',
      request.imageBytes.map((image) => ({ mimeType: image.mimeType, bytes: image.bytes })),
    )
    productName = pickString(analysis.productName) ?? 'Product'
    category = pickString(analysis.category) ?? 'General product'
    const features = pickStringArray(analysis.features)
    featureValues = features.length > 0 ? features.slice(0, 3) : ['Visible product features']
  } else {
    // Offline mode: deterministic, no network call, honestly labelled via the port's identity.
    productName = OFFLINE_PLACEHOLDER_PRODUCT_NAME
    category = OFFLINE_PLACEHOLDER_CATEGORY
    featureValues = [OFFLINE_PLACEHOLDER_FEATURE]
  }

  const blockId = `visual:${sha256hex(`${primary.sourceId}:${productName}`)}`
  const observed = (value: string) => ({ state: 'OBSERVED' as const, value, evidenceBlockIds: [blockId], confidence: 0.9 })
  const sortedSourceIds = sources.map((source) => source.sourceId)

  const review = {
    schemaVersion: 'content-asset-stage-one/1' as const,
    inputFingerprint: sha256hex(JSON.stringify(sortedSourceIds)),
    semanticOutputFingerprint: sha256hex(`${productName}|${category}|${featureValues.join('|')}`),
    evidenceBundle: {
      schemaVersion: 'content-asset-evidence/1' as const,
      sources: sources.map((source) => ({
        sourceId: source.sourceId,
        mimeType: source.mimeType,
        sha256: source.sha256,
        sizeBytes: source.sizeBytes,
        width: source.width,
        height: source.height,
        privacyFlags: source.privacyFlags,
      })),
      evidenceBlocks: [{
        evidenceBlockId: blockId,
        sourceId: primary.sourceId,
        modality: 'VISUAL' as const,
        category: 'PRODUCT_IDENTITY' as const,
        region: { x: 0, y: 0, width: 1, height: 1 },
        rawContent: productName,
        normalizedContent: productName,
        confidence: 0.9,
        publicUse: 'ALLOW' as const,
      }],
      productGroup: {
        groupId: 'group-primary',
        sourceIds: sortedSourceIds,
        evidenceBlockIds: [blockId],
        confidence: 0.9,
      },
      warnings: [],
    },
    productProfile: {
      schemaVersion: 'content-asset-product-profile/1' as const,
      productName: observed(productName),
      category: observed(category),
      visibleFeatures: featureValues.map((value) => observed(value)),
      sensitiveFindings: [],
    },
    readiness: {
      schemaVersion: 'content-asset-readiness/1' as const,
      level: 'LIGHT' as const,
      status: 'REVIEW_REQUIRED' as const,
      missingEvidence: ['SPECIFICATION_SHEET' as const],
      supplementSuggestions: ['SPECIFICATION_SHEET' as const],
    },
  }
  return contentAssetStageOneReviewSchema.parse(review)
}

// ---------------------------------------------------------------------------
// Image generation provider (aivo-internal / gpt-image-2 in live mode; an honest local placeholder
// port — never routed through the aivo-internal identity contract — when no key is configured)
// ---------------------------------------------------------------------------

export function createContentAssetImageGenerationPort(
  options?: ContentAssetProviderPortOptions,
): ContentAssetImageGenerationPort {
  const configuredImageModel = process.env.OPENAI_IMAGE_MODEL
  if (configuredImageModel && configuredImageModel !== PRODUCT_MANUAL_IMAGE_MODEL) {
    throw new Error('OPENAI_IMAGE_MODEL_UNSUPPORTED')
  }
  const imageConfig = resolveOpenAiImageConfig()
  if (!imageConfig) return createOfflineImageGenerationPort(options?.requireProvider ?? false)

  const client: AivoInternalImageClient = {
    async submit(input) {
      try {
        const bytes = input.inputMode === 'TEXT_GROUNDED'
          ? await requestOpenAiImageGenerationPng(imageConfig, input.prompt)
          : await requestOpenAiImageEditPng(imageConfig, input.prompt, input.references)
        // Extra viewing angles ride the same paid submission: each is anchored to the same
        // reference images. A failed angle is logged and skipped — the hero image alone still
        // succeeds the stage, so one flaky angle call never kills an otherwise complete run.
        const extra: { angleKey: string; bytes: Uint8Array }[] = []
        for (const angle of input.angles ?? []) {
          try {
            extra.push({ angleKey: angle.key, bytes: await requestOpenAiImageEditPng(imageConfig, angle.prompt, input.references) })
          } catch {
            logContentAssetRuntime('IMAGE_ANGLE', 'UNKNOWN_IMAGE_ANGLE')
          }
        }
        return { status: 'SUCCEEDED', output: { bytes, extra } }
      } catch {
        logContentAssetRuntime('IMAGE_SUBMIT', 'UNKNOWN_IMAGE_SUBMIT')
        // A failed live call must fail the stage, never substitute a reference image or a blank
        // placeholder. AivoInternalTerminalError is rethrown as-is by the adapter (not folded into
        // the ambiguous "submission unknown" recovery path), so the job fails closed with a
        // specific, distinct error code.
        throw new AivoInternalTerminalError('CONTENT_ASSET_IMAGE_GENERATION_CALL_FAILED')
      }
    },
    async recover() { return { status: 'NOT_FOUND_SAFE_TO_SUBMIT' } },
    async poll() { return { status: 'FAILED', errorCode: 'AIVO_POLL_UNSUPPORTED' } },
    async materialize(input) {
      const output = input.output as { bytes?: Uint8Array; extra?: { angleKey?: string; bytes?: Uint8Array }[] }
      // No beige-square or reference-image fallback: invalid output fails the stage.
      if (!output.bytes || !isPng(output.bytes)) {
        throw new AivoInternalTerminalError('AIVO_INTERNAL_IMAGE_OUTPUT_INVALID')
      }
      const extraImages = (output.extra ?? []).flatMap((candidate) =>
        candidate.angleKey && candidate.bytes && isPng(candidate.bytes)
          ? [{ angleKey: candidate.angleKey, bytes: candidate.bytes, mimeType: 'image/png' as const }]
          : [])
      return {
        bytes: output.bytes,
        mimeType: 'image/png',
        ...(extraImages.length ? { extraImages } : {}),
      }
    },
  }
  return createAivoInternalImageGenerationPort({
    client,
    identity: {
      providerId: 'aivo-internal',
      modelId: imageConfig.model,
      modelVersion: MODEL_VERSION,
      // r9/1 -> r10/1: the live request shape changed from a text-only /v1/images/generations call
      // to a /v1/images/edits call that actually attaches the caller's reference images. Output
      // under r10/1 is not comparable to anything checkpointed under r9/1 (that output was never
      // conditioned on the references its own stageInputFingerprint claimed it depended on), so the
      // profile version must change: it is both this port's own identity and the value pipeline.ts's
      // runImageStage checks input.imageGeneration.providerProfileVersion against, and it feeds
      // providerRequestKeyHash (via imageIdentity in runImageStage), which is what a later job's
      // findReusableProviderRequest lookup keys on. Bumping it means a pre-fix checkpoint can never
      // be matched as "reusable" by a post-fix request for the same references+prompt — every run
      // must go through this fixed code path at least once, never silently reuse the old broken
      // output. See runtime/input-source.ts's IMAGE_PROMPT_PROFILE/IMAGE_PROVIDER_PROFILE, which
      // must carry the same bump so the pipeline's mismatch check does not fail every job outright.
      profileVersion: 'r11/1',
      templateVersion: null,
      promptFingerprint: sha256hex(IMAGE_PROMPT),
    },
  })
}

/**
 * Offline (no key) image-generation port. Bypasses createAivoInternalImageGenerationPort entirely,
 * because that helper hard-validates providerId === 'aivo-internal' && modelId === 'gpt-image-2' —
 * an offline placeholder must never carry that identity. Mirrors the same request-shape validation
 * the live adapter performs, so behaviour is otherwise identical between modes.
 */
function createOfflineImageGenerationPort(requireProvider = false): ContentAssetImageGenerationPort {
  const identity: ContentAssetProviderIdentity = {
    providerId: 'local-placeholder-image',
    modelId: OFFLINE_MODEL_ID,
    modelVersion: OFFLINE_MODEL_VERSION,
    // Must track the live port's profileVersion bump (see the comment on the live identity above):
    // pipeline.ts's runImageStage compares input.imageGeneration.providerProfileVersion against
    // whichever port (live or offline) is actually wired up, so both must agree on the same value.
    profileVersion: 'r11/1',
    templateVersion: null,
    promptFingerprint: sha256hex(`${IMAGE_PROMPT}::offline`),
  }
  return {
    identity,
    async submit(input) {
      // Refuse rather than silently substitute placeholder output: enforced here (at the point
      // output would actually be produced), not at construction, so worker startup — which builds
      // this port unconditionally regardless of whether a key is configured — never crashes.
      if (requireProvider) throw new Error(PROVIDER_REQUIRED_ERROR_CODE.image)
      if ((input.request.inputMode === 'VISUAL_REFERENCE' && input.request.references.length < 1)
        || (input.request.inputMode === 'TEXT_GROUNDED' && input.request.references.length !== 0)
        || !input.request.promptProfileVersion.trim()) {
        throw new Error('CONTENT_ASSET_IMAGE_OFFLINE_REQUEST_INVALID')
      }
      // Deterministic solid-colour placeholder — never the caller's own uploaded reference image.
      return { status: 'SUCCEEDED', output: { bytes: solidPng(1024, 1024, PLACEHOLDER_IMAGE_RGB) } }
    },
    async recover() { return { status: 'NOT_FOUND_SAFE_TO_SUBMIT' } },
    async poll() { return { status: 'FAILED', errorCode: 'CONTENT_ASSET_IMAGE_OFFLINE_POLL_UNSUPPORTED' } },
    async persist(input) {
      const output = input.output as { bytes?: Uint8Array }
      if (!output.bytes || !isPng(output.bytes)) {
        throw new Error('CONTENT_ASSET_IMAGE_OFFLINE_OUTPUT_INVALID')
      }
      return { bytes: output.bytes, mimeType: 'image/png' }
    },
  }
}

// ---------------------------------------------------------------------------
// Regional copy provider (per-locale localized copy)
// ---------------------------------------------------------------------------

export function createContentAssetRegionalCopyPort(
  tenantId: string,
  options?: ContentAssetProviderPortOptions,
): ContentAssetRegionalCopyPort {
  const requireProvider = options?.requireProvider ?? false
  const textConfig = resolveOpenAiTextConfig()
  const factory: RegionalCopyModelPortFactory = textConfig
    ? {
        identity: {
          providerId: 'openai-copy',
          modelId: textConfig.model,
          modelVersion: MODEL_VERSION,
          profileVersion: 'copy/1',
          templateVersion: null,
          promptFingerprint: sha256hex('content-asset-regional-copy/1'),
        },
        create: () => createLiveRegionalCopyModelPort(textConfig),
      }
    : {
        identity: {
          providerId: 'local-placeholder-copy',
          modelId: OFFLINE_MODEL_ID,
          modelVersion: OFFLINE_MODEL_VERSION,
          profileVersion: 'copy/1',
          templateVersion: null,
          promptFingerprint: sha256hex('content-asset-regional-copy-offline/1'),
        },
        create: () => createOfflineRegionalCopyModelPort(requireProvider),
      }
  const base = createRegionalCopyPaidProviderPort(factory, tenantId)
  return {
    identity: base.identity,
    submit: async (input) => {
      try { return await base.submit(input) }
      catch (error) {
        logContentAssetRuntime('COPY_SUBMIT', 'UNKNOWN_COPY_SUBMIT')
        throw error
      }
    },
    recover: (input) => base.recover(input),
    poll: (input) => base.poll(input),
    persist: async (input) => {
      try { return await base.persist(input) }
      catch (error) {
        logContentAssetRuntime('COPY_PERSIST', 'UNKNOWN_COPY_PERSIST')
        throw error
      }
    },
  }
}

/**
 * Every item in productProfile.visibleFeatures already carries a non-empty evidenceBlockIds array —
 * observedFieldSchema enforces `.min(1)` (packages/contracts/src/content-asset-evidence.ts) — and
 * contentAssetRegionalCopyInputSchema's own superRefine has already required every OBSERVED fact,
 * including each visible feature, to reference only public, non-sensitive evidence (packages/
 * contracts/src/content-asset-regional-copy.ts). So by the time a feature reaches this port, it
 * already has closed, public evidence behind it.
 *
 * The copy schema only accepts HARD claims for visibleFeatures at all — SOFT is not a legal shape
 * for this field (contentAssetRegionalCopyHardClaimSchema requires `claimStrength: 'HARD'` and
 * `evidenceBlockIds.min(1)`) — and validateEvidenceClosure (packages/buyer-qualification/src/
 * content-asset-regional-copy.ts) requires a HARD claim's evidenceBlockIds to be a subset of the
 * OBSERVED facts' own evidenceBlockIds. Citing the feature's own evidenceBlockIds back at itself
 * satisfies that trivially and honestly: the claim asserts nothing beyond what the vision stage
 * already asserted when it produced this feature — it does not invent a feature, and it does not
 * attach evidence to a claim that evidence does not support.
 *
 * Shared by both the live and offline copy ports below so an offline run exercises the exact same
 * mapping shape production does, not a hand-waved substitute.
 */
function profileFactClaims(
  productProfile: ContentAssetProductProfile | ContentAssetTextProductProfile,
): { claimStrength: 'HARD'; text: string; evidenceBlockIds: string[] }[] {
  const facts = productProfile.schemaVersion === 'content-asset-text-product-profile/1'
    ? productProfile.groundedFacts
    : productProfile.visibleFeatures
  return facts.map((feature) => ({
    claimStrength: 'HARD' as const,
    text: feature.value,
    evidenceBlockIds: [...feature.evidenceBlockIds],
  }))
}

function profileFactValues(productProfile: ContentAssetProductProfile | ContentAssetTextProductProfile): string[] {
  return (productProfile.schemaVersion === 'content-asset-text-product-profile/1'
    ? productProfile.groundedFacts
    : productProfile.visibleFeatures).map(({ value }) => value)
}

function createLiveRegionalCopyModelPort(textConfig: OpenAiTextConfig): RegionalCopyModelPort {
  const port: RegionalCopyModelPort = {
    async generate(request) {
      const productName = request.productProfile.productName.state === 'OBSERVED'
        ? request.productProfile.productName.value
        : 'Product'
      const category = request.productProfile.category.state === 'OBSERVED'
        ? request.productProfile.category.value
        : 'product'
      const isZh = request.locale === 'zh-CN'

      // A failed call throws out of requestOpenAiChatJson (CONTENT_ASSET_REGIONAL_COPY_CALL_FAILED)
      // and propagates uncaught, so the paid-provider stage fails the job closed. The '??' fallbacks
      // below only cover a *successful* call whose JSON happens to omit one key.
      const model = await requestOpenAiChatJson(
        textConfig,
        'CONTENT_ASSET_REGIONAL_COPY_CALL_FAILED',
        `You write concise B2B product one-pager copy in ${isZh ? 'Simplified Chinese' : 'English'}. `
        + 'Only state facts visibly supported by the product profile. Reply as strict JSON with keys '
        + 'title, summary, disclaimer, cta (short strings, no numbers or measurements).',
        `Product: ${productName}. Category: ${category}. Features: `
        + `${profileFactValues(request.productProfile).join(', ') || 'n/a'}.`,
      )

      // title/summary/disclaimer/cta are prose the model is free to phrase — the system prompt above
      // never asks it for feature text at all, only these four keys — so SOFT with no evidence
      // references is what keeps an unquantified summary sentence honest: it is not a claim that
      // needs a citation. visibleFeatures is different in kind and never comes from the model's own
      // words: it is the vision stage's own observed features, carried through as HARD claims citing
      // their own evidence (see visibleFeatureClaims above).
      const soft = (text: string) => ({ claimStrength: 'SOFT' as const, text, evidenceBlockIds: [] as string[] })
      const title = pickString(model.title) ?? productName
      const summary = pickString(model.summary)
        ?? (isZh ? '基于可见证据整理的产品概览。' : 'Product overview compiled from visible evidence.')
      const disclaimer = pickString(model.disclaimer)
        ?? (isZh ? '内容仅基于图片证据，规格以正式资料为准。' : 'Based on image evidence only; refer to official specs.')
      const cta = pickString(model.cta) ?? (isZh ? '联系我们了解更多。' : 'Contact us to learn more.')

      return {
        title: soft(title),
        summary: soft(summary),
        visibleFeatures: request.inputMode === 'VISUAL_REFERENCE' ? profileFactClaims(request.productProfile) : [],
        ...(request.inputMode === 'TEXT_GROUNDED'
          ? { groundedFacts: profileFactClaims(request.productProfile) }
          : {}),
        disclaimer: soft(disclaimer),
        cta: soft(cta),
      }
    },
  }
  return {
    async generate(request) {
      try {
        // No success-path log here: the generated copy is model output, and nothing in this
        // codebase should be writing model output to logs by default. Failures emit only a fixed
        // stage code; provider/adapter messages and stacks can contain payload or transport detail.
        return await port.generate(request)
      } catch (error) {
        logContentAssetRuntime('COPY_GENERATE', 'UNKNOWN_COPY_GENERATE')
        throw error
      }
    },
  }
}

type ContentAssetRuntimeTelemetryMetrics = Readonly<{
  status?: number
  byteLength?: number
}>

type ContentAssetRuntimeTelemetryStage =
  | 'CHAT_TRANSPORT'
  | 'CHAT_HTTP'
  | 'CHAT_RESPONSE_PARSE'
  | 'CHAT_CONTENT'
  | 'CHAT_JSON_PARSE'
  | 'IMAGE_INPUT'
  | 'IMAGE_TRANSPORT'
  | 'IMAGE_HTTP'
  | 'IMAGE_RESPONSE_PARSE'
  | 'IMAGE_PAYLOAD'
  | 'IMAGE_URL_TRANSPORT'
  | 'IMAGE_URL_HTTP'
  | 'IMAGE_ANGLE'
  | 'IMAGE_SUBMIT'
  | 'COPY_SUBMIT'
  | 'COPY_PERSIST'
  | 'COPY_GENERATE'

type ContentAssetRuntimeTelemetryReason =
  | 'UNKNOWN_CHAT_TRANSPORT'
  | 'CHAT_HTTP_ERROR'
  | 'INVALID_CHAT_RESPONSE'
  | 'EMPTY_CHAT_CONTENT'
  | 'INVALID_CHAT_CONTENT'
  | 'MISSING_IMAGE_REFERENCES'
  | 'UNSUPPORTED_IMAGE_REFERENCE_TYPE'
  | 'IMAGE_COLORSPACE_NORMALIZE_FAILED'
  | 'UNKNOWN_IMAGE_TRANSPORT'
  | 'IMAGE_HTTP_ERROR'
  | 'INVALID_IMAGE_RESPONSE'
  | 'INVALID_IMAGE_BYTES'
  | 'IMAGE_GENERATED'
  | 'UNKNOWN_IMAGE_URL_TRANSPORT'
  | 'IMAGE_URL_HTTP_ERROR'
  | 'EMPTY_IMAGE_RESPONSE'
  | 'UNKNOWN_IMAGE_ANGLE'
  | 'UNKNOWN_IMAGE_SUBMIT'
  | 'UNKNOWN_COPY_SUBMIT'
  | 'UNKNOWN_COPY_PERSIST'
  | 'UNKNOWN_COPY_GENERATE'

function logContentAssetRuntime(
  stage: ContentAssetRuntimeTelemetryStage,
  reason: ContentAssetRuntimeTelemetryReason,
  metrics: ContentAssetRuntimeTelemetryMetrics = {},
): void {
  console.error(JSON.stringify({ event: 'content_asset_runtime', stage, reason, ...metrics }))
}

/**
 * Offline (no key) regional-copy port: deterministic, no network call, obviously placeholder text.
 * visibleFeatures is built the same way the live port builds it (visibleFeatureClaims, above) so
 * this path exercises the real mapping shape rather than a hollow stand-in — the vision provider's
 * own offline branch already labels its placeholder feature text unmistakably (see
 * OFFLINE_PLACEHOLDER_FEATURE), so nothing here needs to re-flag it as a placeholder a second time.
 */
function createOfflineRegionalCopyModelPort(requireProvider = false): RegionalCopyModelPort {
  return {
    async generate(request) {
      // Refuse rather than silently substitute placeholder output: enforced here (at the point
      // output would actually be produced), not at construction, so worker startup — which builds
      // this port unconditionally regardless of whether a key is configured — never crashes.
      if (requireProvider) throw new Error(PROVIDER_REQUIRED_ERROR_CODE.regionalCopy)
      const productName = request.productProfile.productName.state === 'OBSERVED'
        ? request.productProfile.productName.value
        : 'Product'
      const isZh = request.locale === 'zh-CN'
      const soft = (text: string) => ({ claimStrength: 'SOFT' as const, text, evidenceBlockIds: [] as string[] })
      return {
        title: soft(productName),
        summary: soft(isZh
          ? '本内容为本地离线占位文本，未调用真实模型生成。'
          : 'Offline placeholder text — no live model call was made.'),
        visibleFeatures: request.inputMode === 'VISUAL_REFERENCE' ? profileFactClaims(request.productProfile) : [],
        ...(request.inputMode === 'TEXT_GROUNDED'
          ? { groundedFacts: profileFactClaims(request.productProfile) }
          : {}),
        disclaimer: soft(isZh
          ? '本内容为本地测试占位符，不代表真实生成结果。'
          : 'Local offline placeholder content; not a real generation result.'),
        cta: soft(isZh
          ? '占位内容，正式材料请使用已配置的真实模型生成。'
          : 'Placeholder content; configure a live model for production output.'),
      }
    },
  }
}

function pickString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function pickStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0).map((entry) => entry.trim())
}
