import type { ConversationReplyAttachment } from "../conversation-transport"
import type { RequestActor } from "../request-actor"
import type { QuietHours, SendPolicy } from "./agent-policy-loader"

/**
 * 拾节 (feishu) · authorized autonomous send.
 *
 * The dispatch gate. It never regenerates content — it only decides whether an already-drafted,
 * already-reviewed reply may go out now, then hands it to the existing conversation transport
 * (real SMTP). Guardrails (on/off, allowed channels, quiet hours, daily caps, min delay,
 * idempotency key shape) all come from the send policy (send.policy.json).
 */

export type SendPreflight = { ok: true } | { ok: false; reason: string }

function hourInTz(now: Date, tz: string): number {
  try {
    const formatted = new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: tz }).format(now)
    return Number.parseInt(formatted, 10) % 24
  } catch {
    // Unknown timezone → fall back to the host local hour rather than blocking sends.
    return now.getHours()
  }
}

function inQuietHours(hour: number, quiet: QuietHours): boolean {
  if (quiet.start === quiet.end) return false
  return quiet.start < quiet.end
    ? hour >= quiet.start && hour < quiet.end
    : hour >= quiet.start || hour < quiet.end
}

/** Checks that do NOT require a generated draft — run these before calling 执笔 to save an LLM call. */
export function preflightSend(input: {
  channel: string
  policy: SendPolicy
  now: Date
  counts: { conversation: number; tenant: number }
}): SendPreflight {
  const { policy } = input
  if (!policy.enabled) return { ok: false, reason: "send-disabled" }
  if (!policy.allowedChannels.includes(input.channel)) return { ok: false, reason: `channel-not-allowed:${input.channel}` }
  if (policy.quietHours && inQuietHours(hourInTz(input.now, policy.quietHours.tz), policy.quietHours)) {
    return { ok: false, reason: "quiet-hours" }
  }
  if (input.counts.conversation >= policy.dailyCapPerConversation) {
    return { ok: false, reason: `cap-conversation:${input.counts.conversation}>=${policy.dailyCapPerConversation}` }
  }
  if (input.counts.tenant >= policy.dailyCapPerTenant) {
    return { ok: false, reason: `cap-tenant:${input.counts.tenant}>=${policy.dailyCapPerTenant}` }
  }
  return { ok: true }
}

function renderIdempotencyKey(template: string, conversationId: string, uid: string): string {
  return template.replaceAll("{conversationId}", conversationId).replaceAll("{uid}", uid)
}

export async function sendReply(input: {
  actor: RequestActor
  conversationId: string
  subject: string
  body: string
  recipient: string
  customerName?: string | null
  customerCompany?: string | null
  uid: string
  policy: SendPolicy
  attachments?: ConversationReplyAttachment[]
  conversationService: { reply(actor: RequestActor, id: string, payload: unknown): Promise<{ status: string }> }
}): Promise<{ status: string }> {
  if (input.policy.minDelaySeconds > 0) {
    await new Promise((resolve) => setTimeout(resolve, input.policy.minDelaySeconds * 1000))
  }
  return input.conversationService.reply(input.actor, input.conversationId, {
    subject: input.subject,
    body: input.body,
    recipients: [{
      email: input.recipient,
      fullName: input.customerName || input.recipient,
      company: input.customerCompany || "",
    }],
    attachments: input.attachments ?? [],
    idempotencyKey: renderIdempotencyKey(input.policy.idempotencyKeyTemplate, input.conversationId, input.uid),
  })
}
