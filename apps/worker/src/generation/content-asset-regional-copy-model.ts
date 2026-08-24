import type {
  RegionalCopyModelPort,
  RegionalCopyModelRequest,
} from '@aivoya/buyer-qualification'
import { LlmProviderError } from '@aivoya/provider-sdk'

export type RegionalCopyProviderConfig =
  | RegionalCopyOpenAiCompatibleConfig
  | RegionalCopyMiniMaxConfig
  | RegionalCopyDeepSeekConfig

type RegionalCopyProviderConfigBase = Readonly<{
  baseUrl: string
  apiKey: string
  model: string
  modelProfileVersion: string
  timeoutMs: number
  maxOutputTokens: number
}>

export type RegionalCopyOpenAiCompatibleConfig = RegionalCopyProviderConfigBase & Readonly<{
  provider: 'openai-compatible'
}>

export type RegionalCopyMiniMaxConfig = RegionalCopyProviderConfigBase & Readonly<{
  provider: 'minimax'
  thinking: 'disabled' | 'adaptive'
}>

export type RegionalCopyDeepSeekConfig = RegionalCopyProviderConfigBase & Readonly<{
  provider: 'deepseek'
  thinking: 'disabled' | 'enabled'
}>

export type RegionalCopyModelProfile = Readonly<{
  provider: RegionalCopyProviderConfig['provider']
  model: string
  modelProfileVersion: string
}>

export type RegionalCopyModelExecutionContext = Readonly<{
  tenantId: string
  requestId: string
  signal: AbortSignal
}>

const REGIONAL_COPY_ENV_KEYS = [
  'REGIONAL_COPY_PROVIDER',
  'REGIONAL_COPY_BASE_URL',
  'REGIONAL_COPY_API_KEY',
  'REGIONAL_COPY_MODEL',
  'REGIONAL_COPY_MODEL_PROFILE_VERSION',
  'REGIONAL_COPY_THINKING',
  'REGIONAL_COPY_TIMEOUT_MS',
  'REGIONAL_COPY_MAX_OUTPUT_TOKENS',
] as const

const REGIONAL_COPY_RESPONSE_JSON_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'summary', 'visibleFeatures', 'disclaimer', 'cta'],
  properties: {
    title: copyBlockSchema(),
    summary: copyBlockSchema(),
    visibleFeatures: {
      type: 'array',
      maxItems: 100,
      items: hardCopyBlockSchema(),
    },
    disclaimer: copyBlockSchema(),
    cta: copyBlockSchema(),
  },
})

/**
 * Creates one execution-scoped domain port. The API key, prompt and raw response stay inside this
 * adapter and are deliberately absent from both the exposed profile and the domain result.
 */
export class OpenAiCompatibleRegionalCopyModelPortFactory {
  readonly profile: RegionalCopyModelProfile
  private readonly endpoint: string

  constructor(
    private readonly config: RegionalCopyProviderConfig,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    validateConfig(config)
    this.endpoint = completionEndpoint(config.baseUrl)
    this.profile = Object.freeze({
      provider: config.provider,
      model: config.model,
      modelProfileVersion: config.modelProfileVersion,
    })
  }

  create(context: RegionalCopyModelExecutionContext): RegionalCopyModelPort {
    return {
      generate: async (request) => await this.generate(request, context),
    }
  }

  private async generate(
    request: RegionalCopyModelRequest,
    context: RegionalCopyModelExecutionContext,
  ): Promise<unknown> {
    if (context.signal.aborted) throw new LlmProviderError('LLM_ABORTED', false)
    const controller = new AbortController()
    let abortCause: 'caller' | 'timeout' | undefined
    const abortWith = (cause: 'caller' | 'timeout') => {
      abortCause ??= cause
      controller.abort()
    }
    const abort = () => abortWith('caller')
    context.signal.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(() => abortWith('timeout'), this.config.timeoutMs)

    try {
      const response = await this.fetcher(this.endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(requestBody(this.config, request)),
        signal: controller.signal,
      })
      if (response.status === 401 || response.status === 403) {
        throw new LlmProviderError('LLM_AUTHENTICATION_FAILED', false)
      }
      if (response.status === 408) throw new LlmProviderError('LLM_TIMEOUT', true)
      if (response.status === 429) throw new LlmProviderError('LLM_THROTTLED', true)
      if (response.status >= 500) throw new LlmProviderError('LLM_UNAVAILABLE', true)
      if (!response.ok) throw new LlmProviderError('LLM_INVALID_RESPONSE', false)
      return await parseResponse(response)
    } catch (error) {
      if (error instanceof LlmProviderError) throw error
      if (abortCause === 'caller') throw new LlmProviderError('LLM_ABORTED', false)
      if (abortCause === 'timeout') throw new LlmProviderError('LLM_TIMEOUT', true)
      throw new LlmProviderError('LLM_UNAVAILABLE', true)
    } finally {
      clearTimeout(timer)
      context.signal.removeEventListener('abort', abort)
    }
  }
}

/** Returns undefined when the module is intentionally disabled; partial profiles fail closed. */
export function regionalCopyProviderConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): RegionalCopyProviderConfig | undefined {
  if (!REGIONAL_COPY_ENV_KEYS.some((key) => Boolean(env[key]))) return undefined
  const required = [
    'REGIONAL_COPY_PROVIDER',
    'REGIONAL_COPY_BASE_URL',
    'REGIONAL_COPY_API_KEY',
    'REGIONAL_COPY_MODEL',
    'REGIONAL_COPY_MODEL_PROFILE_VERSION',
  ] as const
  const missing = required.filter((key) => !env[key]?.trim())
  if (missing.length > 0) throw new TypeError(`${missing.join(', ')} required for regional copy provider`)

  const provider = env.REGIONAL_COPY_PROVIDER
  if (provider !== 'minimax' && provider !== 'deepseek' && provider !== 'openai-compatible') {
    throw new TypeError('REGIONAL_COPY_PROVIDER must be minimax, deepseek, or openai-compatible')
  }
  const common = {
    baseUrl: env.REGIONAL_COPY_BASE_URL!,
    apiKey: env.REGIONAL_COPY_API_KEY!,
    model: env.REGIONAL_COPY_MODEL!,
    modelProfileVersion: env.REGIONAL_COPY_MODEL_PROFILE_VERSION!,
    timeoutMs: positiveInteger(env.REGIONAL_COPY_TIMEOUT_MS, 60_000, 'REGIONAL_COPY_TIMEOUT_MS'),
    maxOutputTokens: positiveInteger(
      env.REGIONAL_COPY_MAX_OUTPUT_TOKENS,
      2_000,
      'REGIONAL_COPY_MAX_OUTPUT_TOKENS',
    ),
  }
  let config: RegionalCopyProviderConfig
  if (provider === 'minimax') {
    const thinking = env.REGIONAL_COPY_THINKING
    if (thinking !== 'disabled' && thinking !== 'adaptive') {
      throw new TypeError('REGIONAL_COPY_THINKING must be disabled or adaptive for minimax')
    }
    config = { ...common, provider, thinking }
  } else if (provider === 'deepseek') {
    const thinking = env.REGIONAL_COPY_THINKING
    if (thinking !== 'disabled' && thinking !== 'enabled') {
      throw new TypeError('REGIONAL_COPY_THINKING must be disabled or enabled for deepseek')
    }
    config = { ...common, provider, thinking }
  } else {
    if (env.REGIONAL_COPY_THINKING) {
      throw new TypeError('REGIONAL_COPY_THINKING is unsupported for openai-compatible')
    }
    config = { ...common, provider }
  }
  validateConfig(config)
  completionEndpoint(config.baseUrl)
  return config
}

function requestBody(config: RegionalCopyProviderConfig, request: RegionalCopyModelRequest) {
  const common = {
    model: config.model,
    messages: [
      {
        role: 'system',
        content: 'Return one JSON object only. Follow the supplied evidence boundary and output shape.',
      },
      { role: 'user', content: regionalCopyPrompt(request) },
    ],
  }
  if (config.provider === 'deepseek') {
    return {
      ...common,
      thinking: { type: config.thinking },
      max_tokens: config.maxOutputTokens,
      response_format: { type: 'json_object' },
    }
  }
  if (config.provider === 'minimax') {
    return {
      ...common,
      thinking: { type: config.thinking },
      max_completion_tokens: config.maxOutputTokens,
    }
  }
  return {
    ...common,
    max_completion_tokens: config.maxOutputTokens,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'content_asset_regional_copy_v1',
        strict: true,
        schema: REGIONAL_COPY_RESPONSE_JSON_SCHEMA,
      },
    },
  }
}

function regionalCopyPrompt(request: RegionalCopyModelRequest): string {
  const localeGuidance = request.locale === 'zh-CN'
    ? 'Mainland China Chinese: conclusion-first, restrained and trustworthy; avoid empty superlatives.'
    : 'United States English: direct active voice, scannable and evidence-bound; avoid empty superlatives.'
  return [
    `Generate directly for ${request.locale}; do not translate from another locale.`,
    `Locale guidance: ${localeGuidance}`,
    `Semantic precedence: ${request.semanticPrecedence.join(' > ')}.`,
    'Never add capacity, wattage, compatibility, certification, price, performance, or other unsupported facts.',
    'Use HARD only for visible facts and cite their exact allowed evidenceBlockIds.',
    'Use SOFT with no evidence IDs for framing, disclaimer and CTA. Produce no more than four visibleFeatures.',
    `Profile review status: ${request.profileReviewStatus}`,
    `Region profile version: ${request.regionProfileVersion}`,
    `Prompt profile version: ${request.promptProfileVersion}`,
    `Model profile version: ${request.modelProfileVersion}`,
    `Product profile: ${JSON.stringify(request.productProfile)}`,
    `Allowed evidence references: ${JSON.stringify(request.evidenceRefs)}`,
    `Immutable facts: ${JSON.stringify(request.immutableFacts)}`,
    'Output keys: title, summary, visibleFeatures, disclaimer, cta. Each block has claimStrength, text, evidenceBlockIds.',
  ].join('\n')
}

async function parseResponse(response: Response): Promise<unknown> {
  try {
    const payload = await response.json() as {
      choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown; refusal?: unknown } }>
    }
    const choice = payload.choices?.[0]
    const content = choice?.message?.content
    if (choice?.finish_reason !== 'stop' || choice.message?.refusal != null || typeof content !== 'string') {
      throw new Error('invalid provider response')
    }
    return JSON.parse(stripFence(content)) as unknown
  } catch {
    throw new LlmProviderError('LLM_INVALID_RESPONSE', false)
  }
}

function validateConfig(config: RegionalCopyProviderConfig): void {
  if (!config.apiKey.trim() || !config.model.trim() || !config.modelProfileVersion.trim()) {
    throw new TypeError('Regional copy provider key, model and model profile version are required')
  }
  if (!Number.isSafeInteger(config.timeoutMs) || config.timeoutMs <= 0
    || !Number.isSafeInteger(config.maxOutputTokens) || config.maxOutputTokens <= 0) {
    throw new TypeError('Regional copy provider limits must be positive integers')
  }
}

function positiveInteger(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new TypeError(`${name} must be a positive integer`)
  return parsed
}

function completionEndpoint(baseUrl: string): string {
  const url = new URL(baseUrl)
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError('Regional copy provider URL must not contain credentials, query, or fragment')
  }
  url.pathname = `${url.pathname.replace(/\/+$/u, '')}/chat/completions`
  return url.toString()
}

function stripFence(value: string): string {
  return value.trim().replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, '')
}

function copyBlockSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['claimStrength', 'text', 'evidenceBlockIds'],
    properties: {
      claimStrength: { type: 'string', enum: ['HARD', 'SOFT'] },
      text: { type: 'string', minLength: 1, maxLength: 4_000 },
      evidenceBlockIds: {
        type: 'array',
        maxItems: 100,
        items: { type: 'string', pattern: '^visual:[a-f0-9]{64}$' },
      },
    },
  }
}

function hardCopyBlockSchema() {
  const schema = copyBlockSchema()
  return {
    ...schema,
    properties: {
      ...schema.properties,
      claimStrength: { type: 'string', enum: ['HARD'] },
      evidenceBlockIds: {
        type: 'array',
        minItems: 1,
        maxItems: 100,
        items: { type: 'string', pattern: '^visual:[a-f0-9]{64}$' },
      },
    },
  }
}
