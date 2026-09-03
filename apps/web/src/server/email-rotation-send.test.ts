import { describe, expect, it } from "vitest"

import {
  createEmailServerContext,
  createInMemoryEmailRepository,
  handleEmailApiRequest as handleEmailApiRequestRaw,
  type EmailRepository,
  type EmailTransportFactory,
} from "./email-api"
import type { RequestActor } from "./request-actor"

const TENANT = "default"
const ACTOR: RequestActor = { tenantId: TENANT, userId: "admin-default", role: "admin" }

function handleEmailApiRequest(request: Request, context: Parameters<typeof handleEmailApiRequestRaw>[1]) {
  return handleEmailApiRequestRaw(request, context, ACTOR)
}

function recordingTransportFactory(sent: Array<{ from?: string; to?: string }>): EmailTransportFactory {
  return () => ({
    async verify() {
      return undefined
    },
    async sendMail(message) {
      sent.push({
        from: message.from,
        to: Array.isArray(message.to) ? message.to.join(",") : message.to,
      })
      return { messageId: `message-${sent.length}` }
    },
  })
}

async function seedMailbox(repository: EmailRepository, email: string, dailyLimit: number): Promise<void> {
  await repository.upsertChannelAccount(TENANT, {
    provider: "custom-smtp",
    email,
    displayName: "",
    authMode: "smtp",
    smtpHost: "smtp.example.com",
    smtpPort: 465,
    imapHost: "imap.example.com",
    imapPort: 993,
    security: "ssl",
    username: email,
    encryptedSecret: "v1:aaaa:bbbb:cccc",
    dailyLimit,
    minDelayMinutes: 1,
    replySyncEnabled: true,
    lastTestAt: new Date("2026-08-17T00:00:00.000Z"),
  })
}

function sendRequest(body: unknown) {
  return new Request("https://aivoya.test/api/v1/campaigns/campaign-1/send-now", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

function recipients(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    leadId: `lead-${index + 1}`,
    email: `buyer-${index + 1}@target.com`,
    fullName: `Buyer ${index + 1}`,
    company: `Company ${index + 1}`,
  }))
}

describe("rotated campaign send", () => {
  it("fans recipients evenly across every connected mailbox", async () => {
    const sent: Array<{ from?: string; to?: string }> = []
    const repository = createInMemoryEmailRepository()
    await seedMailbox(repository, "mb1@example.com", 40)
    await seedMailbox(repository, "mb2@example.com", 40)
    await seedMailbox(repository, "mb3@example.com", 40)

    const context = createEmailServerContext({
      repository,
      now: () => new Date("2026-08-17T08:00:00.000Z"),
      transportFactory: recordingTransportFactory(sent),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })

    const response = await handleEmailApiRequest(sendRequest({
      subject: "Hi {{firstName}}",
      body: "We supply commercial fridges.",
      rotate: true,
      recipients: recipients(9),
    }), context)

    const payload = await response.json() as { ok: boolean; summary: { sent: number; mailboxesUsed: number; deferred: number } }
    expect(response.status).toBe(200)
    expect(payload.ok).toBe(true)
    expect(payload.summary.sent).toBe(9)
    expect(payload.summary.mailboxesUsed).toBe(3)
    expect(payload.summary.deferred).toBe(0)

    // Each mailbox delivered exactly three messages.
    const perMailbox = sent.reduce<Record<string, number>>((counts, message) => {
      const from = message.from ?? "unknown"
      counts[from] = (counts[from] ?? 0) + 1
      return counts
    }, {})
    expect(Object.values(perMailbox).sort()).toEqual([3, 3, 3])
  })

  it("defers recipients beyond the combined daily capacity", async () => {
    const sent: Array<{ from?: string; to?: string }> = []
    const repository = createInMemoryEmailRepository()
    await seedMailbox(repository, "mb1@example.com", 2)
    await seedMailbox(repository, "mb2@example.com", 3)

    const context = createEmailServerContext({
      repository,
      now: () => new Date("2026-08-17T08:00:00.000Z"),
      transportFactory: recordingTransportFactory(sent),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })

    const response = await handleEmailApiRequest(sendRequest({
      subject: "Hi {{firstName}}",
      body: "We supply commercial fridges.",
      rotate: true,
      recipients: recipients(10),
    }), context)

    const payload = await response.json() as { ok: boolean; summary: { sent: number; deferred: number } }
    expect(payload.ok).toBe(true)
    expect(payload.summary.sent).toBe(5)
    expect(payload.summary.deferred).toBe(5)
    expect(sent).toHaveLength(5)
  })

  it("fails cleanly when no mailbox is connected", async () => {
    const repository = createInMemoryEmailRepository()
    const context = createEmailServerContext({
      repository,
      now: () => new Date("2026-08-17T08:00:00.000Z"),
      transportFactory: recordingTransportFactory([]),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })

    const response = await handleEmailApiRequest(sendRequest({
      subject: "Hi",
      body: "Body",
      rotate: true,
      recipients: recipients(3),
    }), context)

    const payload = await response.json() as { ok: boolean; error: { message: string } }
    expect(response.status).toBe(400)
    expect(payload.ok).toBe(false)
    expect(payload.error.message).toContain("发信邮箱")
  })

  it("still supports pinning a single mailbox (no rotation)", async () => {
    const sent: Array<{ from?: string; to?: string }> = []
    const repository = createInMemoryEmailRepository()
    const first = await repository.upsertChannelAccount(TENANT, {
      provider: "custom-smtp",
      email: "mb1@example.com",
      displayName: "",
      authMode: "smtp",
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      imapHost: "imap.example.com",
      imapPort: 993,
      security: "ssl",
      username: "mb1@example.com",
      encryptedSecret: "v1:aaaa:bbbb:cccc",
      dailyLimit: 40,
      minDelayMinutes: 1,
      replySyncEnabled: true,
      lastTestAt: new Date("2026-08-17T00:00:00.000Z"),
    })
    await seedMailbox(repository, "mb2@example.com", 40)

    const context = createEmailServerContext({
      repository,
      now: () => new Date("2026-08-17T08:00:00.000Z"),
      transportFactory: recordingTransportFactory(sent),
      env: { EMAIL_CREDENTIAL_KEY: "test-key" },
    })

    const response = await handleEmailApiRequest(sendRequest({
      subject: "Hi",
      body: "Body",
      channelAccountId: first.id,
      recipients: recipients(4),
    }), context)

    const payload = await response.json() as { ok: boolean; summary: { sent: number } }
    expect(payload.ok).toBe(true)
    expect(payload.summary.sent).toBe(4)
    // All four went from the pinned mailbox only.
    expect(new Set(sent.map((message) => message.from)).size).toBe(1)
    expect(sent[0]?.from).toContain("mb1@example.com")
  })
})
