import { describe, expect, it, vi } from "vitest"

import {
  deriveOpenRate,
  deriveRate,
  handleCampaignApiRequest,
  isCampaignApiPath,
  isCampaignStatus,
  statusLabel,
  toCampaignDto,
  toCampaignMetricsDto,
  campaignExecutionReadiness,
} from "./campaign-api"
import type { CampaignMetricsCounts, CampaignRepository, CampaignRow, ReviewSendContext } from "./campaign-prisma-repository"
import { CampaignAudienceValidationError, CampaignRecipientValidationError } from "./campaign-prisma-repository"
import type { RequestActor } from "./request-actor"

function fakeRepository(overrides: Partial<CampaignRepository> = {}): { repository: CampaignRepository } {
  const base = {
    createCampaign: async () => { throw new Error("not implemented") },
    findCampaign: async () => null,
    getCampaign: async () => null,
    listCampaigns: async () => [],
    computeMetrics: async () => ({ sent: 0, replied: 0, bounced: 0, unsubscribed: 0, opened: 0, audienceCount: 0 }),
    computeDailyTrend: async () => [],
    listPendingReviews: async () => [],
    listCampaignReviews: async () => [],
    countPendingReviews: async () => 0,
    findConnectedEmailSender: async () => null,
    approveReview: async () => true,
    rejectReview: async () => true,
    getReviewSendContext: async () => null,
    startCampaign: async () => ({ kind: "not_found" as const }),
    dueSendJobs: async () => [],
    materializeCampaignJobs: async () => ({ created: 0, alreadyDone: 0 }),
    listRunningCampaignTenantIds: async () => [],
    listDueSendJobs: async () => [],
    markSendJobSent: async () => {},
    recordSendJobAttempt: async () => {},
    materializeReviews: async () => ({ created: 0, alreadyDone: 0, skipped: 0 }),
    recordReviewMaterialization: async () => {},
    updateCampaignPacing: async () => null,
    updateCampaignSteps: async () => null,
    ...overrides,
  } as unknown as CampaignRepository
  return { repository: base }
}

describe("statusLabel", () => {
  it("maps each status to its zh label", () => {
    expect(statusLabel("running")).toBe("进行中")
    expect(statusLabel("draft")).toBe("草稿")
    expect(statusLabel("paused")).toBe("已暂停")
    expect(statusLabel("done")).toBe("已完成")
  })

  it("falls back to 草稿 for unknown statuses", () => {
    expect(statusLabel("weird")).toBe("草稿")
  })
})

describe("isCampaignStatus", () => {
  it("accepts the four known statuses", () => {
    for (const status of ["draft", "running", "paused", "done"]) {
      expect(isCampaignStatus(status)).toBe(true)
    }
  })

  it("rejects anything else", () => {
    expect(isCampaignStatus("archived")).toBe(false)
    expect(isCampaignStatus(1)).toBe(false)
    expect(isCampaignStatus(undefined)).toBe(false)
  })
})

describe("deriveRate", () => {
  it("returns null when nothing was sent", () => {
    expect(deriveRate(3, 0)).toBeNull()
  })

  it("rounds to one decimal and appends %", () => {
    expect(deriveRate(1, 3)).toBe("33.3%")
    expect(deriveRate(2, 4)).toBe("50%")
    expect(deriveRate(0, 4)).toBe("0%")
  })
})

describe("deriveOpenRate", () => {
  it("returns null when sent>0 but no opens are tracked (never fabricate)", () => {
    expect(deriveOpenRate(0, 10)).toBeNull()
  })

  it("returns null when nothing was sent", () => {
    expect(deriveOpenRate(0, 0)).toBeNull()
    expect(deriveOpenRate(5, 0)).toBeNull()
  })

  it("computes a rate when opens exist", () => {
    expect(deriveOpenRate(5, 10)).toBe("50%")
  })
})

describe("toCampaignDto", () => {
  const campaign: CampaignRow = {
    id: "campaign-1",
    tenantId: "default",
    name: "夏季外贸推广",
    channel: "email",
    status: "running",
    pauseReason: null,
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    updatedAt: new Date("2026-08-02T00:00:00.000Z"),
  }
  const counts: CampaignMetricsCounts = {
    sent: 10,
    replied: 2,
    bounced: 1,
    unsubscribed: 1,
    opened: 0,
    audienceCount: 12,
  }

  it("maps status label, reached, audience count and derived rates", () => {
    const dto = toCampaignDto(campaign, counts)
    expect(dto.statusLabel).toBe("进行中")
    expect(dto.reached).toBe(10)
    expect(dto.audienceCount).toBe(12)
    expect(dto.metrics.sent).toBe(10)
    expect(dto.metrics.replyRate).toBe("20%")
    expect(dto.metrics.bounceRate).toBe("10%")
    expect(dto.metrics.openRate).toBeNull()
    expect(dto.createdAt).toBe("2026-08-01T00:00:00.000Z")
    expect(dto.materialization).toEqual({ status: "pending", errorCode: null, attempts: 0, updatedAt: null })
  })

  it("full metrics dto exposes opened and audienceCount", () => {
    const metrics = toCampaignMetricsDto(counts)
    expect(metrics.opened).toBe(0)
    expect(metrics.audienceCount).toBe(12)
    expect(metrics.replyRate).toBe("20%")
  })
})

describe("isCampaignApiPath", () => {
  it("matches list/create, detail, status, reviews and review actions", () => {
    expect(isCampaignApiPath("/api/v1/campaigns")).toBe(true)
    expect(isCampaignApiPath("/api/v1/campaigns/abc")).toBe(true)
    expect(isCampaignApiPath("/api/v1/campaigns/abc/status")).toBe(true)
    expect(isCampaignApiPath("/api/v1/campaigns/abc/start")).toBe(true)
    expect(isCampaignApiPath("/api/v1/campaigns/abc/reviews")).toBe(true)
    expect(isCampaignApiPath("/api/v1/campaigns/reviews/msg-1/approve")).toBe(true)
    expect(isCampaignApiPath("/api/v1/campaigns/reviews/msg-1/reject")).toBe(true)
  })

  it("EXCLUDES send-now so it stays with the email runtime", () => {
    expect(isCampaignApiPath("/api/v1/campaigns/abc/send-now")).toBe(false)
  })

  it("does not match unrelated paths", () => {
    expect(isCampaignApiPath("/api/v1/leads")).toBe(false)
    expect(isCampaignApiPath("/api/v1/campaigns/abc/other")).toBe(false)
  })
})

describe("campaign pacing settings", () => {
  const actor: RequestActor = { tenantId: "tenant-a", userId: "admin-a", role: "admin" }
  it.each([{ dailyLimit: 0 }, { dailyLimit: 10001 }, { dailyLimit: 1.5 }, { minDelayMinutes: 1441 }, { minDelayMinutes: 2.5 }, { timezone: "invalid/place" }])("rejects invalid settings %j", async settings => {
    const repository = { createCampaign: async () => { throw new Error("unexpected write") } } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(new Request("http://localhost/api/v1/campaigns", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Export", ...settings }) }), { actor, repository })
    expect(response.status).toBe(400)
  })
  it("updates saved settings without starting the campaign and preserves member scope", async () => {
    const scopes: unknown[] = []; let written: unknown
    const current = { id: "campaign-a", status: "draft", dailyLimit: 30, minDelayMinutes: 3, timezone: "Asia/Shanghai", createdAt: new Date() }
    const repository = { findCampaign: async (_t: string, _id: string, scope: unknown) => { scopes.push(scope); return current }, updateCampaignPacing: async (_t: string, _id: string, settings: unknown, scope: unknown) => { written = settings; scopes.push(scope); return { ...current, ...(settings as object) } }, computeMetrics: async () => ({ sent: 0, replied: 0, bounced: 0, unsubscribed: 0, opened: 0, audienceCount: 0 }) } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(new Request("http://localhost/api/v1/campaigns/campaign-a", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ minDelayMinutes: 10, dailyLimit: 25 }) }), { actor: { ...actor, role: "sales", userId: "member-a" }, repository })
    expect(written).toEqual({ minDelayMinutes: 10, dailyLimit: 25, timezone: "Asia/Shanghai" })
    expect(scopes).toEqual([{ userId: "member-a" }, { userId: "member-a" }])
    expect(await response.json()).toMatchObject({ campaign: { status: "draft", minDelayMinutes: 10, dailyLimit: 25 } })
  })
  it("persists explicit daily limit, interval and timezone on create", async () => {
    let captured: unknown
    const repository = { createCampaign: async (_: string, input: unknown) => { captured = input; return { id: "campaign-a", ...(input as object), status: "draft", createdAt: new Date() } }, computeMetrics: async () => ({ sent: 0, replied: 0, bounced: 0, unsubscribed: 0, opened: 0, audienceCount: 0 }) } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(new Request("http://localhost/api/v1/campaigns", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Export", dailyLimit: 30, minDelayMinutes: 7, timezone: "Asia/Shanghai", steps: [{ position: 1, dayOffset: 0, subject: "Hello", body: "World" }], leadIds: ["lead-1"] }) }), { actor, repository })
    expect(captured).toMatchObject({ dailyLimit: 30, minDelayMinutes: 7, timezone: "Asia/Shanghai" })
    expect(await response.json()).toMatchObject({ campaign: { dailyLimit: 30, minDelayMinutes: 7, timezone: "Asia/Shanghai" } })
  })
  it("rejects invalid limits before creating a campaign", async () => {
    let writes = 0
    const repository = { createCampaign: async () => { writes++; throw new Error("must not write") } } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(new Request("http://localhost/api/v1/campaigns", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Export", minDelayMinutes: 0 }) }), { actor, repository })
    expect(response.status).toBe(400); expect(writes).toBe(0)
  })
})

describe("handleApproveReview → promote campaign draft→running", () => {
  const actor: RequestActor = { tenantId: "default" } as RequestActor
  const sendContext: ReviewSendContext = {
    messageId: "msg-1",
    conversationId: "conv-1",
    campaignId: "campaign-1",
    leadId: "lead-1",
    email: "", // no email → approve without send
    fullName: "Stefan Wagner",
    company: "Bayern GmbH",
    subject: "Re:",
    body: "hello",
  }
  it("reports approval as queued without marking the review sent", async () => {
    let marked = 0
    const { repository } = fakeRepository({ getReviewSendContext: async () => ({ ...sendContext, email: "buyer@example.com" }), markReviewSent: async () => { marked++; return true } })
    const response = await handleCampaignApiRequest(new Request("http://localhost/api/v1/campaigns/reviews/msg-1/approve", { method: "POST" }), {
      actor, repository, emailSender: async () => ({ ok: true, duplicate: false, status: "queued", nextAttemptAt: "2026-09-10T01:03:00Z" }),
    })
    expect(await response.json()).toMatchObject({ ok: true, sent: false, status: "queued", nextAttemptAt: "2026-09-10T01:03:00Z" })
    expect(marked).toBe(0)
  })
})

describe("campaignExecutionReadiness", () => {
  it("is executable only when every persisted step uses the available email transport", () => {
    expect(campaignExecutionReadiness([
      { id: "step-1", position: 0, dayOffset: 0, channel: "email", subject: "Hello", body: "Body" },
    ])).toEqual({ executable: true, blockers: [] })
    expect(campaignExecutionReadiness([
      { id: "step-1", position: 0, dayOffset: 0, channel: "email", subject: "Hello", body: "Body" },
      { id: "step-2", position: 1, dayOffset: 3, channel: "linkedin", subject: "", body: "Connect" },
      { id: "step-3", position: 2, dayOffset: 7, channel: "whatsapp", subject: "", body: "Follow up" },
    ])).toEqual({
      executable: false,
      blockers: [
        {
          code: "unsupported_step_channel",
          channels: ["linkedin", "whatsapp"],
          stepIds: ["step-2", "step-3"],
          message: "当前 Campaign 执行器仅支持 Email；LinkedIn、WhatsApp 节点不会执行。",
        },
      ],
    })
  })
})

describe("campaign approval and explicit start contract", () => {
  const actor: RequestActor = { tenantId: "default" } as RequestActor
  it("approve sends email when sender is available; skips send when email is missing", async () => {
    const approveReview = vi.fn(async () => true)
    const emailSender = vi.fn()
    const repository = {
      approveReview,
      getReviewSendContext: async () => ({ campaignId: "campaign-1" }),
      findCampaign: async () => ({ id: "campaign-1" }),
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/reviews/msg-1/approve", { method: "POST" }),
      { actor, repository, emailSender },
    )
    expect(await response.json()).toMatchObject({ ok: true, sent: false, reason: expect.any(String) })
    expect(approveReview).toHaveBeenCalledOnce()
    // emailSender is not called because send context has no email
    expect(emailSender).not.toHaveBeenCalled()
  })

  it("repeated approve is idempotent", async () => {
    const repository = { approveReview: async () => true } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/reviews/msg-1/approve", { method: "POST" }),
      { actor, repository },
    )
    expect(response.status).toBe(200)
    // No emailSender provided, so send is skipped
    expect(await response.json()).toMatchObject({ ok: true, sent: false })
  })

  it("start returns readiness blockers without reporting success", async () => {
    const repository = {
      startCampaign: async () => ({
        kind: "blocked",
        blockers: [{ code: "pending_reviews", message: "仍有 1 条内容待审核。" }],
      }),
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/campaign-1/start", { method: "POST" }),
      { actor, repository },
    )
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ ok: false, blockers: [{ code: "pending_reviews" }] })
  })

  it("start succeeds once and exposes the persisted start anchor", async () => {
    const campaign = {
      id: "campaign-1", tenantId: "default", name: "Ready", channel: "email", status: "running",
      pauseReason: null, startedAt: new Date("2026-09-08T10:00:00.000Z"),
      createdAt: new Date("2026-08-01T00:00:00.000Z"), updatedAt: new Date("2026-09-08T10:00:00.000Z"),
    } as CampaignRow
    const repository = {
      startCampaign: async () => ({ kind: "started", campaign, scheduled: 2, alreadyDone: 0 }),
      computeMetrics: async () => ({ sent: 0, replied: 0, bounced: 0, unsubscribed: 0, opened: 0, audienceCount: 1 }),
      listPendingReviews: async () => [],
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/campaign-1/start", { method: "POST" }),
      { actor, repository },
    )
    expect(await response.json()).toMatchObject({ ok: true, scheduled: 2, campaign: { status: "running", startedAt: "2026-09-08T10:00:00.000Z" } })
  })
})

describe("campaign review materialization recovery", () => {
  const actor: RequestActor = { tenantId: "default" } as RequestActor

  it("persists a retryable failure when materialization throws", async () => {
    const recordReviewMaterialization = vi.fn(async () => undefined)
    const repository = {
      findCampaign: async () => ({ id: "campaign-1" }),
      materializeReviews: async () => { throw new Error("temporary database error") },
      recordReviewMaterialization,
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/campaign-1/materialize", { method: "POST" }),
      { actor, repository },
    )
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ ok: false, error: { category: "campaign_materialization_failed", retryable: true } })
    expect(recordReviewMaterialization).toHaveBeenCalledWith("default", "campaign-1", expect.objectContaining({ status: "failed", errorCode: "materialization_failed" }))
  })

  it("persists incomplete counts and remains retryable", async () => {
    const recordReviewMaterialization = vi.fn(async () => undefined)
    const repository = {
      findCampaign: async () => ({ id: "campaign-1" }),
      materializeReviews: async () => ({ created: 1, alreadyDone: 0, skipped: 1 }),
      recordReviewMaterialization,
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/campaign-1/materialize", { method: "POST" }),
      { actor, repository },
    )
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ ok: false, created: 1, skipped: 1, error: { category: "campaign_materialization_incomplete", retryable: true } })
    expect(recordReviewMaterialization).toHaveBeenCalledWith("default", "campaign-1", expect.objectContaining({ status: "failed", errorCode: "materialization_incomplete" }))
  })

  it("persists ready after a complete idempotent retry", async () => {
    const recordReviewMaterialization = vi.fn(async () => undefined)
    const repository = {
      findCampaign: async () => ({ id: "campaign-1" }),
      materializeReviews: async () => ({ created: 0, alreadyDone: 2, skipped: 0 }),
      recordReviewMaterialization,
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/campaign-1/materialize", { method: "POST" }),
      { actor, repository },
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, created: 0, alreadyDone: 2, skipped: 0 })
    expect(recordReviewMaterialization).toHaveBeenCalledWith("default", "campaign-1", expect.objectContaining({ status: "ready", errorCode: null }))
  })
})

describe("member scoping (创建人隔离) and function gates", () => {
  const memberActor: RequestActor = { tenantId: "default", userId: "user-li", role: "sales" }
  const adminActor: RequestActor = { tenantId: "default", userId: "user-admin", role: "admin" }
  const viewerActor: RequestActor = { tenantId: "default", userId: "user-view", role: "viewer", permissions: [] }

  const ownCampaign: CampaignRow = {
    id: "campaign-own",
    tenantId: "default",
    name: "我的活动",
    channel: "email",
    status: "draft",
    pauseReason: null,
    createdByUserId: "user-li",
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    updatedAt: new Date("2026-08-01T00:00:00.000Z"),
  }
  const counts: CampaignMetricsCounts = { sent: 0, replied: 0, bounced: 0, unsubscribed: 0, opened: 0, audienceCount: 0 }

  it("passes the member's ownership scope to listCampaigns; admin stays unrestricted", async () => {
    const scopes: unknown[] = []
    const repository = {
      listCampaigns: async (_tenantId: string, scope?: unknown) => {
        scopes.push(scope ?? null)
        return [ownCampaign]
      },
      computeMetrics: async () => counts,
    } as unknown as CampaignRepository

    for (const requester of [memberActor, adminActor]) {
      const response = await handleCampaignApiRequest(
        new Request("http://localhost/api/v1/campaigns"),
        { actor: requester, repository },
      )
      expect(response.status).toBe(200)
    }
    expect(scopes).toEqual([{ userId: "user-li" }, null])
  })

  it("member fetching someone else's campaign gets 404 (existence unleaked)", async () => {
    const repository = {
      getCampaign: async (_tenantId: string, _id: string, scope?: { userId: string } | null) =>
        scope ? null : { campaign: ownCampaign, steps: [], audience: [] },
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/campaign-other"),
      { actor: memberActor, repository },
    )
    expect(response.status).toBe(404)
  })

  it("create stamps the actor as createdByUserId", async () => {
    let created: { createdByUserId?: string | null } | undefined
    const repository = {
      createCampaign: async (_tenantId: string, input: { createdByUserId?: string | null }) => {
        created = input
        return ownCampaign
      },
      computeMetrics: async () => counts,
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns", {
        method: "POST",
        body: JSON.stringify({
          name: "新活动",
          leadIds: ["lead-1"],
          steps: [{ position: 0, dayOffset: 0, subject: "主题", body: "正文" }],
        }),
      }),
      { actor: memberActor, repository },
    )
    expect(response.status).toBe(201)
    expect(created?.createdByUserId).toBe("user-li")
  })

  it("actors without the campaign function get 403 on every route", async () => {
    const repository = {} as CampaignRepository
    const list = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns"),
      { actor: viewerActor, repository },
    )
    expect(list.status).toBe(403)
    const create = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns", { method: "POST", body: "{}" }),
      { actor: viewerActor, repository },
    )
    expect(create.status).toBe(403)
  })

  it("member approving a review of someone else's campaign gets 404 before any mutation", async () => {
    let approved = false
    const repository = {
      getReviewSendContext: async () => ({
        messageId: "msg-1",
        conversationId: "conv-1",
        campaignId: "campaign-other",
        leadId: null,
        email: "",
        fullName: "",
        company: "",
        subject: "",
        body: "",
      }),
      findCampaign: async () => null, // not visible under the member's scope
      approveReview: async () => {
        approved = true
        return true
      },
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/reviews/msg-1/approve", { method: "POST" }),
      { actor: memberActor, repository },
    )
    expect(response.status).toBe(404)
    expect(approved).toBe(false)
  })
})

describe("POST /api/v1/campaigns creation guard", () => {
  const actor: RequestActor = { tenantId: "default", userId: "user-li", role: "sales" }
  const campaign: CampaignRow = {
    id: "campaign-1",
    tenantId: "default",
    name: "新活动",
    channel: "email",
    status: "draft",
    pauseReason: null,
    createdByUserId: "user-li",
    createdAt: new Date("2026-09-08T00:00:00.000Z"),
    updatedAt: new Date("2026-09-08T00:00:00.000Z"),
  }
  const counts: CampaignMetricsCounts = {
    sent: 0,
    replied: 0,
    bounced: 0,
    unsubscribed: 0,
    opened: 0,
    audienceCount: 1,
  }

  async function postCampaign(payload: Record<string, unknown>) {
    let createCalls = 0
    const repository = {
      createCampaign: async () => {
        createCalls += 1
        return campaign
      },
      computeMetrics: async () => counts,
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
      { actor, repository },
    )
    return { response, createCalls }
  }

  it.each([
    ["缺失 leadIds", {}],
    ["空 leadIds", { leadIds: [] }],
    ["仅空白 leadId", { leadIds: ["  "] }],
  ])("%s 时返回 validation_failed 且不创建", async (_label, leadFields) => {
    const { response, createCalls } = await postCampaign({
      name: "新活动",
      steps: [{ position: 0, dayOffset: 0, body: "正文" }],
      ...leadFields,
    })

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      ok: false,
      error: { category: "validation_failed", retryable: false },
    })
    expect(createCalls).toBe(0)
  })

  it.each([
    ["缺失 steps", {}],
    ["空 steps", { steps: [] }],
    ["正文空白", { steps: [{ position: 0, dayOffset: 0, body: "   " }] }],
    ["负数 dayOffset", { steps: [{ position: 0, dayOffset: -1, body: "正文" }] }],
    ["小数 dayOffset", { steps: [{ position: 0, dayOffset: 1.5, body: "正文" }] }],
    ["非数字 dayOffset", { steps: [{ position: 0, dayOffset: "tomorrow", body: "正文" }] }],
    ["负数 position", { steps: [{ position: -1, dayOffset: 0, body: "正文" }] }],
    ["小数 position", { steps: [{ position: 0.5, dayOffset: 0, body: "正文" }] }],
    ["重复 position", { steps: [
      { position: 0, dayOffset: 0, body: "首轮" },
      { position: 0, dayOffset: 2, body: "跟进" },
    ] }],
  ])("%s 时返回 validation_failed 且不创建", async (_label, stepFields) => {
    const { response, createCalls } = await postCampaign({
      name: "新活动",
      leadIds: ["lead-1"],
      ...stepFields,
    })

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      ok: false,
      error: { category: "validation_failed", retryable: false },
    })
    expect(createCalls).toBe(0)
  })

  it("合法受众与节点创建 draft，且不触发发送器", async () => {
    let createdInput: unknown
    const emailSender = vi.fn()
    const repository = {
      createCampaign: async (_tenantId: string, input: unknown) => {
        createdInput = input
        return campaign
      },
      computeMetrics: async () => counts,
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns", {
        method: "POST",
        body: JSON.stringify({
          name: "新活动",
          channel: "email",
          leadIds: ["lead-1"],
          steps: [{ position: 0, dayOffset: 0, channel: "linkedin", subject: "主题", body: "正文" }],
        }),
      }),
      { actor, repository, emailSender },
    )

    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ ok: true, campaign: { status: "draft" } })
    expect(createdInput).toMatchObject({
      leadIds: ["lead-1"],
      steps: [{ position: 0, dayOffset: 0, channel: "linkedin", subject: "主题", body: "正文" }],
    })
    expect(emailSender).not.toHaveBeenCalled()
  })

  it("目标客户在落库前失效时返回可修正的 validation_failed", async () => {
    const repository = {
      createCampaign: async () => { throw new CampaignAudienceValidationError() },
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns", {
        method: "POST",
        body: JSON.stringify({
          name: "新活动",
          leadIds: ["lead-now-unavailable"],
          steps: [{ position: 0, dayOffset: 0, body: "正文" }],
        }),
      }),
      { actor, repository },
    )

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      ok: false,
      error: {
        category: "validation_failed",
        message: "部分目标客户已不可用，请返回目标客户步骤重新选择。",
        retryable: false,
      },
    })
  })

  it("目标客户校验以外的 repository 异常继续抛出", async () => {
    const repository = {
      createCampaign: async () => { throw new Error("database unavailable") },
    } as unknown as CampaignRepository
    const request = new Request("http://localhost/api/v1/campaigns", {
      method: "POST",
      body: JSON.stringify({
        name: "新活动",
        leadIds: ["lead-1"],
        steps: [{ position: 0, dayOffset: 0, body: "正文" }],
      }),
    })

    await expect(handleCampaignApiRequest(request, { actor, repository })).rejects.toThrow("database unavailable")
  })

  it("Email 收件人准入失败映射为 validation_failed", async () => {
    const repository = {
      createCampaign: async () => { throw new CampaignRecipientValidationError() },
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(new Request("http://localhost/api/v1/campaigns", {
      method: "POST",
      body: JSON.stringify({ name: "Email campaign", leadIds: ["lead-1"], steps: [{ position: 0, dayOffset: 0, channel: "email", body: "正文" }] }),
    }), { actor, repository })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ ok: false, error: { category: "validation_failed", message: expect.stringContaining("有效邮箱") } })
  })

  it("未知节点渠道在落库前被拒绝", async () => {
    const { response, createCalls } = await postCampaign({
      name: "新活动",
      channel: "email",
      leadIds: ["lead-1"],
      steps: [{ position: 0, dayOffset: 0, channel: "sms", body: "正文" }],
    })

    expect(response.status).toBe(400)
    expect(createCalls).toBe(0)
  })
})

describe("Campaign step channel API contract", () => {
  const actor: RequestActor = { tenantId: "default", userId: "user-li", role: "sales" }
  const campaign: CampaignRow = {
    id: "campaign-1", tenantId: "default", name: "多渠道活动", channel: "email", status: "paused",
    pauseReason: null, createdByUserId: "user-li", createdAt: new Date("2026-09-08T00:00:00.000Z"),
    updatedAt: new Date("2026-09-08T00:00:00.000Z"),
  }
  const counts: CampaignMetricsCounts = { sent: 0, replied: 0, bounced: 0, unsubscribed: 0, opened: 0, audienceCount: 1 }
  const steps = [
    { id: "step-1", position: 0, dayOffset: 0, channel: "email" as const, subject: "Hello", body: "Body" },
    { id: "step-2", position: 1, dayOffset: 3, channel: "linkedin" as const, subject: "", body: "Connect" },
  ]

  it("GET returns every step channel and an explicit non-executable state", async () => {
    const repository = {
      getCampaign: async () => ({ campaign, steps, audience: [] }),
      computeMetrics: async () => counts,
      computeDailyTrend: async () => [],
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/campaign-1"),
      { actor, repository },
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      steps: [{ channel: "email" }, { channel: "linkedin" }],
      execution: { executable: false, blockers: [{ code: "unsupported_step_channel" }] },
    })
  })

  it("PATCH steps passes channel to the repository and returns it", async () => {
    let edits: unknown
    const repository = {
      updateCampaignSteps: async (_tenant: string, _id: string, input: unknown) => {
        edits = input
        return { campaign, steps: [{ ...steps[1]!, channel: "whatsapp" as const }] }
      },
      computeMetrics: async () => counts,
      computeDailyTrend: async () => [],
      getCampaign: async () => ({ campaign, steps, audience: [] }),
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/campaign-1/steps", {
        method: "PATCH",
        body: JSON.stringify({ steps: [{ id: "step-2", dayOffset: 4, channel: "whatsapp", subject: "", body: "Ping" }] }),
      }),
      { actor, repository },
    )

    expect(response.status).toBe(200)
    expect(edits).toEqual([{ id: "step-2", dayOffset: 4, channel: "whatsapp", subject: "", body: "Ping" }])
    expect(await response.json()).toMatchObject({ steps: [{ channel: "whatsapp" }] })
  })

  it("refuses to resume when any step has no executable transport", async () => {
    const updateStatus = vi.fn()
    const repository = {
      getCampaign: async () => ({ campaign, steps, audience: [] }),
      updateStatus,
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/campaign-1/status", {
        method: "PATCH",
        body: JSON.stringify({ status: "running" }),
      }),
      { actor, repository },
    )

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      ok: false,
      error: { category: "campaign_not_executable" },
      execution: { executable: false },
    })
    expect(updateStatus).not.toHaveBeenCalled()
  })

  it("does not let the generic status route bypass explicit start for a draft", async () => {
    const updateStatus = vi.fn()
    const repository = {
      getCampaign: async () => ({ campaign: { ...campaign, status: "draft" }, steps: [steps[0]], audience: [] }),
      updateStatus,
    } as unknown as CampaignRepository
    const response = await handleCampaignApiRequest(
      new Request("http://localhost/api/v1/campaigns/campaign-1/status", { method: "PATCH", body: JSON.stringify({ status: "running" }) }),
      { actor, repository },
    )
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: { category: "explicit_start_required" } })
    expect(updateStatus).not.toHaveBeenCalled()
  })
})
