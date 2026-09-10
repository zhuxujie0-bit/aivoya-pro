import { afterAll, describe, expect, it } from "vitest"
import { randomUUID } from "node:crypto"
import { createPrismaClient } from "./db"
import { createPrismaCampaignQueueRepository, type ApprovedCampaignEmail } from "./campaign-email-queue"
import { createCampaignRepository } from "./campaign-prisma-repository"
import { handleCampaignApiRequest } from "./campaign-api"

const configured = process.env.CAMPAIGN_PACING_TEST_DATABASE_URL
if (configured) {
  const url = new URL(configured)
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/aivoya_pacing_test") throw new Error("Pacing integration tests require the isolated local aivoya_pacing_test database")
}
describe.skipIf(!configured)("PostgreSQL durable campaign pacing", () => {
  const tenantId = `pacing-test-${randomUUID()}`
  const firstClient = configured ? createPrismaClient(configured) : null
  const secondClient = configured ? createPrismaClient(configured) : null
  afterAll(async () => {
    if (!firstClient || !secondClient) return
    await firstClient.jobRun.deleteMany({ where: { tenantId } })
    await firstClient.sendAttempt.deleteMany({ where: { tenantId } })
    await firstClient.sendJob.deleteMany({ where: { tenantId } })
    await firstClient.campaign.deleteMany({ where: { tenantId } })
    await firstClient.channelAccount.deleteMany({ where: { tenantId } })
    await Promise.all([firstClient.$disconnect(), secondClient.$disconnect()])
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
