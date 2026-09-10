import { describe, expect, it, vi } from "vitest"
import type { IncomingMessage } from "node:http"
import { Readable } from "node:stream"
import nodemailer from "nodemailer"

import {
  createEmailServerContext,
  createInMemoryEmailRepository,
  createNodemailerTransport,
  handleEmailApiRequest as handleEmailApiRequestRaw,
  isEmailApiPath,
  type EmailSendMailInput,
  type EmailTransportFactory,
} from "./email-api"
import { encryptEmailSecret, type ChannelAccountRecord } from "./email-service"
import type { RequestActor } from "./request-actor"
import { WhatsAppSendConflictError } from "./whatsapp-prisma-repository"
import {
  registerStagedConversationReply,
  stageConversationReplyMultipart,
} from "./conversation-reply-multipart"

function apiRequest(path: string, init: RequestInit = {}) {
  return new Request(`https://aivoya.test${path}`, init)
}

function handleEmailApiRequest(
  request: Request,
  context: Parameters<typeof handleEmailApiRequestRaw>[1],
  actor: RequestActor = adminActor(),
) {
  return handleEmailApiRequestRaw(request, context, actor)
}

describe("email API runtime", () => {
  it.each(["completed", "pending", "manual-review"] as const)("honors pre-queue %s batch journals with explicit and default keys", async state => {
    for (const explicit of [true, false]) {
      const repository = createInMemoryEmailRepository()
      const sent: Array<{ to?: string }> = []
      const context = createEmailServerContext({ repository, now: () => new Date("2026-09-10T01:00:00Z"), transportFactory: successTransportFactory(sent), env: { EMAIL_CREDENTIAL_KEY: "test-key" } })
      await connectAccount(context)
      const recipients = [{ email: "one@example.com", fullName: "One", company: "One" }, { email: "two@example.com", fullName: "Two", company: "Two" }]
      const key = explicit ? "legacy-batch-123" : "campaign:legacy-campaign:one@example.com,two@example.com"
      await repository.saveSendIdempotency("default", key, state, context.now())
      const response = await handleEmailApiRequest(apiRequest("/api/v1/campaigns/legacy-campaign/send-now", { method: "POST", headers: { "Content-Type": "application/json", ...(explicit ? { "Idempotency-Key": key } : {}) }, body: JSON.stringify({ subject: "Approved", body: "Approved body", recipients }) }), context)
      expect(await response.json()).toMatchObject(state === "completed" ? { ok: true, summary: { sent: 0, duplicate: true } } : { ok: false })
      expect(sent).toEqual([])
      expect(await context.campaignQueue.due(context.now(), 25)).toEqual([])
    }
  })
  it("paces two authorized campaign recipients instead of bursting at one timestamp", async () => {
    const repository = createInMemoryEmailRepository()
    const sentAt: number[] = []
    const context = createEmailServerContext({ repository, now: () => new Date("2026-09-10T01:00:00Z"),
      transportFactory: () => ({ verify: async () => true, sendMail: async () => { sentAt.push(Date.parse("2026-09-10T01:00:00Z")); return {} } }),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })
    await connectAccount(context)
    await handleEmailApiRequest(apiRequest("/api/v1/campaigns/campaign-1/send-now", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject: "Hello", body: "Approved", recipients: [
        { email: "one@example.com", fullName: "One", company: "One" },
        { email: "two@example.com", fullName: "Two", company: "Two" },
      ] }),
    }), context)
    expect(sentAt).toEqual([Date.parse("2026-09-10T01:00:00Z")])
  })
  it("matches only email account, campaign send, and conversation reply paths", () => {
    expect(isEmailApiPath("/api/v1/channel-accounts")).toBe(true)
    expect(isEmailApiPath("/api/v1/channel-accounts/test")).toBe(true)
    expect(isEmailApiPath("/api/v1/campaigns/campaign-1/send-now")).toBe(true)
    expect(isEmailApiPath("/api/v1/conversations/conversation-1/reply")).toBe(true)
    expect(isEmailApiPath("/api/v1/search-jobs")).toBe(false)
    expect(isEmailApiPath("/api/v1/channel-accounting")).toBe(false)
  })

  it("returns the server-owned provider matrix", async () => {
    const response = await handleEmailApiRequest(
      apiRequest("/api/v1/channel-accounts/providers"),
      createEmailServerContext(),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      ok: true,
      providers: [
        { id: "alibaba-mail", status: "supported", authMode: "app-password" },
        { id: "tencent-exmail", status: "supported", authMode: "app-password" },
        { id: "tencent-qq-mail", status: "supported", authMode: "app-password" },
        { id: "netease-mail", status: "supported", authMode: "app-password" },
        { id: "gmail", status: "supported", authMode: "app-password" },
        { id: "outlook", status: "unsupported", authMode: "app-password" },
        { id: "custom-smtp", status: "supported", authMode: "app-password" },
      ],
    })
  })

  it("binds account list, save, and send to the actor tenant", async () => {
    const repository = createInMemoryEmailRepository()
    const sent: Array<{ to?: string }> = []
    const context = createEmailServerContext({
      repository,
      transportFactory: successTransportFactory(sent),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })
    const tenantBAccount = await repository.upsertChannelAccount("tenant-b", {
      provider: "custom-smtp",
      email: "tenant-b@example.com",
      displayName: "Tenant B",
      authMode: "app-password",
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      imapHost: "",
      imapPort: null,
      security: "ssl",
      username: "tenant-b@example.com",
      encryptedSecret: encryptEmailSecret("secret", "test-key"),
      dailyLimit: 40,
      minDelayMinutes: 6,
      replySyncEnabled: false,
      lastTestAt: new Date("2026-09-03T00:00:00Z"),
    })

    const list = await handleEmailApiRequest(
      apiRequest("/api/v1/channel-accounts"),
      context,
      adminActor("tenant-a"),
    )
    expect(await list.json()).toMatchObject({ ok: true, connections: [] })

    const send = await handleEmailApiRequest(apiRequest("/api/v1/campaigns/campaign-a/send-now", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "tenant-bound-send" },
      body: JSON.stringify({
        channelAccountId: tenantBAccount.id,
        subject: "Hello",
        body: "Tenant isolation",
        recipients: [{ email: "buyer@example.com", fullName: "Buyer", company: "Buyer Co" }],
      }),
    }), context, adminActor("tenant-a"))
    expect(send.status).toBe(503)
    expect(await send.clone().json()).toMatchObject({ ok: false, sent: false, status: "failed", error: { code: "EMAIL_ACCOUNT_NOT_CONNECTED" } })
    expect(sent).toHaveLength(0)

    await handleEmailApiRequest(apiRequest("/api/v1/channel-accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerId: "custom-smtp",
        email: "tenant-a@example.com",
        authSecret: "smtp-secret",
        smtpHost: "smtp.example.com",
        smtpPort: 465,
      }),
    }), context, adminActor("tenant-a"))
    expect(await repository.listChannelAccounts("tenant-a")).toHaveLength(1)
    expect(await repository.listChannelAccounts("tenant-b")).toHaveLength(1)
  })

  it("returns stable safe codes for unsupported providers and forbidden endpoints", async () => {
    const unsupported = await handleEmailApiRequest(apiRequest("/api/v1/channel-accounts/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerId: "outlook", email: "sales@example.com", authSecret: "secret" }),
    }), createEmailServerContext({ transportFactory: successTransportFactory() }))
    expect(await unsupported.json()).toMatchObject({
      ok: false,
      error: { code: "email_provider_unsupported", message: expect.stringContaining("OAuth") },
    })

    const forbidden = await handleEmailApiRequest(apiRequest("/api/v1/channel-accounts/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerId: "custom-smtp",
        email: "sales@example.com",
        authSecret: "secret",
        smtpHost: "localhost",
        smtpPort: 587,
        security: "starttls",
      }),
    }), createEmailServerContext({ env: { EMAIL_CREDENTIAL_KEY: "test-key" } }))
    expect(await forbidden.json()).toEqual({
      ok: false,
      error: {
        code: "email_endpoint_not_allowed",
        message: "邮件服务器地址不允许连接本机、内网或保留网络。",
      },
    })
  })

  it("pins validated DNS and requires TLS for STARTTLS transports", async () => {
    const verify = vi.fn(async () => undefined)
    const createTransport = vi.spyOn(nodemailer, "createTransport").mockReturnValue({
      verify,
      sendMail: vi.fn(),
    } as never)
    const connection = smtpAccount({ security: "starttls", smtpPort: 587 })
    try {
      await createNodemailerTransport(
        connection,
        "test-key",
        async () => [{ address: "93.184.216.34", family: 4 }],
      ).verify()
      expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({
        host: "93.184.216.34",
        port: 587,
        secure: false,
        requireTLS: true,
        tls: { servername: "smtp.example.com" },
      }))
      expect(verify).toHaveBeenCalledOnce()
    } finally {
      createTransport.mockRestore()
    }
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
        code: "EMAIL_AUTHENTICATION_FAILED",
        message: "邮箱服务器拒绝登录。请确认邮箱地址、第三方客户端安全密码和 SMTP 权限。",
      },
    })
  })

  it("marks the tenant account as errored when SMTP authentication fails during send", async () => {
    const repository = createInMemoryEmailRepository()
    await repository.upsertChannelAccount("tenant-a", {
      provider: "custom-smtp",
      email: "sales@example.com",
      displayName: "Sales",
      authMode: "app-password",
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      imapHost: "",
      imapPort: null,
      security: "ssl",
      username: "sales@example.com",
      encryptedSecret: encryptEmailSecret("secret", "test-key"),
      dailyLimit: 40,
      minDelayMinutes: 6,
      replySyncEnabled: false,
      lastTestAt: new Date("2026-09-03T00:00:00Z"),
    })
    const authenticationError = Object.assign(new Error("provider response contains secret"), {
      code: "EAUTH",
      responseCode: 535,
    })
    const context = createEmailServerContext({
      repository,
      transportFactory: () => ({
        async verify() { return undefined },
        async sendMail() { throw authenticationError },
      }),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })

    const response = await handleEmailApiRequest(apiRequest("/api/v1/campaigns/campaign-auth/send-now", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: "Hello",
        body: "Message",
        recipients: [{ email: "buyer@example.com", fullName: "Buyer", company: "Buyer Co" }],
      }),
    }), context, adminActor("tenant-a"))
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toMatchObject({
      ok: false,
      sent: false,
      status: "failed",
      error: {
        code: "EMAIL_AUTHENTICATION_FAILED",
        message: "邮箱服务器拒绝登录。请确认邮箱地址、第三方客户端安全密码和 SMTP 权限。",
      },
    })
    await expect(repository.listChannelAccounts("tenant-a")).resolves.toEqual([
      expect.objectContaining({
        status: "error",
        lastError: "EMAIL_AUTHENTICATION_FAILED",
      }),
    ])
    await expect(repository.getConnectedChannelAccount("tenant-a", undefined)).resolves.toBeNull()
    await expect(repository.listMessages("tenant-a")).resolves.toHaveLength(0)
    expect(JSON.stringify(body)).not.toContain("provider response contains secret")
  })

  it("keeps a connected account and credential when SMTP is temporarily unavailable", async () => {
    const repository = createInMemoryEmailRepository()
    await repository.upsertChannelAccount("tenant-a", {
      provider: "custom-smtp",
      email: "sales@example.com",
      displayName: "Sales",
      authMode: "app-password",
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      imapHost: "",
      imapPort: null,
      security: "ssl",
      username: "sales@example.com",
      encryptedSecret: encryptEmailSecret("secret", "test-key"),
      dailyLimit: 40,
      minDelayMinutes: 6,
      replySyncEnabled: false,
      lastTestAt: new Date("2026-09-03T00:00:00Z"),
    })
    const connectionError = Object.assign(new Error("connection reset by peer"), { code: "ECONNRESET" })
    const context = createEmailServerContext({
      repository,
      transportFactory: () => ({
        async verify() { return undefined },
        async sendMail() { throw connectionError },
      }),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })

    const response = await handleEmailApiRequest(apiRequest("/api/v1/campaigns/campaign-network/send-now", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: "Hello",
        body: "Message",
        recipients: [{ email: "buyer@example.com", fullName: "Buyer", company: "Buyer Co" }],
      }),
    }), context, adminActor("tenant-a"))
    const body = await response.json()
    const account = (await repository.listChannelAccounts("tenant-a"))[0]

    expect(response.status).toBe(503)
    expect(body).toMatchObject({
      ok: false,
      sent: false,
      status: "manual-review",
      error: { code: "EMAIL_CONNECTION_TEMPORARILY_UNAVAILABLE" },
    })
    expect(account).toMatchObject({ status: "connected", lastError: null })
    expect(account?.encryptedSecret).toBeTruthy()
  })

  it("restores an errored account after a successful save", async () => {
    const repository = createInMemoryEmailRepository()
    await repository.upsertChannelAccount("tenant-a", {
      provider: "custom-smtp",
      email: "sales@example.com",
      displayName: "Sales",
      authMode: "app-password",
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      imapHost: "",
      imapPort: null,
      security: "ssl",
      username: "sales@example.com",
      encryptedSecret: encryptEmailSecret("old-secret", "test-key"),
      dailyLimit: 40,
      minDelayMinutes: 6,
      replySyncEnabled: false,
      lastTestAt: new Date("2026-09-03T00:00:00Z"),
      status: "error",
      lastError: "EMAIL_AUTHENTICATION_FAILED",
    })
    const context = createEmailServerContext({
      repository,
      transportFactory: successTransportFactory(),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })

    const response = await handleEmailApiRequest(apiRequest("/api/v1/channel-accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerId: "custom-smtp",
        email: "sales@example.com",
        authSecret: "new-secret",
        smtpHost: "smtp.example.com",
        smtpPort: 465,
      }),
    }), context, adminActor("tenant-a"))

    expect(response.status).toBe(201)
    await expect(repository.getConnectedChannelAccount("tenant-a", undefined)).resolves.toMatchObject({
      status: "connected",
      lastError: null,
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
    const sent: EmailSendMailInput[] = []
    const context = createEmailServerContext({
      repository,
      now: () => new Date("2026-07-29T09:00:00.000Z"),
      transportFactory: () => ({
        async verify() { return undefined },
        async sendMail(message) {
          sent.push(message)
          return { messageId: "reply-message-1" }
        },
      }),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
      conversationRepository: replyRepository(emailConversation()),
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
        recipients: [{ leadId: "forged-lead", email: "attacker@example.com", fullName: "Attacker", company: "Forged Co" }],
      }),
    }), context, salesActor())

    expect(response.status).toBe(200)
    expect(sent).toEqual([expect.objectContaining({ to: "postmaster@szyqai.com" })])
    expect(await repository.listMessages("default")).toEqual([
      expect.objectContaining({ conversationId: "live-conversation-1", leadId: "lead-1" }),
    ])
  })

  it("returns conversation_recipient_missing without calling SMTP when the stored email is invalid", async () => {
    const sendMail = vi.fn(async () => ({ messageId: "must-not-send" }))
    const context = createEmailServerContext({
      repository: createInMemoryEmailRepository(),
      transportFactory: () => ({ async verify() {}, sendMail }),
      conversationRepository: replyRepository({ ...emailConversation(), customerHandle: "missing" }),
    })

    const response = await handleEmailApiRequest(apiRequest("/api/v1/conversations/live-conversation-1/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: "Re: Catalog request",
        body: "I can share the catalog.",
        recipients: [{ email: "attacker@example.com", fullName: "Attacker", company: "Forged Co" }],
      }),
    }), context, salesActor())

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      ok: false,
      error: { code: "conversation_recipient_missing", message: "该会话没有可用邮箱" },
    })
    expect(sendMail).not.toHaveBeenCalled()
  })

  it("does not let forged recipients change the server-derived reply idempotency key", async () => {
    const repository = createInMemoryEmailRepository()
    const sent: EmailSendMailInput[] = []
    const context = createEmailServerContext({
      repository,
      transportFactory: () => ({
        async verify() {},
        async sendMail(message) { sent.push(message); return { messageId: "reply-message-1" } },
      }),
      conversationRepository: replyRepository(emailConversation()),
    })
    await connectAccount(context)
    const requestFor = (email: string) => apiRequest("/api/v1/conversations/live-conversation-1/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: "Re: Catalog request",
        body: "I can share the catalog.",
        recipients: [{ email, fullName: "Forged", company: "Forged Co" }],
      }),
    })

    const first = await handleEmailApiRequest(requestFor("attacker-a@example.com"), context, salesActor())
    const second = await handleEmailApiRequest(requestFor("attacker-b@example.com"), context, salesActor())

    expect(first.status).toBe(200)
    expect(await second.json()).toMatchObject({ ok: true, summary: { duplicate: true } })
    expect(sent).toEqual([expect.objectContaining({ to: "postmaster@szyqai.com" })])
  })

  it("keeps email attachment replies synchronous and idempotent on the stored account", async () => {
    const repository = createInMemoryEmailRepository()
    const sent: EmailSendMailInput[] = []
    const context = createEmailServerContext({
      repository,
      now: () => new Date("2026-07-31T05:00:00.000Z"),
      transportFactory: () => ({
        async verify() { return undefined },
        async sendMail(message) {
          sent.push(message)
          return { messageId: "multipart-message-1" }
        },
      }),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
      conversationRepository: replyRepository(emailConversation()),
    })
    await connectAccount(context)

    const first = await handleEmailApiRequest(apiRequest("/api/v1/conversations/live-conversation-1/reply", {
      method: "POST",
      headers: { "Idempotency-Key": "multipart-reply-1" },
      body: replyForm(),
    }), context, salesActor())
    const second = await handleEmailApiRequest(apiRequest("/api/v1/conversations/live-conversation-1/reply", {
      method: "POST",
      headers: { "Idempotency-Key": "multipart-reply-1" },
      body: replyForm(),
    }), context, salesActor())

    expect(first.status).toBe(200)
    expect(await second.json()).toMatchObject({
      ok: true,
      summary: { sent: 0, duplicate: true },
    })
    expect(sent).toEqual([
      expect.objectContaining({
        to: "postmaster@szyqai.com",
        text: "",
        attachments: [{
          filename: "quote.pdf",
          contentType: "application/pdf",
          content: Buffer.from([1, 2, 3]),
        }],
      }),
    ])
    expect(await repository.listMessages("default")).toEqual([
      expect.objectContaining({
        conversationId: "live-conversation-1",
        attachments: [{
          fileName: "quote.pdf",
          mimeType: "application/pdf",
          size: 3,
        }],
      }),
    ])
  })

  it("sends staged reply attachments by path without copying them into a Buffer", async () => {
    const repository = createInMemoryEmailRepository()
    const sent: EmailSendMailInput[] = []
    const context = createEmailServerContext({
      repository,
      transportFactory: () => ({
        async verify() { return undefined },
        async sendMail(message) {
          sent.push(message)
          return { messageId: "staged-message-1" }
        },
      }),
      conversationRepository: replyRepository(emailConversation()),
    })
    await connectAccount(context)
    const boundary = "staged-api-test"
    const incoming = Readable.from([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n`
        + JSON.stringify({
          subject: "Re: Catalog",
          body: "See staged attachment",
          recipients: [{ email: "postmaster@szyqai.com", fullName: "Postmaster", company: "SZYQAI" }],
        })
        + "\r\n"
        + `--${boundary}\r\nContent-Disposition: form-data; name="attachments"; filename="drawing.pdf"\r\n`
        + "Content-Type: application/pdf\r\n\r\n",
      ),
      Buffer.from([1, 2, 3]),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]) as IncomingMessage
    incoming.headers = { "content-type": `multipart/form-data; boundary=${boundary}` }
    const staged = await stageConversationReplyMultipart(incoming)
    const request = apiRequest("/api/v1/conversations/live-conversation-1/reply", {
      method: "POST",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "Idempotency-Key": "staged-reply-1",
      },
    })
    registerStagedConversationReply(request, staged)

    try {
      const response = await handleEmailApiRequest(request, context, salesActor())

      expect(response.status).toBe(200)
      expect(sent[0]?.attachments).toEqual([{
        filename: "drawing.pdf",
        contentType: "application/pdf",
        path: staged.attachments[0]!.path,
      }])
      expect(sent[0]?.attachments?.[0]).not.toHaveProperty("content")
      expect(await repository.listMessages("default")).toEqual([
        expect.objectContaining({
          attachments: [{
            fileName: "drawing.pdf",
            mimeType: "application/pdf",
            size: 3,
          }],
        }),
      ])
    } finally {
      await staged.cleanup()
    }
  })

  it("queues a WhatsApp reply from persisted conversation data without calling SMTP", async () => {
    const acceptPendingSend = vi.fn(async () => ({
      jobId: "job-1",
      jobStatus: "pending" as const,
      conversationId: "whatsapp-conversation-1",
      messageId: "message-1",
      messageStatus: "pending",
    }))
    const transportFactory = vi.fn(() => ({
      async verify() { return undefined },
      async sendMail() { throw new Error("SMTP must not run") },
    }))
    const context = createEmailServerContext({
      repository: createInMemoryEmailRepository(),
      transportFactory,
      now: () => new Date("2026-07-31T05:30:00.000Z"),
      conversationRepository: replyRepository(whatsAppConversation()),
      whatsappRepository: {
        async findOwnedAccount(_actor, accountId) {
          return accountId === "wa-account" ? { id: accountId } : null
        },
        acceptPendingSend,
      },
    })

    const response = await handleEmailApiRequest(apiRequest(
      "/api/v1/conversations/whatsapp-conversation-1/reply",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "wa-reply-1" },
        body: JSON.stringify({
          channel: "email",
          channelAccountId: "forged-email-account",
          subject: "forged",
          body: "Queued reply",
          recipients: [{ email: "forged@example.com", fullName: "Forged", company: "Forged" }],
        }),
      },
    ), context, salesActor())

    expect(response.status).toBe(202)
    expect(await response.json()).toMatchObject({
      ok: true,
      channel: "whatsapp",
      status: "queued",
      receipt: { jobId: "job-1", messageId: "message-1" },
    })
    expect(acceptPendingSend).toHaveBeenCalledWith(expect.objectContaining({
      accountId: "wa-account",
      externalChatId: "15551234567@c.us",
      recipientHandle: "+15551234567",
      text: "Queued reply",
      idempotencyKey: "reply:whatsapp-conversation-1:wa-reply-1",
    }))
    expect(transportFactory).not.toHaveBeenCalled()
  })

  it("returns 403 for admin replies and 404 for actor-hidden conversations", async () => {
    const adminContext = createEmailServerContext({
      conversationRepository: replyRepository({ ...emailConversation(), canReply: false }),
    })
    const hiddenContext = createEmailServerContext({
      conversationRepository: replyRepository(null),
    })
    const init = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: "Re: Catalog",
        body: "Reply",
        recipients: [{ email: "buyer@example.com", fullName: "Buyer", company: "Buyer Co" }],
      }),
    }

    const forbidden = await handleEmailApiRequest(
      apiRequest("/api/v1/conversations/live-conversation-1/reply", init),
      adminContext,
      { tenantId: "tenant-a", userId: "admin-a", role: "admin" },
    )
    const hidden = await handleEmailApiRequest(
      apiRequest("/api/v1/conversations/live-conversation-1/reply", init),
      hiddenContext,
      salesActor(),
    )

    expect(forbidden.status).toBe(403)
    expect(hidden.status).toBe(404)
  })

  it("queues attachments for a persisted WhatsApp reply", async () => {
    const acceptPendingSend = vi.fn(async () => ({
      jobId: "job-1",
      jobStatus: "pending" as const,
      conversationId: "whatsapp-conversation-1",
      messageId: "message-1",
      messageStatus: "pending",
    }))
    const context = createEmailServerContext({
      conversationRepository: replyRepository(whatsAppConversation()),
      whatsappRepository: {
        async findOwnedAccount(_actor, accountId) { return { id: accountId } },
        acceptPendingSend,
      },
    })

    const response = await handleEmailApiRequest(apiRequest(
      "/api/v1/conversations/whatsapp-conversation-1/reply",
      { method: "POST", body: replyForm() },
    ), context, salesActor())

    expect(response.status).toBe(202)
    expect(await response.json()).toMatchObject({ ok: true, channel: "whatsapp", status: "queued" })
    expect(acceptPendingSend).toHaveBeenCalledWith(expect.objectContaining({
      accountId: "wa-account",
      externalChatId: "15551234567@c.us",
      recipientHandle: "+15551234567",
      attachments: [expect.objectContaining({
        fileName: "quote.pdf",
        mimeType: "application/pdf",
      })],
    }))
  })

  it("returns persisted completed WhatsApp replay state with 200", async () => {
    const context = createEmailServerContext({
      conversationRepository: replyRepository(whatsAppConversation()),
      whatsappRepository: {
        async findOwnedAccount() { return { id: "wa-account" } },
        async acceptPendingSend() {
          return {
            jobId: "job-1", jobStatus: "completed", conversationId: "whatsapp-conversation-1",
            messageId: "message-1", messageStatus: "delivered",
          }
        },
      },
    })
    const response = await handleEmailApiRequest(apiRequest(
      "/api/v1/conversations/whatsapp-conversation-1/reply",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Already sent", recipients: [] }),
      },
    ), context, salesActor())

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, status: "completed" })
  })

  it("sanitizes WhatsApp idempotency conflicts and repository failures", async () => {
    const responseFor = async (error: Error) => handleEmailApiRequest(apiRequest(
      "/api/v1/conversations/whatsapp-conversation-1/reply",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Reply", recipients: [] }),
      },
    ), createEmailServerContext({
      conversationRepository: replyRepository(whatsAppConversation()),
      whatsappRepository: {
        async findOwnedAccount() { return { id: "wa-account" } },
        async acceptPendingSend() { throw error },
      },
    }), salesActor())

    const conflict = await responseFor(new WhatsAppSendConflictError())
    const unavailable = await responseFor(new Error("secret /srv/private/session"))

    expect(conflict.status).toBe(409)
    expect(unavailable.status).toBe(503)
    expect(JSON.stringify(await unavailable.json())).not.toContain("/srv/private")
  })

  it("does not report an SMTP rejection as a successful email reply", async () => {
    const repository = createInMemoryEmailRepository()
    let smtpCalls = 0
    const context = createEmailServerContext({
      repository,
      conversationRepository: replyRepository(emailConversation()),
      transportFactory: () => ({
        async verify() { return undefined },
        async sendMail() {
          smtpCalls += 1
          throw new Error("provider secret")
        },
      }),
    })
    await connectAccount(context)

    const request = () => apiRequest("/api/v1/conversations/live-conversation-1/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "failed-reply-1" },
        body: JSON.stringify({
          subject: "Re: Catalog", body: "Reply",
          recipients: [{ email: "postmaster@szyqai.com", fullName: "Postmaster", company: "SZYQAI" }],
        }),
      })
    const response = await handleEmailApiRequest(request(), context, salesActor())
    const replay = await handleEmailApiRequest(request(), context, salesActor())

    expect(response.status).toBe(503)
    expect(replay.status).toBe(503)
    expect(await response.json()).toMatchObject({ ok: false, status: "failed" })
    expect(await replay.json()).toMatchObject({ ok: false, status: "failed" })
    expect(smtpCalls).toBe(1)
  })

  it("reports a pending concurrent replay as processing without provider-accepted language", async () => {
    const repository = createInMemoryEmailRepository()
    let markStarted!: () => void
    let releaseSmtp!: () => void
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    const release = new Promise<void>((resolve) => { releaseSmtp = resolve })
    const context = createEmailServerContext({
      repository,
      conversationRepository: replyRepository(emailConversation()),
      transportFactory: () => ({
        async verify() { return undefined },
        async sendMail() {
          markStarted()
          await release
          return { messageId: "pending-provider-1" }
        },
      }),
    })
    await connectAccount(context)
    const request = () => apiRequest("/api/v1/conversations/live-conversation-1/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "pending-reply-1" },
      body: JSON.stringify({
        subject: "Re: Catalog",
        body: "Reply",
        recipients: [{ email: "postmaster@szyqai.com", fullName: "Postmaster", company: "SZYQAI" }],
      }),
    })

    const firstPromise = handleEmailApiRequest(request(), context, salesActor())
    await started
    const pending = await handleEmailApiRequest(request(), context, salesActor())
    const pendingBody = await pending.json() as Record<string, unknown>
    releaseSmtp()
    await firstPromise

    expect(pending.status).toBe(202)
    expect(pendingBody).toMatchObject({
      ok: true,
      channel: "email",
      status: "processing",
    })
    expect(JSON.stringify(pendingBody)).not.toContain("服务商已接受")
    expect(JSON.stringify(pendingBody)).not.toContain("人工核对")
  })

  it("does not resend SMTP after provider acceptance when local persistence fails", async () => {
    const base = createInMemoryEmailRepository()
    const sent: EmailSendMailInput[] = []
    const repository = {
      ...base,
      async recordOutboundMessage() {
        throw new Error("database secret /private/db")
      },
    }
    const context = createEmailServerContext({
      repository,
      conversationRepository: replyRepository(emailConversation()),
      transportFactory: () => ({
        async verify() { return undefined },
        async sendMail(message) {
          sent.push(message)
          return { messageId: "provider-accepted-1" }
        },
      }),
    })
    await connectAccount(context)
    const request = () => apiRequest("/api/v1/conversations/live-conversation-1/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "accepted-1" },
      body: JSON.stringify({
        subject: "Re: Catalog", body: "Reply",
        recipients: [{ email: "postmaster@szyqai.com", fullName: "Postmaster", company: "SZYQAI" }],
      }),
    })

    const first = await handleEmailApiRequest(request(), context, salesActor())
    const replay = await handleEmailApiRequest(request(), context, salesActor())

    expect(first.status).toBe(202)
    expect(replay.status).toBe(202)
    expect(await replay.json()).toMatchObject({ ok: false, status: "manual-review" })
    expect(sent).toHaveLength(1)
    await expect(base.getSendIdempotencyState("default", "accepted-1"))
      .resolves.toMatchObject({ state: "manual-review", requestHash: expect.any(String) })
  })

  it("falls back to a bound manual-review journal when provider-accepted persistence fails", async () => {
    const base = createInMemoryEmailRepository()
    const sent: EmailSendMailInput[] = []
    const repository = {
      ...base,
      async saveSendIdempotency(
        tenantId: string,
        key: string,
        state: "pending" | "provider-accepted" | "manual-review" | "failed" | "completed" = "completed",
        updatedAt?: Date,
      ) {
        if (state === "provider-accepted") throw new Error("primary journal unavailable /private/db")
        return base.saveSendIdempotency(tenantId, key, state, updatedAt)
      },
    }
    const context = createEmailServerContext({
      repository,
      now: () => new Date("2026-07-31T08:00:00.000Z"),
      conversationRepository: replyRepository(emailConversation()),
      transportFactory: () => ({
        async verify() { return undefined },
        async sendMail(message) {
          sent.push(message)
          return { messageId: "provider-primary-journal-failure" }
        },
      }),
    })
    await connectAccount(context)
    const request = () => apiRequest("/api/v1/conversations/live-conversation-1/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "primary-journal-failure" },
      body: JSON.stringify({
        subject: "Re: Catalog", body: "Bound reply",
        recipients: [{ email: "postmaster@szyqai.com", fullName: "Postmaster", company: "SZYQAI" }],
      }),
    })

    const first = await handleEmailApiRequest(request(), context, salesActor())
    const replay = await handleEmailApiRequest(request(), context, salesActor())

    expect(first.status).toBe(202)
    expect(replay.status).toBe(202)
    expect(await replay.json()).toMatchObject({ ok: false, status: "manual-review" })
    expect(sent).toHaveLength(1)
    await expect(base.getSendIdempotencyState("default", "primary-journal-failure"))
      .resolves.toMatchObject({ state: "manual-review", requestHash: expect.any(String) })
  })

  it("reconciles a doubly-failed stale pending journal only for the exact request without resending", async () => {
    const base = createInMemoryEmailRepository()
    const sent: EmailSendMailInput[] = []
    let currentTime = new Date("2026-07-31T08:00:00.000Z")
    let fallbackAvailable = false
    const repository = {
      ...base,
      async saveSendIdempotency(
        tenantId: string,
        key: string,
        state: "pending" | "provider-accepted" | "manual-review" | "failed" | "completed" = "completed",
        updatedAt?: Date,
      ) {
        if (state === "provider-accepted") throw new Error("primary journal unavailable /private/db")
        return base.saveSendIdempotency(tenantId, key, state, updatedAt)
      },
      async markSendIdempotencyManualReview(
        tenantId: string,
        key: string,
        requestHash: string | null,
        updatedAt: Date,
      ) {
        if (!fallbackAvailable) throw new Error("fallback journal unavailable token=secret")
        return base.markSendIdempotencyManualReview(tenantId, key, requestHash, updatedAt)
      },
    }
    const context = createEmailServerContext({
      repository,
      now: () => new Date(currentTime),
      conversationRepository: replyRepository(emailConversation()),
      transportFactory: () => ({
        async verify() { return undefined },
        async sendMail(message) {
          sent.push(message)
          return { messageId: "provider-double-journal-failure" }
        },
      }),
    })
    await connectAccount(context)
    const request = (body: string) => apiRequest("/api/v1/conversations/live-conversation-1/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "double-journal-failure" },
      body: JSON.stringify({
        subject: "Re: Catalog", body,
        recipients: [{ email: "postmaster@szyqai.com", fullName: "Postmaster", company: "SZYQAI" }],
      }),
    })

    const first = await handleEmailApiRequest(request("Exact reply"), context, salesActor())
    const immediateReplay = await handleEmailApiRequest(request("Exact reply"), context, salesActor())
    currentTime = new Date("2026-07-31T08:10:01.000Z")
    fallbackAvailable = true
    const conflictingReplay = await handleEmailApiRequest(request("Changed reply"), context, salesActor())
    const recoveredReplay = await handleEmailApiRequest(request("Exact reply"), context, salesActor())
    const durableReplay = await handleEmailApiRequest(request("Exact reply"), context, salesActor())

    expect(first.status).toBe(202)
    expect(await first.json()).toMatchObject({ ok: false, status: "manual-review" })
    expect(immediateReplay.status).toBe(202)
    expect(await immediateReplay.json()).toMatchObject({ ok: true, status: "processing" })
    expect(conflictingReplay.status).toBe(400)
    expect(JSON.stringify(await conflictingReplay.json())).not.toContain("secret")
    expect(recoveredReplay.status).toBe(202)
    expect(durableReplay.status).toBe(202)
    expect(await durableReplay.json()).toMatchObject({ ok: false, status: "manual-review" })
    expect(sent).toHaveLength(1)
    await expect(base.getSendIdempotencyState("default", "double-journal-failure"))
      .resolves.toMatchObject({ state: "manual-review", requestHash: expect.any(String) })
  })
})

function replyForm(): FormData {
  const form = new FormData()
  form.append("payload", JSON.stringify({
    subject: "Re: Catalog request",
    body: "",
    recipients: [{ email: "postmaster@szyqai.com", fullName: "Postmaster", company: "SZYQAI" }],
  }))
  form.append("attachments", new File([new Uint8Array([1, 2, 3])], "quote.pdf", {
    type: "application/pdf",
  }))
  return form
}

async function connectAccount(
  context: ReturnType<typeof createEmailServerContext>,
): Promise<void> {
  await handleEmailApiRequest(apiRequest("/api/v1/channel-accounts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      providerId: "alibaba-mail",
      email: "winston@szyqai.com",
      authSecret: "smtp-secret",
    }),
  }), context)
}

function replyRepository(
  conversation: ReturnType<typeof emailConversation> | ReturnType<typeof whatsAppConversation> | null,
) {
  return {
    async findConversation() {
      return conversation
    },
  }
}

function emailConversation() {
  return {
    id: "live-conversation-1",
    leadId: "lead-1",
    channel: "email" as const,
    status: "open",
    channelAccountId: "account-1",
    ownerUserId: "sales-a",
    externalThreadId: "imap:thread-1",
    customerHandle: "postmaster@szyqai.com",
    customerName: "Postmaster",
    customerCompany: "SZYQAI",
    subject: "Catalog request",
    canReply: true,
  }
}

function whatsAppConversation() {
  return {
    id: "whatsapp-conversation-1",
    channel: "whatsapp" as const,
    status: "open",
    channelAccountId: "wa-account",
    ownerUserId: "sales-a",
    externalThreadId: "15551234567@c.us",
    customerHandle: "+15551234567",
    customerName: "Buyer",
    customerCompany: "Buyer Co",
    subject: "",
    canReply: true,
  }
}

function salesActor(): RequestActor {
  return { tenantId: "default", userId: "sales-a", role: "sales" }
}

function adminActor(tenantId = "default"): RequestActor {
  return { tenantId, userId: `admin-${tenantId}`, role: "admin" }
}

function smtpAccount(overrides: Partial<ChannelAccountRecord> = {}): ChannelAccountRecord {
  const now = new Date("2026-09-03T00:00:00.000Z")
  return {
    id: "account-1",
    tenantId: "tenant-a",
    provider: "custom-smtp",
    email: "sales@example.com",
    displayName: "Sales",
    status: "connected",
    authMode: "app-password",
    smtpHost: "smtp.example.com",
    smtpPort: 465,
    imapHost: null,
    imapPort: null,
    security: "ssl",
    username: "sales@example.com",
    encryptedSecret: encryptEmailSecret("secret", "test-key"),
    dailyLimit: 40,
    minDelayMinutes: 6,
    replySyncEnabled: false,
    sentToday: 0,
    sentTodayDate: "",
    lastSentAt: null,
    timezone: "Asia/Shanghai",
    lastError: null,
    lastTestAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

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
