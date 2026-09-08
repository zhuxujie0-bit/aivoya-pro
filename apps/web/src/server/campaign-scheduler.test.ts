import { describe, expect, it } from "vitest"

import type {
  CampaignRepository,
  DueSendJobPlan,
  MaterializeResult,
} from "./campaign-prisma-repository"
import { firstOutreachStepId, stepScheduledAt } from "./campaign-prisma-repository"
import { runCampaignTick } from "./campaign-scheduler"

// Pure due-step calculation: a campaign step becomes due at
//   anchor(createdAt) + dayOffset days.
// The repository's DB-bound dueSendJobs() derives which (lead x step) rows are
// due by comparing this deterministic scheduledAt against `now`; here we test
// only the pure arithmetic helper it is built on.

const DAY_MS = 24 * 60 * 60 * 1000
const anchor = new Date("2026-08-01T00:00:00.000Z")

describe("stepScheduledAt — anchor + dayOffset days", () => {
  it("returns the anchor itself for dayOffset 0 (send immediately)", () => {
    expect(stepScheduledAt(anchor, 0).toISOString()).toBe("2026-08-01T00:00:00.000Z")
  })

  it("adds whole days for positive offsets", () => {
    expect(stepScheduledAt(anchor, 1).toISOString()).toBe("2026-08-02T00:00:00.000Z")
    expect(stepScheduledAt(anchor, 3).toISOString()).toBe("2026-08-04T00:00:00.000Z")
    expect(stepScheduledAt(anchor, 30).toISOString()).toBe("2026-08-31T00:00:00.000Z")
  })

  it("preserves the anchor's time-of-day, not just the date", () => {
    const noon = new Date("2026-08-01T13:45:00.000Z")
    expect(stepScheduledAt(noon, 2).toISOString()).toBe("2026-08-03T13:45:00.000Z")
  })

  it("clamps negative offsets to the anchor (never schedules in the past of the anchor)", () => {
    expect(stepScheduledAt(anchor, -5).getTime()).toBe(anchor.getTime())
  })

  it("does not mutate the passed-in anchor Date", () => {
    const original = anchor.getTime()
    stepScheduledAt(anchor, 10)
    expect(anchor.getTime()).toBe(original)
  })
})

describe("firstOutreachStepId — the step the approval queue owns, excluded from auto-send", () => {
  it("returns the lowest-position step that has a non-empty body", () => {
    const steps = [
      { id: "s1", body: "Opening pitch." },
      { id: "s2", body: "Follow-up one." },
      { id: "s3", body: "Follow-up two." },
    ]
    expect(firstOutreachStepId(steps)).toBe("s1")
  })

  it("skips leading empty-body steps and picks the first with content", () => {
    const steps = [
      { id: "s1", body: "   " },
      { id: "s2", body: "" },
      { id: "s3", body: "Actual opener." },
    ]
    expect(firstOutreachStepId(steps)).toBe("s3")
  })

  it("returns null when no step has content yet (nothing to send or exclude)", () => {
    expect(firstOutreachStepId([{ id: "s1", body: "" }, { id: "s2", body: "  " }])).toBeNull()
    expect(firstOutreachStepId([])).toBeNull()
  })
})

describe("due-step decision derived from stepScheduledAt vs now", () => {
  // Mirrors how a scheduler decides a step is due: scheduledAt <= now.
  const isDue = (dayOffset: number, now: Date) => stepScheduledAt(anchor, dayOffset).getTime() <= now.getTime()

  it("is due exactly at the boundary instant", () => {
    const now = new Date(anchor.getTime() + 2 * DAY_MS)
    expect(isDue(2, now)).toBe(true)
  })

  it("is not yet due one millisecond before the scheduled instant", () => {
    const now = new Date(anchor.getTime() + 2 * DAY_MS - 1)
    expect(isDue(2, now)).toBe(false)
  })

  it("a day-0 step is due as soon as now reaches the anchor", () => {
    expect(isDue(0, anchor)).toBe(true)
    expect(isDue(0, new Date(anchor.getTime() - 1))).toBe(false)
  })

  it("later steps stay pending while earlier ones fire", () => {
    const now = new Date(anchor.getTime() + 3 * DAY_MS)
    expect(isDue(0, now)).toBe(true)
    expect(isDue(3, now)).toBe(true)
    expect(isDue(7, now)).toBe(false)
  })
})

// A minimal fake repository: only the scheduler-facing methods are exercised;
// the rest throw so an accidental call is loud.
function fakeRepository(overrides: {
  dueSendJobs?: (tenantId: string, now: Date) => Promise<DueSendJobPlan[]>
  materializeCampaignJobs?: (
    tenantId: string,
    campaignId: string,
    now: Date,
  ) => Promise<MaterializeResult>
}): CampaignRepository {
  const unimplemented = (name: string) => () => {
    throw new Error(`unexpected call to ${name}`)
  }
  return {
    listCampaigns: unimplemented("listCampaigns"),
    createCampaign: unimplemented("createCampaign"),
    getCampaign: unimplemented("getCampaign"),
    updateStatus: unimplemented("updateStatus"),
    computeMetrics: unimplemented("computeMetrics"),
    listPendingReviews: unimplemented("listPendingReviews"),
    approveReview: unimplemented("approveReview"),
    rejectReview: unimplemented("rejectReview"),
    dueSendJobs: overrides.dueSendJobs ?? (async () => []),
    materializeCampaignJobs:
      overrides.materializeCampaignJobs ?? (async () => ({ scheduled: 0, alreadyDone: 0 })),
  } as CampaignRepository
}

describe("runCampaignTick", () => {
  const now = new Date("2026-08-24T00:00:00.000Z")

  it("scoped tick materializes only the named campaign and returns its counts", async () => {
    const calls: string[] = []
    const repository = fakeRepository({
      materializeCampaignJobs: async (_tenant, campaignId) => {
        calls.push(campaignId)
        return { scheduled: 4, alreadyDone: 2 }
      },
    })
    const result = await runCampaignTick({
      tenantId: "default",
      repository,
      campaignId: "campaign-1",
      now,
    })
    expect(calls).toEqual(["campaign-1"])
    expect(result).toEqual({ scheduled: 4, alreadyDone: 2, campaigns: 1 })
  })

  it("global tick advances each distinct due campaign exactly once", async () => {
    const calls: string[] = []
    const repository = fakeRepository({
      dueSendJobs: async () => [
        { campaignId: "a", leadId: "l1", stepId: "s1", scheduledAt: now },
        { campaignId: "a", leadId: "l1", stepId: "s2", scheduledAt: now },
        { campaignId: "b", leadId: "l2", stepId: "s1", scheduledAt: now },
      ],
      materializeCampaignJobs: async (_tenant, campaignId) => {
        calls.push(campaignId)
        return { scheduled: 1, alreadyDone: 0 }
      },
    })
    const result = await runCampaignTick({ tenantId: "default", repository, now })
    expect(calls).toEqual(["a", "b"])
    expect(result).toEqual({ scheduled: 2, alreadyDone: 0, campaigns: 2 })
  })

  it("global tick with no due work schedules nothing", async () => {
    const repository = fakeRepository({ dueSendJobs: async () => [] })
    const result = await runCampaignTick({ tenantId: "default", repository, now })
    expect(result).toEqual({ scheduled: 0, alreadyDone: 0, campaigns: 0 })
  })

  it("is idempotent: a repeat scoped tick reports work as alreadyDone", async () => {
    let firstRun = true
    const repository = fakeRepository({
      materializeCampaignJobs: async () => {
        if (firstRun) {
          firstRun = false
          return { scheduled: 3, alreadyDone: 0 }
        }
        return { scheduled: 0, alreadyDone: 3 }
      },
    })
    const first = await runCampaignTick({ tenantId: "default", repository, campaignId: "c", now })
    const second = await runCampaignTick({ tenantId: "default", repository, campaignId: "c", now })
    expect(first).toEqual({ scheduled: 3, alreadyDone: 0, campaigns: 1 })
    expect(second).toEqual({ scheduled: 0, alreadyDone: 3, campaigns: 1 })
  })
})
