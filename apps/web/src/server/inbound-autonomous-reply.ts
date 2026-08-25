import type { ParsedInboundEmail } from "./inbound-email-message"
import { developmentActorFromEnv, type DevelopmentActorEnv, type RequestActor } from "./request-actor"

/**
 * Trust-mode ("不审核") autonomous inbound follow-up.
 *
 * When INBOX_AUTONOMOUS_REPLY is enabled, an accepted customer reply is answered automatically by
 * the AI — EXCEPT at "key nodes" (quote/contract/pricing/complaint/legal/payment/…), where the AI
 * reply is held for a human. Unlike the lead-gated draft path, this generates its own reply so it
 * also works for ad-hoc conversations without a linked CRM lead. Backend for the Settings toggle
 * 「全部外发内容需人工授权 · 关闭后 AI 将在授权模板范围内自动发送」.
 */

// Key nodes: never auto-send here — escalate to a human.
const ESCALATION_PATTERNS: readonly RegExp[] = [
  /报价|报个价|价格|报盘|quote|pricing|\bprice\b/i,
  /合同|协议|条款|contract|agreement|\bterms\b/i,
  /投诉|不满|差评|complaint|退款|退货|refund|return/i,
  /发票|开票|invoice|税号|\bvat\b/i,
  /律师|法律|诉讼|legal|lawyer|lawsuit/i,
  /付款|汇款|打款|银行|账号|wire\s*transfer|bank\s*account|payment\s*details/i,
  /折扣|优惠|discount|账期|payment\s*terms/i,
]

export function isAutonomousReplyEnabled(env: Record<string, string | undefined>): boolean {
  return String(env.INBOX_AUTONOMOUS_REPLY ?? "").trim().toLowerCase() === "true"
}

export function detectEscalation(text: string): string | null {
  const found = ESCALATION_PATTERNS.find((pattern) => pattern.test(text))
  return found ? found.source.split("|")[0] : null
}

export type AutonomousReplyOutcome =
  | { status: "sent"; subject: string; body: string }
  | { status: "held"; reason: string }
  | { status: "skipped"; reason: string }

interface LiveConversationLike {
  channel?: string
  canReply?: boolean
  subject?: string | null
  customerHandle?: string | null
  customerName?: string | null
  customerCompany?: string | null
}

/** Generate a concise, evidence-only sales reply via the configured OpenAI-compatible model. */
async function generateReplyText(input: {
  subject: string
  customerText: string
  customerName?: string
  env: Record<string, string | undefined>
}): Promise<string | null> {
  const apiKey = input.env.OPENAI_API_KEY
  const baseUrl = (input.env.OPENAI_BASE_URL || "https://api.openai.com").replace(/\/+$/u, "")
  const model = input.env.OPENAI_MODEL || "gpt-4o"
  if (!apiKey) return null
  const system = "你是一名专业的 B2B 外贸销售代表。用与客户相同的语言，写一段简洁、真诚、有帮助的邮件回复正文。"
    + "只依据客户来信内容作答，不虚构价格、规格、库存、交期或任何承诺；若客户询问这些，礼貌说明会尽快跟进。"
    + "不要包含主题行、称呼占位或签名，只输出正文段落。"
  const user = `客户姓名：${input.customerName || "客户"}\n邮件主题：${input.subject}\n客户来信：\n${input.customerText.slice(0, 4000)}`
  try {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) return null
    const payload = await response.json() as { choices?: { message?: { content?: string } }[] }
    const text = payload.choices?.[0]?.message?.content?.trim()
    return text && text.length > 0 ? text : null
  } catch {
    return null
  }
}

export async function maybeAutonomousReply(input: {
  tenantId: string
  conversationId: string
  message: ParsedInboundEmail
  inboundRepository: { findLiveConversation(actor: RequestActor, id: string): Promise<LiveConversationLike | null> }
  conversationService: { reply(actor: RequestActor, id: string, payload: unknown): Promise<{ status: string }> }
  env: DevelopmentActorEnv & Record<string, string | undefined>
  log?: (message: string) => void
}): Promise<AutonomousReplyOutcome> {
  const log = input.log ?? (() => undefined)
  const actor = developmentActorFromEnv({ ...input.env, DEVELOPMENT_TENANT_ID: input.tenantId })
  const conversation = await input.inboundRepository.findLiveConversation(actor, input.conversationId)
  if (!conversation || conversation.channel !== "email" || conversation.canReply === false) {
    log(`[auto-reply] skipped (not-repliable) conv=${input.conversationId}`)
    return { status: "skipped", reason: "not-repliable" }
  }

  // Key-node escalation → hold for a human.
  const customerText = (input.message.text ?? "").trim()
  const keyword = detectEscalation(`${input.message.subject ?? ""}\n${customerText}`)
  if (keyword) {
    log(`[auto-reply] HELD (key node: ${keyword}) conv=${input.conversationId}`)
    return { status: "held", reason: `key-node:${keyword}` }
  }

  const body = await generateReplyText({
    subject: conversation.subject ?? input.message.subject ?? "",
    customerText,
    customerName: conversation.customerName ?? undefined,
    env: input.env,
  })
  if (!body) {
    log(`[auto-reply] skipped (reply-unavailable) conv=${input.conversationId}`)
    return { status: "skipped", reason: "reply-unavailable" }
  }

  const baseSubject = conversation.subject ?? input.message.subject ?? ""
  const subject = /^re:/i.test(baseSubject) ? baseSubject : `Re: ${baseSubject}`
  const to = conversation.customerHandle ?? input.message.fromAddress
  const result = await input.conversationService.reply(actor, input.conversationId, {
    subject,
    body,
    recipients: [{ email: to, fullName: conversation.customerName || to, company: conversation.customerCompany || "" }],
    idempotencyKey: `auto:${input.conversationId}:${input.message.uid ?? "0"}`,
  })
  log(`[auto-reply] ${result.status} conv=${input.conversationId} -> ${to}`)
  return result.status === "sent"
    ? { status: "sent", subject, body }
    : { status: "skipped", reason: `send-${result.status}` }
}
