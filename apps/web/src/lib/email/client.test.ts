import { describe, expect, it, vi } from "vitest"
import {
  listEmailProviderPresets,
  sendConversationEmailReply,
  sendConversationReply,
  testChannelAccount,
} from "./client"

describe("email client", () => {
  it("loads the server-owned email provider capability matrix", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      providers: [{
        id: "outlook",
        label: "Outlook / Microsoft 365",
        smtp: { host: "smtp.office365.com", port: 587, security: "starttls" },
        imap: { host: "outlook.office365.com", port: 993 },
        authMode: "app-password",
        status: "unsupported",
        instructions: "暂不支持，需 OAuth。",
        dailyLimit: 40,
        minDelayMinutes: 6,
      }],
    })))

    const result = await listEmailProviderPresets({ fetch })

    expect(fetch).toHaveBeenCalledWith("/api/v1/channel-accounts/providers", expect.objectContaining({ method: "GET" }))
    expect(result.providers?.[0]).toMatchObject({ id: "outlook", status: "unsupported" })
  })

  it("returns a usable error when the email API request is interrupted", async () => {
    const result = await testChannelAccount({
      providerId: "alibaba-mail",
      email: "sales@example.com",
      authSecret: "app-password",
    }, {
      fetch: async () => {
        throw new TypeError("Failed to fetch")
      },
    })

    expect(result).toEqual({
      ok: false,
      error: {
        message: "无法连接邮件服务，请确认服务正在运行后重试。",
      },
    })
  })

  it("preserves the server-owned mailbox error code for UI handling", async () => {
    const result = await testChannelAccount({
      providerId: "alibaba-mail",
      email: "sales@example.com",
      authSecret: "app-password",
    }, {
      fetch: async () => new Response(JSON.stringify({
        ok: false,
        error: {
          code: "EMAIL_AUTHENTICATION_FAILED",
          message: "邮箱服务器拒绝登录。请确认邮箱地址、第三方客户端安全密码和 SMTP 权限。",
        },
      }), { status: 400 }),
    })

    expect(result.error?.code).toBe("EMAIL_AUTHENTICATION_FAILED")
  })

  it("keeps the email reply export compatible while using multipart for attachments", async () => {
    const requests: RequestInit[] = []
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(init ?? {})
      return new Response(JSON.stringify({
        ok: true,
        summary: { sent: 1, skipped: 0, failed: 0, duplicate: false },
      }))
    })
    const input = {
      conversationId: "conversation-1",
      subject: "Re: Quote",
      body: "",
      recipients: [{ email: "buyer@example.com", fullName: "Buyer", company: "Buyer Co" }],
      attachments: [new File([new Uint8Array([1, 2, 3])], "quote.pdf", { type: "application/pdf" })],
      channelAccountId: "forged-account",
    }

    await sendConversationReply(input, { fetch, idempotencyKey: "reply-1" })
    await sendConversationEmailReply({ ...input, attachments: undefined }, { fetch })

    expect(requests[0].body).toBeInstanceOf(FormData)
    expect(requests[0].headers).toEqual({ "Idempotency-Key": "reply-1" })
    expect((requests[0].body as FormData).getAll("attachments")).toHaveLength(1)
    expect(String((requests[0].body as FormData).get("payload"))).not.toContain("forged-account")
    expect(requests[1].headers).toEqual({ "Content-Type": "application/json" })
  })

  it("exposes every durable conversation reply status", async () => {
    const result = await sendConversationReply({
      conversationId: "conversation-1",
      subject: "",
      body: "Reply",
      recipients: [],
    }, {
      fetch: async () => new Response(JSON.stringify({
        ok: false,
        channel: "whatsapp",
        status: "manual-review",
        error: { message: "Review required" },
      }), { status: 409 }),
    })

    const status: NonNullable<typeof result.status> = "manual-review"
    expect(status).toBe("manual-review")
    expect(result.status).toBe("manual-review")
  })
})
