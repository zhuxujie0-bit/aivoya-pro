import { describe, expect, it, vi } from "vitest"

import { generateConversationDraft } from "./inbound-email-draft"
import type { ConversationDraftRepository, LiveConversationRecord } from "./inbound-email-prisma-repository"
import type { RequestActor } from "./request-actor"

describe("on-demand inbound email drafting", () => {
  it("classifies the thread and persists a draft when an inbound message exists", async () => {
    const savedDrafts: unknown[] = []
    const repository = repositoryWith(conversation(), savedDrafts)

    const result = await generateConversationDraft({
      actor: salesActor(),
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
      tenantId: "default",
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
        text: "Please reply to this test message.", status: "sent",
        createdAt: "2026-07-29T09:23:00.000Z",
      }],
    })

    const result = await generateConversationDraft({
      actor: salesActor(),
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

  it("uses one direct actor-scoped lookup so cross-owner conversations are not found", async () => {
    const savedDrafts: unknown[] = []
    const repository = repositoryWith(conversation(), savedDrafts)
    const actor: RequestActor = { tenantId: "tenant-a", userId: "sales-b", role: "sales" }

    const result = await generateConversationDraft({
      actor,
      conversationId: "conversation-1",
      repository,
      env: {},
    })

    expect(result).toEqual({ status: "not-found" })
    expect(savedDrafts).toEqual([])
  })

  it("rejects viewers before reading conversation data or invoking AI", async () => {
    const repository = {
      findLiveConversation: vi.fn(),
      loadEvidenceForSender: vi.fn(),
      saveAiDraft: vi.fn(),
    } as unknown as ConversationDraftRepository
    const ai = vi.fn()

    const result = await generateConversationDraft({
      actor: { tenantId: "tenant-a", userId: "reviewer-a", role: "viewer" },
      conversationId: "conversation-1",
      repository,
      env: {},
      ai,
    })

    expect(result).toEqual({ status: "forbidden" })
    expect(repository.findLiveConversation).not.toHaveBeenCalled()
    expect(repository.loadEvidenceForSender).not.toHaveBeenCalled()
    expect(repository.saveAiDraft).not.toHaveBeenCalled()
    expect(ai).not.toHaveBeenCalled()
  })
})

function repositoryWith(
  record: LiveConversationRecord,
  savedDrafts: unknown[],
): ConversationDraftRepository {
  return {
    async listLiveConversations() { return [record] },
    async findLiveConversation(actor: RequestActor, conversationId: string) {
      if (actor.tenantId !== "default" || actor.userId !== "sales-a" || conversationId !== record.id) return null
      return record
    },
    async loadEvidenceForSender() { return { evidence: [] } },
    async saveAiDraft(input: Parameters<ConversationDraftRepository["saveAiDraft"]>[0]) { savedDrafts.push(input) },
  } as unknown as ConversationDraftRepository
}

function conversation(overrides: Partial<LiveConversationRecord> = {}): LiveConversationRecord {
  return {
    id: "conversation-1",
    externalThreadId: "thread-1",
    channel: "email",
    status: "open",
    channelAccountId: "account-1",
    ownerUserId: null,
    canReply: true,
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
        status: "sent",
        createdAt: "2026-07-29T09:23:00.000Z",
      },
      {
        id: "incoming-1",
        direction: "incoming",
        text: "Please send the catalog and lead-time information.",
        status: "received",
        createdAt: "2026-07-29T09:25:00.000Z",
      },
    ],
    ...overrides,
  }
}

function salesActor(): RequestActor {
  return { tenantId: "default", userId: "sales-a", role: "sales" }
}
