import type { ProviderExecutionContext } from '../provider-adapter.js'

export type LlmContentPart =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{
      type: 'image_url'
      image_url: Readonly<{ url: string; detail: 'low' }>
    }>

export type LlmMessage = Readonly<{
  role: 'system' | 'user' | 'assistant'
  content: string | readonly LlmContentPart[]
}>

export interface StructuredCompletionInput<T> {
  readonly schemaName: string
  readonly jsonSchema: Readonly<Record<string, unknown>>
  readonly messages: readonly LlmMessage[]
  readonly parse: (value: unknown) => T
}

export type LlmTokenUsage = Readonly<{
  inputTokens: number
  outputTokens: number
}>

export type StructuredCompletionResult<T> = Readonly<{
  value: T
  usage: LlmTokenUsage
}>

export type LlmProviderErrorCode =
  | 'LLM_ABORTED'
  | 'LLM_TIMEOUT'
  | 'LLM_AUTHENTICATION_FAILED'
  | 'LLM_THROTTLED'
  | 'LLM_UNAVAILABLE'
  | 'LLM_INVALID_RESPONSE'
  | 'LLM_INPUT_TOO_LARGE'

export class LlmProviderError extends Error {
  constructor(readonly code: LlmProviderErrorCode, readonly retryable: boolean) {
    super(code)
    this.name = 'LlmProviderError'
  }
}

export interface LlmProvider {
  completeStructured<T>(
    input: StructuredCompletionInput<T>,
    context: ProviderExecutionContext,
  ): Promise<StructuredCompletionResult<T>>
}
