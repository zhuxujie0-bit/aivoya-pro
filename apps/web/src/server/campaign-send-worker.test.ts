import { describe, expect, it, vi } from "vitest"

import type {
  CampaignRepository,
  DueSendJob,
  MaterializeResult,
  SendJobFailureUpdate,
} from "./campaign-prisma-repository"
import {
  createCampaignWorkerRuntime,
  runCampaignFollowups,
  type FollowupSender,
} from "./campaign-send-worker"

const now = new Date("2026-09-07T00:00:00.000Z")

function dueJob(overrides: Partial<DueSendJob> = {}): DueSendJob {
  return {
    id: "send-job-1",
    campaignId: "campaign-1",
    leadId: "lead-1",
    stepId: "step-2",
    channel: "email",
    subject: "Following up",
    body: "Just checking in.",
    email: "buyer@example.com",
    fullName: "Bao Buyer",
    company: "Acme",
    attempts: 0,
    ...overrides,
  }
}

// Minimal fake: only the worker-facing methods are wired; every other method
// throws so an unexpected call is loud.
function fakeRepository(overrides: Partial<CampaignRepository>): CampaignRepository {
  const unimplemented = (name: string) => () => {
    throw new Error(`unexpected call to ${name}`)
  }
  return new Proxy(
    {
      materializeCampaignJobs: async (): Promise<MaterializeResult> => ({ scheduled: 0, alreadyDone: 0 }),
      dueSendJobs: async () => [],
      hasQueuedEmailSend: async () => false,
      listDueSendJobs: async () => [],
      markSendJobSent: async () => undefined,
      markSendJobFailed: async () => undefined,
      listRunningCampaignTenantIds: async () => ["default"],
      ...overrides,
    } as Partial<CampaignRepository>,
    {
      get(target, prop: string) {
        if (prop in target) return (target as Record<string, unknown>)[prop]
        return unimplemented(prop)
      },
    },
  ) as CampaignRepository
}

const okSender: FollowupSender = async () => ({ ok: true, duplicate: false })

describe("runCampaignFollowups — actually sends due steps", () => {
  it("rechecks queue ownership after a submission error before charging a scheduler retry", async () => {
    let owned = false
    const failures: string[] = []
    const repository = fakeRepository({ hasQueuedEmailSend: async () => owned, listDueSendJobs: async () => [dueJob()], markSendJobFailed: async (_, id) => { failures.push(id) } })
    const result = await runCampaignFollowups({ tenantId: "default", repository, now, send: async () => { owned = true; throw new Error("response failed after durable admission") } })
    expect(result.failed).toBe(0)
    expect(failures).toEqual([])
  })
  it("does not mark queued work sent or consume a retry", async () => {
    const sent: string[] = [], failed: string[] = []
    const repository = fakeRepository({ listDueSendJobs: async () => [dueJob()], markSendJobSent: async (_, id) => { sent.push(id) }, markSendJobFailed: async (_, id) => { failed.push(id) } })
    const result = await runCampaignFollowups({ tenantId: "default", repository, now,
      send: async () => ({ ok: true, duplicate: false, status: "queued", nextAttemptAt: "2026-09-07T00:03:00Z" }),
    })
    expect(result.sent).toBe(0); expect(result.failed).toBe(0); expect(sent).toEqual([]); expect(failed).toEqual([])
  })
  it("sends a due job through the transport and marks it sent", async () => {
    const send = vi.fn<FollowupSender>(async () => ({ ok: true, duplicate: false }))
    const sent: string[] = []
    const repository = fakeRepository({
      // One (lead x step) is due → the global tick materializes it before sending.
      dueSendJobs: async () => [
        { campaignId: "campaign-1", leadId: "lead-1", stepId: "step-2", scheduledAt: now },
      ],
      materializeCampaignJobs: async () => ({ scheduled: 1, alreadyDone: 0 }),
      listDueSendJobs: async () => [dueJob()],
      markSendJobSent: async (_tenant, jobId) => {
        sent.push(jobId)
      },
    })

    const result = await runCampaignFollowups({ tenantId: "default", repository, send, now })

    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]![0]).toMatchObject({
      campaignId: "campaign-1",
      stepId: "step-2",
      email: "buyer@example.com",
      subject: "Following up",
    })
    expect(sent).toEqual(["send-job-1"])
    expect(result).toEqual({ materialized: 1, sent: 1, failed: 0, skipped: 0 })
  })

  it("passes an origin through to the sender when provided", async () => {
    const send = vi.fn<FollowupSender>(async () => ({ ok: true, duplicate: false }))
    const repository = fakeRepository({ listDueSendJobs: async () => [dueJob()] })

    await runCampaignFollowups({
      tenantId: "default",
      repository,
      send,
      now,
      origin: "https://app.example.com",
    })

    expect(send.mock.calls[0]![0].origin).toBe("https://app.example.com")
  })

  it("skips a lead with no email and fails the job permanently (never calls send)", async () => {
    const send = vi.fn(okSender)
    const failures: Array<[string, SendJobFailureUpdate]> = []
    const repository = fakeRepository({
      listDueSendJobs: async () => [dueJob({ email: "" })],
      markSendJobFailed: async (_tenant, jobId, update) => {
        failures.push([jobId, update])
      },
    })

    const result = await runCampaignFollowups({ tenantId: "default", repository, send, now })

    expect(send).not.toHaveBeenCalled()
    expect(failures).toHaveLength(1)
    expect(failures[0]![1]).toMatchObject({ error: "no_recipient_email", permanent: true })
    expect(result).toMatchObject({ sent: 0, skipped: 1 })
  })

  it("skips a step with empty content permanently", async () => {
    const send = vi.fn(okSender)
    const failures: SendJobFailureUpdate[] = []
    const repository = fakeRepository({
      listDueSendJobs: async () => [dueJob({ subject: "  ", body: "" })],
      markSendJobFailed: async (_tenant, _jobId, update) => {
        failures.push(update)
      },
    })

    const result = await runCampaignFollowups({ tenantId: "default", repository, send, now })

    expect(send).not.toHaveBeenCalled()
    expect(failures[0]).toMatchObject({ error: "empty_step_content", permanent: true })
    expect(result).toMatchObject({ skipped: 1 })
  })

  it.each(["linkedin", "whatsapp"] as const)(
    "marks a %s step explicitly unsupported and never routes it through SMTP",
    async (channel) => {
      const send = vi.fn(okSender)
      const failures: SendJobFailureUpdate[] = []
      const repository = fakeRepository({
        listDueSendJobs: async () => [dueJob({ channel })],
        markSendJobFailed: async (_tenant, _jobId, update) => {
          failures.push(update)
        },
      })

      const result = await runCampaignFollowups({ tenantId: "default", repository, send, now })

      expect(send).not.toHaveBeenCalled()
      expect(failures[0]).toMatchObject({
        error: `unsupported_campaign_channel:${channel}`,
        permanent: true,
      })
      expect(result).toMatchObject({ sent: 0, skipped: 1 })
    },
  )

  it("reschedules (not permanent) a transient send failure with a future retry", async () => {
    const failures: SendJobFailureUpdate[] = []
    const repository = fakeRepository({
      listDueSendJobs: async () => [dueJob({ attempts: 0 })],
      markSendJobFailed: async (_tenant, _jobId, update) => {
        failures.push(update)
      },
    })
    const send: FollowupSender = async () => ({ ok: false, reason: "smtp_timeout" })

    const result = await runCampaignFollowups({ tenantId: "default", repository, send, now })

    expect(failures[0]!.permanent).toBe(false)
    expect(failures[0]!.error).toBe("smtp_timeout")
    expect(failures[0]!.retryAt!.getTime()).toBeGreaterThan(now.getTime())
    expect(result).toMatchObject({ sent: 0, failed: 1 })
  })

  it("fails permanently once attempts reach maxAttempts", async () => {
    const failures: SendJobFailureUpdate[] = []
    const repository = fakeRepository({
      listDueSendJobs: async () => [dueJob({ attempts: 4 })],
      markSendJobFailed: async (_tenant, _jobId, update) => {
        failures.push(update)
      },
    })
    const send: FollowupSender = async () => ({ ok: false, reason: "smtp_timeout" })

    await runCampaignFollowups({ tenantId: "default", repository, send, now, maxAttempts: 5 })

    expect(failures[0]!.permanent).toBe(true)
    expect(failures[0]!.retryAt).toBeUndefined()
  })

  it("treats a thrown sender as a retryable failure rather than crashing the tick", async () => {
    const failures: SendJobFailureUpdate[] = []
    const repository = fakeRepository({
      listDueSendJobs: async () => [dueJob()],
      markSendJobFailed: async (_tenant, _jobId, update) => {
        failures.push(update)
      },
    })
    const send: FollowupSender = async () => {
      throw new Error("connection reset")
    }

    const result = await runCampaignFollowups({ tenantId: "default", repository, send, now })

    expect(failures[0]!.error).toBe("connection reset")
    expect(failures[0]!.permanent).toBe(false)
    expect(result).toMatchObject({ failed: 1 })
  })
})

describe("createCampaignWorkerRuntime — the background driver", () => {
  it("is disabled and does nothing unless CAMPAIGN_FOLLOWUP_WORKER is truthy", async () => {
    const send = vi.fn(okSender)
    const repository = fakeRepository({
      listRunningCampaignTenantIds: async () => {
        throw new Error("tenants must not be scanned while disabled")
      },
    })
    const runtime = createCampaignWorkerRuntime({ repository, send })

    expect(runtime.enabled).toBe(false)
    runtime.start() // no-op: no timer, no tick
    await runtime.stop()
    expect(send).not.toHaveBeenCalled()
  })

  it("when enabled, a tick fans out across every tenant with a running campaign", async () => {
    const send = vi.fn<FollowupSender>(async () => ({ ok: true, duplicate: false }))
    const seenTenants: string[] = []
    const repository = fakeRepository({
      listRunningCampaignTenantIds: async () => ["tenant-a", "tenant-b"],
      listDueSendJobs: async (tenantId) => {
        seenTenants.push(tenantId)
        return [dueJob({ id: `job-${tenantId}`, leadId: `lead-${tenantId}` })]
      },
    })
    const runtime = createCampaignWorkerRuntime({
      repository,
      send,
      env: { CAMPAIGN_FOLLOWUP_WORKER: "true" },
      now: () => now,
      log: () => undefined,
    })

    expect(runtime.enabled).toBe(true)
    const totals = await runtime.tickNow()

    expect(seenTenants).toEqual(["tenant-a", "tenant-b"])
    expect(send).toHaveBeenCalledTimes(2)
    expect(totals).toMatchObject({ sent: 2 })
  })

  it("isolates a failing tenant so the rest of the tick still runs", async () => {
    const send = vi.fn<FollowupSender>(async () => ({ ok: true, duplicate: false }))
    const repository = fakeRepository({
      listRunningCampaignTenantIds: async () => ["bad", "good"],
      listDueSendJobs: async (tenantId) => {
        if (tenantId === "bad") throw new Error("db blip")
        return [dueJob({ id: "job-good", leadId: "lead-good" })]
      },
    })
    const runtime = createCampaignWorkerRuntime({
      repository,
      send,
      env: { CAMPAIGN_FOLLOWUP_WORKER: "on" },
      now: () => now,
      log: () => undefined,
    })

    const totals = await runtime.tickNow()

    expect(send).toHaveBeenCalledTimes(1)
    expect(totals).toMatchObject({ sent: 1 })
  })
})
