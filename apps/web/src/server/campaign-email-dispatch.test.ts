import { describe, expect, it, vi } from "vitest"
import { createEmailServerContext, createInMemoryEmailRepository, sendCampaignEmail, type CampaignReviewSendInput } from "./email-api"
import { createInMemoryCampaignQueueRepository, DEFAULT_CAMPAIGN_PACING } from "./campaign-email-queue"
import { createCampaignEmailQueueWorker } from "./campaign-email-queue-worker"

const credits = vi.hoisted(() => ({ reservations: 0 }))
vi.mock("./quota-gate", async importOriginal => ({ ...await importOriginal<typeof import("./quota-gate")>(), reserveCredit: async () => { credits.reservations++; return { commit: async () => {}, release: async () => {} } } }))
vi.mock("./brand-signature", () => ({ getTenantEmailSignature: async () => null }))

async function fixture(dailyLimit = 100) {
  credits.reservations = 0
  const repository = createInMemoryEmailRepository()
  const account = await repository.upsertChannelAccount("tenant-a", { provider: "custom-smtp", email: "sales@example.com", displayName: "Sales", authMode: "app-password", smtpHost: "smtp.example.com", smtpPort: 465, imapHost: "", imapPort: null, security: "ssl", username: "sales@example.com", encryptedSecret: "test", dailyLimit, minDelayMinutes: 1, replySyncEnabled: false, lastTestAt: new Date() })
  const campaign = { ...DEFAULT_CAMPAIGN_PACING, status: "running" }
  const suppressed = new Set<string>()
  repository.campaignQueue = createInMemoryCampaignQueueRepository({ account: (tenant, id) => repository.getConnectedChannelAccount(tenant, id), campaign: async () => campaign, suppressed: async (_, email) => suppressed.has(email) })
  let at = new Date("2026-09-10T01:00:00Z"), failure: object | undefined
  const delivered: Array<{ at: number; text: string; to: string | string[] }> = []
  let calls = 0
  const context = createEmailServerContext({ repository, now: () => at, transportFactory: () => ({ verify: async () => {}, sendMail: async input => { calls++; if (failure) throw failure; delivered.push({ at: at.getTime(), text: input.text, to: input.to }); return {} } }) })
  const input = (id: string): CampaignReviewSendInput => ({ tenantId: "tenant-a", actorId: "actor-a", campaignId: "campaign-a", channelAccountId: account.id, recipient: { email: `${id}@example.com`, fullName: id, company: "Buyer" }, subject: "Approved", body: "Pinned body", idempotencyKey: id })
  return { context, repository, campaign, suppressed, input, delivered, calls: () => calls, set: (value: string) => { at = new Date(value) }, fail: (value?: object) => { failure = value } }
}

describe("approved campaign delivery", () => {
  it("deduplicates a first-round approval and send-now even with different request keys", async () => {
    const f = await fixture()
    expect(await sendCampaignEmail(f.context, { ...f.input("one"), idempotencyKey: "review-request" })).toMatchObject({ status: "sent", sent: 1 })
    f.set("2026-09-10T01:03:00Z")
    expect(await sendCampaignEmail(f.context, { ...f.input("one"), idempotencyKey: "send-now-request" })).toMatchObject({ duplicate: true, sent: 0 })
    expect(f.calls()).toBe(1)
  })
  it("sends 30 spaced emails and queues the 31st without charging it", async () => {
    const f = await fixture()
    for (let i = 0; i < 30; i++) {
      f.set(new Date(Date.parse("2026-09-10T01:00:00Z") + i * 180000).toISOString())
      expect(await sendCampaignEmail(f.context, f.input(String(i)))).toMatchObject({ status: "sent", sent: 1 })
    }
    f.set("2026-09-10T03:00:00Z")
    expect(await sendCampaignEmail(f.context, f.input("31"))).toMatchObject({ status: "queued", sent: 0 })
    expect(f.delivered).toHaveLength(30); expect(credits.reservations).toBe(30)
  })
  it("resets mailbox capacity at Shanghai midnight without stale snapshot blocking", async () => {
    const f = await fixture(1)
    await sendCampaignEmail(f.context, f.input("one"))
    expect(await sendCampaignEmail(f.context, f.input("two"))).toMatchObject({ status: "queued" })
    f.set("2026-09-10T16:00:00Z")
    expect(await createCampaignEmailQueueWorker(() => f.context).tick()).toBe(1)
    expect(f.delivered).toHaveLength(2)
  })
  it("drains persisted approved work after context restart without charging deferrals or replay", async () => {
    const f = await fixture()
    expect(await sendCampaignEmail(f.context, f.input("one"))).toMatchObject({ ok: true, status: "sent", sent: 1 })
    expect(await sendCampaignEmail(f.context, f.input("two"))).toMatchObject({ ok: true, status: "queued", sent: 0 })
    expect(await sendCampaignEmail(f.context, f.input("one"))).toMatchObject({ ok: true, duplicate: true })
    expect(f.delivered.map(row => row.at)).toEqual([Date.parse("2026-09-10T01:00:00Z")])
    expect(credits.reservations).toBe(1)
    const restarted = createEmailServerContext({ repository: f.repository, now: f.context.now, transportFactory: f.context.transportFactory })
    const worker = createCampaignEmailQueueWorker(() => restarted)
    f.set("2026-09-10T01:02:59.999Z"); expect(await worker.tick()).toBe(0); expect(credits.reservations).toBe(1)
    f.set("2026-09-10T01:03:00Z"); expect(await worker.tick()).toBe(1)
    expect(f.delivered).toEqual([{ at: Date.parse("2026-09-10T01:00:00Z"), text: "Pinned body", to: "one@example.com" }, { at: Date.parse("2026-09-10T01:03:00Z"), text: "Pinned body", to: "two@example.com" }])
    expect(credits.reservations).toBe(2)
  })
  it("retries a definite temporary rejection after backoff but holds ambiguous timeouts", async () => {
    const f = await fixture(); f.fail({ responseCode: 450 })
    expect(await sendCampaignEmail(f.context, f.input("one"))).toMatchObject({ ok: true, status: "queued", sent: 0 })
    f.fail(); const worker = createCampaignEmailQueueWorker(() => f.context)
    f.set("2026-09-10T01:04:00Z")
    expect(await sendCampaignEmail(f.context, f.input("one"))).toMatchObject({ status: "queued", sent: 0 })
    f.set("2026-09-10T01:04:59.999Z"); expect(await worker.tick()).toBe(0)
    f.set("2026-09-10T01:05:00Z"); expect(await worker.tick()).toBe(1)
    expect(f.calls()).toBe(2)
    f.set("2026-09-10T01:08:00Z"); f.fail({ code: "ETIMEDOUT" })
    expect(await sendCampaignEmail(f.context, f.input("two"))).toMatchObject({ ok: false })
    f.fail(); f.set("2026-09-12T01:00:00Z"); await worker.tick()
    expect(await sendCampaignEmail(f.context, f.input("two"))).toMatchObject({ ok: false })
    expect(f.calls()).toBe(3)
  })
  it("rechecks pause and suppression before queued transport", async () => {
    const f = await fixture(); await sendCampaignEmail(f.context, f.input("one")); await sendCampaignEmail(f.context, f.input("two"))
    const worker = createCampaignEmailQueueWorker(() => f.context)
    f.set("2026-09-10T01:03:00Z"); f.campaign.status = "paused"; expect(await worker.tick()).toBe(0)
    f.campaign.status = "running"; f.suppressed.add("two@example.com"); f.set("2026-09-10T01:04:00Z"); expect(await worker.tick()).toBe(0)
    expect(f.calls()).toBe(1); expect(credits.reservations).toBe(1)
  })
})
