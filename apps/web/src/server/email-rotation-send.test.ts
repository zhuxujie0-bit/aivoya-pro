import { describe, expect, it } from "vitest"

import {
  createEmailServerContext,
  createInMemoryEmailRepository,
  handleEmailApiRequest as handleEmailApiRequestRaw,
  type EmailRepository,
  type EmailTransportFactory,
} from "./email-api"
import type { RequestActor } from "./request-actor"
import { createCampaignEmailQueueWorker } from "./campaign-email-queue-worker"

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

describe("campaign batch pacing and pinned mailbox selection", () => {
  it("does not let a rotation hint bypass campaign spacing", async () => {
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

    const payload = await response.json() as { ok: boolean; summary: { sent: number; queued: number } }
    expect(response.status).toBe(202)
    expect(payload.ok).toBe(true)
    expect(payload.summary.sent).toBe(1)
    expect(payload.summary.queued).toBe(8)
    expect(sent).toHaveLength(1)
  })

  it("keeps queued work pinned instead of bypassing its mailbox cap", async () => {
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

    const payload = await response.json() as { ok: boolean; summary: { sent: number; queued: number } }
    expect(payload.ok).toBe(true)
    expect(payload.summary.sent).toBe(1)
    expect(payload.summary.queued).toBe(9)
    const worker = createCampaignEmailQueueWorker(() => context)
    context.now = () => new Date("2026-08-17T08:03:00Z")
    expect(await worker.tick()).toBe(1)
    context.now = () => new Date("2026-08-17T08:06:00Z")
    expect(await worker.tick()).toBe(0)
    expect(sent).toHaveLength(2)
    expect(sent.every(message => message.from?.includes("mb1@example.com"))).toBe(true)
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
    expect(response.status).toBe(503)
    expect(payload.ok).toBe(false)
    expect(payload.error.message).toContain("邮箱")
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

    const payload = await response.json() as { ok: boolean; summary: { sent: number; queued: number } }
    expect(payload.ok).toBe(true)
    expect(payload.summary.sent).toBe(1)
    expect(payload.summary.queued).toBe(3)
    const worker = createCampaignEmailQueueWorker(() => context)
    for (const time of ["08:03", "08:06", "08:09"]) {
      context.now = () => new Date(`2026-08-17T${time}:00Z`)
      expect(await worker.tick()).toBe(1)
    }
    expect(sent).toHaveLength(4)
    // Every later delivery still uses the account approved at submission.
    expect(new Set(sent.map((message) => message.from)).size).toBe(1)
    expect(sent[0]?.from).toContain("mb1@example.com")
  })
})
