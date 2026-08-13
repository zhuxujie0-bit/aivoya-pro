import { describe, expect, it } from "vitest"
import {
  approveLinkedInOutreach,
  getLinkedInStatus,
  listLinkedInOutreach,
  rejectLinkedInOutreach,
  saveLinkedInAccount,
  testLinkedInAccount,
} from "./client"

describe("linkedin client", () => {
  it("returns a usable error when the LinkedIn API request is interrupted", async () => {
    const result = await testLinkedInAccount(
      { email: "sales@example.com", password: "secret" },
      {
        fetch: async () => {
          throw new TypeError("Failed to fetch")
        },
      },
    )

    expect(result).toEqual({
      ok: false,
      error: {
        message: "无法连接 LinkedIn 服务，请确认服务正在运行后重试。",
      },
    })
  })

  it("requests the status endpoint with GET and JSON headers", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const result = await getLinkedInStatus({
      apiBaseUrl: "https://api.example.com/",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} })
        return new Response(JSON.stringify({
          ok: true,
          status: { configured: false, health: "not_configured", sidecar: "down" },
        }))
      },
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe("https://api.example.com/api/v1/linkedin/status")
    expect(calls[0]?.init.method).toBe("GET")
    expect((calls[0]?.init.headers as Record<string, string>)["Content-Type"]).toBe("application/json")
    expect(result.ok).toBe(true)
  })

  it("posts credentials as JSON when saving the account", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const result = await saveLinkedInAccount(
      { email: "sales@example.com", password: "secret", dailyLimit: 40 },
      {
        apiBaseUrl: "",
        fetch: async (url, init) => {
          calls.push({ url: String(url), init: init ?? {} })
          return new Response(JSON.stringify({
            ok: true,
            account: { id: "acc-1", email: "sales@example.com", dailyLimit: 40 },
          }))
        },
      },
    )

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe("/api/v1/linkedin/account")
    expect(calls[0]?.init.method).toBe("POST")
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      email: "sales@example.com",
      password: "secret",
      dailyLimit: 40,
    })
    expect(result.ok).toBe(true)
  })

  it("lists outreach items with GET", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const result = await listLinkedInOutreach({
      apiBaseUrl: "",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} })
        return new Response(JSON.stringify({
          ok: true,
          items: [{
            id: "outreach-1",
            conversationId: "conv-1",
            contactName: "Morgan Chen",
            profileRef: "https://www.linkedin.com/in/morgan-chen",
            kind: "invite",
            text: "您好，方便连接吗？",
            status: "pending-approval",
            createdAt: "2026-08-03T00:00:00.000Z",
          }],
        }))
      },
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe("/api/v1/linkedin/outreach")
    expect(calls[0]?.init.method).toBe("GET")
    expect(result.ok && result.items[0]?.status).toBe("pending-approval")
  })

  it("posts to the approve endpoint for an outreach item", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const result = await approveLinkedInOutreach("outreach-1", {
      apiBaseUrl: "",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} })
        return new Response(JSON.stringify({ ok: true, outreach: { id: "outreach-1", status: "sent" } }))
      },
    })

    expect(calls[0]?.url).toBe("/api/v1/linkedin/outreach/outreach-1/approve")
    expect(calls[0]?.init.method).toBe("POST")
    expect(result.ok).toBe(true)
  })

  it("posts to the reject endpoint and surfaces cap/challenge messages", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const rejected = await rejectLinkedInOutreach("outreach-1", {
      apiBaseUrl: "",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} })
        return new Response(JSON.stringify({ ok: true }))
      },
    })
    expect(calls[0]?.url).toBe("/api/v1/linkedin/outreach/outreach-1/reject")
    expect(rejected.ok).toBe(true)

    const capped = await approveLinkedInOutreach("outreach-2", {
      apiBaseUrl: "",
      fetch: async () => new Response(JSON.stringify({
        ok: false,
        error: { message: "今日 LinkedIn 发送额度已用完，请明日再发送。" },
      }), { status: 429 }),
    })
    expect(capped.ok).toBe(false)
    if (!capped.ok) expect(capped.error.message).toContain("额度已用完")
  })
})
