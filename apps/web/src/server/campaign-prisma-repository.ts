import { randomUUID } from "node:crypto"
import type { PrismaClient } from "@prisma/client"
import { evaluateCampaignEmailEligibility } from "../lib/campaign-eligibility"
import type { CampaignPacingSettings } from "./campaign-email-queue"

export type CampaignStatus = "draft" | "running" | "paused" | "done"

export class CampaignAudienceValidationError extends Error {
  constructor() {
    super("部分目标客户已不可用，请返回目标客户步骤重新选择。")
    this.name = "CampaignAudienceValidationError"
  }
}

export class CampaignRecipientValidationError extends Error {
  constructor() {
    super("部分目标客户没有有效邮箱，请补全或修正联系人后重试。")
    this.name = "CampaignRecipientValidationError"
  }
}

/**
 * Visibility scope for campaign reads/writes. `null`/`undefined` means
 * unrestricted (admins, the scheduler and other background flows); a scope
 * restricts every match to campaigns the user created — pre-RBAC rows
 * (createdByUserId NULL) stay admin-only.
 */
export interface CampaignScope {
  userId: string
}

export interface CampaignRow {
  dailyLimit?: number
  minDelayMinutes?: number
  timezone?: string
  id: string
  tenantId: string
  name: string
  channel: string
  status: string
  pauseReason: string | null
  /** Canonical User.id of the creator; null on pre-RBAC rows. */
  createdByUserId?: string | null
  startedAt?: Date | null
  reviewMaterializationStatus?: string
  reviewMaterializationError?: string | null
  reviewMaterializationAttempts?: number
  reviewMaterializationUpdatedAt?: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface CampaignStepRecord {
  id: string
  position: number
  dayOffset: number
  channel: string
  subject: string
  body: string
}

export interface AudienceMemberRecord {
  leadId: string
  company: string
  contactName: string
  email: string
  stage: string
}

export interface CampaignMetricsCounts {
  sent: number
  replied: number
  bounced: number
  unsubscribed: number
  opened: number
  audienceCount: number
}

/** One day of the 近30天效果趋势 chart — cumulative counts up to and including that day. */
export interface CampaignTrendPoint {
  /** 'MM-DD' label (Asia/Shanghai calendar day). */
  date: string
  /** cumulative 触达 (sent SendJobs). */
  reached: number
  /** cumulative 打开 — 0 until open tracking (pixel/webhook) is wired. */
  opened: number
  /** cumulative 回复 (incoming messages in the campaign's conversations). */
  replied: number
}

const TREND_TZ = "Asia/Shanghai"
const TREND_DAY_MS = 86_400_000

/** 'YYYY-MM-DD' for a date in the Asia/Shanghai calendar (keys sort chronologically). */
function trendDayKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TREND_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date)
}

/**
 * Builds `days` cumulative trend points ending today (Asia/Shanghai). Each point
 * counts every timestamp on or before that calendar day, so events older than the
 * window still form the baseline and the final point equals the all-time totals
 * (matching the headline metric cards). Pure + timezone-deterministic for tests.
 */
export function buildCumulativeTrend(input: {
  days: number
  reachedAt: Date[]
  repliedAt: Date[]
  openedAt: Date[]
  now?: Date
}): CampaignTrendPoint[] {
  const now = input.now ?? new Date()
  const dayKeys: string[] = []
  for (let i = input.days - 1; i >= 0; i--) {
    dayKeys.push(trendDayKey(new Date(now.getTime() - i * TREND_DAY_MS)))
  }
  const cumulative = (times: Date[]): number[] => {
    const keys = times.map(trendDayKey)
    return dayKeys.map((dk) => keys.reduce((n, k) => (k <= dk ? n + 1 : n), 0))
  }
  const reached = cumulative(input.reachedAt)
  const replied = cumulative(input.repliedAt)
  const opened = cumulative(input.openedAt)
  return dayKeys.map((dk, i) => ({
    date: dk.slice(5), // 'MM-DD'
    reached: reached[i]!,
    opened: opened[i]!,
    replied: replied[i]!,
  }))
}

export interface CampaignStepInput {
  position: number
  dayOffset?: number
  channel: string
  subject?: string
  body: string
}

export interface CreateCampaignInput {
  dailyLimit?: number
  minDelayMinutes?: number
  timezone?: string
  name: string
  channel?: string
  steps?: CampaignStepInput[]
  leadIds?: string[]
  /** Canonical User.id of the creator; members only see campaigns they created. */
  createdByUserId?: string | null
}

/**
 * One step edit: identifies the existing CampaignStep by id and carries the
 * new send content, timing, and optional channel. `subject` may be empty;
 * `body` must be non-empty (validated at the route). `dayOffset` is clamped
 * to >= 0 on write. Omitting channel preserves the stored value for old clients.
 */
export interface UpdateCampaignStepInput {
  id: string
  dayOffset: number
  channel?: string
  subject: string
  body: string
}

export interface PendingReviewRecord {
  messageId: string
  campaignId: string
  campaignName: string
  leadCompany: string
  recipient: string
  channel: string
  status: string
  subject: string
  body: string
  createdAt: Date
}

export interface CampaignStartBlocker {
  code: "materialization_not_ready" | "empty_audience" | "empty_steps" | "empty_step_content" | "unsupported_step_channel" | "pending_reviews" | "unapproved_audience" | "invalid_recipient" | "sender_not_connected" | "invalid_status"
  message: string
  leadIds?: string[]
  stepIds?: string[]
}

export type StartCampaignResult =
  | { kind: "not_found" }
  | { kind: "blocked"; blockers: CampaignStartBlocker[] }
  | { kind: "started"; campaign: CampaignRow; scheduled: number; alreadyDone: number }

/**
 * Resolves one review to its campaign and recipient context for scoped access
 * checks and detail display. Approval itself never sends.
 */
export interface ReviewSendContext {
  messageId: string
  conversationId: string
  campaignId: string
  leadId: string | null
  channel: string
  email: string
  fullName: string
  company: string
  subject: string
  body: string
}

/**
 * A (lead x step) pairing for a running campaign that has no SendJob yet and
 * whose dayOffset window has elapsed relative to the campaign start anchor.
 */
export interface DueSendJobPlan {
  campaignId: string
  leadId: string
  stepId: string
  /** campaign startedAt anchor + dayOffset days */
  scheduledAt: Date
}

/** Result of materializing pending SendJob rows for one campaign. */
export interface MaterializeResult {
  scheduled: number
  alreadyDone: number
}

/**
 * A pending SendJob that is due to send, hydrated with the step content and the
 * lead's contact and persisted channel. The follow-up worker sends only `email`
 * jobs through SMTP; every other channel is failed explicitly before transport.
 * `email` is empty when the lead has no contact email.
 */
export interface DueSendJob {
  id: string
  campaignId: string
  leadId: string
  stepId: string
  channel: string
  subject: string
  body: string
  email: string
  fullName: string
  company: string
  attempts: number
}

/** How the follow-up worker reports a failed send back to the SendJob row. */
export interface SendJobFailureUpdate {
  error: string
  now: Date
  /** When set, the job stays "pending" and only becomes due again at this time. */
  retryAt?: Date
  /** When true, the job is marked "failed" permanently (no more retries). */
  permanent?: boolean
}

/**
 * Result of materializing per-lead review records (Conversation + pending
 * Message rows) for one campaign so the Agent-center authorization queue is fed.
 */
export interface MaterializeReviewsResult {
  created: number
  alreadyDone: number
  skipped: number
}

export interface ReviewMaterializationOutcome {
  status: "ready" | "failed"
  errorCode: string | null
}

export interface CampaignRepository {
  hasQueuedEmailSend?(tenantId: string, sendJobId: string): Promise<boolean>
  listCampaigns(tenantId: string, scope?: CampaignScope | null): Promise<CampaignRow[]>
  createCampaign(tenantId: string, input: CreateCampaignInput): Promise<CampaignRow>
  updateCampaignPacing?(tenantId: string, id: string, settings: CampaignPacingSettings, scope?: CampaignScope | null): Promise<CampaignRow | null>
  /** Lightweight scoped lookup (no steps/audience) for existence + ownership checks. */
  findCampaign(tenantId: string, id: string, scope?: CampaignScope | null): Promise<CampaignRow | null>
  getCampaign(tenantId: string, id: string, scope?: CampaignScope | null): Promise<
    | { campaign: CampaignRow; steps: CampaignStepRecord[]; audience: AudienceMemberRecord[] }
    | null
  >
  updateStatus(
    tenantId: string,
    id: string,
    status: CampaignStatus,
    pauseReason?: string,
    scope?: CampaignScope | null,
  ): Promise<CampaignRow | null>
  /**
   * Updates the send content (subject/body), timing (dayOffset), and channel of a
   * campaign's steps in place. NOT status-gated: a running/paused/draft
   * campaign is all editable, so content can be corrected mid-flight. Only
   * steps matching a supplied id (and this tenant + campaign) are touched;
   * unknown ids are ignored. Returns the refreshed campaign + full step list
   * (same shape as getCampaign) so the route can echo it back, or null when
   * the campaign is not visible under `scope`.
   */
  updateCampaignSteps(
    tenantId: string,
    id: string,
    steps: UpdateCampaignStepInput[],
    scope?: CampaignScope | null,
  ): Promise<{ campaign: CampaignRow; steps: CampaignStepRecord[] } | null>
  computeMetrics(tenantId: string, campaignId: string): Promise<CampaignMetricsCounts>
  computeDailyTrend(tenantId: string, campaignId: string, days?: number): Promise<CampaignTrendPoint[]>
  listPendingReviews(tenantId: string, campaignId: string): Promise<PendingReviewRecord[]>
  listCampaignReviews(tenantId: string, campaignId: string): Promise<PendingReviewRecord[]>
  countPendingReviews(tenantId: string, campaignId: string): Promise<number>
  findConnectedEmailSender(tenantId: string): Promise<{ id: string; email: string } | null>
  approveReview(tenantId: string, messageId: string): Promise<boolean>
  rejectReview(tenantId: string, messageId: string): Promise<boolean>
  markReviewSent?(tenantId: string, messageId: string): Promise<boolean>
  /**
   * Resolves the recipient + content for scoped review access and readiness.
   */
  getReviewSendContext(tenantId: string, messageId: string): Promise<ReviewSendContext | null>
  startCampaign(tenantId: string, campaignId: string, now: Date, scope?: CampaignScope | null): Promise<StartCampaignResult>
  /**
   * For every 'running' campaign, returns the (lead x step) SendJob rows that
   * should exist because their dayOffset window has elapsed by `now` but which
   * have not been materialized yet.
   */
  dueSendJobs(tenantId: string, now: Date): Promise<DueSendJobPlan[]>
  /**
   * Idempotently creates pending SendJob rows for every (audience lead x step)
   * of one campaign that does not already exist. Returns how many rows were
   * newly scheduled versus already present.
   */
  materializeCampaignJobs(tenantId: string, campaignId: string, now: Date): Promise<MaterializeResult>
  /**
   * Tenant IDs that currently own at least one 'running' campaign. The follow-up
   * worker uses this to drive a per-tenant tick without scanning every tenant.
   */
  listRunningCampaignTenantIds(): Promise<string[]>
  /**
   * Pending SendJob rows whose send window has elapsed (`scheduledAt <= now` and
   * any `retryScheduledAt` also elapsed), hydrated with step content + lead
   * contact and capped at `limit`, oldest first. This is the follow-up worker's
   * work queue.
   */
  listDueSendJobs(tenantId: string, now: Date, limit: number): Promise<DueSendJob[]>
  /** Marks a SendJob "sent" (idempotent: a non-pending job is left untouched). */
  markSendJobSent(tenantId: string, jobId: string, now: Date): Promise<void>
  /**
   * Records a failed send attempt: increments `attempts`, stores `lastError`, and
   * either reschedules the job (retryScheduledAt) or fails it permanently.
   */
  markSendJobFailed(tenantId: string, jobId: string, update: SendJobFailureUpdate): Promise<void>
  /**
   * Idempotently materializes the first-round outreach content for every
   * audience lead into a `Conversation` (one per lead x campaign) plus a
   * `Message` with status "pending-approval", so the content surfaces in the
   * Agent-center review queue and can be authorized. Safe to call repeatedly:
   * conversations are keyed by a deterministic externalThreadId and messages
   * are not duplicated when a review row already exists for that lead.
   */
  materializeReviews(tenantId: string, campaignId: string): Promise<MaterializeReviewsResult>
  recordReviewMaterialization(tenantId: string, campaignId: string, outcome: ReviewMaterializationOutcome): Promise<void>
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Deterministic scheduledAt for a step: campaign anchor + dayOffset days. */
export function stepScheduledAt(anchor: Date, dayOffset: number): Date {
  return new Date(anchor.getTime() + Math.max(0, dayOffset) * DAY_MS)
}

/**
 * The id of a campaign's initial-outreach step: the lowest-position step with a
 * non-empty body — the SAME step `materializeReviews` sends through the human
 * review queue. Explicit start creates its SendJob; later scheduler ticks exclude
 * it so the opening email cannot be materialized twice.
 */
export function firstOutreachStepId(steps: { id: string; body: string }[]): string | null {
  return steps.find((step) => step.body.trim().length > 0)?.id ?? null
}

/** True when a Message.toHandle already holds a plausible email address. */
function isEmailHandle(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}

function toCampaignRow(row: {
  dailyLimit: number
  minDelayMinutes: number
  timezone: string
  id: string
  tenantId: string
  name: string
  channel: string
  status: string
  pauseReason: string | null
  createdByUserId?: string | null
  startedAt?: Date | null
  reviewMaterializationStatus?: string
  reviewMaterializationError?: string | null
  reviewMaterializationAttempts?: number
  reviewMaterializationUpdatedAt?: Date | null
  createdAt: Date
  updatedAt: Date
}): CampaignRow {
  return {
    dailyLimit: row.dailyLimit,
    minDelayMinutes: row.minDelayMinutes,
    timezone: row.timezone,
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    channel: row.channel,
    status: row.status,
    pauseReason: row.pauseReason,
    createdByUserId: row.createdByUserId ?? null,
    startedAt: row.startedAt ?? null,
    reviewMaterializationStatus: row.reviewMaterializationStatus ?? "pending",
    reviewMaterializationError: row.reviewMaterializationError ?? null,
    reviewMaterializationAttempts: row.reviewMaterializationAttempts ?? 0,
    reviewMaterializationUpdatedAt: row.reviewMaterializationUpdatedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** Prisma where fragment enforcing a CampaignScope; {} when unrestricted. */
function scopeWhere(scope: CampaignScope | null | undefined): { createdByUserId?: string } {
  return scope ? { createdByUserId: scope.userId } : {}
}

export function createCampaignRepository(client: PrismaClient): CampaignRepository {
  return {
    async hasQueuedEmailSend(tenantId, sendJobId) {
      return Boolean(await client.jobRun.findFirst({ where: { tenantId, kind: "campaign-email-v1", payload: { path: ["sendJobId"], equals: sendJobId } }, select: { id: true } }))
    },
    async listCampaigns(tenantId, scope) {
      const rows = await client.campaign.findMany({
        where: { tenantId, ...scopeWhere(scope) },
        orderBy: { createdAt: "desc" },
      })
      return rows.map(toCampaignRow)
    },

    async createCampaign(tenantId, input) {
      const leadIds = Array.from(new Set((input.leadIds ?? []).map(id => id.trim()).filter(Boolean)))
      if (leadIds.length === 0) throw new CampaignAudienceValidationError()
      // Validate the selected audience and persist the whole draft atomically.
      // A failed step/audience write must not leave a misleading empty campaign.
      return client.$transaction(async (transaction) => {
        const availableLeads = await transaction.lead.findMany({
          where: { tenantId, id: { in: leadIds } },
          select: { id: true, contactId: true },
        })
        if (availableLeads.length !== leadIds.length) throw new CampaignAudienceValidationError()
        if ((input.steps ?? []).some((step) => step.channel === "email")) {
          const contactIds = availableLeads.map((lead) => lead.contactId).filter((id): id is string => Boolean(id))
          const contacts = contactIds.length > 0 ? await transaction.contact.findMany({
            where: { tenantId, id: { in: contactIds } },
            select: { id: true, email: true, verificationStatus: true },
          }) : []
          const contactsById = new Map(contacts.map((contact) => [contact.id, contact] as const))
          const invalidRecipient = availableLeads.some((lead) => {
            const contact = lead.contactId ? contactsById.get(lead.contactId) : undefined
            return !evaluateCampaignEmailEligibility({
              email: contact?.email,
              verified: contact?.verificationStatus === "verified",
              knownInvalid: contact?.verificationStatus === "undeliverable",
            }).eligible
          })
          if (invalidRecipient) throw new CampaignRecipientValidationError()
        }
        const campaign = await transaction.campaign.create({
          data: {
            id: `campaign-${randomUUID()}`,
            tenantId,
            name: input.name,
            channel: input.channel && input.channel.trim() ? input.channel.trim() : "email",
            status: "draft",
            dailyLimit: input.dailyLimit ?? 30,
            minDelayMinutes: input.minDelayMinutes ?? 3,
            timezone: input.timezone ?? "Asia/Shanghai",
            createdByUserId: input.createdByUserId ?? null,
          },
        })
        const steps = input.steps ?? []
        if (steps.length > 0) {
          await transaction.campaignStep.createMany({
            data: steps.map((step) => ({
              id: `campaign-step-${randomUUID()}`,
              tenantId,
              campaignId: campaign.id,
              position: step.position,
              dayOffset: step.dayOffset ?? 0,
              channel: step.channel,
              subject: step.subject ?? "",
              body: step.body,
            })),
          })
        }
        await transaction.campaignAudience.createMany({
          data: leadIds.map((leadId) => ({
            id: `campaign-audience-${randomUUID()}`,
            tenantId,
            campaignId: campaign.id,
            leadId,
          })),
          skipDuplicates: true,
        })
        return toCampaignRow(campaign)
      })
    },

    async findCampaign(tenantId, id, scope) {
      const campaign = await client.campaign.findFirst({
        where: { tenantId, id, ...scopeWhere(scope) },
      })
      return campaign ? toCampaignRow(campaign) : null
    },

    async getCampaign(tenantId, id, scope) {
      const campaign = await client.campaign.findFirst({
        where: { tenantId, id, ...scopeWhere(scope) },
      })
      if (!campaign) return null
      const stepRows = await client.campaignStep.findMany({
        where: { tenantId, campaignId: id },
        orderBy: { position: "asc" },
      })
      const steps: CampaignStepRecord[] = stepRows.map((step) => ({
        id: step.id,
        position: step.position,
        dayOffset: step.dayOffset,
        channel: step.channel,
        subject: step.subject,
        body: step.body,
      }))

      const audienceRows = await client.campaignAudience.findMany({
        where: { tenantId, campaignId: id },
        orderBy: { createdAt: "asc" },
      })
      const audience: AudienceMemberRecord[] = []
      for (const member of audienceRows) {
        const lead = await client.lead.findFirst({
          where: { tenantId, id: member.leadId },
          select: { id: true, stage: true, companyId: true, contactId: true },
        })
        let company = ""
        let contactName = ""
        let email = ""
        if (lead) {
          const companyRow = await client.company.findFirst({
            where: { tenantId, id: lead.companyId },
            select: { name: true },
          })
          company = companyRow?.name ?? ""
          if (lead.contactId) {
            const contactRow = await client.contact.findFirst({
              where: { tenantId, id: lead.contactId },
              select: { fullName: true, email: true },
            })
            contactName = contactRow?.fullName ?? ""
            email = contactRow?.email ?? ""
          }
        }
        audience.push({
          leadId: member.leadId,
          company,
          contactName,
          email,
          stage: lead?.stage ?? "",
        })
      }

      return { campaign: toCampaignRow(campaign), steps, audience }
    },

    async updateStatus(tenantId, id, status, pauseReason, scope) {
      const existing = await client.campaign.findFirst({
        where: { tenantId, id, ...scopeWhere(scope) },
      })
      if (!existing) return null
      const updated = await client.campaign.update({
        where: { id },
        data: {
          status,
          pauseReason: status === "paused" ? (pauseReason ?? null) : null,
        },
      })
      return toCampaignRow(updated)
    },

    async updateCampaignPacing(tenantId, id, settings, scope) {
      const where = { tenantId, id, ...(scope ? { createdByUserId: scope.userId } : {}), status: { not: "done" } }
      const updated = await client.campaign.updateMany({ where, data: settings })
      return updated.count ? client.campaign.findFirst({ where }) : null
    },
    async updateCampaignSteps(tenantId, id, steps, scope) {
      const campaign = await client.campaign.findFirst({
        where: { tenantId, id, ...scopeWhere(scope) },
      })
      if (!campaign) return null

      // Update each supplied step by id, scoped to this tenant + campaign so a
      // forged id can never reach another tenant's rows. updateMany matches
      // nothing for unknown ids, which we silently ignore. Intentionally NOT
      // status-gated — running campaigns are editable.
      for (const step of steps) {
        await client.campaignStep.updateMany({
          where: { tenantId, campaignId: id, id: step.id },
          data: {
            dayOffset: Math.max(0, step.dayOffset),
            ...(step.channel ? { channel: step.channel } : {}),
            subject: step.subject,
            body: step.body,
          },
        })
      }

      const stepRows = await client.campaignStep.findMany({
        where: { tenantId, campaignId: id },
        orderBy: { position: "asc" },
      })
      const refreshed: CampaignStepRecord[] = stepRows.map((row) => ({
        id: row.id,
        position: row.position,
        dayOffset: row.dayOffset,
        channel: row.channel,
        subject: row.subject,
        body: row.body,
      }))
      return { campaign: toCampaignRow(campaign), steps: refreshed }
    },

    async computeMetrics(tenantId, campaignId) {
      // sent = SendJob rows for this campaign in sent status.
      const sent = await client.sendJob.count({
        where: { tenantId, campaignId, status: "sent" },
      })
      const audienceCount = await client.campaignAudience.count({
        where: { tenantId, campaignId },
      })
      const unsubscribed = await client.unsubscribeEvent.count({
        where: { tenantId, campaignId },
      })

      // replied = distinct incoming Messages whose Conversation belongs to this campaign.
      const conversations = await client.conversation.findMany({
        where: { tenantId, campaignId },
        select: { id: true },
      })
      const conversationIds = conversations.map((row) => row.id)
      let replied = 0
      if (conversationIds.length > 0) {
        replied = await client.message.count({
          where: {
            tenantId,
            direction: "incoming",
            conversationId: { in: conversationIds },
          },
        })
      }

      // bounced = SendAttempt rows in bounced status whose SendJob belongs to this campaign.
      const sendJobs = await client.sendJob.findMany({
        where: { tenantId, campaignId },
        select: { id: true },
      })
      const sendJobIds = sendJobs.map((row) => row.id)
      let bounced = 0
      if (sendJobIds.length > 0) {
        bounced = await client.sendAttempt.count({
          where: {
            tenantId,
            status: "bounced",
            sendJobId: { in: sendJobIds },
          },
        })
      }

      // opened relies on InteractionEvent type='opened' with meta.campaignId; open
      // tracking (pixel/webhook) is not implemented, so this is effectively 0.
      const opened = await client.interactionEvent.count({
        where: {
          tenantId,
          type: "opened",
          meta: { path: ["campaignId"], equals: campaignId },
        },
      })

      return { sent, replied, bounced, unsubscribed, opened, audienceCount }
    },

    async computeDailyTrend(tenantId, campaignId, days = 30) {
      // All-time timestamps (no lower bound) so pre-window events form the cumulative
      // baseline and the final point equals the headline totals. Same sources as
      // computeMetrics: sent SendJobs, incoming messages in the campaign's conversations.
      const sentJobs = await client.sendJob.findMany({
        where: { tenantId, campaignId, status: "sent" },
        select: { updatedAt: true },
      })
      const conversations = await client.conversation.findMany({
        where: { tenantId, campaignId },
        select: { id: true },
      })
      const conversationIds = conversations.map((row) => row.id)
      const replies = conversationIds.length > 0
        ? await client.message.findMany({
            where: { tenantId, direction: "incoming", conversationId: { in: conversationIds } },
            select: { createdAt: true },
          })
        : []
      const opens = await client.interactionEvent.findMany({
        where: { tenantId, type: "opened", meta: { path: ["campaignId"], equals: campaignId } },
        select: { createdAt: true },
      })
      return buildCumulativeTrend({
        days,
        reachedAt: sentJobs.map((row) => row.updatedAt),
        repliedAt: replies.map((row) => row.createdAt),
        openedAt: opens.map((row) => row.createdAt),
      })
    },

    async listPendingReviews(tenantId, campaignId) {
      const conversations = await client.conversation.findMany({
        where: { tenantId, campaignId },
        select: { id: true, leadId: true, customerCompany: true, subject: true },
      })
      if (conversations.length === 0) return []
      const conversationCompany = new Map(
        conversations.map((row) => [row.id, row.customerCompany] as const),
      )
      const conversationSubject = new Map(conversations.map((row) => [row.id, row.subject] as const))
      /*
        Message.toHandle 是建活动那一刻冻结的收件地址，之后线索改了邮箱它不会跟着变。
        批准那一步和发送那一步读的都是当前 Contact.email（见 getReviewMessage 与
        listDueSendJobs），只有这张审核列表还在显示旧值——于是人看到的收件人和
        实际会发到的地址是两个。这里改成同一套解析：优先当前联系人邮箱，
        联系人没有邮箱时才回落到 toHandle。
      */
      const leadIds = [...new Set(conversations.flatMap((row) => row.leadId ? [row.leadId] : []))]
      const leads = leadIds.length > 0
        ? await client.lead.findMany({
          where: { tenantId, id: { in: leadIds } },
          select: { id: true, contactId: true },
        })
        : []
      const contactIds = [...new Set(leads.flatMap((lead) => lead.contactId ? [lead.contactId] : []))]
      const contacts = contactIds.length > 0
        ? await client.contact.findMany({
          where: { tenantId, id: { in: contactIds } },
          select: { id: true, email: true },
        })
        : []
      const emailByContactId = new Map(contacts.map((row) => [row.id, row.email ?? ""] as const))
      const emailByConversationId = new Map(conversations.map((row) => {
        const lead = row.leadId ? leads.find((entry) => entry.id === row.leadId) : undefined
        const email = lead?.contactId ? emailByContactId.get(lead.contactId) ?? "" : ""
        return [row.id, email] as const
      }))
      const campaign = await client.campaign.findFirst({
        where: { tenantId, id: campaignId },
        select: { name: true },
      })
      const messages = await client.message.findMany({
        where: {
          tenantId,
          status: "pending-approval",
          conversationId: { in: conversations.map((row) => row.id) },
        },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          conversationId: true,
          originalText: true,
          toHandle: true,
          channel: true,
          status: true,
          createdAt: true,
        },
      })
      return messages.map((message) => ({
        messageId: message.id,
        campaignId,
        campaignName: campaign?.name ?? "",
        leadCompany: conversationCompany.get(message.conversationId) ?? "",
        recipient: emailByConversationId.get(message.conversationId) || message.toHandle,
        channel: message.channel,
        status: message.status,
        subject: conversationSubject.get(message.conversationId) ?? "",
        body: message.originalText,
        createdAt: message.createdAt,
      }))
    },

    async countPendingReviews(tenantId, campaignId) {
      const conversations = await client.conversation.findMany({
        where: { tenantId, campaignId },
        select: { id: true },
      })
      if (conversations.length === 0) return 0
      return client.message.count({
        where: { tenantId, status: "pending-approval", conversationId: { in: conversations.map((row) => row.id) } },
      })
    },

    async findConnectedEmailSender(tenantId) {
      return client.channelAccount.findFirst({
        where: { tenantId, provider: { not: "linkedin" }, status: { in: ["connected", "warming"] } },
        orderBy: { createdAt: "asc" },
        select: { id: true, email: true },
      })
    },

    async listCampaignReviews(tenantId, campaignId) {
      const conversations = await client.conversation.findMany({
        where: { tenantId, campaignId },
        select: { id: true, leadId: true, customerCompany: true, subject: true },
      })
      if (conversations.length === 0) return []
      const campaign = await client.campaign.findFirst({ where: { tenantId, id: campaignId }, select: { name: true } })
      const byId = new Map(conversations.map((row) => [row.id, row] as const))
      const steps = await client.campaignStep.findMany({
        where: { tenantId, campaignId }, orderBy: { position: "asc" }, select: { id: true, body: true },
      })
      const firstStepId = firstOutreachStepId(steps)
      const firstJobs = firstStepId ? await client.sendJob.findMany({
        where: { tenantId, campaignId, stepId: firstStepId }, select: { leadId: true, status: true },
      }) : []
      const firstJobStatus = new Map(firstJobs.map((job) => [job.leadId, job.status] as const))
      const messages = await client.message.findMany({
        where: { tenantId, direction: "outgoing", conversationId: { in: conversations.map((row) => row.id) } },
        orderBy: { createdAt: "asc" },
        select: { id: true, conversationId: true, originalText: true, toHandle: true, channel: true, status: true, createdAt: true },
      })
      return messages.map((message) => ({
        messageId: message.id,
        campaignId,
        campaignName: campaign?.name ?? "",
        leadCompany: byId.get(message.conversationId)?.customerCompany ?? "",
        recipient: message.toHandle,
        channel: message.channel,
        status: firstJobStatus.get(byId.get(message.conversationId)?.leadId ?? "") ?? message.status,
        subject: byId.get(message.conversationId)?.subject ?? "",
        body: message.originalText,
        createdAt: message.createdAt,
      }))
    },

    async approveReview(tenantId, messageId) {
      const existing = await client.message.findFirst({ where: { tenantId, id: messageId }, select: { status: true } })
      if (existing?.status === "approved") return true
      const result = await client.message.updateMany({
        where: { tenantId, id: messageId, status: "pending-approval" },
        data: { status: "approved" },
      })
      return result.count > 0
    },

    async rejectReview(tenantId, messageId) {
      const result = await client.message.updateMany({
        where: { tenantId, id: messageId, status: "pending-approval" },
        data: { status: "manual-review" },
      })
      return result.count > 0
    },

    async markReviewSent(tenantId, messageId) {
      const result = await client.message.updateMany({
        where: { tenantId, id: messageId, status: "approved" },
        data: { status: "sent" },
      })
      return result.count > 0
    },

    async getReviewSendContext(tenantId, messageId) {
      const message = await client.message.findFirst({
        where: { tenantId, id: messageId },
        select: { id: true, conversationId: true, channel: true, toHandle: true, originalText: true },
      })
      if (!message) return null
      const conversation = await client.conversation.findFirst({
        where: { tenantId, id: message.conversationId },
        select: {
          leadId: true,
          campaignId: true,
          channel: true,
          customerName: true,
          customerCompany: true,
          subject: true,
        },
      })
      let stepChannel = ""
      if (conversation?.campaignId) {
        const campaignSteps = await client.campaignStep.findMany({
          where: { tenantId, campaignId: conversation.campaignId },
          orderBy: { position: "asc" },
          select: { channel: true, body: true },
        })
        stepChannel = campaignSteps.find((step) => step.body.trim().length > 0)?.channel ?? ""
      }

      // Prefer the live Contact email (kept in sync with the CRM); fall back to
      // the Message toHandle when it already looks like an email address.
      let email = ""
      let fullName = conversation?.customerName ?? ""
      const company = conversation?.customerCompany ?? ""
      if (conversation?.leadId) {
        const lead = await client.lead.findFirst({
          where: { tenantId, id: conversation.leadId },
          select: { contactId: true },
        })
        if (lead?.contactId) {
          const contact = await client.contact.findFirst({
            where: { tenantId, id: lead.contactId },
            select: { fullName: true, email: true },
          })
          email = contact?.email ?? ""
          if (contact?.fullName) fullName = contact.fullName
        }
      }
      if (!email && isEmailHandle(message.toHandle)) email = message.toHandle

      return {
        messageId: message.id,
        conversationId: message.conversationId,
        campaignId: conversation?.campaignId ?? "",
        leadId: conversation?.leadId ?? null,
        channel: stepChannel || message.channel || conversation?.channel || "email",
        email,
        fullName,
        company,
        subject: conversation?.subject ?? "",
        body: message.originalText,
      }
    },

    async startCampaign(tenantId, campaignId, now, scope) {
      return client.$transaction(async (transaction) => {
        const campaign = await transaction.campaign.findFirst({ where: { tenantId, id: campaignId, ...scopeWhere(scope) } })
        if (!campaign) return { kind: "not_found" } as const
        const existingJobs = await transaction.sendJob.count({ where: { tenantId, campaignId } })
        if (campaign.status === "running" && campaign.startedAt) {
          return { kind: "started", campaign: toCampaignRow(campaign), scheduled: 0, alreadyDone: existingJobs } as const
        }
        const blockers: CampaignStartBlocker[] = []
        if (campaign.status !== "draft") blockers.push({ code: "invalid_status", message: "只有草稿活动可以启动。" })
        if (campaign.reviewMaterializationStatus !== "ready") blockers.push({ code: "materialization_not_ready", message: "待审核内容尚未完整生成，请先重试恢复。" })
        const [steps, audience, conversations, sender] = await Promise.all([
          transaction.campaignStep.findMany({ where: { tenantId, campaignId }, orderBy: { position: "asc" } }),
          transaction.campaignAudience.findMany({ where: { tenantId, campaignId }, select: { leadId: true } }),
          transaction.conversation.findMany({ where: { tenantId, campaignId }, select: { id: true, leadId: true } }),
          transaction.channelAccount.findFirst({
            where: { tenantId, provider: { not: "linkedin" }, status: { in: ["connected", "warming"] } },
            orderBy: { createdAt: "asc" },
          }),
        ])
        if (audience.length === 0) blockers.push({ code: "empty_audience", message: "活动没有可发送受众。" })
        if (steps.length === 0) blockers.push({ code: "empty_steps", message: "活动没有触达节点。" })
        const emptyStepIds = steps.filter((step) => !step.body.trim()).map((step) => step.id)
        if (emptyStepIds.length) blockers.push({ code: "empty_step_content", message: "部分触达节点正文为空。", stepIds: emptyStepIds })
        const unsupported = steps.filter((step) => step.channel !== "email").map((step) => step.id)
        if (unsupported.length) blockers.push({ code: "unsupported_step_channel", message: "当前 Campaign 执行器仅支持 Email。", stepIds: unsupported })
        if (!sender) blockers.push({ code: "sender_not_connected", message: "请先在系统设置中连接可用发件账号。" })
        const conversationIds = conversations.map((row) => row.id)
        const reviewMessages = conversationIds.length ? await transaction.message.findMany({
          where: { tenantId, conversationId: { in: conversationIds }, direction: "outgoing" },
          select: { conversationId: true, status: true },
        }) : []
        const pending = reviewMessages.filter((row) => row.status === "pending-approval").length
        if (pending) blockers.push({ code: "pending_reviews", message: `仍有 ${pending} 条内容待审核。` })
        const approvedConversationIds = new Set(reviewMessages.filter((row) => row.status === "approved").map((row) => row.conversationId))
        const approvedLeadIds = new Set(conversations.filter((row) => approvedConversationIds.has(row.id)).map((row) => row.leadId).filter(Boolean))
        const unapprovedLeadIds = audience.map((row) => row.leadId).filter((leadId) => !approvedLeadIds.has(leadId))
        if (unapprovedLeadIds.length) blockers.push({ code: "unapproved_audience", message: "每位受众的首轮内容都必须先批准。", leadIds: unapprovedLeadIds })
        const invalidLeadIds: string[] = []
        for (const member of audience) {
          const lead = await transaction.lead.findFirst({ where: { tenantId, id: member.leadId }, select: { contactId: true } })
          const contact = lead?.contactId ? await transaction.contact.findFirst({ where: { tenantId, id: lead.contactId }, select: { email: true } }) : null
          if (!contact?.email || !isEmailHandle(contact.email)) invalidLeadIds.push(member.leadId)
        }
        if (invalidLeadIds.length) blockers.push({ code: "invalid_recipient", message: "部分受众没有有效 Email 联系方式。", leadIds: invalidLeadIds })
        if (blockers.length) return { kind: "blocked", blockers } as const

        const rows = audience.flatMap((member) => steps.map((step) => ({
          id: `send-job-${randomUUID()}`, tenantId, campaignId, leadId: member.leadId, stepId: step.id,
          status: "pending", scheduledAt: stepScheduledAt(now, step.dayOffset),
        })))
        if (rows.length) await transaction.sendJob.createMany({ data: rows, skipDuplicates: true })
        await transaction.message.updateMany({
          where: { tenantId, conversationId: { in: conversationIds }, status: "approved" },
          data: { status: "scheduled", channelAccountId: sender!.id },
        })
        const updated = await transaction.campaign.update({
          where: { id: campaignId },
          data: { status: "running", startedAt: now, channelAccountId: sender!.id, pauseReason: null },
        })
        return { kind: "started", campaign: toCampaignRow(updated), scheduled: rows.length, alreadyDone: 0 } as const
      })
    },

    async dueSendJobs(tenantId, now) {
      const campaigns = await client.campaign.findMany({
        where: { tenantId, status: "running", startedAt: { not: null } },
        select: { id: true, startedAt: true },
      })
      const plans: DueSendJobPlan[] = []
      for (const campaign of campaigns) {
        const [steps, audience, existing] = await Promise.all([
          client.campaignStep.findMany({
            where: { tenantId, campaignId: campaign.id },
            select: { id: true, dayOffset: true, body: true },
            orderBy: { position: "asc" },
          }),
          client.campaignAudience.findMany({
            where: { tenantId, campaignId: campaign.id },
            select: { leadId: true },
          }),
          client.sendJob.findMany({
            where: { tenantId, campaignId: campaign.id },
            select: { leadId: true, stepId: true },
          }),
        ])
        if (steps.length === 0 || audience.length === 0) continue
        // Explicit start already creates the opening job; scheduler ticks only
        // backfill follow-up jobs.
        const firstStepId = firstOutreachStepId(steps)
        const existingKeys = new Set(existing.map((row) => `${row.leadId}::${row.stepId}`))
        for (const member of audience) {
          for (const step of steps) {
            if (step.id === firstStepId) continue
            const key = `${member.leadId}::${step.id}`
            if (existingKeys.has(key)) continue
            const scheduledAt = stepScheduledAt(campaign.startedAt!, step.dayOffset)
            // Only "due" once the dayOffset window has elapsed relative to now.
            if (scheduledAt.getTime() > now.getTime()) continue
            plans.push({
              campaignId: campaign.id,
              leadId: member.leadId,
              stepId: step.id,
              scheduledAt,
            })
          }
        }
      }
      return plans
    },

    async materializeCampaignJobs(tenantId, campaignId, now) {
      const campaign = await client.campaign.findFirst({
        where: { tenantId, id: campaignId, status: "running", startedAt: { not: null } },
        select: { id: true, startedAt: true },
      })
      if (!campaign) return { scheduled: 0, alreadyDone: 0 }

      const [steps, audience, existing] = await Promise.all([
        client.campaignStep.findMany({
          where: { tenantId, campaignId },
          select: { id: true, dayOffset: true, body: true },
          orderBy: { position: "asc" },
        }),
        client.campaignAudience.findMany({
          where: { tenantId, campaignId },
          select: { leadId: true },
        }),
        client.sendJob.findMany({
          where: { tenantId, campaignId },
          select: { leadId: true, stepId: true },
        }),
      ])
      // Explicit start owns the opening job; later scheduler ticks only backfill
      // follow-up jobs.
      const firstStepId = firstOutreachStepId(steps)
      const existingKeys = new Set(existing.map((row) => `${row.leadId}::${row.stepId}`))
      let alreadyDone = 0
      const toCreate: {
        id: string
        tenantId: string
        campaignId: string
        leadId: string
        stepId: string
        status: string
        scheduledAt: Date
      }[] = []
      for (const member of audience) {
        for (const step of steps) {
          if (step.id === firstStepId) continue
          const key = `${member.leadId}::${step.id}`
          if (existingKeys.has(key)) {
            alreadyDone += 1
            continue
          }
          const scheduledAt = stepScheduledAt(campaign.startedAt!, step.dayOffset)
          // Only schedule steps whose window has elapsed; future steps wait for
          // a later tick so the plan stays idempotent and time-driven.
          if (scheduledAt.getTime() > now.getTime()) continue
          existingKeys.add(key)
          toCreate.push({
            id: `send-job-${randomUUID()}`,
            tenantId,
            campaignId,
            leadId: member.leadId,
            stepId: step.id,
            status: "pending",
            scheduledAt,
          })
        }
      }
      if (toCreate.length > 0) {
        await client.sendJob.createMany({
          data: toCreate,
          skipDuplicates: true,
        })
      }
      return { scheduled: toCreate.length, alreadyDone }
    },

    async listRunningCampaignTenantIds() {
      const rows = await client.campaign.findMany({
        where: { status: "running", startedAt: { not: null } },
        select: { tenantId: true },
        distinct: ["tenantId"],
        orderBy: { tenantId: "asc" },
      })
      return rows.map((row) => row.tenantId)
    },

    async listDueSendJobs(tenantId, now, limit) {
      // Durable admission transfers ownership to the queue worker. Exclude it
      // before LIMIT so deferred/held work cannot starve later submissions.
      const jobs = await client.$queryRaw<Array<{ id: string; campaignId: string; leadId: string; stepId: string; attempts: number }>>`
        SELECT j.id, j."campaignId", j."leadId", j."stepId", j.attempts FROM "SendJob" j
        WHERE j."tenantId" = ${tenantId} AND j.status = 'pending' AND j."scheduledAt" <= ${now}
          AND (j."retryScheduledAt" IS NULL OR j."retryScheduledAt" <= ${now})
          AND NOT EXISTS (
            SELECT 1 FROM "JobRun" q WHERE q."tenantId" = j."tenantId"
              AND q.kind = 'campaign-email-v1' AND q.payload->>'sendJobId' = j.id
          )
        ORDER BY j."scheduledAt" ASC, j.id ASC LIMIT ${Math.max(1, limit)}
      `
      if (jobs.length === 0) return []

      // Step content is shared across leads, so cache each step lookup per tick.
      const stepCache = new Map<string, { channel: string; subject: string; body: string } | null>()
      const loadStep = async (stepId: string) => {
        if (stepCache.has(stepId)) return stepCache.get(stepId)!
        const step = await client.campaignStep.findFirst({
          where: { tenantId, id: stepId },
          select: { channel: true, subject: true, body: true },
        })
        const value = step ? { channel: step.channel, subject: step.subject, body: step.body } : null
        stepCache.set(stepId, value)
        return value
      }

      const due: DueSendJob[] = []
      for (const job of jobs) {
        const campaign = await client.campaign.findFirst({
          where: { tenantId, id: job.campaignId, status: "running", startedAt: { not: null } },
          select: { id: true },
        })
        if (!campaign) continue
        const reviewConversation = await client.conversation.findFirst({
          where: { tenantId, campaignId: job.campaignId, leadId: job.leadId },
          select: { id: true },
        })
        const approved = reviewConversation ? await client.message.findFirst({
          where: { tenantId, conversationId: reviewConversation.id, direction: "outgoing", status: { in: ["scheduled", "sending", "provider-accepted", "sent"] } },
          select: { id: true },
        }) : null
        if (!approved) continue
        const step = await loadStep(job.stepId)
        if (!step) continue // step was deleted; skip — nothing to send
        // Same lead+contact resolution the review/audience paths use.
        const lead = await client.lead.findFirst({
          where: { tenantId, id: job.leadId },
          select: { companyId: true, contactId: true },
        })
        let company = ""
        let fullName = ""
        let email = ""
        if (lead) {
          const companyRow = await client.company.findFirst({
            where: { tenantId, id: lead.companyId },
            select: { name: true },
          })
          company = companyRow?.name ?? ""
          if (lead.contactId) {
            const contactRow = await client.contact.findFirst({
              where: { tenantId, id: lead.contactId },
              select: { fullName: true, email: true },
            })
            fullName = contactRow?.fullName ?? ""
            email = contactRow?.email ?? ""
          }
        }
        due.push({
          id: job.id,
          campaignId: job.campaignId,
          leadId: job.leadId,
          stepId: job.stepId,
          channel: step.channel,
          subject: step.subject,
          body: step.body,
          email,
          fullName,
          company,
          attempts: job.attempts,
        })
      }
      return due
    },

    async markSendJobSent(tenantId, jobId, now) {
      const job = await client.sendJob.findFirst({ where: { tenantId, id: jobId }, select: { campaignId: true, leadId: true, stepId: true } })
      await client.sendJob.updateMany({
        where: { tenantId, id: jobId, status: "pending" },
        data: { status: "sent", lastError: null, retryScheduledAt: null, updatedAt: now },
      })
      if (job) {
        const steps = await client.campaignStep.findMany({ where: { tenantId, campaignId: job.campaignId }, orderBy: { position: "asc" }, select: { id: true, body: true } })
        if (firstOutreachStepId(steps) === job.stepId) {
          const conversation = await client.conversation.findFirst({ where: { tenantId, campaignId: job.campaignId, leadId: job.leadId }, select: { id: true } })
          if (conversation) await client.message.updateMany({
            where: { tenantId, conversationId: conversation.id, direction: "outgoing", status: { in: ["scheduled", "sending", "provider-accepted"] } },
            data: { status: "sent", sentAt: now },
          })
        }
      }
    },

    async markSendJobFailed(tenantId, jobId, update) {
      await client.sendJob.updateMany({
        where: { tenantId, id: jobId, status: "pending" },
        data: {
          status: update.permanent ? "failed" : "pending",
          attempts: { increment: 1 },
          lastError: update.error.slice(0, 500),
          retryScheduledAt: update.permanent ? null : update.retryAt ?? null,
          updatedAt: update.now,
        },
      })
    },

    async materializeReviews(tenantId, campaignId) {
      const campaign = await client.campaign.findFirst({
        where: { tenantId, id: campaignId },
        select: { id: true },
      })
      if (!campaign) return { created: 0, alreadyDone: 0, skipped: 0 }

      // First-round content = the lowest-position step that carries a non-empty
      // body. If nothing was generated yet there is nothing to authorize.
      const steps = await client.campaignStep.findMany({
        where: { tenantId, campaignId },
        orderBy: { position: "asc" },
        select: { channel: true, subject: true, body: true },
      })
      const firstStep = steps.find((step) => step.body.trim().length > 0)
      if (!firstStep) return { created: 0, alreadyDone: 0, skipped: 0 }

      const audience = await client.campaignAudience.findMany({
        where: { tenantId, campaignId },
        select: { leadId: true },
        orderBy: { createdAt: "asc" },
      })
      if (audience.length === 0) return { created: 0, alreadyDone: 0, skipped: 0 }

      const channel = firstStep.channel
      let created = 0
      let alreadyDone = 0
      let skipped = 0

      for (const member of audience) {
        // Resolve the lead's company/contact so the conversation is addressable.
        const lead = await client.lead.findFirst({
          where: { tenantId, id: member.leadId },
          select: { companyId: true, contactId: true },
        })
        if (!lead) {
          skipped += 1
          continue
        }
        const companyRow = await client.company.findFirst({
          where: { tenantId, id: lead.companyId },
          select: { name: true, country: true },
        })
        let contactName = ""
        let contactEmail = ""
        if (lead.contactId) {
          const contactRow = await client.contact.findFirst({
            where: { tenantId, id: lead.contactId },
            select: { fullName: true, email: true },
          })
          contactName = contactRow?.fullName ?? ""
          contactEmail = contactRow?.email ?? ""
        }
        const company = companyRow?.name ?? ""

        // Deterministic thread id → one conversation per (campaign, lead). This
        // keeps the whole materialization idempotent across repeated calls.
        const externalThreadId = `campaign:${campaignId}:lead:${member.leadId}`
        const existingConversation = await client.conversation.findFirst({
          where: { tenantId, campaignId, externalThreadId },
          select: { id: true },
        })

        let conversationId: string
        if (existingConversation) {
          conversationId = existingConversation.id
        } else {
          conversationId = `campaign-review-conversation:${campaignId}:${member.leadId}`
          try {
            await client.conversation.create({
              data: {
                id: conversationId,
                tenantId,
                leadId: member.leadId,
                campaignId,
                channel,
                externalThreadId,
                customerName: contactName,
                customerCompany: company,
                // 出站会话必须带上收件邮箱：统一回复靠 customerHandle 兜底显示对方身份，
                // 缺它则公司/联系人都取不到而显示「未知」（我们明明是主动发信、邮箱已知）。
                customerHandle: contactEmail,
                subject: firstStep.subject ?? "",
                intent: "多渠道触达",
                status: "waiting",
              },
            })
          } catch (error) {
            if ((error as { code?: string }).code !== "P2002") throw error
            const concurrentConversation = await client.conversation.findFirst({
              where: { tenantId, campaignId, externalThreadId },
              select: { id: true },
            })
            if (!concurrentConversation) throw error
            conversationId = concurrentConversation.id
          }
        }

        // Skip if a review message already exists for this conversation (in any
        // state) so re-materialization never duplicates or resurrects rows.
        const existingMessage = await client.message.findFirst({
          where: { tenantId, conversationId },
          select: { id: true, status: true },
        })
        if (existingMessage) {
          alreadyDone += 1
          continue
        }

        try {
          await client.message.create({
            data: {
              id: `campaign-review-message:${campaignId}:${member.leadId}`,
              tenantId,
              conversationId,
              channel,
              direction: "outgoing",
              fromName: "执笔 Agent",
              // Prefer contact Email for readiness. The row remains reviewable
              // without one, but explicit start will block.
              toHandle: contactEmail || company,
              originalText: firstStep.body,
              status: "pending-approval",
            },
          })
          created += 1
        } catch (error) {
          if ((error as { code?: string }).code !== "P2002") throw error
          alreadyDone += 1
        }
      }

      return { created, alreadyDone, skipped }
    },

    async recordReviewMaterialization(tenantId, campaignId, outcome) {
      await client.campaign.updateMany({
        where: { tenantId, id: campaignId },
        data: {
          reviewMaterializationStatus: outcome.status,
          reviewMaterializationError: outcome.errorCode,
          reviewMaterializationAttempts: { increment: 1 },
          reviewMaterializationUpdatedAt: new Date(),
        },
      })
    },
  }
}
