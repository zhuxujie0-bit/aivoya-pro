import type { ProviderExecutionContext } from '../provider-adapter.js'
import {
  LlmProviderError,
  llmMessageCharacterCount,
  type LlmMessage,
  type LlmProvider,
  type LlmTokenUsage,
  type StructuredCompletionInput,
  type StructuredCompletionResult,
  type TextCompletionCapable,
  type TextCompletionInput,
  type TextCompletionResult,
} from './llm-provider.js'

const IMAGE_TRANSPORT_TO_TEXT_BUDGET_RATIO = 32

export const OPENAI_COMPATIBLE_ADAPTER_VERSION = 'openai-compatible/chat-completions-v1'

/** A field this adapter owns, which a caller may not set. See `vendorRequestFields`. */
const RESERVED_REQUEST_FIELDS = new Set([
  'model',
  'messages',
  'max_completion_tokens',
  'response_format',
  // Owned for the same reason as the four above: a vendor field that set it would silently change
  // how deterministic the answer is, in a request every type here still described as unchanged.
  'temperature',
])

export interface OpenAiCompatibleLlmProviderOptions {
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly timeoutMs: number
  readonly maxInputCharacters: number
  readonly maxOutputTokens: number
  /**
   * Fields this vendor understands and the OpenAI wire format does not.
   *
   * "OpenAI-compatible" is a family, not a specification: reasoning models differ in whether
   * thinking is on when nothing is said, and the switch has a different name at each vendor. Without
   * somewhere to put those, every such model needs its own adapter, or the caller reaches around
   * this one and the request stops being anything this class can reason about.
   *
   * What may not be set here are the four fields that decide what is being asked and in what shape.
   * A caller who could overwrite the schema could turn a structured request into a free-text one
   * while every type in this package still said it was structured, and the failure would surface
   * far from here.
   */
  readonly vendorRequestFields?: Readonly<Record<string, unknown>>
  readonly fetch?: typeof fetch
}

export class OpenAiCompatibleLlmProvider implements LlmProvider, TextCompletionCapable {
  private readonly fetcher: typeof fetch
  private readonly endpoint: string

  constructor(private readonly options: OpenAiCompatibleLlmProviderOptions) {
    this.fetcher = options.fetch ?? fetch
    this.endpoint = completionEndpoint(options.baseUrl)
    for (const field of Object.keys(options.vendorRequestFields ?? {})) {
      // Refused when the provider is built rather than when a request is sent, so a configuration
      // that would quietly disarm the schema never reaches a running system.
      if (RESERVED_REQUEST_FIELDS.has(field)) {
        throw new TypeError(`vendorRequestFields may not set ${field}: this adapter owns it`)
      }
    }
  }

  async completeStructured<T>(
    input: StructuredCompletionInput<T>,
    context: ProviderExecutionContext,
  ): Promise<StructuredCompletionResult<T>> {
    if (context.signal.aborted) throw new LlmProviderError('LLM_ABORTED', false)
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(input.schemaName)) {
      throw new LlmProviderError('LLM_INVALID_RESPONSE', false)
    }
    const payload = await this.send(
      input.messages,
      {
        max_completion_tokens: this.options.maxOutputTokens,
        response_format: {
          type: 'json_schema',
          json_schema: { name: input.schemaName, strict: true, schema: input.jsonSchema },
        },
      },
      context,
    )
    return parseResponse(payload, input.parse)
  }

  async completeText(
    input: TextCompletionInput,
    context: ProviderExecutionContext,
  ): Promise<TextCompletionResult> {
    if (context.signal.aborted) throw new LlmProviderError('LLM_ABORTED', false)
    const payload = await this.send(
      input.messages,
      {
        max_completion_tokens: input.maxOutputTokens ?? this.options.maxOutputTokens,
        // Omitted rather than defaulted: several OpenAI-compatible reasoning models reject an
        // explicit temperature outright, so sending one unasked would break them for no gain.
        ...(input.temperature === undefined ? {} : { temperature: input.temperature }),
      },
      context,
    )
    return parseTextResponse(payload)
  }

  /**
   * The one place that talks to the vendor. Both entry points share it so that timeout handling,
   * abort attribution and status-to-error mapping cannot drift apart between structured and
   * free-text calls — a drift that would only ever show up as one of the two mis-reporting why it
   * failed.
   */
  private async send(
    messages: readonly LlmMessage[],
    requestFields: Readonly<Record<string, unknown>>,
    context: ProviderExecutionContext,
  ): Promise<unknown> {
    const inputCharacters = messages.reduce(
      (total, message) => total + llmMessageCharacterCount(message),
      0,
    )
    const imageTransportCharacters = messages.reduce((total, message) => {
      if (typeof message.content === 'string') return total
      return total + message.content.reduce(
        (messageTotal, part) => messageTotal + (part.type === 'image_url' ? part.imageUrl.url.length : 0),
        0,
      )
    }, 0)
    if (inputCharacters > this.options.maxInputCharacters
      || imageTransportCharacters > this.options.maxInputCharacters * IMAGE_TRANSPORT_TO_TEXT_BUDGET_RATIO) {
      throw new LlmProviderError('LLM_INPUT_TOO_LARGE', false)
    }

    const controller = new AbortController()
    let abortCause: 'caller' | 'timeout' | undefined
    const abortWith = (cause: 'caller' | 'timeout') => {
      abortCause ??= cause
      controller.abort()
    }
    const abort = () => abortWith('caller')
    context.signal.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(() => abortWith('timeout'), this.options.timeoutMs)
    try {
      const response = await this.fetcher(this.endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          ...this.options.vendorRequestFields,
          model: this.options.model,
          messages: messages.map(toWireMessage),
          ...requestFields,
        }),
        signal: controller.signal,
      })
      if (response.status === 401 || response.status === 403) {
        // A 403 is not always an identity verdict. Kimi answers 403 with an explicit
        // monthly-usage-limit message when the subscription pool is exhausted; classifying that as
        // authentication sends the operator off to re-login when the actual remedy is waiting for
        // the cycle or buying capacity. Read the body's own words before deciding which it is.
        const body = await response.text().catch(() => '')
        if (/usage limit|quota|billing cycle|insufficient.*balance/iu.test(body)) {
          throw new LlmProviderError('LLM_THROTTLED', true)
        }
        throw new LlmProviderError('LLM_AUTHENTICATION_FAILED', false)
      }
      if (response.status === 408) throw new LlmProviderError('LLM_TIMEOUT', true)
      if (response.status === 429) throw new LlmProviderError('LLM_THROTTLED', true)
      if (response.status >= 500) throw new LlmProviderError('LLM_UNAVAILABLE', true)
      if (!response.ok) {
        // The stored error code carries no context; without the provider's own message an
        // INVALID_RESPONSE is undiagnosable, so surface a bounded excerpt to stdout telemetry.
        const excerpt = (await response.text().catch(() => '')).slice(0, 400)
        process.stdout.write(`${JSON.stringify({ event: 'llm_http_error', status: response.status, model: this.options.model, excerpt })}\n`)
        throw new LlmProviderError('LLM_INVALID_RESPONSE', false)
      }

      try {
        return await response.json()
      } catch (error) {
        if (abortCause) throw error
        throw new LlmProviderError('LLM_INVALID_RESPONSE', false)
      }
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

/** Package shape → OpenAI wire shape. A plain string is already the wire shape and passes through. */
function toWireMessage(message: LlmMessage): Readonly<Record<string, unknown>> {
  if (typeof message.content === 'string') return message
  return {
    role: message.role,
    content: message.content.map((part) => part.type === 'text'
      ? part
      : {
          type: 'image_url',
          image_url: {
            url: part.imageUrl.url,
            ...(part.imageUrl.detail === undefined ? {} : { detail: part.imageUrl.detail }),
          },
        }),
  }
}

function parseResponse<T>(payload: unknown, parse: (value: unknown) => T): StructuredCompletionResult<T> {
  try {
    const root = payload as {
      choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown; refusal?: unknown } }>
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown }
    }
    const choice = root.choices?.[0]
    const content = choice?.message?.content
    const inputTokens = root.usage?.prompt_tokens
    const outputTokens = root.usage?.completion_tokens
    if (choice?.finish_reason !== 'stop' || choice.message?.refusal != null
      || typeof content !== 'string' || !isTokenCount(inputTokens) || !isTokenCount(outputTokens)) {
      throw new Error('invalid response shape')
    }
    return {
      value: parse(JSON.parse(content) as unknown),
      usage: { inputTokens, outputTokens },
    }
  } catch {
    throw new LlmProviderError('LLM_INVALID_RESPONSE', false)
  }
}

function parseTextResponse(payload: unknown): TextCompletionResult {
  const root = payload as {
    choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown; refusal?: unknown } }>
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown }
  }
  const choice = root.choices?.[0]
  const content = choice?.message?.content
  const inputTokens = root.usage?.prompt_tokens
  const outputTokens = root.usage?.completion_tokens
  // `length` means the answer was cut off mid-sentence. Returning it would hand the caller a
  // truncated string that looks complete, and the caller's own parse would fail somewhere else with
  // a reason that points at the wrong thing. Refusing here names the real cause.
  if (choice?.finish_reason !== 'stop' || choice.message?.refusal != null
    || typeof content !== 'string' || !isTokenCount(inputTokens) || !isTokenCount(outputTokens)) {
    throw new LlmProviderError('LLM_INVALID_RESPONSE', false)
  }
  const usage: LlmTokenUsage = { inputTokens, outputTokens }
  return { text: content, usage }
}

function isTokenCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

function completionEndpoint(baseUrl: string): string {
  const url = new URL(baseUrl)
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError('LLM base URL must not contain credentials, query, or fragment')
  }
  url.pathname = `${url.pathname.replace(/\/+$/u, '')}/chat/completions`
  return url.toString()
}
