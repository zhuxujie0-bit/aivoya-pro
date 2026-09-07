import { describe, expect, it, vi } from "vitest"

import {
  handleInboundEmailApiRequest,
  isInboundEmailApiPath,
  translateConversationMessage,
  type InboundEmailApiContext,
} from "./inbound-email-api"
import type { RequestActor } from "./request-actor"

function request(path: string, init: RequestInit = {}) {
  return new Request(`http://aivoya.test${path}`, init)
}

describe("inbound email API", () => {
  it("matches only synchronization and live conversation paths", () => {
    expect(isInboundEmailApiPath("/api/v1/email-sync")).toBe(true)
    expect(isInboundEmailApiPath("/api/v1/email-sync/status")).toBe(true)
    expect(isInboundEmailApiPath("/api/v1/conversations")).toBe(true)
    expect(isInboundEmailApiPath("/api/v1/conversations/abc/draft")).toBe(true)
    expect(isInboundEmailApiPath("/api/v1/conversations/abc/messages/msg-1/translate")).toBe(true)
    expect(isInboundEmailApiPath("/api/v1/conversations/abc/state")).toBe(true)
    expect(isInboundEmailApiPath("/api/v1/attachments/att-1/content")).toBe(true)
    expect(isInboundEmailApiPath("/api/v1/conversations/abc/reply")).toBe(false)
  })

  it("returns a cached translation without calling the provider again", async () => {
    const provider = vi.fn(async () => "不应该调用")
    const save = vi.fn()

    const result = await translateConversationMessage({
      actor: { tenantId: "tenant-a", userId: "sales-a", role: "sales" },
      conversationId: "conversation-1",
      messageId: "message-1",
      targetLanguage: "zh-CN",
      repository: {
        async findMessageForTranslation() {
          return {
            id: "message-1",
            originalText: "Hello",
            translatedText: "你好",
            translatedLanguage: "zh-CN",
            translationSourceHash: "185f8db32271fe25f561a6fc938b2e264306ec304eda518007d1764826381969",
            translatedAt: new Date("2026-09-03T09:00:00.000Z"),
          }
        },
        saveMessageTranslation: save,
      },
      provider,
    })

    expect(result).toEqual({
      status: "translated",
      translation: {
        messageId: "message-1",
        translatedText: "你好",
        translatedLanguage: "zh-CN",
        translatedAt: "2026-09-03T09:00:00.000Z",
        cached: true,
      },
    })
    expect(provider).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it("returns unavailable and does not persist when translation provider fails", async () => {
    const save = vi.fn()
    const result = await translateConversationMessage({
      actor: { tenantId: "tenant-a", userId: "sales-a", role: "sales" },
      conversationId: "conversation-1",
      messageId: "message-1",
      targetLanguage: "zh-CN",
      repository: {
        async findMessageForTranslation() {
          return {
            id: "message-1",
            originalText: "Hello",
            translatedText: null,
            translatedLanguage: null,
            translationSourceHash: null,
            translatedAt: null,
          }
        },
        saveMessageTranslation: save,
      },
      provider: async () => null,
    })

    expect(result).toEqual({ status: "unavailable" })
    expect(save).not.toHaveBeenCalled()
  })

  it("translates a message through the endpoint and returns a stable provider failure code", async () => {
    const actor: RequestActor = { tenantId: "tenant-a", userId: "sales-a", role: "sales" }
    const translateMessage = vi.fn()
      .mockResolvedValueOnce({
        status: "translated",
        translation: {
          messageId: "message-1",
          translatedText: "你好",
          translatedLanguage: "zh-CN",
          translatedAt: "2026-09-03T09:00:00.000Z",
          cached: false,
        },
      })
      .mockResolvedValueOnce({ status: "unavailable" })
    const context = contextWith({ actor, translateMessage })

    const success = await handleInboundEmailApiRequest(request(
      "/api/v1/conversations/conversation-1/messages/message-1/translate",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetLanguage: "zh-CN" }) },
    ), context)
    const failure = await handleInboundEmailApiRequest(request(
      "/api/v1/conversations/conversation-1/messages/message-1/translate",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetLanguage: "zh-CN" }) },
    ), context)

    expect(success.status).toBe(200)
    expect(await success.json()).toMatchObject({ ok: true, translation: { translatedText: "你好", cached: false } })
    expect(failure.status).toBe(503)
    expect(await failure.json()).toEqual({
      ok: false,
      error: { code: "translation_unavailable", message: "翻译失败，请稍后重试。" },
    })
    expect(translateMessage).toHaveBeenCalledWith(actor, "conversation-1", "message-1", "zh-CN")
  })

  it("patches only the current user's conversation state", async () => {
    const actor: RequestActor = { tenantId: "tenant-a", userId: "sales-a", role: "sales" }
    const updateConversationState = vi.fn(async () => ({ starred: true, read: false, archived: true }))
    const response = await handleInboundEmailApiRequest(request(
      "/api/v1/conversations/conversation-a/state",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ starred: true, archived: true }),
      },
    ), contextWith({ actor, updateConversationState }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, state: { starred: true, read: false, archived: true } })
    expect(updateConversationState).toHaveBeenCalledWith(actor, "conversation-a", {
      starred: true,
      archived: true,
    })
  })

  it("serves stored attachment bytes with their mime type", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4])
    const response = await handleInboundEmailApiRequest(
      request("/api/v1/attachments/att-1/content"),
      contextWith({
        async readAttachment(actor, attachmentId) {
          expect(actor.tenantId).toBe("default")
          expect(attachmentId).toBe("att-1")
          return { fileName: "drawing.jpg", mimeType: "image/jpeg", bytes }
        },
      }),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get("Content-Type")).toBe("image/jpeg")
    expect(response.headers.get("Content-Disposition")).toContain("drawing.jpg")
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
  })

  it("returns 404 for an unknown attachment", async () => {
    const response = await handleInboundEmailApiRequest(
      request("/api/v1/attachments/missing/content"),
      contextWith({ async readAttachment() { return null } }),
    )

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({
      ok: false,
      error: { message: "未找到该附件。" },
    })
  })

  it("generates a draft for the selected live conversation", async () => {
    const response = await handleInboundEmailApiRequest(
      request("/api/v1/conversations/conversation-1/draft", { method: "POST" }),
      contextWith({
        async generateDraft(_actor, conversationId) {
          expect(conversationId).toBe("conversation-1")
          return {
            status: "generated",
            draft: {
              intent: "要资料",
              confidence: 0.91,
              language: "English",
              aiNote: "Catalog requested.",
              paragraphs: ["I can help with that."],
              evidence: [],
            },
          }
        },
      }),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      ok: true,
      draft: { intent: "要资料", paragraphs: ["I can help with that."] },
    })
  })

  it("rejects viewer draft generation before invoking the drafting backend", async () => {
    const generateDraft = vi.fn(async () => ({ status: "unavailable" as const }))
    const response = await handleInboundEmailApiRequest(
      request("/api/v1/conversations/conversation-1/draft", { method: "POST" }),
      contextWith({
        actor: { tenantId: "tenant-a", userId: "reviewer-a", role: "viewer" },
        generateDraft,
      }),
    )

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({
      ok: false,
      error: { message: "当前角色仅可查看邮件会话。" },
    })
    expect(generateDraft).not.toHaveBeenCalled()
  })

  it("explains that an inbound reply is required before drafting", async () => {
    const response = await handleInboundEmailApiRequest(
      request("/api/v1/conversations/outbound-only/draft", { method: "POST" }),
      contextWith({ async generateDraft() { return { status: "no-incoming" } } }),
    )

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      ok: false,
      error: { message: "收到客户来信后才能生成建议回复。" },
    })
  })

  it("runs a manual synchronization and returns sanitized counts", async () => {
    const context = contextWith({
      syncNow: vi.fn(async () => [{ accountId: "account-1", imported: 2, duplicates: 1, failed: 0, drafted: 2 }]),
    })
    const response = await handleInboundEmailApiRequest(request("/api/v1/email-sync", { method: "POST" }), context)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ok: true,
      summaries: [{ accountId: "account-1", imported: 2, duplicates: 1, failed: 0, drafted: 2 }],
    })
  })

  it("lists newest live conversations without server secrets", async () => {
    const actor: RequestActor = { tenantId: "tenant-a", userId: "sales-a", role: "sales" }
    const context = contextWith({
      actor,
      listConversations: async (resolvedActor) => {
        expect(resolvedActor).toEqual(actor)
        return [{
        id: "conversation-1",
        externalThreadId: "thread-1",
        channel: "email",
        status: "open",
        channelAccountId: "account-1",
        ownerUserId: null,
        canReply: true,
        subject: "Catalog",
        customerName: "Postmaster",
        customerCompany: "SZYQAI",
        customerHandle: "postmaster@szyqai.com",
        leadId: "lead-1",
        intent: "要资料",
        language: "English",
        preview: "Please send the catalog.",
        unread: 1,
        aiNote: "Catalog requested.",
        confidence: 0.9,
        lastMessageAt: "2026-07-29T09:00:00.000Z",
        draft: { paragraphs: ["I can share it."], evidence: [] },
        messages: [{ id: "message-1", direction: "incoming", text: "Please send it.", status: "received", createdAt: "2026-07-29T09:00:00.000Z" }],
      }]
      },
    })
    const response = await handleInboundEmailApiRequest(request("/api/v1/conversations"), context)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      ok: true,
      conversations: [{
        id: "conversation-1",
        channel: "email",
        status: "open",
        canReply: true,
        intent: "要资料",
        leadId: "lead-1",
      }],
    })
    expect(JSON.stringify(body)).not.toContain("encryptedSecret")
    expect(JSON.stringify(body)).not.toContain("OPENAI_API_KEY")
  })

  it("normalizes missing identity sentinels before returning the public DTO", async () => {
    const context = contextWith({
      listConversations: async () => [{
        id: "conversation-sentinel",
        externalThreadId: "thread-sentinel",
        channel: "whatsapp",
        status: "open",
        channelAccountId: "account-1",
        ownerUserId: null,
        canReply: true,
        subject: "",
        customerName: "待补全联系人",
        customerCompany: "  ",
        customerHandle: "+447700900123",
        intent: "一般沟通",
        language: "未知",
        preview: "Hello",
        unread: 1,
        confidence: 0,
        leadId: null,
        lastMessageAt: "2026-09-03T08:00:00.000Z",
        messages: [],
      }],
    })

    const response = await handleInboundEmailApiRequest(request("/api/v1/conversations"), context)

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      conversations: [{
        customerName: null,
        customerCompany: null,
        customerHandle: "+447700900123",
        leadId: null,
      }],
    })
  })

  it("returns a stable sanitized failure response", async () => {
    const response = await handleInboundEmailApiRequest(request("/api/v1/email-sync", { method: "POST" }), contextWith({
      syncNow: async () => { throw new Error("mailbox-secret provider detail") },
    }))

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      ok: false,
      error: { message: "邮件同步暂时不可用，请稍后重试。" },
    })
  })
})

function contextWith(overrides: Partial<InboundEmailApiContext> = {}): InboundEmailApiContext {
  return {
    actor: { tenantId: "default", userId: "development-user", role: "sales" },
    async syncNow() { return [] },
    getStatus() { return { running: false, lastRunAt: null, summaries: [] } },
    async listConversations() { return [] },
    async generateDraft() { return { status: "not-found" } },
    ...overrides,
  }
}
