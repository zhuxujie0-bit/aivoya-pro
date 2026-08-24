import { describe, expect, it } from "vitest"

import type { CampaignDto } from "@/lib/campaigns/client"
import { aggregateCampaigns } from "./useDashboardKpis"

function makeCampaign(overrides: Partial<CampaignDto> & { metrics?: Partial<CampaignDto["metrics"]> } = {}): CampaignDto {
  const { metrics, ...rest } = overrides
  return {
    id: rest.id ?? "c1",
    name: rest.name ?? "Test",
    channel: rest.channel ?? "email",
    status: rest.status ?? "running",
    statusLabel: rest.statusLabel ?? "进行中",
    audienceCount: rest.audienceCount ?? 0,
    reached: rest.reached ?? 0,
    createdAt: rest.createdAt ?? "2026-08-01T00:00:00.000Z",
    metrics: {
      sent: metrics?.sent ?? 0,
      openRate: metrics?.openRate ?? null,
      replyRate: metrics?.replyRate ?? null,
      bounceRate: metrics?.bounceRate ?? null,
      replied: metrics?.replied ?? 0,
      bounced: metrics?.bounced ?? 0,
      unsubscribed: metrics?.unsubscribed ?? 0,
    },
  }
}

describe("aggregateCampaigns", () => {
  it("returns zeroed metrics and null reply rate for no campaigns", () => {
    expect(aggregateCampaigns([])).toEqual({
      activeCampaigns: 0,
      totalSent: 0,
      totalReplied: 0,
      replyRate: null,
    })
  })

  it("counts only running campaigns as active", () => {
    const result = aggregateCampaigns([
      makeCampaign({ status: "running" }),
      makeCampaign({ status: "running" }),
      makeCampaign({ status: "paused" }),
      makeCampaign({ status: "draft" }),
      makeCampaign({ status: "done" }),
    ])
    expect(result.activeCampaigns).toBe(2)
  })

  it("sums sent and replied across all campaigns and derives reply rate", () => {
    const result = aggregateCampaigns([
      makeCampaign({ metrics: { sent: 100, replied: 20 } }),
      makeCampaign({ status: "done", metrics: { sent: 300, replied: 10 } }),
    ])
    expect(result.totalSent).toBe(400)
    expect(result.totalReplied).toBe(30)
    expect(result.replyRate).toBeCloseTo(7.5, 5)
  })

  it("returns null reply rate when nothing has been sent", () => {
    const result = aggregateCampaigns([makeCampaign({ metrics: { sent: 0, replied: 0 } })])
    expect(result.replyRate).toBeNull()
  })
})
