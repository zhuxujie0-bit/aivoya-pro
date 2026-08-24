import { describe, expect, it } from "vitest"

import type { CampaignDto } from "@/lib/campaigns/client"
import { aggregateCampaigns, formatRate, parseRate } from "./campaign-aggregates"

function makeCampaign(overrides: Partial<CampaignDto> & { metrics?: Partial<CampaignDto["metrics"]> } = {}): CampaignDto {
  const { metrics, ...rest } = overrides
  return {
    id: "c1",
    name: "活动",
    channel: "email",
    status: "running",
    statusLabel: "进行中",
    audienceCount: 100,
    reached: 80,
    createdAt: "2026-08-01T00:00:00.000Z",
    metrics: {
      sent: 100,
      openRate: null,
      replyRate: "0%",
      bounceRate: "0%",
      replied: 0,
      bounced: 0,
      unsubscribed: 0,
      ...metrics,
    },
    ...rest,
  }
}

describe("formatRate", () => {
  it("returns null when there is no send volume", () => {
    expect(formatRate(5, 0)).toBeNull()
    expect(formatRate(0, -1)).toBeNull()
  })

  it("rounds to one decimal and appends %", () => {
    expect(formatRate(186, 1000)).toBe("18.6%")
    expect(formatRate(1, 3)).toBe("33.3%")
  })
})

describe("parseRate", () => {
  it("parses backend rate strings", () => {
    expect(parseRate("18.6%")).toBe(18.6)
    expect(parseRate("0%")).toBe(0)
  })

  it("returns null for missing or malformed values", () => {
    expect(parseRate(null)).toBeNull()
    expect(parseRate(undefined)).toBeNull()
    expect(parseRate("")).toBeNull()
    expect(parseRate("n/a")).toBeNull()
  })
})

describe("aggregateCampaigns", () => {
  it("returns zeroed aggregate with null rates for an empty list", () => {
    const agg = aggregateCampaigns([])
    expect(agg.campaignCount).toBe(0)
    expect(agg.activeCount).toBe(0)
    expect(agg.totalSent).toBe(0)
    expect(agg.avgReplyRate).toBeNull()
    expect(agg.avgBounceRate).toBeNull()
    expect(agg.avgOpenRate).toBeNull()
    expect(agg.breakdown).toEqual([])
  })

  it("sums sent/replied/bounced and derives average rates by total volume", () => {
    const agg = aggregateCampaigns([
      makeCampaign({ id: "a", metrics: { sent: 1000, replied: 200, bounced: 10 } }),
      makeCampaign({ id: "b", status: "paused", metrics: { sent: 1000, replied: 100, bounced: 30 } }),
    ])
    expect(agg.totalSent).toBe(2000)
    expect(agg.totalReplied).toBe(300)
    expect(agg.totalBounced).toBe(40)
    // 300/2000 = 15.0%, 40/2000 = 2.0%
    expect(agg.avgReplyRate).toBe("15%")
    expect(agg.avgBounceRate).toBe("2%")
  })

  it("counts only running campaigns as active", () => {
    const agg = aggregateCampaigns([
      makeCampaign({ id: "a", status: "running" }),
      makeCampaign({ id: "b", status: "running" }),
      makeCampaign({ id: "c", status: "paused" }),
      makeCampaign({ id: "d", status: "draft" }),
      makeCampaign({ id: "e", status: "done" }),
    ])
    expect(agg.campaignCount).toBe(5)
    expect(agg.activeCount).toBe(2)
  })

  it("orders the breakdown by descending send volume and preserves per-campaign rates", () => {
    const agg = aggregateCampaigns([
      makeCampaign({ id: "small", metrics: { sent: 10, replyRate: "10%" } }),
      makeCampaign({ id: "big", metrics: { sent: 500, replyRate: "20%", openRate: null } }),
    ])
    expect(agg.breakdown.map((r) => r.id)).toEqual(["big", "small"])
    expect(agg.breakdown[0].replyRate).toBe("20%")
    // open rate has no real source -> stays null for honest labelling
    expect(agg.breakdown[0].openRate).toBeNull()
  })

  it("keeps avgOpenRate null even when campaigns exist (tracking not wired)", () => {
    const agg = aggregateCampaigns([makeCampaign({ metrics: { openRate: "55%" } })])
    expect(agg.avgOpenRate).toBeNull()
  })
})
