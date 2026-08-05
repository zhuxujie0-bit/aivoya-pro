import { describe, expect, it } from "vitest"

import { generateConversationDraft } from "./inbound-email-draft"
import type { InboundEmailRepository, LiveConversationRecord } from "./inbound-email-prisma-repository"

describe("on-demand inbound email drafting", () => {
  it("classifies the thread and persists a draft when an inbound message exists", async () => {
    const savedDrafts: unknown[] = []
    const repository = repositoryWith(conversation(), savedDrafts)

    const result = await generateConversationDraft({
      tenantId: "default",
      conversationId: "conversation-1",
      repository,
      env: {},
      ai: async () => ({
        intent: "要资料",
        confidence: 0.92,
        language: "English",
        aiNote: "The sender requested product information.",
        paragraphs: ["Thanks for your reply.", "We can help with your request."],
      }),
    })

    expect(result).toEqual({
      status: "generated",
      draft: {
        intent: "要资料",
        confidence: 0.92,
        language: "English",
        aiNote: "The sender requested product information.",
        paragraphs: ["Thanks for your reply.", "We can help with your request."],
        evidence: [],
      },
    })
    expect(savedDrafts).toEqual([{
      conversationId: "conversation-1",
      intent: "要资料",
      confidence: 0.92,
      language: "English",
      aiNote: "The sender requested product information.",
      paragraphs: ["Thanks for your reply.", "We can help with your request."],
      evidence: [],
    }])
  })

  it("does not draft a response to an outbound-only thread", async () => {
    const savedDrafts: unknown[] = []
    const outboundOnly = conversation({
      messages: [{
        id: "outgoing-1",
        direction: "outgoing",
        text: "Please reply to this test message.",
        createdAt: "2026-07-29T09:23:00.000Z",
      }],
    })

    const result = await generateConversationDraft({
      tenantId: "default",
      conversationId: "conversation-1",
      repository: repositoryWith(outboundOnly, savedDrafts),
      env: {},
      ai: async () => {
        throw new Error("AI must not be called without an inbound message")
      },
    })

    expect(result).toEqual({ status: "no-incoming" })
    expect(savedDrafts).toEqual([])
  })
})

function repositoryWith(
  record: LiveConversationRecord,
  savedDrafts: unknown[],
): InboundEmailRepository {
  return {
    async listLiveConversations() { return [record] },
    async loadEvidenceForSender() { return { evidence: [] } },
    async saveAiDraft(input: Parameters<InboundEmailRepository["saveAiDraft"]>[0]) { savedDrafts.push(input) },
  } as unknown as InboundEmailRepository
}

function conversation(overrides: Partial<LiveConversationRecord> = {}): LiveConversationRecord {
  return {
    id: "conversation-1",
    externalThreadId: "thread-1",
    channel: "email",
    subject: "Re: Catalog request",
    customerName: "Postmaster",
    customerCompany: "SZYQAI",
    customerHandle: "postmaster@szyqai.com",
    intent: "一般沟通",
    language: "未知",
    preview: "Please send the catalog and lead-time information.",
    unread: 1,
    aiNote: "",
    confidence: 0,
    lastMessageAt: "2026-07-29T09:25:00.000Z",
    draft: null,
    messages: [
      {
        id: "outgoing-1",
        direction: "outgoing",
        text: "Please reply to this test message.",
        createdAt: "2026-07-29T09:23:00.000Z",
      },
      {
        id: "incoming-1",
        direction: "incoming",
        text: "Please send the catalog and lead-time information.",
        createdAt: "2026-07-29T09:25:00.000Z",
      },
    ],
    ...overrides,
  }
}
