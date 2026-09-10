import { afterAll, describe, expect, it, vi } from "vitest"
import { randomUUID } from "node:crypto"
import { createPrismaClient } from "./db"
import { createPrismaCampaignQueueRepository, type ApprovedCampaignEmail } from "./campaign-email-queue"
import { createCampaignRepository } from "./campaign-prisma-repository"
import { handleCampaignApiRequest } from "./campaign-api"
import { createEmailServerContext, createInMemoryEmailRepository, dispatchCampaignQueueItem } from "./email-api"

const quota = vi.hoisted(() => ({ denied: false }))
vi.mock("./quota-gate", async importOriginal => {
  const actual = await importOriginal<typeof import("./quota-gate")>()
  return { ...actual, reserveCredit: async () => { if (quota.denied) throw new actual.QuotaExceededError("lead.outreach"); return { commit: async () => {}, release: async () => {} } } }
})
vi.mock("./brand-signature", () => ({ getTenantEmailSignature: async () => null }))

const configured = process.env.CAMPAIGN_PACING_TEST_DATABASE_URL
if (configured) {
  const url = new URL(configured)
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/aivoya_pacing_test") throw new Error("Pacing integration tests require the isolated local aivoya_pacing_test database")
}
describe.skipIf(!configured)("PostgreSQL durable campaign pacing", () => {
  const tenantId = `pacing-test-${randomUUID()}`
  const firstClient = configured ? createPrismaClient(configured) : null
  const secondClient = configured ? createPrismaClient(configured) : null
  const emailRepository = createInMemoryEmailRepository()
  afterAll(async () => {
    if (!firstClient || !secondClient) return
    await firstClient.jobRun.deleteMany({ where: { tenantId } })
    await firstClient.sendAttempt.deleteMany({ where: { tenantId } })
    await firstClient.sendJob.deleteMany({ where: { tenantId } })
    await firstClient.message.deleteMany({ where: { tenantId } })
    await firstClient.conversation.deleteMany({ where: { tenantId } })
    await firstClient.campaignStep.deleteMany({ where: { tenantId } })
    await firstClient.suppressionEntry.deleteMany({ where: { tenantId } })
    await firstClient.campaign.deleteMany({ where: { tenantId } })
    await firstClient.channelAccount.deleteMany({ where: { tenantId } })
    await Promise.all([firstClient.$disconnect(), secondClient.$disconnect()])
  })
  it.each(["permanent-rejection", "suppression", "late-suppression", "exhausted-quota"])("finalizes %s queue and scheduled job without scheduler retries", async outcome => {
    let at = new Date("2026-09-10T01:00:00Z")
    const client = firstClient!, now = () => at
    quota.denied = outcome === "exhausted-quota"
    const campaign = await client.campaign.create({ data: { tenantId, name: outcome, status: "running" } })
    const account = await emailRepository.upsertChannelAccount(tenantId, { provider: "custom-smtp", email: `${outcome}@example.invalid`, displayName: "Fixture", authMode: "app-password", smtpHost: "smtp.example.invalid", smtpPort: 465, imapHost: "", imapPort: null, security: "ssl", username: "fixture", encryptedSecret: "fixture", dailyLimit: 100, minDelayMinutes: 1, replySyncEnabled: false, lastTestAt: now() })
    await client.channelAccount.create({ data: { id: account.id, tenantId, provider: "custom-smtp", email: account.email, dailyLimit: 100, minDelayMinutes: 1 } })
    const step = await client.campaignStep.create({ data: { tenantId, campaignId: campaign.id, position: 1, subject: "Approved", body: "Approved" } })
    const job = await client.sendJob.create({ data: { tenantId, campaignId: campaign.id, leadId: outcome, stepId: step.id, attempts: 2, scheduledAt: now(), retryScheduledAt: now() } })
    const queue = createPrismaCampaignQueueRepository(client)
    const recipient = { email: `${outcome}-buyer@example.invalid`, fullName: "Buyer", company: "Fixture" }
    const conversation = await client.conversation.create({ data: { tenantId, campaignId: campaign.id, channel: "email", subject: "Approved" } })
    const review = await client.message.create({ data: { tenantId, conversationId: conversation.id, direction: "outgoing", toHandle: recipient.email, originalText: "Approved", status: "pending" } })
    const item = await queue.enqueue({ version: 1, tenantId, campaignId: campaign.id, actorId: "fixture", channelAccountId: account.id, recipient, subject: "Approved", body: "Approved", idempotencyKey: outcome, requestHash: outcome, sendJobId: job.id, reviewMessageId: review.id }, now())
    if (outcome === "suppression") await client.suppressionEntry.create({ data: { tenantId, email: recipient.email, reason: "manual" } })
    emailRepository.campaignQueue = queue
    // PostgreSQL claim sees no suppression; the transport-side check sees the
    // newly suppressed recipient after admission.
    emailRepository.isSuppressed = async (_, email) => outcome === "late-suppression" && email === recipient.email
    let calls = 0
    const context = createEmailServerContext({ repository: emailRepository, now, transportFactory: () => ({ verify: async () => {}, sendMail: async () => { calls++; if (outcome === "permanent-rejection") throw { responseCode: 550 }; return {} } }) })
    if (outcome === "exhausted-quota") for (let attempt = 1; attempt < 5; attempt++) {
      expect(await dispatchCampaignQueueItem(context, item)).toMatchObject({ status: "queued", sent: 0 })
      at = new Date(at.getTime() + attempt * 5 * 60_000)
    }
    const response = await handleCampaignApiRequest(new Request(`http://localhost/api/v1/campaigns/reviews/${review.id}/approve`, { method: "POST" }), { actor: { tenantId, userId: "fixture-admin", role: "admin" }, repository: createCampaignRepository(client), emailSender: () => dispatchCampaignQueueItem(context, item) })
    expect(await response.json()).toMatchObject({ ok: true, sent: false })
    expect(await client.jobRun.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ status: "cancelled", attempts: outcome === "suppression" ? 0 : outcome === "exhausted-quota" ? 5 : 1 })
    expect(await client.sendJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: outcome.includes("suppression") ? "cancelled" : "failed", attempts: 2, retryScheduledAt: null })
    expect(await client.message.findUniqueOrThrow({ where: { id: review.id } })).toMatchObject({ status: "failed", sentAt: null })
    await dispatchCampaignQueueItem(context, item)
    expect(calls).toBe(outcome === "permanent-rejection" ? 1 : 0)
    quota.denied = false
    if (outcome === "late-suppression" || outcome === "exhausted-quota") {
      at = new Date(at.getTime() + 3 * 60_000)
      const next = await queue.enqueue({ ...item.payload, recipient: { ...recipient, email: `${outcome}-next@example.invalid` }, idempotencyKey: `${outcome}-next`, requestHash: `${outcome}-next`, sendJobId: undefined, reviewMessageId: undefined }, now())
      expect(await dispatchCampaignQueueItem(context, next)).toMatchObject({ status: "sent", sent: 1 })
      expect(calls).toBe(1)
    }
    const later = await client.sendJob.create({ data: { tenantId, campaignId: campaign.id, leadId: `${outcome}-later`, stepId: step.id, scheduledAt: now() } })
    expect((await createCampaignRepository(client).listDueSendJobs(tenantId, now(), 1)).map(row => row.id)).toContain(later.id)
    await client.sendJob.update({ where: { id: later.id }, data: { status: "cancelled" } })
  })
  it("does not let queue-owned pending or held jobs occupy the bounded scheduler batch", async () => {
    const client = firstClient!, now = new Date("2026-09-10T01:00:00Z")
    const campaign = await client.campaign.create({ data: { tenantId, name: "Bounded scheduler", status: "running" } })
    const step = await client.campaignStep.create({ data: { tenantId, campaignId: campaign.id, position: 1, body: "Approved" } })
    for (const status of ["pending", "held"]) {
      const job = await client.sendJob.create({ data: { tenantId, campaignId: campaign.id, leadId: status, stepId: step.id, scheduledAt: new Date(now.getTime() - 60_000) } })
      await client.jobRun.create({ data: { tenantId, kind: "campaign-email-v1", status, runAt: now, payload: { version: 1, tenantId, campaignId: campaign.id, actorId: "fixture", channelAccountId: "batch-fixture", recipient: { email: "fixture@example.invalid", fullName: "Fixture", company: "Fixture" }, subject: "Approved", body: "Approved", idempotencyKey: job.id, requestHash: job.id, sendJobId: job.id } } })
    }
    const later = await client.sendJob.create({ data: { tenantId, campaignId: campaign.id, leadId: "later", stepId: step.id, scheduledAt: now } })
    expect((await createCampaignRepository(client).listDueSendJobs(tenantId, now, 1)).map(row => row.id)).toEqual([later.id])
    await client.sendJob.updateMany({ where: { tenantId, campaignId: campaign.id }, data: { status: "cancelled" } })
  })
  it("round-trips custom settings through real create, list, detail and partial PATCH", async () => {
    const repository = createCampaignRepository(firstClient!)
    const context = { actor: { tenantId, userId: "fixture-admin", role: "admin" as const }, repository }
    const create = await handleCampaignApiRequest(new Request("http://localhost/api/v1/campaigns", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Saved settings", dailyLimit: 17, minDelayMinutes: 11, timezone: "Europe/Berlin" }) }), context)
    const created = await create.json()
    expect(created.campaign).toMatchObject({ dailyLimit: 17, minDelayMinutes: 11, timezone: "Europe/Berlin" })
    const id = created.campaign.id
    const listed = await repository.listCampaigns(tenantId)
    expect(listed.find(row => row.id === id)).toMatchObject({ dailyLimit: 17, minDelayMinutes: 11, timezone: "Europe/Berlin" })
    const detail = await handleCampaignApiRequest(new Request(`http://localhost/api/v1/campaigns/${id}`), context)
    expect(await detail.json()).toMatchObject({ campaign: { dailyLimit: 17, minDelayMinutes: 11, timezone: "Europe/Berlin" } })
    const patch = await handleCampaignApiRequest(new Request(`http://localhost/api/v1/campaigns/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dailyLimit: 19 }) }), context)
    expect(await patch.json()).toMatchObject({ campaign: { dailyLimit: 19, minDelayMinutes: 11, timezone: "Europe/Berlin", status: "draft" } })
    const reloaded = await handleCampaignApiRequest(new Request(`http://localhost/api/v1/campaigns/${id}`), context)
    expect(await reloaded.json()).toMatchObject({ campaign: { dailyLimit: 19, minDelayMinutes: 11, timezone: "Europe/Berlin" } })
  })
  it("includes campaign sends made before the pacing queue was introduced", async () => {
    const client = firstClient!
    const campaign = await client.campaign.create({ data: { tenantId, name: "Historical sends", status: "running", dailyLimit: 30, minDelayMinutes: 3 } })
    const account = await client.channelAccount.create({ data: { tenantId, provider: "custom-smtp", email: "history@example.invalid", dailyLimit: 100, minDelayMinutes: 1 } })
    const job = await client.sendJob.create({ data: { tenantId, campaignId: campaign.id, leadId: "historical-lead", stepId: "historical-step", status: "sent" } })
    await client.sendAttempt.createMany({ data: Array.from({ length: 30 }, () => ({ tenantId, sendJobId: job.id, channelAccountId: account.id, status: "sent", attemptedAt: new Date("2026-09-10T01:00:00Z") })) })
    const repository = createPrismaCampaignQueueRepository(client)
    const now = () => new Date("2026-09-10T03:00:00Z")
    const item = await repository.enqueue({ version: 1, tenantId, campaignId: campaign.id, actorId: "fixture", channelAccountId: account.id, recipient: { email: "next@example.invalid", fullName: "Next", company: "Fixture" }, subject: "Approved", body: "Approved", idempotencyKey: "history-next", requestHash: "history-next" }, now())
    expect(await repository.claim(item, now)).toEqual({ status: "queued", nextAttemptAt: new Date("2026-09-10T16:00:00Z") })
  })
  it("allows one concurrent connection claim, persists replay and interval across a new repository", async () => {
    const client = firstClient!, other = secondClient!
    const campaign = await client.campaign.create({ data: { tenantId, name: "Isolated pacing test", status: "running", dailyLimit: 30, minDelayMinutes: 3 } })
    const account = await client.channelAccount.create({ data: { tenantId, provider: "custom-smtp", email: "fixture@example.invalid", dailyLimit: 100, minDelayMinutes: 1 } })
    const one = createPrismaCampaignQueueRepository(client), two = createPrismaCampaignQueueRepository(other)
    let at = new Date("2026-09-10T01:00:00Z")
    const now = () => at
    const payload = (key: string): ApprovedCampaignEmail => ({ version: 1, tenantId, campaignId: campaign.id, actorId: "fixture-actor", channelAccountId: account.id, recipient: { email: `${key}@example.invalid`, fullName: key, company: "Fixture" }, subject: "Pinned", body: "Approved", idempotencyKey: key, requestHash: key })
    const a = await one.enqueue(payload("a"), now()), b = await two.enqueue(payload("b"), now())
    const results = await Promise.all([one.claim(a, now), two.claim(b, now)])
    expect(results.map(r => r.status).sort()).toEqual(["claimed", "queued"])
    const winner = results[0].status === "claimed" ? a : b
    const loser = winner.id === a.id ? b : a
    await one.finish(winner, "done", now())
    const restarted = createPrismaCampaignQueueRepository(other)
    expect((await restarted.claim(winner, now)).status).toBe("sent")
    at = new Date("2026-09-10T01:02:59.999Z")
    expect((await restarted.claim(loser, now)).status).toBe("queued")
    at = new Date("2026-09-10T01:03:00Z")
    expect((await restarted.claim(loser, now)).status).toBe("claimed")
    at = new Date("2026-09-12T01:00:00Z")
    expect((await one.claim(loser, now)).status).toBe("held")
    expect((await client.jobRun.findUniqueOrThrow({ where: { id: loser.id } })).attempts).toBe(1)
  })
})
