import { describe, expect, it } from "vitest"

import {
  createEmailServerContext,
  createInMemoryEmailRepository,
  handleEmailApiRequest,
  isEmailApiPath,
  type EmailTransportFactory,
} from "./email-api"

function apiRequest(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

describe("email API runtime", () => {
  it("matches only email account, campaign send, and conversation reply paths", () => {
    expect(isEmailApiPath("/api/v1/channel-accounts")).toBe(true)
    expect(isEmailApiPath("/api/v1/channel-accounts/test")).toBe(true)
    expect(isEmailApiPath("/api/v1/campaigns/campaign-1/send-now")).toBe(true)
    expect(isEmailApiPath("/api/v1/conversations/conversation-1/reply")).toBe(true)
    expect(isEmailApiPath("/api/v1/search-jobs")).toBe(false)
    expect(isEmailApiPath("/api/v1/channel-accounting")).toBe(false)
  })

  it("tests and saves an SMTP account without exposing credentials", async () => {
    const repository = createInMemoryEmailRepository()
    const context = createEmailServerContext({
      repository,
      now: () => new Date("2026-07-29T08:00:00.000Z"),
      transportFactory: successTransportFactory(),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })

    const response = await handleEmailApiRequest(apiRequest("/api/v1/channel-accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerId: "custom-smtp",
        email: "sales@example.com",
        authSecret: "smtp-secret",
        smtpHost: "smtp.example.com",
        smtpPort: 465,
        imapHost: "imap.example.com",
        imapPort: 993,
      }),
    }), context)

    const body = await response.json() as { ok: boolean; connection: Record<string, unknown> }
    expect(response.status).toBe(201)
    expect(body.ok).toBe(true)
    expect(body.connection.email).toBe("sales@example.com")
    expect(body.connection).not.toHaveProperty("encryptedSecret")
    expect(await repository.getConnectedChannelAccount("default", undefined)).toMatchObject({
      email: "sales@example.com",
      encryptedSecret: expect.not.stringContaining("smtp-secret") as unknown,
    })
  })

  it("reports an SMTP authentication rejection without exposing provider details", async () => {
    const authenticationError = Object.assign(new Error("535 Authentication failed for smtp-secret"), {
      code: "EAUTH",
      command: "AUTH PLAIN",
      responseCode: 535,
    })
    const context = createEmailServerContext({
      repository: createInMemoryEmailRepository(),
      transportFactory: () => ({
        async verify() {
          throw authenticationError
        },
        async sendMail() {
          throw authenticationError
        },
      }),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })

    const response = await handleEmailApiRequest(apiRequest("/api/v1/channel-accounts/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerId: "alibaba-mail",
        email: "sales@example.com",
        authSecret: "smtp-secret",
      }),
    }), context)

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      ok: false,
      error: {
        message: "邮箱服务器拒绝登录。请确认邮箱地址、第三方客户端安全密码和 SMTP 权限。",
      },
    })
  })

  it("sends a campaign email once and records the outbound conversation", async () => {
    const sent: Array<{ to?: string; subject?: string; text?: string }> = []
    const repository = createInMemoryEmailRepository()
    const context = createEmailServerContext({
      repository,
      now: () => new Date("2026-07-29T08:00:00.000Z"),
      transportFactory: successTransportFactory(sent),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })

    await handleEmailApiRequest(apiRequest("/api/v1/channel-accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerId: "custom-smtp",
        email: "sales@example.com",
        authSecret: "smtp-secret",
        smtpHost: "smtp.example.com",
        smtpPort: 465,
      }),
    }), context)

    const first = await handleEmailApiRequest(apiRequest("/api/v1/campaigns/campaign-1/send-now", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "campaign-1-buyer-1-step-1" },
      body: JSON.stringify({
        campaignName: "美国 HVAC 首轮触达",
        subject: "{{company}} supplier option",
        body: "Hi {{firstName}}, can I send details to {{company}}?",
        recipients: [{
          leadId: "lead-1",
          email: "mary@example.com",
          fullName: "Mary Chen",
          company: "Example Supply",
        }],
      }),
    }), context)
    const second = await handleEmailApiRequest(apiRequest("/api/v1/campaigns/campaign-1/send-now", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "campaign-1-buyer-1-step-1" },
      body: JSON.stringify({
        campaignName: "美国 HVAC 首轮触达",
        subject: "{{company}} supplier option",
        body: "Hi {{firstName}}, can I send details to {{company}}?",
        recipients: [{
          leadId: "lead-1",
          email: "mary@example.com",
          fullName: "Mary Chen",
          company: "Example Supply",
        }],
      }),
    }), context)

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(await first.json()).toMatchObject({ ok: true, summary: { sent: 1, skipped: 0, failed: 0, duplicate: false } })
    expect(await second.json()).toMatchObject({ ok: true, summary: { sent: 0, skipped: 0, failed: 0, duplicate: true } })
    expect(sent).toEqual([{
      to: "mary@example.com",
      subject: "Example Supply supplier option",
      text: "Hi Mary, can I send details to Example Supply?",
    }])
    expect(await repository.listMessages("default")).toHaveLength(1)
  })

  it("excludes linkedin provider accounts from email account listing and sender selection", async () => {
    const repository = createInMemoryEmailRepository()
    await repository.upsertChannelAccount("default", {
      provider: "linkedin",
      email: "linkedin-user@example.com",
      displayName: "LinkedIn",
      authMode: "password",
      smtpHost: "",
      smtpPort: 0,
      imapHost: "",
      imapPort: 0,
      security: "ssl",
      username: "linkedin-user@example.com",
      encryptedSecret: "secret",
      dailyLimit: 40,
      minDelayMinutes: 6,
      replySyncEnabled: false,
      lastTestAt: new Date("2026-08-03T00:00:00Z"),
    })

    expect(await repository.listChannelAccounts("default")).toHaveLength(0)
    expect(await repository.getConnectedChannelAccount("default", undefined)).toBeNull()
  })

  it("surfaces a provider conflict as 400 with the conflict message", async () => {
    const repository = createInMemoryEmailRepository()
    const { AccountProviderConflictError } = await import("./linkedin-api")
    const guarded = {
      ...repository,
      async upsertChannelAccount() {
        throw new AccountProviderConflictError("该邮箱已用于 LinkedIn 触达通道，请使用其他邮箱。")
      },
    }
    const context = createEmailServerContext({
      repository: guarded,
      now: () => new Date("2026-07-29T08:00:00.000Z"),
      transportFactory: successTransportFactory(),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })

    const response = await handleEmailApiRequest(apiRequest("/api/v1/channel-accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerId: "custom-smtp",
        email: "shared@example.com",
        authSecret: "smtp-secret",
        smtpHost: "smtp.example.com",
        smtpPort: 465,
      }),
    }), context)

    expect(response.status).toBe(400)
    const body = await response.json() as { ok: boolean; error: { message: string } }
    expect(body.ok).toBe(false)
    expect(body.error.message).toBe("该邮箱已用于 LinkedIn 触达通道，请使用其他邮箱。")
  })

  it("records an approved email reply in the selected live conversation", async () => {
    const repository = createInMemoryEmailRepository()
    const context = createEmailServerContext({
      repository,
      now: () => new Date("2026-07-29T09:00:00.000Z"),
      transportFactory: successTransportFactory(),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })
    await handleEmailApiRequest(apiRequest("/api/v1/channel-accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerId: "alibaba-mail",
        email: "winston@szyqai.com",
        authSecret: "smtp-secret",
      }),
    }), context)

    const response = await handleEmailApiRequest(apiRequest("/api/v1/conversations/live-conversation-1/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "live-reply-1" },
      body: JSON.stringify({
        subject: "Re: Catalog request",
        body: "I can share the catalog.",
        recipients: [{ email: "postmaster@szyqai.com", fullName: "Postmaster", company: "SZYQAI" }],
      }),
    }), context)

    expect(response.status).toBe(200)
    expect(await repository.listMessages("default")).toEqual([
      expect.objectContaining({ conversationId: "live-conversation-1" }),
    ])
  })
})

function successTransportFactory(sent: Array<{ to?: string; subject?: string; text?: string }> = []): EmailTransportFactory {
  return () => ({
    async verify() {
      return undefined
    },
    async sendMail(message) {
      sent.push({
        to: Array.isArray(message.to) ? message.to.join(",") : message.to,
        subject: message.subject,
        text: message.text,
      })
      return { messageId: `message-${sent.length}` }
    },
  })
}
