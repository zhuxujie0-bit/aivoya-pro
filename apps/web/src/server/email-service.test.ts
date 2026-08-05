import { describe, expect, it } from "vitest"

import {
  buildEmailPreview,
  decryptEmailSecret,
  emailCampaignReadiness,
  encryptEmailSecret,
  normalizeEmailConnectionInput,
  publicChannelAccount,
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
