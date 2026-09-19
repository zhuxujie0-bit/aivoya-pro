import { describe, expect, it } from "vitest"

import {
  createEmailServerContext,
  createInMemoryEmailRepository,
  decodeEmailOpenToken,
  sendCampaignEmail,
  type EmailRepository,
  type EmailTransportFactory,
} from "./email-api"

const TENANT = "default"
const ORIGIN = "https://app.aivoya.test"

// Captures the composed HTML of every message the transport is asked to send,
// so the test can assert on the injected open-tracking pixel.
function recordingTransportFactory(sent: Array<{ to?: string; html?: string }>): EmailTransportFactory {
  return () => ({
    async verify() {
      return undefined
    },
    async sendMail(message) {
      sent.push({
        to: Array.isArray(message.to) ? message.to.join(",") : message.to,
        html: typeof message.html === "string" ? message.html : undefined,
      })
      return { messageId: `message-${sent.length}` }
    },
  })
}

async function seedMailbox(repository: EmailRepository, email: string): Promise<void> {
  await repository.upsertChannelAccount(TENANT, {
    provider: "custom-smtp",
    email,
    displayName: "Sales",
    authMode: "smtp",
    smtpHost: "smtp.example.com",
    smtpPort: 465,
    imapHost: "imap.example.com",
    imapPort: 993,
    security: "ssl",
    username: email,
    encryptedSecret: "v1:aaaa:bbbb:cccc",
    dailyLimit: 40,
    minDelayMinutes: 1,
    replySyncEnabled: true,
    lastTestAt: new Date("2026-09-01T00:00:00.000Z"),
  })
}

function followupContext(sent: Array<{ to?: string; html?: string }>) {
  return createEmailServerContext({
    repository: createInMemoryEmailRepository(),
    now: () => new Date("2026-09-07T08:00:00.000Z"),
    transportFactory: recordingTransportFactory(sent),
    env: { EMAIL_CREDENTIAL_KEY: "test-key" },
  })
}

// Mirrors exactly how the follow-up worker calls the send path in vite.config.ts:
// a per-step idempotency key + a configured origin for the tracking pixel.
async function sendFollowupStep(
  context: ReturnType<typeof followupContext>,
  step: { campaignId: string; stepId: string; leadId: string; email: string; subject: string; body: string },
) {
  return sendCampaignEmail(context, {
    deliveryKind: "step",
    tenantId: TENANT,
    campaignId: step.campaignId,
    recipient: { leadId: step.leadId, email: step.email, fullName: "Bao Buyer", company: "Acme" },
    subject: step.subject,
    body: step.body,
    idempotencyKey: `campaign-step:${step.campaignId}:${step.stepId}:${step.leadId}`,
    origin: ORIGIN,
  })
}

describe("follow-up open-tracking pixel", () => {
  const step = {
    campaignId: "campaign-1",
    stepId: "step-2",
    leadId: "lead-1",
    email: "buyer@target.com",
    subject: "Following up",
    body: "Just checking in on my last note.",
  }

  it("injects a tracking pixel pointing at the configured origin", async () => {
    const sent: Array<{ to?: string; html?: string }> = []
    const context = followupContext(sent)
    await seedMailbox(context.repository, "sales@example.com")

    const result = await sendFollowupStep(context, step)

    expect(result.ok).toBe(true)
    expect(sent).toHaveLength(1)
    const html = sent[0]!.html ?? ""
    expect(html).toContain(`${ORIGIN}/api/v1/track/open/`)
    expect(html).toContain('width="1"')
    expect(html).toContain('height="1"')
  })

  it("encodes the campaign + lead into the pixel token so opens attribute correctly", async () => {
    const sent: Array<{ to?: string; html?: string }> = []
    const context = followupContext(sent)
    await seedMailbox(context.repository, "sales@example.com")

    await sendFollowupStep(context, step)

    const match = (sent[0]!.html ?? "").match(/\/api\/v1\/track\/open\/([A-Za-z0-9_-]+)/)
    expect(match).not.toBeNull()
    const payload = decodeEmailOpenToken(match![1]!)
    expect(payload).toMatchObject({ t: TENANT, c: "campaign-1", l: "lead-1" })
    expect(payload!.m).toBeTruthy() // deterministic Message-Id, so an open maps to a send
  })

  it("uses a per-step idempotency key so different steps to one lead each send once", async () => {
    const sent: Array<{ to?: string; html?: string }> = []
    const context = followupContext(sent)
    await seedMailbox(context.repository, "sales@example.com")

    // Step 2 then step 3 to the SAME lead — distinct keys, so both deliver.
    const first = await sendFollowupStep(context, step)
    context.now = () => new Date("2026-09-07T08:03:00.000Z")
    const second = await sendFollowupStep(context, { ...step, stepId: "step-3", subject: "One more thought" })
    // Re-running step 2 (a retry tick) must NOT re-deliver — same key = deduped.
    const replay = await sendFollowupStep(context, step)

    expect(first.ok && second.ok && replay.ok).toBe(true)
    expect(sent).toHaveLength(2)
    if (replay.ok) expect(replay.duplicate).toBe(true)
  })
})
