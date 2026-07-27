import type { ProviderExecutionContext } from '../provider-adapter.js'
import {
  LlmProviderError,
  type LlmProvider,
  type StructuredCompletionInput,
  type StructuredCompletionResult,
} from './llm-provider.js'

export interface OpenAiCompatibleLlmProviderOptions {
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly timeoutMs: number
  readonly maxInputCharacters: number
  readonly maxOutputTokens: number
  readonly fetch?: typeof fetch
}

export class OpenAiCompatibleLlmProvider implements LlmProvider {
  private readonly fetcher: typeof fetch
  private readonly endpoint: string

  constructor(private readonly options: OpenAiCompatibleLlmProviderOptions) {
    this.fetcher = options.fetch ?? fetch
    this.endpoint = completionEndpoint(options.baseUrl)
  }

  async completeStructured<T>(
    input: StructuredCompletionInput<T>,
    context: ProviderExecutionContext,
  ): Promise<StructuredCompletionResult<T>> {
    if (context.signal.aborted) throw new LlmProviderError('LLM_ABORTED', false)
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(input.schemaName)) {
      throw new LlmProviderError('LLM_INVALID_RESPONSE', false)
    }
    const inputCharacters = input.messages.reduce((total, message) => total + message.content.length, 0)
    if (inputCharacters > this.options.maxInputCharacters) {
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
          model: this.options.model,
          messages: input.messages,
          max_completion_tokens: this.options.maxOutputTokens,
          response_format: {
            type: 'json_schema',
            json_schema: { name: input.schemaName, strict: true, schema: input.jsonSchema },
          },
        }),
        signal: controller.signal,
      })
      if (response.status === 401 || response.status === 403) {
        throw new LlmProviderError('LLM_AUTHENTICATION_FAILED', false)
      }
      if (response.status === 408) throw new LlmProviderError('LLM_TIMEOUT', true)
      if (response.status === 429) throw new LlmProviderError('LLM_THROTTLED', true)
      if (response.status >= 500) throw new LlmProviderError('LLM_UNAVAILABLE', true)
      if (!response.ok) throw new LlmProviderError('LLM_INVALID_RESPONSE', false)

      let payload: unknown
      try {
        payload = await response.json()
      } catch (error) {
        if (abortCause) throw error
        throw new LlmProviderError('LLM_INVALID_RESPONSE', false)
      }
      return parseResponse(payload, input.parse)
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
