import {
  classifyAndDraftInbound,
  type ConversationEvidenceContext,
  type InboundAiEnv,
  type InboundAiResult,
} from "./inbound-email-ai"
import type { InboxIntent } from "./inbound-email-message"
import type { ConversationDraftRepository } from "./inbound-email-prisma-repository"
import { hasInboxReplyRole, type RequestActor } from "./request-actor"

export interface GeneratedConversationDraft {
  intent: InboxIntent
  confidence: number
  language: string
  aiNote?: string
  paragraphs: string[]
  evidence: ConversationEvidenceContext["evidence"]
}

export type GenerateConversationDraftResult =
  | { status: "generated"; draft: GeneratedConversationDraft }
  | {
      status:
        | "forbidden"
        | "not-found"
        | "no-incoming"
        | "unavailable"
        | "ineligible"
        | "existing"
        | "busy"
        | "stale"
    }

export async function generateConversationDraft(input: {
  actor?: RequestActor
  tenantId?: string
  conversationId: string
  repository: ConversationDraftRepository
  env: InboundAiEnv
  skipExisting?: boolean
  now?: () => Date
  ai?: (input: Parameters<typeof classifyAndDraftInbound>[0]) => Promise<InboundAiResult | null>
}): Promise<GenerateConversationDraftResult> {
  const actor = input.actor ?? {
    tenantId: input.tenantId ?? "default",
    userId: "development-user",
    role: "sales" as const,
  }
  if (!hasInboxReplyRole(actor)) return { status: "forbidden" }
  const conversation = await input.repository.findLiveConversation(actor, input.conversationId)
  if (!conversation) return { status: "not-found" }
  if (conversation.channel !== "email"
    || typeof input.repository.loadAcceptedSalesEmailContext !== "function") {
    if (conversation.messages.at(-1)?.direction !== "incoming") return { status: "no-incoming" }
    const evidence = await input.repository.loadEvidenceForSender(actor.tenantId, conversation.customerHandle)
    const result = await (input.ai ?? classifyAndDraftInbound)({
      subject: conversation.subject,
      messages: conversation.messages.map(({ direction, text }) => ({ direction, text })),
      evidence,
      env: input.env,
    })
    if (!result) return { status: "unavailable" }
    const draft: GeneratedConversationDraft = { ...result, evidence: evidence.evidence }
    const legacyRepository = input.repository as unknown as {
      saveAiDraft(value: {
        tenantId: string
        conversationId: string
        intent: InboxIntent
        confidence: number
        language: string
        aiNote: string
        paragraphs: string[]
        evidence: ConversationEvidenceContext["evidence"]
      }): Promise<unknown>
    }
    await legacyRepository.saveAiDraft({
      tenantId: actor.tenantId,
      conversationId: conversation.id,
      ...draft,
      aiNote: draft.aiNote ?? "",
    })
    return { status: "generated", draft }
  }
  const acceptedContext = await input.repository.loadAcceptedSalesEmailContext(
    actor.tenantId,
    input.conversationId,
  )
  if (!acceptedContext) return { status: "not-found" }
  if (!acceptedContext.draftEligible) return { status: "ineligible" }
  if (input.skipExisting && acceptedContext.draftExists) return { status: "existing" }

  if (conversation.messages.at(-1)?.direction !== "incoming") return { status: "no-incoming" }
  if (!acceptedContext.messageId) return { status: "no-incoming" }

  const claim = await input.repository.claimAiDraftGeneration({
    tenantId: actor.tenantId,
    conversationId: conversation.id,
    expectedMessageId: acceptedContext.messageId,
    skipExisting: Boolean(input.skipExisting),
    claimedAt: (input.now ?? (() => new Date()))(),
  })
  if (claim.status !== "claimed") return { status: claim.status }

  try {
    const evidence = await input.repository.loadEvidenceForSender(actor.tenantId, conversation.customerHandle)
    const result = await (input.ai ?? classifyAndDraftInbound)({
      subject: conversation.subject,
      messages: conversation.messages.map(({ direction, text }) => ({ direction, text })),
      evidence,
      env: input.env,
    })
    if (!result) {
      await input.repository.releaseAiDraftGeneration({
        tenantId: actor.tenantId,
        conversationId: conversation.id,
        expectedMessageId: acceptedContext.messageId,
        claimToken: claim.claimToken,
        previousStatus: claim.previousStatus,
      })
      return { status: "unavailable" }
    }

    const draft: GeneratedConversationDraft = { ...result, evidence: evidence.evidence }
    const saved = await input.repository.saveAiDraft({
      tenantId: actor.tenantId,
      conversationId: conversation.id,
      expectedMessageId: acceptedContext.messageId,
      claimToken: claim.claimToken,
      previousStatus: claim.previousStatus,
      ...draft,
      aiNote: draft.aiNote ?? "",
    })
    if (saved.status === "stale") {
      await input.repository.releaseAiDraftGeneration({
        tenantId: actor.tenantId,
        conversationId: conversation.id,
        expectedMessageId: acceptedContext.messageId,
        claimToken: claim.claimToken,
        previousStatus: claim.previousStatus,
      })
      return { status: "stale" }
    }
    return { status: "generated", draft }
  } catch (error) {
    await input.repository.releaseAiDraftGeneration({
      tenantId: actor.tenantId,
      conversationId: conversation.id,
      expectedMessageId: acceptedContext.messageId,
      claimToken: claim.claimToken,
      previousStatus: claim.previousStatus,
    }).catch(() => undefined)
    throw error
  }
}
