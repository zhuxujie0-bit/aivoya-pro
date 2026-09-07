/**
 * The seam between the ported Aivo orchestration and Aivoya's own LLM stack.
 *
 * Aivo calls `chatCompletionWithFallback` from `@/lib/llm`, which reaches a provider table, a
 * fallback chain and a retry budget that all live in Aivo's database. None of that comes across.
 * What the orchestration actually needs is far smaller: send some messages, get a string back.
 *
 * So the port is that one method. Aivoya supplies it from `@aivoya/provider-sdk`; a test supplies a
 * canned string. Keeping it this narrow is also what stops the ported code from quietly acquiring a
 * dependency on Aivo's provider-config semantics, which Aivoya has no equivalent of.
 */
import type {
  LlmMessage,
  LlmProvider,
  ProviderExecutionContext,
  TextCompletionCapable,
} from '@aivoya/provider-sdk'

export interface StoryboardLlmRequest {
  readonly messages: readonly LlmMessage[]
  readonly maxOutputTokens: number
}

export interface StoryboardLlm {
  /** Returns the assistant's raw text. Throwing is allowed — callers treat it as a failed candidate. */
  chat(request: StoryboardLlmRequest): Promise<string>
}

/**
 * Adapt a provider-sdk provider into the port.
 *
 * The provider must be text-capable: the screenwriter and the judge both answer in prose that
 * happens to contain JSON, and the engine strips code fences and extracts the object itself
 * (`stripJson`/`parseObj` in storyboard.ts). Forcing a json_schema here would change what the model
 * is asked for, which is exactly the kind of silent divergence from Aivo this port exists to avoid.
 */
export function storyboardLlmFromProvider(
  provider: LlmProvider & TextCompletionCapable,
  context: ProviderExecutionContext,
): StoryboardLlm {
  return {
    async chat(request) {
      const result = await provider.completeText(
        { messages: request.messages, maxOutputTokens: request.maxOutputTokens },
        context,
      )
      return result.text
    },
  }
}
