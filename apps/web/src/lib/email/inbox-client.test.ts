import { describe, expect, it, vi } from "vitest"

import {
  generateConversationDraft,
  listLiveConversations,
  setConversationState,
  setConversationSalesCategory,
  syncEmailNow,
  translateConversationMessage,
} from "./inbox-client"

describe("Unibox email client", () => {
  it("loads live conversations from the configured API base", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true, conversations: [] }), { status: 200 }))
    const result = await listLiveConversations({ apiBaseUrl: "http://127.0.0.1:5174/", fetch: fetchSpy })

    expect(result).toEqual({ ok: true, conversations: [] })
    expect(fetchSpy).toHaveBeenCalledWith("http://127.0.0.1:5174/api/v1/conversations", { method: "GET" })
  })

  it("requests one visible category without accepting arbitrary filters", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      conversations: [],
      counts: {
        all_valid: 0, customer_buyer: 0, qualified_prospect: 0, uncertain: 0,
        unreadCount: 0, averageFirstResponseMinutes: null,
      },
    }), { status: 200 }))

    await listLiveConversations({
      category: "customer_buyer",
      apiBaseUrl: "http://127.0.0.1:5174/",
      fetch: fetchSpy,
    })

    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:5174/api/v1/conversations?category=customer_buyer",
      { method: "GET" },
    )
  })

  it("returns a usable error when polling or manual sync loses the server", async () => {
    const failingFetch = vi.fn(async () => { throw new Error("socket closed") })

    await expect(listLiveConversations({ fetch: failingFetch })).resolves.toEqual({
      ok: false,
      error: { message: "无法连接邮件服务，请确认服务正在运行后重试。" },
    })
    await expect(syncEmailNow({ fetch: failingFetch })).resolves.toEqual({
      ok: false,
      error: { message: "无法连接邮件服务，请确认服务正在运行后重试。" },
    })
  })

  it("returns classify-first synchronization counters", async () => {
    const summaries = [{
      accountId: "account-1",
      accepted: 2,
      uncertain: 1,
      excluded: 3,
      duplicate: 4,
      failed: 0,
    }]
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      summaries,
    }), { status: 200 }))

    const result = await syncEmailNow({ fetch: fetchSpy })

    expect(result).toEqual({ ok: true, summaries })
    if (result.ok) expect(result.summaries[0].accepted).toBe(2)
  })

  it("requests an AI draft for the selected conversation", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      draft: {
        intent: "要资料",
        confidence: 0.9,
        language: "English",
        aiNote: "Catalog requested.",
        paragraphs: ["I can help."],
        evidence: [],
      },
    }), { status: 200 }))

    const result = await generateConversationDraft("conversation/1", {
      apiBaseUrl: "http://aivoya.test",
      fetch: fetchSpy,
    })

    expect(result.ok).toBe(true)
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://aivoya.test/api/v1/conversations/conversation%2F1/draft",
      { method: "POST" },
    )
  })

  it("submits an idempotent manual sales-category change", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      conversation: {
        id: "conversation/1",
        salesCategory: "qualified_prospect",
        leadId: "lead-1",
        salesClassificationConfidence: 0.42,
      },
    }), { status: 200 }))

    const result = await setConversationSalesCategory({
      conversationId: "conversation/1",
      salesCategory: "qualified_prospect",
      reason: "human_review",
      idempotencyKey: "manual-review-1",
    }, {
      apiBaseUrl: "http://aivoya.test",
      fetch: fetchSpy,
    })

    expect(result).toMatchObject({ ok: true, conversation: { leadId: "lead-1" } })
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://aivoya.test/api/v1/conversations/conversation%2F1/sales-category",
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "manual-review-1",
        },
        body: JSON.stringify({
          salesCategory: "qualified_prospect",
          reason: "human_review",
        }),
      },
    )
  })

  it("requests a message translation and patches per-user conversation state", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))

    await translateConversationMessage("conversation/1", "message/1", "zh-CN", {
      apiBaseUrl: "http://aivoya.test",
      fetch: fetchSpy,
    })
    await setConversationState("conversation/1", { starred: true, read: false }, {
      apiBaseUrl: "http://aivoya.test",
      fetch: fetchSpy,
    })

    expect(fetchSpy).toHaveBeenNthCalledWith(1,
      "http://aivoya.test/api/v1/conversations/conversation%2F1/messages/message%2F1/translate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLanguage: "zh-CN" }),
      },
    )
    expect(fetchSpy).toHaveBeenNthCalledWith(2,
      "http://aivoya.test/api/v1/conversations/conversation%2F1/state",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ starred: true, read: false }),
      },
    )
  })
})
