import { resolveSystemPrompt, type WritePolicy } from "./agent-policy-loader"

/**
 * 执笔 (zhibi) · autonomous inbox writer.
 *
 * Generates a concise, evidence-only sales reply body via the configured OpenAI-compatible
 * model. Persona and guardrails come entirely from the write policy (per-language system prompts
 * in system-prompt[.<lang>].md); this module holds only the transport/plumbing, no baked-in
 * wording. Returns null when generation is unavailable (no key, non-2xx, empty, or timeout).
 */

const REQUEST_TIMEOUT_MS = 30_000

export async function draftInboxReply(input: {
  subject: string
  customerText: string
  customerName?: string
  language?: string | null
  policy: WritePolicy
  env: Record<string, string | undefined>
}): Promise<string | null> {
  const { policy, env } = input
  const apiKey = env.OPENAI_API_KEY
  if (!apiKey) return null
  const baseUrl = (env.OPENAI_BASE_URL || "https://api.openai.com").replace(/\/+$/u, "")
  const model = policy.model || env.OPENAI_MODEL || "gpt-4o"

  const basePrompt = resolveSystemPrompt(policy.systemPrompts, input.language)
  const system = policy.requireSameLanguage
    ? `${basePrompt}\n务必使用与客户来信相同的语言回复。`
    : basePrompt
  const user = `客户姓名：${input.customerName || "客户"}\n邮件主题：${input.subject}\n客户来信：\n${input.customerText.slice(0, policy.maxInputChars)}`

  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  }
  if (policy.temperature !== null) body.temperature = policy.temperature

  try {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const payload = await response.json() as { choices?: { message?: { content?: string } }[] }
    const text = payload.choices?.[0]?.message?.content?.trim()
    if (!text) return null
    return policy.signature ? `${text}\n${policy.signature}` : text
  } catch {
    return null
  }
}
