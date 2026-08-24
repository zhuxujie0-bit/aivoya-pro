import { describe, expect, it } from "vitest"

import {
  deriveOpenRate,
  deriveRate,
  isCampaignApiPath,
  isCampaignStatus,
  statusLabel,
  toCampaignDto,
  toCampaignMetricsDto,
} from "./campaign-api"
import type { CampaignMetricsCounts, CampaignRow } from "./campaign-prisma-repository"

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
