import { createHash, randomUUID } from "node:crypto"
import type { PrismaClient, Prisma } from "@prisma/client"
import type { EmailRecipient, ChannelAccountRecord } from "./email-service"

export const CAMPAIGN_QUEUE_KIND = "campaign-email-v1"
export interface CampaignPacingSettings { dailyLimit: number; minDelayMinutes: number; timezone: string }
export const DEFAULT_CAMPAIGN_PACING: CampaignPacingSettings = { dailyLimit: 30, minDelayMinutes: 3, timezone: "Asia/Shanghai" }
export interface ApprovedCampaignEmail {
  mode?: "reply-reservation"
  version: 1; tenantId: string; campaignId: string; actorId: string; channelAccountId: string
  recipient: EmailRecipient; subject: string; body: string; origin?: string; idempotencyKey: string
  reviewMessageId?: string; sendJobId?: string; requestHash: string
}
export interface CampaignQueueItem {
  id: string; payload: ApprovedCampaignEmail; status: string; runAt: Date; lockedAt: Date | null; attempts?: number
}
export type QueueClaim = { status: "claimed"; item: CampaignQueueItem } | { status: "sent" } | { status: "held" } | { status: "cancelled" } | { status: "queued"; nextAttemptAt: Date }
export interface CampaignQueueRepository {
  findByKey(tenantId: string, idempotencyKey: string): Promise<CampaignQueueItem | null>
  enqueue(payload: ApprovedCampaignEmail, now: Date): Promise<CampaignQueueItem>
  claim(item: CampaignQueueItem, now: () => Date): Promise<QueueClaim>
  finish(item: CampaignQueueItem, status: "done" | "held" | "cancelled", now: Date, reason?: "suppressed" | "quota-exceeded"): Promise<void>
  due(now: Date, limit: number): Promise<CampaignQueueItem[]>
  reserveReply(payload: ApprovedCampaignEmail, now: () => Date): Promise<QueueClaim>
  retry(item: CampaignQueueItem, nextAttemptAt: Date, now: Date): Promise<void>
}
export function campaignRequestHash(input: unknown): string { return createHash("sha256").update(JSON.stringify(input)).digest("hex") }
function day(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
}
function nextDay(now: Date, timezone: string): number {
  const current = day(now, timezone)
  let lo = now.getTime(), hi = lo + 48 * 3_600_000
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (day(new Date(mid), timezone) === current) lo = mid; else hi = mid }
  return hi
}
export function pacingDecision(input: { item: CampaignQueueItem; rows: CampaignQueueItem[]; now: Date; settings: CampaignPacingSettings; campaignHistory?: Date[]; account: Pick<ChannelAccountRecord, "dailyLimit" | "minDelayMinutes" | "timezone" | "lastSentAt" | "sentToday" | "sentTodayDate"> }): QueueClaim | null {
  const { item, rows, now, settings, account } = input
  const related = rows.filter(row => row.id !== item.id && row.lockedAt && (row.payload.channelAccountId === item.payload.channelAccountId || row.payload.campaignId === item.payload.campaignId))
  if (related.some(row => row.status === "running" || row.status === "held")) return { status: "queued", nextAttemptAt: new Date(now.getTime() + 60_000) }
  let next = now.getTime()
  for (const scope of ["account", "campaign"] as const) {
    const policy = scope === "account" ? account : settings
    const history = scope === "campaign" ? input.campaignHistory ?? [] : []
    const scoped = related.filter(row => scope === "account" ? row.payload.channelAccountId === item.payload.channelAccountId : row.payload.campaignId === item.payload.campaignId)
    const last = Math.max(0, ...history.map(date => date.getTime()), ...scoped.map(row => row.lockedAt!.getTime()), scope === "account" && account.lastSentAt ? new Date(account.lastSentAt).getTime() : 0)
    next = Math.max(next, last + policy.minDelayMinutes * 60_000)
    const reservations = scoped.filter(row => day(row.lockedAt!, policy.timezone) === day(now, policy.timezone)).length
    // Existing account counters include successful queue sends. Count outstanding
    // reservations additionally; never subtract/refund uncertain capacity.
    const baseline = scope === "account" ? account.sentTodayDate === day(now, policy.timezone) ? account.sentToday : 0 : history.filter(date => day(date, policy.timezone) === day(now, policy.timezone)).length
    const unaccounted = scoped.filter(row => row.status !== "done" && day(row.lockedAt!, policy.timezone) === day(now, policy.timezone)).length
    const count = Math.max(reservations, baseline + unaccounted)
    if (count >= policy.dailyLimit) next = Math.max(next, nextDay(now, policy.timezone))
  }
  return next > now.getTime() ? { status: "queued", nextAttemptAt: new Date(next) } : null
}
function replay(item: CampaignQueueItem): QueueClaim | null {
  if (item.status === "done") return { status: "sent" }
  if (item.status === "running" || item.status === "held") return { status: "held" }
  if (item.status === "cancelled") return { status: "cancelled" }
  return null
}
export function createInMemoryCampaignQueueRepository(input: {
  account: (tenantId: string, accountId: string) => Promise<ChannelAccountRecord | null>
  campaign?: (tenantId: string, campaignId: string) => Promise<(CampaignPacingSettings & { status: string }) | null>
  suppressed: (tenantId: string, email: string) => Promise<boolean>
}): CampaignQueueRepository {
  const rows: CampaignQueueItem[] = []
  let serial: Promise<unknown> = Promise.resolve()
  function exclusive<T>(fn: () => Promise<T>): Promise<T> { const result = serial.then(fn); serial = result.catch(() => undefined); return result }
  return {
    findByKey: async (tenantId, key) => rows.find(row => row.payload.tenantId === tenantId && row.payload.idempotencyKey === key && row.status !== "rejected") ?? null,
    retry: (item, nextAttemptAt, now) => exclusive(async () => {
      const row = rows.find(row => row.id === item.id && row.payload.tenantId === item.payload.tenantId)!
      if (row.status !== "running") return
      rows.push({ ...row, id: randomUUID(), status: "rejected", lockedAt: now })
      row.status = "pending"; row.lockedAt = null; row.runAt = nextAttemptAt
    }),
    reserveReply: (payload, clock) => exclusive(async () => {
      const account = await input.account(payload.tenantId, payload.channelAccountId)
      const now = clock()
      if (!account || !["connected", "warming"].includes(account.status)) return { status: "queued", nextAttemptAt: new Date(now.getTime() + 60_000) }
      const item: CampaignQueueItem = { id: randomUUID(), payload: { ...payload, mode: "reply-reservation" }, status: "running", runAt: now, lockedAt: now }
      const blocked = pacingDecision({ item, rows: rows.filter(row => row.payload.tenantId === payload.tenantId), now, account, settings: { dailyLimit: Number.MAX_SAFE_INTEGER, minDelayMinutes: 0, timezone: account.timezone } })
      if (blocked) return blocked
      rows.push(item); return { status: "claimed", item }
    }),
    enqueue: (payload, now) => exclusive(async () => {
      const existing = rows.find(row => row.payload.tenantId === payload.tenantId && row.payload.idempotencyKey === payload.idempotencyKey)
      if (existing) { if (existing.payload.requestHash !== payload.requestHash) throw new Error("Campaign request conflicts with approved content"); return existing }
      const row = { id: randomUUID(), payload: structuredClone(payload), status: "pending", runAt: now, lockedAt: null }; rows.push(row); return row
    }),
    claim: (item, clock) => exclusive(async () => {
      const row = rows.find(row => row.id === item.id && row.payload.tenantId === item.payload.tenantId)!
      const prior = replay(row); if (prior) return prior
      const campaign = input.campaign ? await input.campaign(row.payload.tenantId, row.payload.campaignId) : { ...DEFAULT_CAMPAIGN_PACING, status: "running" }
      const account = await input.account(row.payload.tenantId, row.payload.channelAccountId)
      const now = clock()
      if (!campaign || campaign.status === "done" || await input.suppressed(row.payload.tenantId, row.payload.recipient.email)) { row.status = "cancelled"; return { status: "cancelled" } }
      if ((row.attempts ?? 0) > 0 && row.runAt > now) return { status: "queued", nextAttemptAt: row.runAt }
      if (!account || !["connected", "warming"].includes(account.status) || campaign.status === "paused") { row.runAt = new Date(now.getTime() + 60_000); return { status: "queued", nextAttemptAt: row.runAt } }
      const blocked = pacingDecision({ item: row, rows: rows.filter(r => r.payload.tenantId === row.payload.tenantId), now, settings: campaign, account })
      if (blocked) { if (blocked.status === "queued") row.runAt = blocked.nextAttemptAt; return blocked }
      row.status = "running"; row.lockedAt = now; row.attempts = (row.attempts ?? 0) + 1; return { status: "claimed", item: row }
    }),
    finish: (item, status, now) => exclusive(async () => { const row = rows.find(row => row.id === item.id)!; row.status = status; row.lockedAt = now }),
    due: async (now, limit) => rows.filter(row => row.status === "pending" && row.runAt <= now).slice(0, limit),
  }
}
export function createPrismaCampaignQueueRepository(client: PrismaClient): CampaignQueueRepository {
  const decode = (row: { id: string; payload: unknown; status: string; runAt: Date; lockedAt: Date | null }): CampaignQueueItem => {
    const payload = row.payload as ApprovedCampaignEmail
    if (payload.version !== 1 || !payload.tenantId || !payload.channelAccountId || !payload.requestHash) throw new Error("Unsupported campaign queue payload")
    return { ...row, payload }
  }
  return {
    async findByKey(tenantId, idempotencyKey) {
      const row = await client.jobRun.findUnique({ where: { tenantId_kind_idempotencyKey: { tenantId, kind: CAMPAIGN_QUEUE_KIND, idempotencyKey } } })
      return row ? decode(row) : null
    },
    async retry(item, nextAttemptAt, now) {
      await client.$transaction(async tx => {
        const changed = await tx.jobRun.updateMany({ where: { id: item.id, tenantId: item.payload.tenantId, status: "running" }, data: { status: "pending", lockedAt: null, runAt: nextAttemptAt } })
        if (changed.count) await tx.jobRun.create({ data: { tenantId: item.payload.tenantId, kind: CAMPAIGN_QUEUE_KIND, payload: item.payload as unknown as Prisma.InputJsonValue, status: "rejected", lockedAt: now, runAt: now } })
      })
    },
    async reserveReply(payload, clock) {
      return client.$transaction(async tx => {
        const key = `email-account:${payload.tenantId}:${payload.channelAccountId}`
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
        const account = await tx.channelAccount.findFirst({ where: { tenantId: payload.tenantId, id: payload.channelAccountId } })
        const now = clock()
        if (!account || !["connected", "warming"].includes(account.status)) return { status: "queued", nextAttemptAt: new Date(now.getTime() + 60_000) }
        const item: CampaignQueueItem = { id: randomUUID(), payload: { ...payload, mode: "reply-reservation" }, status: "running", runAt: now, lockedAt: now }
        const rows = (await tx.jobRun.findMany({ where: { tenantId: payload.tenantId, kind: CAMPAIGN_QUEUE_KIND, lockedAt: { not: null } } })).map(decode)
        const blocked = pacingDecision({ item, rows, now, account, settings: { dailyLimit: Number.MAX_SAFE_INTEGER, minDelayMinutes: 0, timezone: account.timezone } })
        if (blocked) return blocked
        const row = await tx.jobRun.create({ data: { id: item.id, tenantId: payload.tenantId, kind: CAMPAIGN_QUEUE_KIND, payload: item.payload as unknown as Prisma.InputJsonValue, status: "running", runAt: now, lockedAt: now } })
        return { status: "claimed", item: decode(row) }
      })
    },
    async enqueue(payload, now) {
      const row = await client.jobRun.upsert({ where: { tenantId_kind_idempotencyKey: { tenantId: payload.tenantId, kind: CAMPAIGN_QUEUE_KIND, idempotencyKey: payload.idempotencyKey } }, create: { tenantId: payload.tenantId, kind: CAMPAIGN_QUEUE_KIND, idempotencyKey: payload.idempotencyKey, payload: payload as unknown as Prisma.InputJsonValue, runAt: now }, update: {} })
      const item = decode(row)
      if (item.payload.requestHash !== payload.requestHash) throw new Error("Campaign request conflicts with approved content")
      return item
    },
    async claim(item, clock) {
      return client.$transaction(async tx => {
        const p = item.payload
        // Global fixed order: account then campaign. All processes use the same keys.
        for (const key of [`email-account:${p.tenantId}:${p.channelAccountId}`, `email-campaign:${p.tenantId}:${p.campaignId}`]) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
        }
        const raw = await tx.jobRun.findFirstOrThrow({ where: { id: item.id, tenantId: p.tenantId, kind: CAMPAIGN_QUEUE_KIND } })
        const row = decode(raw); const prior = replay(row); if (prior) return prior
        const campaign = await tx.campaign.findFirst({ where: { id: p.campaignId, tenantId: p.tenantId } })
        const account = await tx.channelAccount.findFirst({ where: { id: p.channelAccountId, tenantId: p.tenantId, provider: { not: "linkedin" } } })
        const suppressed = await tx.suppressionEntry.findFirst({ where: { tenantId: p.tenantId, email: p.recipient.email.toLowerCase() } })
        const now = clock()
        if (!campaign || campaign.status === "done" || suppressed) {
          await tx.jobRun.update({ where: { id: row.id }, data: { status: "cancelled" } })
          if (p.sendJobId) await tx.sendJob.updateMany({ where: { id: p.sendJobId, tenantId: p.tenantId, status: "pending" }, data: { status: "cancelled", lastError: "活动已结束或收件人已停止接收邮件。", retryScheduledAt: null, updatedAt: now } })
          if (p.reviewMessageId) await tx.message.updateMany({ where: { id: p.reviewMessageId, tenantId: p.tenantId, status: "pending" }, data: { status: "failed" } })
          return { status: "cancelled" }
        }
        if ((row.attempts ?? 0) > 0 && row.runAt > now) return { status: "queued", nextAttemptAt: row.runAt }
        let blocked: QueueClaim | null = null
        if (!account || !["connected", "warming"].includes(account.status) || campaign.status === "paused") blocked = { status: "queued", nextAttemptAt: new Date(now.getTime() + 60_000) }
        else {
          const rows = (await tx.jobRun.findMany({ where: { tenantId: p.tenantId, kind: CAMPAIGN_QUEUE_KIND, lockedAt: { not: null } } })).map(decode)
          const history = await tx.$queryRaw<Array<{ attemptedAt: Date }>>`SELECT a."attemptedAt" FROM "SendAttempt" a JOIN "SendJob" j ON a."sendJobId" = j.id AND a."tenantId" = j."tenantId" WHERE a."tenantId" = ${p.tenantId} AND j."campaignId" = ${p.campaignId} AND a.status = 'sent'`
          blocked = pacingDecision({ item: row, rows, now, settings: campaign, account, campaignHistory: history.map(row => row.attemptedAt) })
        }
        if (blocked) { if (blocked.status === "queued") await tx.jobRun.update({ where: { id: row.id }, data: { runAt: blocked.nextAttemptAt } }); return blocked }
        const claimed = await tx.jobRun.update({ where: { id: row.id }, data: { status: "running", lockedAt: now, attempts: { increment: 1 } } })
        return { status: "claimed", item: decode(claimed) }
      })
    },
    async finish(item, status, now, reason) {
      await client.$transaction(async tx => {
        const changed = await tx.jobRun.updateMany({ where: { id: item.id, tenantId: item.payload.tenantId, status: "running" }, data: { status, lockedAt: now } })
        if (!changed.count) return
        if (status === "done" && item.payload.reviewMessageId) await tx.message.updateMany({ where: { id: item.payload.reviewMessageId, tenantId: item.payload.tenantId }, data: { status: "sent", sentAt: now } })
        if (status === "done" && item.payload.sendJobId) await tx.sendJob.updateMany({ where: { id: item.payload.sendJobId, tenantId: item.payload.tenantId, status: "pending" }, data: { status: "sent", lastError: null, retryScheduledAt: null, updatedAt: now } })
        if (status === "cancelled" && item.payload.sendJobId) await tx.sendJob.updateMany({ where: { id: item.payload.sendJobId, tenantId: item.payload.tenantId, status: "pending" }, data: { status: reason === "suppressed" ? "cancelled" : "failed", lastError: reason === "suppressed" ? "收件人已停止接收邮件。" : reason === "quota-exceeded" ? "发送额度不足，重试次数已用完。" : "邮件服务商未接受本次发送。", retryScheduledAt: null, updatedAt: now } })
        if (status === "cancelled" && item.payload.reviewMessageId) await tx.message.updateMany({ where: { id: item.payload.reviewMessageId, tenantId: item.payload.tenantId, status: "pending" }, data: { status: "failed" } })
      })
    },
    async due(now, limit) { return (await client.jobRun.findMany({ where: { kind: CAMPAIGN_QUEUE_KIND, status: "pending", runAt: { lte: now } }, orderBy: [{ runAt: "asc" }, { id: "asc" }], take: limit })).map(decode) },
  }
}
