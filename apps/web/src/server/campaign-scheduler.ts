import type { CampaignRepository, MaterializeResult } from "./campaign-prisma-repository"

/**
 * Context for a scheduler tick. `now` is injectable so ticks are deterministic
 * and testable; it defaults to the wall clock at call time.
 */
export interface CampaignTickContext {
  tenantId: string
  repository: CampaignRepository
  now?: Date
  /** Optional single-campaign scope. When omitted, every running campaign ticks. */
  campaignId?: string
}

/** Aggregate result of a scheduler tick across the campaigns it touched. */
export interface CampaignTickResult {
  scheduled: number
  alreadyDone: number
  campaigns: number
}

/**
 * Advances outreach sequences by persisting the SendJob plan.
 *
 * For each 'running' campaign in scope it materializes pending SendJob rows for
 * every (audience lead x step) whose dayOffset window has elapsed, stamping each
 * job's scheduledAt from the step dayOffset. It NEVER sends email — the send
 * transport lives in email-api; this only schedules/persists the plan.
 *
 * The tick is pure (no side effects beyond the idempotent job writes) and safe
 * to call repeatedly: rows that already exist are counted as alreadyDone rather
 * than re-created.
 */
export async function runCampaignTick(
  context: CampaignTickContext,
): Promise<CampaignTickResult> {
  const { tenantId, repository } = context
  const now = context.now ?? new Date()

  // Scoped tick: advance a single campaign (used by the /advance endpoint).
  if (context.campaignId) {
    const result = await repository.materializeCampaignJobs(tenantId, context.campaignId, now)
    return summarize([result])
  }

  // Global tick: discover every running campaign with due work, then advance
  // each one idempotently.
  const due = await repository.dueSendJobs(tenantId, now)
  const campaignIds = Array.from(new Set(due.map((plan) => plan.campaignId)))
  const results: MaterializeResult[] = []
  for (const campaignId of campaignIds) {
    results.push(await repository.materializeCampaignJobs(tenantId, campaignId, now))
  }
  const summary = summarize(results)
  return { ...summary, campaigns: campaignIds.length }
}

function summarize(results: MaterializeResult[]): CampaignTickResult {
  let scheduled = 0
  let alreadyDone = 0
  for (const result of results) {
    scheduled += result.scheduled
    alreadyDone += result.alreadyDone
  }
  return { scheduled, alreadyDone, campaigns: results.length }
}
