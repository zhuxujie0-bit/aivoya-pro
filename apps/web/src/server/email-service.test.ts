import { describe, expect, it, vi } from "vitest"

import {
  buildEmailPreview,
  decryptEmailSecret,
  EMAIL_PROVIDER_PRESETS,
  emailCampaignReadiness,
  encryptEmailSecret,
  normalizeEmailConnectionInput,
  publicChannelAccount,
  resolveEmailCredentialKey,
  validateEmailServerEndpoint,
} from "./email-service"

describe("email service", () => {
  it("normalizes SMTP connection input and applies provider defaults", () => {
    const input = normalizeEmailConnectionInput({
      providerId: "alibaba-mail",
      email: " Sales@Example.COM ",
      authSecret: "app-password",
    })

    expect(input).toMatchObject({
      providerId: "alibaba-mail",
      email: "sales@example.com",
      username: "sales@example.com",
      smtpHost: "smtp.qiye.aliyun.com",
      smtpPort: 465,
      imapHost: "imap.qiye.aliyun.com",
      imapPort: 993,
      security: "ssl",
      dailyLimit: 40,
      minDelayMinutes: 6,
      replySyncEnabled: true,
    })
  })

  it("publishes the app-password capability matrix from one server contract", () => {
    expect(EMAIL_PROVIDER_PRESETS.map(({ id, authMode, status, smtp, imap }) => ({
      id,
      authMode,
      status,
      smtp,
      imap,
    }))).toEqual([
      { id: "alibaba-mail", authMode: "app-password", status: "supported", smtp: { host: "smtp.qiye.aliyun.com", port: 465, security: "ssl" }, imap: { host: "imap.qiye.aliyun.com", port: 993 } },
      { id: "tencent-exmail", authMode: "app-password", status: "supported", smtp: { host: "smtp.exmail.qq.com", port: 465, security: "ssl" }, imap: { host: "imap.exmail.qq.com", port: 993 } },
      // @qq.com 个人邮箱走 smtp.qq.com，和企业邮的 exmail 主机不是一回事。
      { id: "tencent-qq-mail", authMode: "app-password", status: "supported", smtp: { host: "smtp.qq.com", port: 465, security: "ssl" }, imap: { host: "imap.qq.com", port: 993 } },
      { id: "netease-mail", authMode: "app-password", status: "supported", smtp: { host: "smtp.qiye.163.com", port: 465, security: "ssl" }, imap: { host: "imap.qiye.163.com", port: 993 } },
      { id: "gmail", authMode: "app-password", status: "supported", smtp: { host: "smtp.gmail.com", port: 465, security: "ssl" }, imap: { host: "imap.gmail.com", port: 993 } },
      { id: "outlook", authMode: "app-password", status: "unsupported", smtp: { host: "smtp.office365.com", port: 587, security: "starttls" }, imap: { host: "outlook.office365.com", port: 993 } },
      { id: "custom-smtp", authMode: "app-password", status: "supported", smtp: { host: "", port: 465, security: "ssl" }, imap: { host: "", port: null } },
    ])
    expect(EMAIL_PROVIDER_PRESETS.find(({ id }) => id === "gmail")?.instructions).toContain("两步验证")
    expect(EMAIL_PROVIDER_PRESETS.find(({ id }) => id === "outlook")?.instructions).toContain("OAuth")
  })

  it("normalizes custom STARTTLS and disables IMAP when its host is blank", () => {
    expect(normalizeEmailConnectionInput({
      providerId: "custom-smtp",
      email: " Sales@Example.COM ",
      authSecret: "app-password",
      smtpHost: " Mail.Example.COM. ",
      smtpPort: 587,
      security: "starttls",
      imapHost: "",
      imapPort: "",
      replySyncEnabled: true,
    })).toMatchObject({
      smtpHost: "mail.example.com",
      smtpPort: 587,
      security: "starttls",
      imapHost: "",
      imapPort: null,
      replySyncEnabled: false,
      authMode: "app-password",
    })
  })

  it("derives the mandatory SMTP security mode from the allowed custom port", () => {
    const base = {
      providerId: "custom-smtp",
      email: "sales@example.com",
      authSecret: "app-password",
      smtpHost: "mail.example.com",
    }
    expect(normalizeEmailConnectionInput({ ...base, smtpPort: 587, security: "ssl" }).security).toBe("starttls")
    expect(normalizeEmailConnectionInput({ ...base, smtpPort: 25, security: "ssl" }).security).toBe("starttls")
    expect(normalizeEmailConnectionInput({ ...base, smtpPort: 465, security: "starttls" }).security).toBe("ssl")
  })

  it("rejects unsupported providers and ports outside the SMTP/IMAP allowlist", () => {
    expect(() => normalizeEmailConnectionInput({
      providerId: "outlook",
      email: "sales@example.com",
      authSecret: "app-password",
    })).toThrow("暂不支持，需 OAuth")
    expect(() => normalizeEmailConnectionInput({
      providerId: "custom-smtp",
      email: "sales@example.com",
      authSecret: "app-password",
      smtpHost: "mail.example.com",
      smtpPort: 2525,
    })).toThrow("SMTP 端口仅支持 25、465 或 587")
    expect(() => normalizeEmailConnectionInput({
      providerId: "custom-smtp",
      email: "sales@example.com",
      authSecret: "app-password",
      smtpHost: "mail.example.com",
      imapHost: "imap.example.com",
      imapPort: 1993,
    })).toThrow("IMAP 端口仅支持 143 或 993")
  })

  it("blocks local names and non-public literal or DNS-resolved addresses", async () => {
    const resolver = vi.fn(async () => [{ address: "10.0.0.8", family: 4 as const }])
    await expect(validateEmailServerEndpoint("localhost", 587, "smtp", resolver))
      .rejects.toMatchObject({ code: "email_endpoint_not_allowed" })
    expect(resolver).not.toHaveBeenCalled()

    await expect(validateEmailServerEndpoint("mail.example.com", 587, "smtp", resolver))
      .rejects.toMatchObject({ code: "email_endpoint_not_allowed" })
    await expect(validateEmailServerEndpoint("[::1]", 993, "imap", resolver))
      .rejects.toMatchObject({ code: "email_endpoint_not_allowed" })
  })

  it("pins an allowed DNS result while preserving the TLS server name", async () => {
    await expect(validateEmailServerEndpoint(
      "Mail.Example.COM.",
      465,
      "smtp",
      async () => [{ address: "93.184.216.34", family: 4 }],
    )).resolves.toEqual({ host: "93.184.216.34", servername: "mail.example.com" })
  })

  it("fails closed for a missing production credential key and warns in development", () => {
    expect(() => resolveEmailCredentialKey(undefined, { NODE_ENV: "production" }))
      .toThrow("EMAIL_CREDENTIAL_KEY must be configured in production")
    expect(() => resolveEmailCredentialKey(undefined, { APP_ENV: "production" }))
      .toThrow("EMAIL_CREDENTIAL_KEY must be configured in production")

    const warn = vi.fn()
    expect(resolveEmailCredentialKey(undefined, { NODE_ENV: "test" }, warn)).toBe("development-email-credential-key")
    expect(warn).toHaveBeenCalledWith("[email] EMAIL_CREDENTIAL_KEY is missing; using the development-only fallback key.")
  })

  it("encrypts email credentials and keeps public account responses secret-free", () => {
    const encryptedSecret = encryptEmailSecret("secret-value", "test-key")

    expect(encryptedSecret).not.toContain("secret-value")
    expect(decryptEmailSecret(encryptedSecret, "test-key")).toBe("secret-value")
    expect(publicChannelAccount({
      id: "account-1",
      tenantId: "default",
      provider: "custom-smtp",
      email: "sales@example.com",
      displayName: "Sales",
      status: "connected",
      authMode: "smtp",
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      imapHost: null,
      imapPort: null,
      security: "ssl",
      username: "sales@example.com",
      encryptedSecret,
      dailyLimit: 40,
      minDelayMinutes: 6,
      replySyncEnabled: true,
      sentToday: 3,
      sentTodayDate: "2026-07-29",
      lastSentAt: null,
      timezone: "Asia/Shanghai",
      lastError: null,
      lastTestAt: null,
      createdAt: new Date("2026-07-29T00:00:00.000Z"),
      updatedAt: new Date("2026-07-29T00:00:00.000Z"),
    })).not.toHaveProperty("encryptedSecret")
  })

  it("renders outbound campaign messages with recipient variables", () => {
    const preview = buildEmailPreview({
      subject: "{{company}} supplier option",
      body: "Hi {{firstName}}, can I send details to {{company}}?",
      recipient: {
        email: "mary@example.com",
        fullName: "Mary Chen",
        company: "Example Supply",
      },
    })

    expect(preview).toEqual({
      subject: "Example Supply supplier option",
      text: "Hi Mary, can I send details to Example Supply?",
    })
  })

  it("blocks real sending when sender, recipients, or quota are invalid", () => {
    expect(emailCampaignReadiness({
      selectedLeadCount: 2,
      emailLeadCount: 2,
      sequenceStepCount: 1,
      sender: null,
    }).blockers).toContain("请先选择一个已连接的发信邮箱")

    expect(emailCampaignReadiness({
      selectedLeadCount: 2,
      emailLeadCount: 2,
      sequenceStepCount: 1,
      sender: {
        id: "account-1",
        email: "sales@example.com",
        status: "connected",
        dailyLimit: 1,
        sentToday: 1,
      },
    }).blockers).toContain("该邮箱今日发信额度已用完")
  })
})
