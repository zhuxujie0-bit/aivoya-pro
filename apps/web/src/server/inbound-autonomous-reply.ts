import { generateConversationDraft } from "./inbound-email-draft"
import type { ParsedInboundEmail } from "./inbound-email-message"
import { developmentActorFromEnv, type DevelopmentActorEnv, type RequestActor } from "./request-actor"

/**
 * Trust-mode ("不审核") autonomous inbound follow-up.
 *
 * When INBOX_AUTONOMOUS_REPLY is enabled, an accepted customer reply is answered automatically by
 * the AI — EXCEPT at "key nodes" (quote/contract/pricing/complaint/legal/payment/…) or when the
 * draft confidence is low, where it holds the AI draft for a human instead of sending. This is the
 * backend for the Settings toggle 「全部外发内容需人工授权 · 关闭后 AI 将在授权模板范围内自动发送」.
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
const CONFIDENCE_FLOOR = 0.55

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
    return { status: "skipped", reason: "not-repliable" }
  }

  // Always produce an AI suggestion so a human has a draft even when we hold.
  const draftResult = await generateConversationDraft({
    actor,
    conversationId: input.conversationId,
    repository: input.inboundRepository as never,
    env: input.env,
    skipExisting: false,
  })
  if (draftResult.status !== "generated") return { status: "skipped", reason: `draft-${draftResult.status}` }
  const draft = draftResult.draft

  // Key-node escalation → hold the draft for a human instead of auto-sending.
  const scanned = `${input.message.subject ?? ""}\n${input.message.text ?? ""}`
  const keyword = detectEscalation(scanned)
  if (keyword) {
    log(`[auto-reply] HELD (key node: ${keyword}) conv=${input.conversationId}`)
    return { status: "held", reason: `key-node:${keyword}` }
  }
  if ((draft.confidence ?? 0) < CONFIDENCE_FLOOR) {
    log(`[auto-reply] HELD (low confidence ${draft.confidence}) conv=${input.conversationId}`)
    return { status: "held", reason: "low-confidence" }
  }

  const body = draft.paragraphs.join("\n\n")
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
  return result.status === "sent" ? { status: "sent", subject, body } : { status: "skipped", reason: `send-${result.status}` }
}
