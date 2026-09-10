import { describe, expect, it } from "vitest"
import { createInMemoryCampaignQueueRepository, DEFAULT_CAMPAIGN_PACING, type ApprovedCampaignEmail } from "./campaign-email-queue"
import { createInMemoryEmailRepository } from "./email-api"

async function fixture() {
  const email = createInMemoryEmailRepository()
  const account = await email.upsertChannelAccount("tenant-a", { provider: "custom-smtp", email: "sales@example.com", displayName: "Sales", authMode: "app-password", smtpHost: "smtp.example.com", smtpPort: 465, imapHost: "", imapPort: null, security: "ssl", username: "sales@example.com", encryptedSecret: "test-only", dailyLimit: 100, minDelayMinutes: 1, replySyncEnabled: false, lastTestAt: new Date() })
  const campaign = { ...DEFAULT_CAMPAIGN_PACING, status: "running" }
  const suppressed = new Set<string>()
  const repository = createInMemoryCampaignQueueRepository({ account: async () => account, campaign: async () => campaign, suppressed: async (_, email) => suppressed.has(email) })
  let at = new Date("2026-09-10T01:00:00Z")
  const now = () => at
  const set = (value: string | number) => { at = new Date(value) }
  const enqueue = (id: string) => repository.enqueue({ version: 1, tenantId: "tenant-a", campaignId: "campaign-a", actorId: "actor-a", channelAccountId: account.id, recipient: { email: `${id}@example.com`, fullName: id, company: "Buyer" }, subject: "Approved subject", body: "Approved body", idempotencyKey: id, requestHash: id } satisfies ApprovedCampaignEmail, now())
  return { repository, campaign, account, suppressed, now, set, enqueue }
}

describe("campaign queue", () => {
  it("coordinates synchronous reply reservations with campaign mailbox capacity", async () => {
    const f = await fixture(); const campaign = await f.enqueue("one")
    const reply = await f.repository.reserveReply({ ...campaign.payload, campaignId: "conversation-a", idempotencyKey: "reply", subject: "", body: "", mode: "reply-reservation" }, f.now)
    expect(reply.status).toBe("claimed")
    expect((await f.repository.claim(campaign, f.now)).status).toBe("queued")
    if (reply.status !== "claimed") throw new Error("Missing reply reservation")
    await f.repository.finish(reply.item, "done", f.now())
    f.set("2026-09-10T01:00:59.999Z"); expect((await f.repository.claim(campaign, f.now)).status).toBe("queued")
    f.set("2026-09-10T01:01:00Z"); expect((await f.repository.claim(campaign, f.now)).status).toBe("claimed")
  })
  it("allows exactly one claim at 179999ms and two at 180000ms", async () => {
    const f = await fixture(); const first = await f.enqueue("one"), second = await f.enqueue("two")
    expect((await f.repository.claim(first, f.now)).status).toBe("claimed")
    await f.repository.finish(first, "done", f.now())
    f.set("2026-09-10T01:02:59.999Z")
    expect(await f.repository.claim(second, f.now)).toEqual({ status: "queued", nextAttemptAt: new Date("2026-09-10T01:03:00Z") })
    f.set("2026-09-10T01:03:00Z")
    expect((await f.repository.claim(second, f.now)).status).toBe("claimed")
  })
  it("reserves only 30 campaign messages per Shanghai calendar day", async () => {
    const f = await fixture(); let dayOneAccepted = 0
    for (let i = 0; i < 30; i++) { f.set(Date.parse("2026-09-10T01:00:00Z") + i * 180000); const item = await f.enqueue(`${i}`); if ((await f.repository.claim(item, f.now)).status === "claimed") dayOneAccepted++; await f.repository.finish(item, "done", f.now()) }
    expect(dayOneAccepted).toBe(30)
    f.set("2026-09-10T03:00:00Z")
    const thirtyFirst = await f.repository.claim(await f.enqueue("31"), f.now)
    expect(thirtyFirst).toEqual({ status: "queued", nextAttemptAt: new Date("2026-09-10T16:00:00Z") })
  })
  it("preserves spacing across midnight and uses campaign timezone", async () => {
    const f = await fixture(); f.campaign.dailyLimit = 1; f.set("2026-09-10T15:59:00Z")
    const first = await f.enqueue("one"); await f.repository.claim(first, f.now); await f.repository.finish(first, "done", f.now())
    f.set("2026-09-10T16:00:00Z")
    expect(await f.repository.claim(await f.enqueue("two"), f.now)).toEqual({ status: "queued", nextAttemptAt: new Date("2026-09-10T16:02:00Z") })
  })
  it("serializes competing claims and never recovers an ambiguous lease automatically", async () => {
    const f = await fixture(); const one = await f.enqueue("one"), two = await f.enqueue("two")
    expect((await Promise.all([f.repository.claim(one, f.now), f.repository.claim(two, f.now)])).map(r => r.status)).toEqual(["claimed", "queued"])
    f.set("2026-09-12T01:00:00Z")
    expect((await f.repository.claim(one, f.now)).status).toBe("held")
    expect((await f.repository.claim(two, f.now)).status).toBe("queued")
  })
  it("pins content on replay, refuses conflicts, and stops paused or suppressed work", async () => {
    const f = await fixture(); const one = await f.enqueue("one")
    expect(await f.enqueue("one")).toBe(one)
    await expect(f.repository.enqueue({ ...one.payload, requestHash: "changed", body: "Changed" }, f.now())).rejects.toThrow("conflicts")
    f.campaign.status = "paused"; expect((await f.repository.claim(one, f.now)).status).toBe("queued")
    f.campaign.status = "running"; f.account.status = "error"; expect((await f.repository.claim(one, f.now)).status).toBe("queued")
    f.account.status = "connected"; f.suppressed.add("one@example.com"); expect((await f.repository.claim(one, f.now)).status).toBe("cancelled")
  })
  it("uses the stricter mailbox spacing and cap", async () => {
    const f = await fixture(); f.account.minDelayMinutes = 6; f.account.dailyLimit = 1
    const one = await f.enqueue("one"); await f.repository.claim(one, f.now); await f.repository.finish(one, "done", f.now())
    expect((await f.repository.claim(await f.enqueue("two"), f.now)).status).toBe("queued")
    f.account.dailyLimit = 40
    expect(await f.repository.claim(await f.enqueue("two"), f.now)).toEqual({ status: "queued", nextAttemptAt: new Date("2026-09-10T01:06:00Z") })
  })
})
