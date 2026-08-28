import type { PrismaClient } from "@prisma/client"

import type { ParsedInboundEmail } from "./inbound-email-message"
import { type DevelopmentActorEnv, type RequestActor, tenantAutomationActor } from "./request-actor"
import { prisma as defaultPrisma } from "./db"
import { INBOX_AUTONOMOUS_REPLY_FLAG, getFeatureFlag } from "./tenant-feature-flag-repository"
import type { ConversationReplyAttachment } from "./conversation-transport"
import { loadInboxPolicies } from "./agents/agent-policy-loader"
import { draftInboxReply } from "./agents/zhibi-inbox-writer"
import { reviewDraft, reviewInbound } from "./agents/shouheng-inbox-reviewer"
import { preflightSend, sendReply } from "./agents/feishu-inbox-sender"

/**
 * Trust-mode ("不审核") autonomous inbound follow-up — agent-shaped orchestrator.
 *
 * When INBOX_AUTONOMOUS_REPLY is enabled, an accepted customer reply is answered automatically,
 * composed as three stages whose behavior is defined by EDITABLE policy files (no code change
 * needed to tune tone, key-nodes, caps, or the switch):
 *   执笔 (zhibi)   — writes the reply           (agents/zhibi/autonomous-inbox/*)
 *   守衡 (shouheng)— reviews inbound + draft     (agents/shouheng/autonomous-inbox/review.policy.json)
 *   拾节 (feishu)  — sends via real transport    (agents/feishu/autonomous-inbox/send.policy.json)
 *
 * Key nodes (quote/contract/pricing/complaint/legal/payment/…) and claim leaks are held for a
 * human by 守衡; 拾节 additionally enforces on/off, channel, quiet hours, and daily caps.
 */

export function isAutonomousReplyEnabled(env: Record<string, string | undefined>): boolean {
  return String(env.INBOX_AUTONOMOUS_REPLY ?? "").trim().toLowerCase() === "true"
}

/**
 * Resolves the effective autonomous-reply switch for a tenant. The per-tenant
 * `tenant_feature_flags` row (set from 系统设置 → 合规与安全) is authoritative when
 * present; otherwise we fall back to the INBOX_AUTONOMOUS_REPLY env flag (legacy /
 * global default). A DB error never enables auto-send silently — it degrades to
 * the env default.
 */
export async function resolveAutonomousReplyEnabled(
  tenantId: string,
  env: Record<string, string | undefined>,
  prisma: PrismaClient = defaultPrisma,
): Promise<boolean> {
  try {
    const stored = await getFeatureFlag(tenantId, INBOX_AUTONOMOUS_REPLY_FLAG, prisma)
    if (stored !== null) return stored
  } catch (error) {
    console.error("[auto-reply] feature-flag read failed, using env default", (error as Error)?.message)
  }
  return isAutonomousReplyEnabled(env)
}

export type AutonomousReplyOutcome =
  | {
      status: "sent"
      subject: string
      body: string
      attachmentDecision: { decision: string; reasons: string[]; attachmentCount: number }
    }
  | { status: "held"; reason: string }
  | { status: "skipped"; reason: string }

interface LiveConversationLike {
  channel?: string
  canReply?: boolean
  subject?: string | null
  customerHandle?: string | null
  customerName?: string | null
  customerCompany?: string | null
  language?: string | null
}

async function countTodaysAutoSends(tenantId: string, conversationId: string, now: Date, prisma: PrismaClient): Promise<{ conversation: number; tenant: number }> {
  const startOfDay = new Date(now)
  startOfDay.setHours(0, 0, 0, 0)
  try {
    const [conversation, tenant] = await Promise.all([
      prisma.message.count({ where: { tenantId, conversationId, direction: "outgoing", createdAt: { gte: startOfDay } } }),
      prisma.message.count({ where: { tenantId, direction: "outgoing", createdAt: { gte: startOfDay } } }),
    ])
    return { conversation, tenant }
  } catch {
    // A counting failure must not silently disable the cap in the unsafe direction; report 0 so
    // preflight relies on the (still-effective) per-message idempotency + escalation gates.
    return { conversation: 0, tenant: 0 }
  }
}

export async function maybeAutonomousReply(input: {
  tenantId: string
  conversationId: string
  message: ParsedInboundEmail
  inboundRepository: { findLiveConversation(actor: RequestActor, id: string): Promise<LiveConversationLike | null> }
  conversationService: { reply(actor: RequestActor, id: string, payload: unknown): Promise<{ status: string }> }
  attachmentResolver?: (input: { tenantId: string; conversationId: string; customerText: string; language?: string | null }) => Promise<{
    decision: { decision: string; reasons: string[] }
    attachments: ConversationReplyAttachment[]
  }>
  prisma?: PrismaClient
  env: DevelopmentActorEnv & Record<string, string | undefined>
  now?: () => Date
  log?: (message: string) => void
}): Promise<AutonomousReplyOutcome> {
  const log = input.log ?? (() => undefined)
  const prisma = input.prisma ?? defaultPrisma
  const now = (input.now ?? (() => new Date()))()
  const actor = tenantAutomationActor(input.tenantId)

  const conversation = await input.inboundRepository.findLiveConversation(actor, input.conversationId)
  if (!conversation || conversation.channel !== "email" || conversation.canReply === false) {
    log(`[拾节] skipped (not-repliable) conv=${input.conversationId}`)
    return { status: "skipped", reason: "not-repliable" }
  }

  const policies = await loadInboxPolicies(input.env)

  // 守衡 · pre-review the customer message for key nodes.
  const customerText = (input.message.text ?? "").trim()
  const inboundVerdict = reviewInbound({ subject: input.message.subject, text: customerText, policy: policies.review })
  if (inboundVerdict.verdict === "hold") {
    log(`[守衡] HELD ${inboundVerdict.reason} conv=${input.conversationId}`)
    return { status: "held", reason: inboundVerdict.reason }
  }

  // 拾节 · draft-independent send checks first, to avoid spending an LLM call we can't send.
  const counts = await countTodaysAutoSends(input.tenantId, input.conversationId, now, prisma)
  const preflight = preflightSend({ channel: "email", policy: policies.send, now, counts })
  if (!preflight.ok) {
    log(`[拾节] HELD ${preflight.reason} conv=${input.conversationId}`)
    return { status: "held", reason: preflight.reason }
  }

  // 执笔 · generate the reply body.
  if (!policies.write.enabled) {
    log(`[执笔] skipped (write-disabled) conv=${input.conversationId}`)
    return { status: "skipped", reason: "write-disabled" }
  }
  const body = await draftInboxReply({
    subject: conversation.subject ?? input.message.subject ?? "",
    customerText,
    customerName: conversation.customerName ?? undefined,
    language: conversation.language,
    policy: policies.write,
    env: input.env,
  })
  if (!body) {
    log(`[执笔] skipped (reply-unavailable) conv=${input.conversationId}`)
    return { status: "skipped", reason: "reply-unavailable" }
  }

  // 守衡 · post-review the generated draft for claim leaks / overrun.
  const draftVerdict = reviewDraft({ draftBody: body, policy: policies.review })
  if (draftVerdict.verdict === "hold") {
    log(`[守衡] HELD ${draftVerdict.reason} conv=${input.conversationId}`)
    return { status: "held", reason: draftVerdict.reason }
  }

  // 守衡 · resolve and validate an immutable exact-product attachment plan. No product binding or
  // no relevant match is safe: the text reply continues without arbitrary attachments.
  const attachmentPlan = input.attachmentResolver
    ? await input.attachmentResolver({
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        customerText,
        language: conversation.language,
      })
    : { decision: { decision: "NO_MATCH", reasons: ["resolver_unavailable"] }, attachments: [] }
  log(`[守衡] attachment ${attachmentPlan.decision.decision} (${attachmentPlan.decision.reasons.join(",")}) conv=${input.conversationId}`)

  // 拾节 · send through the existing conversation transport (real SMTP).
  const baseSubject = conversation.subject ?? input.message.subject ?? ""
  const subject = /^re:/i.test(baseSubject) ? baseSubject : `Re: ${baseSubject}`
  const to = conversation.customerHandle ?? input.message.fromAddress
  const result = await sendReply({
    actor,
    conversationId: input.conversationId,
    subject,
    body,
    recipient: to,
    customerName: conversation.customerName,
    customerCompany: conversation.customerCompany,
    uid: input.message.uid ?? "0",
    policy: policies.send,
    attachments: attachmentPlan.attachments,
    conversationService: input.conversationService,
  })
  log(`[拾节] ${result.status} conv=${input.conversationId} -> ${to}`)
  return result.status === "sent"
    ? {
        status: "sent",
        subject,
        body,
        attachmentDecision: {
          decision: attachmentPlan.decision.decision,
          reasons: attachmentPlan.decision.reasons,
          attachmentCount: attachmentPlan.attachments.length,
        },
      }
    : { status: "skipped", reason: `send-${result.status}` }
}
