import type { ProviderExecutionContext } from '../provider-adapter.js'

export type LlmImageDetail = 'low' | 'high' | 'auto'

/**
 * One piece of a multimodal message.
 *
 * `imageUrl` is camelCase here and `image_url` on the wire — the adapter translates. Keeping the
 * package's own shape in its own casing means a caller never has to know which vendor spelling is
 * in play, and the one place that does know is the one place that builds the request body.
 */
export type LlmContentPart =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'image_url'; imageUrl: Readonly<{ url: string; detail?: LlmImageDetail }> }>

export type LlmMessage = Readonly<{
  role: 'system' | 'user' | 'assistant'
  /**
   * A plain string stays legal and unchanged — every existing caller keeps working. The array form
   * exists for vision requests, which cannot be expressed as a string.
   */
  content: string | readonly LlmContentPart[]
}>

/**
 * Budget units contributed by a message. Text contributes characters; each image contributes a
 * fixed vision allowance because base64 length is transport size, not model-token usage. Adapters
 * must enforce a separate transport-size ceiling for image URLs.
 */
export function llmMessageCharacterCount(message: LlmMessage): number {
  if (typeof message.content === 'string') return message.content.length
  return message.content.reduce(
    (total, part) => total + (part.type === 'text' ? part.text.length : 4_096),
    0,
  )
}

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

export interface TextCompletionInput {
  readonly messages: readonly LlmMessage[]
  /** Overrides the provider's configured ceiling for this one call. */
  readonly maxOutputTokens?: number
  readonly temperature?: number
}

export type TextCompletionResult = Readonly<{
  text: string
  usage: LlmTokenUsage
}>

/**
 * Free-text completion, deliberately kept out of `LlmProvider`.
 *
 * Structured output is the house style and every existing caller and test double implements exactly
 * `completeStructured`. Widening `LlmProvider` would break all of them at once to serve the few
 * callers that genuinely cannot use a schema — chain-of-thought prompting and multi-round reasoning,
 * where the intermediate rounds have no fixed shape. Those callers ask for the intersection type
 * (`LlmProvider & TextCompletionCapable`), which also documents at the call site that a plain
 * structured-only provider will not do.
 */
export interface TextCompletionCapable {
  completeText(
    input: TextCompletionInput,
    context: ProviderExecutionContext,
  ): Promise<TextCompletionResult>
}
