import {
  classifyAndDraftInbound,
  type ConversationEvidenceContext,
  type InboundAiEnv,
  type InboundAiResult,
} from "./inbound-email-ai"
import type { InboxIntent } from "./inbound-email-message"
import type { InboundEmailRepository } from "./inbound-email-prisma-repository"

export interface GeneratedConversationDraft {
  intent: InboxIntent
  confidence: number
  language: string
  aiNote: string
  paragraphs: string[]
  evidence: ConversationEvidenceContext["evidence"]
}

export type GenerateConversationDraftResult =
  | { status: "generated"; draft: GeneratedConversationDraft }
  | { status: "not-found" | "no-incoming" | "unavailable" }

export async function generateConversationDraft(input: {
  tenantId: string
  conversationId: string
  repository: InboundEmailRepository
  env: InboundAiEnv
  ai?: (input: Parameters<typeof classifyAndDraftInbound>[0]) => Promise<InboundAiResult | null>
}): Promise<GenerateConversationDraftResult> {
  const conversation = (await input.repository.listLiveConversations(input.tenantId))
    .find((item) => item.id === input.conversationId)
  if (!conversation) return { status: "not-found" }
  if (conversation.messages.at(-1)?.direction !== "incoming") return { status: "no-incoming" }

  const evidence = await input.repository.loadEvidenceForSender(input.tenantId, conversation.customerHandle)
  const result = await (input.ai ?? classifyAndDraftInbound)({
    subject: conversation.subject,
    messages: conversation.messages.map(({ direction, text }) => ({ direction, text })),
    evidence,
    env: input.env,
  })
  if (!result) return { status: "unavailable" }

  const draft: GeneratedConversationDraft = { ...result, evidence: evidence.evidence }
  await input.repository.saveAiDraft({ conversationId: conversation.id, ...draft })
  return { status: "generated", draft }
}
