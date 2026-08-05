import { describe, expect, it, vi } from "vitest"

import {
  handleInboundEmailApiRequest,
  isInboundEmailApiPath,
  type InboundEmailApiContext,
} from "./inbound-email-api"

function request(path: string, init: RequestInit = {}) {
  return new Request(`http://aivoya.test${path}`, init)
}

describe("inbound email API", () => {
  it("matches only synchronization and live conversation paths", () => {
    expect(isInboundEmailApiPath("/api/v1/email-sync")).toBe(true)
    expect(isInboundEmailApiPath("/api/v1/email-sync/status")).toBe(true)
    expect(isInboundEmailApiPath("/api/v1/conversations")).toBe(true)
    expect(isInboundEmailApiPath("/api/v1/conversations/abc/draft")).toBe(true)
    expect(isInboundEmailApiPath("/api/v1/conversations/abc/reply")).toBe(false)
  })

  it("generates a draft for the selected live conversation", async () => {
    const response = await handleInboundEmailApiRequest(
      request("/api/v1/conversations/conversation-1/draft", { method: "POST" }),
      contextWith({
        async generateDraft(conversationId) {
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
    const context = contextWith({
      listConversations: async () => [{
        id: "conversation-1",
        externalThreadId: "thread-1",
        channel: "email",
        subject: "Catalog",
        customerName: "Postmaster",
        customerCompany: "SZYQAI",
        customerHandle: "postmaster@szyqai.com",
        intent: "要资料",
        language: "English",
        preview: "Please send the catalog.",
        unread: 1,
        aiNote: "Catalog requested.",
        confidence: 0.9,
        lastMessageAt: "2026-07-29T09:00:00.000Z",
        draft: { paragraphs: ["I can share it."], evidence: [] },
        messages: [{ id: "message-1", direction: "incoming", text: "Please send it.", createdAt: "2026-07-29T09:00:00.000Z" }],
      }],
    })
    const response = await handleInboundEmailApiRequest(request("/api/v1/conversations"), context)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ ok: true, conversations: [{ id: "conversation-1", intent: "要资料" }] })
    expect(JSON.stringify(body)).not.toContain("encryptedSecret")
    expect(JSON.stringify(body)).not.toContain("OPENAI_API_KEY")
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
    tenantId: "default",
    async syncNow() { return [] },
    getStatus() { return { running: false, lastRunAt: null, summaries: [] } },
    async listConversations() { return [] },
    async generateDraft() { return { status: "not-found" } },
    ...overrides,
  }
}
