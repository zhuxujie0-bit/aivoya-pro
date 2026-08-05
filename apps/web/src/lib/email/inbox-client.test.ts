import { describe, expect, it, vi } from "vitest"

import { generateConversationDraft, listLiveConversations, syncEmailNow } from "./inbox-client"

describe("Unibox email client", () => {
  it("loads live conversations from the configured API base", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true, conversations: [] }), { status: 200 }))
    const result = await listLiveConversations({ apiBaseUrl: "http://127.0.0.1:5174/", fetch: fetchSpy })

    expect(result).toEqual({ ok: true, conversations: [] })
    expect(fetchSpy).toHaveBeenCalledWith("http://127.0.0.1:5174/api/v1/conversations", { method: "GET" })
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
})
