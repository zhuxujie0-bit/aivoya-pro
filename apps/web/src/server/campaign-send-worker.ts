import type { CampaignRepository, DueSendJob } from "./campaign-prisma-repository"
import { runCampaignTick } from "./campaign-scheduler"

/**
 * Sends one follow-up step to one lead through the shared SMTP path. Injected
 * from the composition root (wraps email-api's `sendCampaignEmail`) so the
 * worker never re-implements the transport. `stepId` lets the caller build a
 * per-step idempotency key so each sequence step delivers exactly once.
 */
export interface FollowupSender {
  (input: {
    sendJobId?: string
    tenantId: string
    campaignId: string
    leadId: string
    stepId: string
    email: string
    fullName: string
    company: string
    subject: string
    body: string
    origin?: string
  }): Promise<{ ok: true; duplicate: boolean; status?: "sent" | "queued"; nextAttemptAt?: string; queueOwned?: boolean } | { ok: false; reason: string; status?: "manual-review"; queueOwned?: boolean }>
}

export interface CampaignFollowupContext {
  tenantId: string
  repository: CampaignRepository
  send: FollowupSender
  now?: Date
  /** Max jobs drained per tick. Keeps a single tick bounded. Default 25. */
  limit?: number
  /** Attempts (inclusive) after which a job fails permanently. Default 5. */
  maxAttempts?: number
  /** Absolute origin for open-tracking pixel links. */
  origin?: string
}

export interface CampaignFollowupResult {
  /** New SendJob rows materialized this tick (due steps that had none yet). */
  materialized: number
  sent: number
  failed: number
  /** Jobs skipped as unsendable (no recipient email / empty content). */
  skipped: number
}

/** Retry backoff in ms for the Nth failed attempt: 5m, 15m, 45m, ... capped 6h. */
function retryDelayMs(attempt: number): number {
  const base = 5 * 60_000 * 3 ** Math.max(0, attempt - 1)
  return Math.min(base, 6 * 60 * 60_000)
}

function hasSendableContent(job: DueSendJob): boolean {
  return job.subject.trim().length > 0 || job.body.trim().length > 0
}

function isEmailAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}

/**
 * One follow-up tick for a single tenant: materialize any newly-due SendJob rows
 * for its running campaigns, then drain the due queue by actually sending each
 * job through `send` and stamping the outcome. Idempotent and safe to call on an
 * interval — the send path's idempotency key guards against double delivery, and
 * failed jobs are rescheduled with backoff until `maxAttempts`.
 */
export async function runCampaignFollowups(
  context: CampaignFollowupContext,
): Promise<CampaignFollowupResult> {
  const { tenantId, repository, send } = context
  const now = context.now ?? new Date()
  const limit = context.limit ?? 25
  const maxAttempts = context.maxAttempts ?? 5

  // 1. Bring the plan up to date: create pending rows for every step whose
  //    dayOffset window has elapsed across this tenant's running campaigns.
  const tick = await runCampaignTick({ tenantId, repository, now })

  // 2. Drain the due queue, sending each job for real.
  const jobs = await repository.listDueSendJobs(tenantId, now, limit)
  let sent = 0
  let failed = 0
  let skipped = 0

  for (const job of jobs) {
    if (job.channel !== "email") {
      await repository.markSendJobFailed(tenantId, job.id, {
        error: `unsupported_campaign_channel:${job.channel || "unknown"}`,
        now,
        permanent: true,
      })
      skipped += 1
      continue
    }
    const queueOwned = await repository.hasQueuedEmailSend?.(tenantId, job.id) ?? false
    if (!queueOwned && !isEmailAddress(job.email)) {
      await repository.markSendJobFailed(tenantId, job.id, {
        error: "no_recipient_email",
        now,
        permanent: true,
      })
      skipped += 1
      continue
    }
    if (!queueOwned && !hasSendableContent(job)) {
      await repository.markSendJobFailed(tenantId, job.id, {
        error: "empty_step_content",
        now,
        permanent: true,
      })
      skipped += 1
      continue
    }

    let result: Awaited<ReturnType<FollowupSender>>
    try {
      result = await send({
        sendJobId: job.id,
        tenantId,
        campaignId: job.campaignId,
        leadId: job.leadId,
        stepId: job.stepId,
        email: job.email,
        fullName: job.fullName,
        company: job.company,
        subject: job.subject,
        body: job.body,
        ...(context.origin ? { origin: context.origin } : {}),
      })
    } catch (error) {
      result = { ok: false, reason: error instanceof Error ? error.message : "send_threw" }
    }

    if (result.ok) {
      if (result.status === "queued") continue
      await repository.markSendJobSent(tenantId, job.id, now)
      sent += 1
      continue
    }

    if (queueOwned || result.queueOwned || result.status === "manual-review" || await repository.hasQueuedEmailSend?.(tenantId, job.id)) continue
    const attempt = job.attempts + 1
    const permanent = attempt >= maxAttempts
    await repository.markSendJobFailed(tenantId, job.id, {
      error: result.reason,
      now,
      permanent,
      ...(permanent ? {} : { retryAt: new Date(now.getTime() + retryDelayMs(attempt)) }),
    })
    failed += 1
  }

  return { materialized: tick.scheduled, sent, failed, skipped }
}

export interface CampaignWorkerRuntimeOptions {
  repository: CampaignRepository
  send: FollowupSender
  /**
   * Feature switch + cadence. `CAMPAIGN_FOLLOWUP_WORKER` must be a truthy string
   * ("1"/"true"/"on"/"yes") for the worker to run — it is OFF by default so no
   * real follow-up email is sent until explicitly enabled.
   */
  env?: {
    CAMPAIGN_FOLLOWUP_WORKER?: string
    CAMPAIGN_FOLLOWUP_INTERVAL_SECONDS?: string
    CAMPAIGN_FOLLOWUP_BATCH?: string
  }
  now?: () => Date
  origin?: string
  /** Structured log sink; defaults to console. */
  log?: (event: Record<string, unknown>) => void
}

export interface CampaignWorkerRuntime {
  /** Whether the feature switch is on. */
  readonly enabled: boolean
  start(): void
  stop(): Promise<void>
  /** Run one tick across all tenants now (used at start + on the interval). */
  tickNow(): Promise<CampaignFollowupResult>
}

function truthy(value: string | undefined): boolean {
  if (!value) return false
  return ["1", "true", "on", "yes"].includes(value.trim().toLowerCase())
}

function positiveIntFrom(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * Background driver that runs {@link runCampaignFollowups} on an interval for
 * every tenant with a running campaign. OFF unless `CAMPAIGN_FOLLOWUP_WORKER` is
 * enabled. Overlap-guarded (a slow tick is never re-entered) and self-quiet on
 * error so one bad tenant never stops the loop.
 */
export function createCampaignWorkerRuntime(
  options: CampaignWorkerRuntimeOptions,
): CampaignWorkerRuntime {
  const enabled = truthy(options.env?.CAMPAIGN_FOLLOWUP_WORKER)
  const intervalMs = positiveIntFrom(options.env?.CAMPAIGN_FOLLOWUP_INTERVAL_SECONDS, 60) * 1000
  const batch = positiveIntFrom(options.env?.CAMPAIGN_FOLLOWUP_BATCH, 25)
  const now = options.now ?? (() => new Date())
  const log = options.log ?? ((event) => console.log(JSON.stringify(event)))

  let timer: ReturnType<typeof setInterval> | undefined
  let running: Promise<CampaignFollowupResult> | undefined

  const tickNow = (): Promise<CampaignFollowupResult> => {
    if (running) return running
    running = (async () => {
      const at = now()
      const totals: CampaignFollowupResult = { materialized: 0, sent: 0, failed: 0, skipped: 0 }
      let tenantIds: string[] = []
      try {
        tenantIds = await options.repository.listRunningCampaignTenantIds()
      } catch (error) {
        log({ event: "campaign.followup.tenants_failed", message: String(error) })
        return totals
      }
      for (const tenantId of tenantIds) {
        try {
          const result = await runCampaignFollowups({
            tenantId,
            repository: options.repository,
            send: options.send,
            now: at,
            limit: batch,
            ...(options.origin ? { origin: options.origin } : {}),
          })
          totals.materialized += result.materialized
          totals.sent += result.sent
          totals.failed += result.failed
          totals.skipped += result.skipped
        } catch (error) {
          log({ event: "campaign.followup.tenant_failed", tenantId, message: String(error) })
        }
      }
      if (totals.materialized || totals.sent || totals.failed || totals.skipped) {
        log({ event: "campaign.followup.tick", ...totals })
      }
      return totals
    })().finally(() => {
      running = undefined
    })
    return running
  }

  return {
    enabled,
    start() {
      if (!enabled || timer) return
      void tickNow().catch(() => undefined)
      timer = setInterval(() => void tickNow().catch(() => undefined), intervalMs)
      timer.unref?.()
    },
    async stop() {
      if (timer) clearInterval(timer)
      timer = undefined
      await running?.catch(() => undefined)
    },
    tickNow,
  }
}
