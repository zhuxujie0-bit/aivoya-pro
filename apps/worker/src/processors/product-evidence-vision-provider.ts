import type { SourceLocator } from '../extractors/extractor.types.js'

export const PRODUCT_EVIDENCE_VISION_PROVIDER_FAILED = 'PRODUCT_EVIDENCE_VISION_PROVIDER_FAILED' as const
export const PRODUCT_EVIDENCE_VISION_PROVIDER_KEY_MISSING = 'PRODUCT_EVIDENCE_VISION_PROVIDER_KEY_MISSING' as const

const DASHSCOPE_ENDPOINT = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'
const QWEN_MODEL = 'qwen3.7-flash' as const
const LUNA_MODEL = 'gpt-5.6-luna' as const
const DEFAULT_TIMEOUT_MS = 30_000

const VISION_SYSTEM_PROMPT = [
  '你是产品图片证据读取器。只描述图片中直接可见、可读或可定位的事实，不要猜测、补全或编造。',
  '必须只返回一个严格 JSON 对象，且只能包含以下五个字段：',
  'ocrText（字符串）、visualObservations（字符串数组）、layoutRelations（字符串数组）、',
  'visualAnchors（字符串数组）、unknowns（字符串数组）。',
  '所有内容使用中文；无法确认的内容放入 unknowns。禁止输出 confidence 或任何其他字段。',
].join(' ')

export type ProductEvidenceVisionImage = Readonly<{
  mimeType: string
  bytes: Uint8Array
}>

export type ProductEvidenceVisionReadInput = Readonly<{
  images: readonly ProductEvidenceVisionImage[]
  sourceLocator: SourceLocator
  signal?: AbortSignal
}>

export type ProductEvidenceVisionAnalysis = Readonly<{
  ocrText: string
  visualObservations: readonly string[]
  layoutRelations: readonly string[]
  visualAnchors: readonly string[]
  unknowns: readonly string[]
}>

export type ProductEvidenceVisionReadResult = ProductEvidenceVisionAnalysis & Readonly<{
  provider: 'dashscope' | 'openai'
  model: typeof QWEN_MODEL | typeof LUNA_MODEL
  durationMs: number
}>

export interface ProductEvidenceVisionReaderPort {
  read(input: ProductEvidenceVisionReadInput): Promise<ProductEvidenceVisionReadResult>
}

export type ProductEvidenceVisionProviderFetch = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>

export type ProductEvidenceVisionProviderOptions = Readonly<{
  /** Transport injection keeps this port deterministic in unit tests. It is never a credential hook. */
  fetch?: ProductEvidenceVisionProviderFetch
  timeoutMs?: number
}>

export class ProductEvidenceVisionProviderError extends Error {
  readonly code: typeof PRODUCT_EVIDENCE_VISION_PROVIDER_FAILED | typeof PRODUCT_EVIDENCE_VISION_PROVIDER_KEY_MISSING

  constructor(code: typeof PRODUCT_EVIDENCE_VISION_PROVIDER_FAILED | typeof PRODUCT_EVIDENCE_VISION_PROVIDER_KEY_MISSING) {
    super(code)
    this.name = 'ProductEvidenceVisionProviderError'
    this.code = code
  }
}

/**
 * Reads product-image evidence through DashScope first and the project's Luna endpoint only when
 * the primary request cannot produce a valid response. Provider credentials are intentionally read
 * only from the process environment and are never included in errors or logs.
 */
export function createProductEvidenceVisionProvider(
  options: ProductEvidenceVisionProviderOptions = {},
): ProductEvidenceVisionReaderPort {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('Product evidence vision timeout must be a positive safe integer')
  }

  const dashscopeApiKey = nonBlank(process.env.DASHSCOPE_API_KEY)
  const openAiApiKey = nonBlank(process.env.OPENAI_API_KEY)

  return {
    async read(input) {
      validateInput(input)
      if (!dashscopeApiKey && !openAiApiKey) {
        throw new ProductEvidenceVisionProviderError(PRODUCT_EVIDENCE_VISION_PROVIDER_KEY_MISSING)
      }

      const startedAt = Date.now()
      if (dashscopeApiKey) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            const analysis = await requestAnalysis({
              fetchImpl,
              endpoint: DASHSCOPE_ENDPOINT,
              apiKey: dashscopeApiKey,
              model: QWEN_MODEL,
              input,
              timeoutMs,
            })
            return result(analysis, 'dashscope', QWEN_MODEL, startedAt)
          } catch {
            // One bounded primary retry absorbs transient transport and schema drift.
          }
        }
      }

      if (openAiApiKey) {
        // The fallback needs the same bounded retry as the primary, and for a sharper
        // reason: when the primary has no key the fallback is the only path, and a
        // single dropped connection there marks the entire evidence snapshot for
        // review. Concurrent real-key probes lose roughly one request in fifty to
        // transport faults (connect timeout, reset) that a second attempt clears.
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            const analysis = await requestAnalysis({
              fetchImpl,
              endpoint: openAiChatCompletionsEndpoint(),
              apiKey: openAiApiKey,
              model: LUNA_MODEL,
              input,
              timeoutMs,
            })
            return result(analysis, 'openai', LUNA_MODEL, startedAt)
          } catch {
            // Bounded: the second failure falls through to the shared error below.
          }
        }
      }
      throw new ProductEvidenceVisionProviderError(PRODUCT_EVIDENCE_VISION_PROVIDER_FAILED)
    },
  }
}

/** Alias kept explicit for callers that name the factory after the port rather than the provider. */
export const createProductEvidenceVisionReader = createProductEvidenceVisionProvider

type RequestAnalysisInput = Readonly<{
  fetchImpl: ProductEvidenceVisionProviderFetch
  endpoint: string
  apiKey: string
  model: typeof QWEN_MODEL | typeof LUNA_MODEL
  input: ProductEvidenceVisionReadInput
  timeoutMs: number
}>

async function requestAnalysis(input: RequestAnalysisInput): Promise<ProductEvidenceVisionAnalysis> {
  const content: unknown[] = [{
    type: 'text',
    text: `sourceLocator=${JSON.stringify(input.input.sourceLocator)}；请读取所附图片中的产品证据。`,
  }]
  for (const image of input.input.images) {
    content.push({
      type: 'image_url',
      image_url: { url: `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString('base64')}` },
    })
  }

  const response = await input.fetchImpl(input.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.apiKey}`,
    },
    body: JSON.stringify({
      model: input.model,
      messages: [
        { role: 'system', content: VISION_SYSTEM_PROMPT },
        { role: 'user', content },
      ],
      response_format: { type: 'json_object' },
    }),
    signal: combinedSignal(input.input.signal, input.timeoutMs),
  })
  if (!response.ok) throw new Error('VISION_PROVIDER_HTTP_FAILURE')

  const payload = await response.json() as unknown
  const contentText = readMessageContent(payload)
  const parsed = JSON.parse(contentText) as unknown
  return parseAnalysis(parsed)
}

function readMessageContent(payload: unknown): string {
  if (!isRecord(payload)) throw new Error('VISION_PROVIDER_RESPONSE_INVALID')
  const choices = payload.choices
  if (!Array.isArray(choices) || choices.length === 0 || !isRecord(choices[0])) {
    throw new Error('VISION_PROVIDER_RESPONSE_INVALID')
  }
  const message = choices[0].message
  if (!isRecord(message) || typeof message.content !== 'string') {
    throw new Error('VISION_PROVIDER_RESPONSE_INVALID')
  }
  return message.content
}

function parseAnalysis(value: unknown): ProductEvidenceVisionAnalysis {
  if (!isRecord(value)) throw new Error('VISION_PROVIDER_RESPONSE_INVALID')
  const keys = Object.keys(value).sort()
  const expected = ['layoutRelations', 'ocrText', 'unknowns', 'visualAnchors', 'visualObservations']
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    throw new Error('VISION_PROVIDER_RESPONSE_INVALID')
  }
  if (typeof value.ocrText !== 'string') throw new Error('VISION_PROVIDER_RESPONSE_INVALID')
  if (!stringArray(value.visualObservations)
    || !stringArray(value.layoutRelations)
    || !stringArray(value.visualAnchors)
    || !stringArray(value.unknowns)) {
    throw new Error('VISION_PROVIDER_RESPONSE_INVALID')
  }
  return Object.freeze({
    ocrText: value.ocrText,
    visualObservations: Object.freeze([...value.visualObservations]),
    layoutRelations: Object.freeze([...value.layoutRelations]),
    visualAnchors: Object.freeze([...value.visualAnchors]),
    unknowns: Object.freeze([...value.unknowns]),
  })
}

function result(
  analysis: ProductEvidenceVisionAnalysis,
  provider: 'dashscope' | 'openai',
  model: typeof QWEN_MODEL | typeof LUNA_MODEL,
  startedAt: number,
): ProductEvidenceVisionReadResult {
  return Object.freeze({ ...analysis, provider, model, durationMs: Math.max(0, Date.now() - startedAt) })
}

function validateInput(input: ProductEvidenceVisionReadInput): void {
  if (!Array.isArray(input.images) || input.images.length < 1) {
    throw new ProductEvidenceVisionProviderError(PRODUCT_EVIDENCE_VISION_PROVIDER_FAILED)
  }
  for (const image of input.images) {
    if (!image || typeof image.mimeType !== 'string' || image.mimeType.trim().length === 0
      || !(image.bytes instanceof Uint8Array) || image.bytes.byteLength === 0) {
      throw new ProductEvidenceVisionProviderError(PRODUCT_EVIDENCE_VISION_PROVIDER_FAILED)
    }
  }
}

function combinedSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function openAiChatCompletionsEndpoint(): string {
  const configured = nonBlank(process.env.OPENAI_BASE_URL) ?? 'https://api.openai.com'
  const base = configured.replace(/\/+$/u, '')
  if (base.endsWith('/chat/completions')) return base
  if (base.endsWith('/v1')) return `${base}/chat/completions`
  return `${base}/v1/chat/completions`
}

function nonBlank(value: string | undefined): string | undefined {
  const normalized = value?.trim()
  return normalized ? normalized : undefined
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
