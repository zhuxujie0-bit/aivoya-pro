import { describe, expect, it } from "vitest"

import type { ConversationDraftRepository } from "./inbound-email-prisma-repository"
import {
  createWhatsAppEvidenceDraftAdapter,
  normalizeInboundWhatsAppMessage,
  unsupportedWhatsAppMediaPlaceholder,
  whatsappAcknowledgementStatus,
} from "./whatsapp-message"

describe("WhatsApp message normalization", () => {
  it.each([
    ["group", "120363025@g.us", false],
    ["broadcast", "broadcast@broadcast", false],
    ["newsletter", "120363025@newsletter", false],
    ["status", "status@broadcast", false],
    ["self echo", "15550001111@c.us", true],
  ])("rejects %s events before persistence", (_name, chatId, fromMe) => {
    expect(normalizeInboundWhatsAppMessage({
      providerMessageId: "provider-message-1",
      chatId,
      senderHandle: chatId,
      senderName: "Unsafe source",
      body: "This must not be persisted.",
      occurredAt: "2026-07-30T06:00:00.000Z",
      fromMe,
      hasMedia: false,
      messageType: "chat",
    })).toBeNull()
  })

  it("normalizes a one-to-one international identity and trims text", () => {
    expect(normalizeInboundWhatsAppMessage({
      providerMessageId: " provider-message-2 ",
      chatId: "15551234567@c.us",
      senderHandle: "15551234567@c.us",
      senderName: " Alice ",
      body: "  Please send your catalog.  ",
      occurredAt: "2026-07-30T06:01:00.000Z",
      fromMe: false,
      hasMedia: false,
      messageType: "chat",
    })).toEqual({
      providerMessageId: "provider-message-2",
      externalChatId: "+15551234567",
      senderHandle: "+15551234567",
      senderName: "Alice",
      text: "Please send your catalog.",
      occurredAt: new Date("2026-07-30T06:01:00.000Z"),
    })
  })

  it("falls back to a safe placeholder when media contents were not downloaded", () => {
    const normalized = normalizeInboundWhatsAppMessage({
      providerMessageId: "provider-message-3",
      chatId: "447700900123@s.whatsapp.net",
      senderHandle: "447700900123@s.whatsapp.net",
      body: "",
      occurredAt: "2026-07-30T06:02:00.000Z",
      fromMe: false,
      hasMedia: true,
      messageType: "image",
      mediaUrl: "https://provider.invalid/private-image",
      mediaData: "secret-binary-data",
    })

    expect(normalized).toMatchObject({
      externalChatId: "+447700900123",
      senderHandle: "+447700900123",
      text: unsupportedWhatsAppMediaPlaceholder("image"),
    })
    expect(normalized?.media).toBeUndefined()
    expect(JSON.stringify(normalized)).not.toContain("provider.invalid")
    expect(JSON.stringify(normalized)).not.toContain("secret-binary-data")
  })

  it("normalizes a downloaded media message to its caption plus attachment payload", () => {
    const data = Buffer.from("fake-jpeg-bytes").toString("base64")
    const normalized = normalizeInboundWhatsAppMessage({
      providerMessageId: "provider-message-4",
      chatId: "447700900123@s.whatsapp.net",
      senderHandle: "447700900123@s.whatsapp.net",
      body: "  Here is the drawing.  ",
      occurredAt: "2026-07-30T06:03:00.000Z",
      fromMe: false,
      hasMedia: true,
      messageType: "image",
      media: { mimeType: "image/jpeg", data, fileName: "../drawing.jpg" },
    })

    expect(normalized).toMatchObject({
      externalChatId: "+447700900123",
      senderHandle: "+447700900123",
      text: "Here is the drawing.",
      media: { fileName: "drawing.jpg", mimeType: "image/jpeg", data },
    })
    expect(normalized?.text).not.toContain(data)
  })

  it("keeps a media message with an empty caption and derives a fallback filename", () => {
    const normalized = normalizeInboundWhatsAppMessage({
      providerMessageId: "provider-message-5",
      chatId: "447700900123@s.whatsapp.net",
      senderHandle: "447700900123@s.whatsapp.net",
      body: "",
      occurredAt: "2026-07-30T06:04:00.000Z",
      fromMe: false,
      hasMedia: true,
      messageType: "image",
      media: { mimeType: "image/png", data: Buffer.from("png-bytes").toString("base64"), fileName: null },
    })

    expect(normalized?.text).toBe("")
    expect(normalized?.media).toMatchObject({
      fileName: "whatsapp-image-provider-message-5.png",
      mimeType: "image/png",
    })
  })

  it.each([
    ["an invalid mime type", { mimeType: "not a mime", data: "aGVsbG8=", fileName: "a.jpg" }],
    ["invalid base64 data", { mimeType: "image/jpeg", data: "!!!not-base64!!!", fileName: "a.jpg" }],
    ["oversize data", { mimeType: "image/jpeg", data: ` ${"a".repeat(67 * 1024 * 1024)}`, fileName: "a.jpg" }],
  ])("falls back to the placeholder for %s", (_name, media) => {
    const normalized = normalizeInboundWhatsAppMessage({
      providerMessageId: "provider-message-6",
      chatId: "447700900123@s.whatsapp.net",
      senderHandle: "447700900123@s.whatsapp.net",
      body: "caption",
      occurredAt: "2026-07-30T06:05:00.000Z",
      fromMe: false,
      hasMedia: true,
      messageType: "image",
      media,
    })

    expect(normalized?.text).toBe(unsupportedWhatsAppMediaPlaceholder("image"))
    expect(normalized?.media).toBeUndefined()
  })

  it.each([
    [-1, null],
    [0, null],
    [1, "sent"],
    [2, "delivered"],
    [3, "read"],
    [4, "read"],
  ] as const)("maps provider acknowledgment %s to %s", (ack, expected) => {
    expect(whatsappAcknowledgementStatus(ack)).toBe(expected)
  })
})

describe("WhatsApp evidence draft adapter", () => {
  it("reuses the existing conversation classifier and persists its evidence-backed draft", async () => {
    const saved: unknown[] = []
    const repository = {
      async findLiveConversation() {
        return {
          id: "conversation-1",
          externalThreadId: "+15551234567",
          channel: "whatsapp" as const,
          channelAccountId: "account-1",
          ownerUserId: "owner-1",
          canReply: true,
          subject: "",
          customerName: "Alice",
          customerCompany: "",
          customerHandle: "+15551234567",
          intent: "一般沟通" as const,
          language: "未知",
          preview: "Please send a catalog",
          unread: 1,
          aiNote: "",
          confidence: 0,
          lastMessageAt: "2026-07-30T06:00:00.000Z",
          draft: null,
          messages: [{
            id: "message-1",
            direction: "incoming" as const,
            text: "Please send a catalog",
            status: "received",
            createdAt: "2026-07-30T06:00:00.000Z",
          }],
        }
      },
      async loadEvidenceForSender() {
        return {
          evidence: [{ claim: "A verified catalog is available.", confidence: 0.9, providerId: "crm" }],
        }
      },
      async saveAiDraft(input: unknown) {
        saved.push(input)
      },
    } as unknown as ConversationDraftRepository
    const adapter = createWhatsAppEvidenceDraftAdapter({
      repository,
      env: {},
      ai: async ({ messages, evidence }) => {
        expect(messages).toEqual([{ direction: "incoming", text: "Please send a catalog" }])
        expect(evidence.evidence).toHaveLength(1)
        return {
          intent: "要资料",
          confidence: 0.92,
          language: "English",
          aiNote: "Catalog request",
          paragraphs: ["I can share the verified catalog."],
        }
      },
    })

    const result = await adapter.createDraft({
      actor: { tenantId: "tenant-1", userId: "owner-1", role: "sales" },
      conversationId: "conversation-1",
    })

    expect(result.status).toBe("generated")
    expect(saved).toEqual([{
      tenantId: "tenant-1",
      conversationId: "conversation-1",
      intent: "要资料",
      confidence: 0.92,
      language: "English",
      aiNote: "Catalog request",
      paragraphs: ["I can share the verified catalog."],
      evidence: [{ claim: "A verified catalog is available.", confidence: 0.9, providerId: "crm" }],
    }])
  })

  it("returns unavailable without persisting when the existing classifier has no result", async () => {
    let saves = 0
    const repository = draftRepository({
      draft: null,
      messageStatus: "received",
      async saveAiDraft() {
        saves += 1
      },
    })
    const adapter = createWhatsAppEvidenceDraftAdapter({
      repository,
      env: {},
      ai: async () => null,
    })

    await expect(adapter.createDraft({
      actor: { tenantId: "tenant-1", userId: "owner-1", role: "sales" },
      conversationId: "conversation-1",
    })).resolves.toEqual({ status: "unavailable" })
    expect(saves).toBe(0)
  })

  it("returns the already-persisted draft without invoking AI or overwriting it", async () => {
    let aiCalls = 0
    let saves = 0
    const evidence = [{ claim: "Verified catalog", confidence: 0.95, providerId: "crm" }]
    const repository = draftRepository({
      draft: { paragraphs: ["Persisted response"], evidence },
      messageStatus: "draft-suggested",
      async saveAiDraft() {
        saves += 1
      },
    })
    const adapter = createWhatsAppEvidenceDraftAdapter({
      repository,
      env: {},
      ai: async () => {
        aiCalls += 1
        return {
          intent: "投诉",
          confidence: 1,
          language: "English",
          aiNote: "Must not overwrite",
          paragraphs: ["Overwritten response"],
        }
      },
    })

    await expect(adapter.createDraft({
      actor: { tenantId: "tenant-1", userId: "owner-1", role: "sales" },
      conversationId: "conversation-1",
    })).resolves.toEqual({
      status: "generated",
      draft: {
        intent: "要资料",
        confidence: 0.92,
        language: "English",
        aiNote: "Persisted note",
        paragraphs: ["Persisted response"],
        evidence,
      },
    })
    expect(aiCalls).toBe(0)
    expect(saves).toBe(0)
  })
})

function draftRepository(input: {
  draft: { paragraphs: string[]; evidence: Array<{ claim: string; confidence: number; providerId: string }> } | null
  messageStatus: string
  saveAiDraft(): Promise<void>
}): ConversationDraftRepository {
  return {
    async findLiveConversation() {
      return {
        id: "conversation-1",
        externalThreadId: "+15551234567",
        channel: "whatsapp" as const,
        channelAccountId: "account-1",
        ownerUserId: "owner-1",
        canReply: true,
        subject: "",
        customerName: "Alice",
        customerCompany: "",
        customerHandle: "+15551234567",
        intent: "要资料" as const,
        language: "English",
        preview: "Please send a catalog",
        unread: 1,
        aiNote: "Persisted note",
        confidence: 0.92,
        lastMessageAt: "2026-07-30T06:00:00.000Z",
        draft: input.draft,
        messages: [{
          id: "message-1",
          direction: "incoming" as const,
          text: "Please send a catalog",
          status: input.messageStatus,
          createdAt: "2026-07-30T06:00:00.000Z",
        }],
      }
    },
    async loadEvidenceForSender() {
      return { evidence: [] }
    },
    saveAiDraft: input.saveAiDraft,
  } as unknown as ConversationDraftRepository
}
