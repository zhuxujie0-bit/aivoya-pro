import { describe, expect, it } from "vitest"

import {
  deriveOpenRate,
  deriveRate,
  toCampaignMetrics,
  toCampaignMetricsDto,
} from "./campaign-api"
import type { CampaignMetricsCounts } from "./campaign-prisma-repository"
import { buildCumulativeTrend } from "./campaign-prisma-repository"

// These tests exercise the PURE metrics rate-derivation logic added by this
// swarm (campaign-api.ts). They deliberately complement, not duplicate, the
// integration agent's campaign-api.test.ts by focusing on rounding boundaries,
// the "no data" null contract, and the shape of the full metrics objects.

function counts(overrides: Partial<CampaignMetricsCounts> = {}): CampaignMetricsCounts {
  return {
    sent: 0,
    replied: 0,
    bounced: 0,
    unsubscribed: 0,
    opened: 0,
    audienceCount: 0,
    ...overrides,
  }
}

describe("deriveRate — sent>0 ? pct : null", () => {
  it("returns null when nothing was sent (no denominator)", () => {
    expect(deriveRate(0, 0)).toBeNull()
    expect(deriveRate(5, 0)).toBeNull()
    // negative/invalid sent is treated as no denominator, never NaN/Infinity
    expect(deriveRate(1, -3)).toBeNull()
  })

  it("returns 0% (not null) when the metric is zero but there is a denominator", () => {
    expect(deriveRate(0, 10)).toBe("0%")
  })

  it("rounds to a single decimal place and trims trailing .0", () => {
    expect(deriveRate(1, 3)).toBe("33.3%") // 33.333.. -> 33.3
    expect(deriveRate(2, 3)).toBe("66.7%") // 66.666.. -> 66.7 (rounds up)
    expect(deriveRate(1, 8)).toBe("12.5%") // exact half-decimal
    expect(deriveRate(1, 2)).toBe("50%") // 50.0 -> "50", no trailing .0
    expect(deriveRate(1, 1)).toBe("100%")
  })

  it("never emits NaN, Infinity, or a bare number", () => {
    for (const r of [deriveRate(3, 7), deriveRate(0, 0), deriveRate(7, 7)]) {
      expect(r === null || /^\d+(\.\d)?%$/.test(r)).toBe(true)
    }
  })
})

describe("deriveOpenRate — opened==0 -> null even when sent>0", () => {
  it("is null when nothing was sent", () => {
    expect(deriveOpenRate(0, 0)).toBeNull()
    expect(deriveOpenRate(5, 0)).toBeNull()
  })

  it("is null when sent>0 but opened==0 (open tracking unimplemented; do not fabricate)", () => {
    expect(deriveOpenRate(0, 100)).toBeNull()
  })

  it("computes a real percentage once opens are recorded", () => {
    expect(deriveOpenRate(5, 10)).toBe("50%")
    expect(deriveOpenRate(1, 3)).toBe("33.3%")
  })
})

describe("toCampaignMetrics — full metrics object", () => {
  it("wires each rate to its own counter and passes through raw counts", () => {
    const metrics = toCampaignMetrics(
      counts({ sent: 10, replied: 2, bounced: 1, unsubscribed: 3, opened: 0 }),
    )
    expect(metrics.sent).toBe(10)
    expect(metrics.replyRate).toBe("20%")
    expect(metrics.bounceRate).toBe("10%")
    expect(metrics.openRate).toBeNull() // opened==0 -> null despite sent>0
    expect(metrics.replied).toBe(2)
    expect(metrics.bounced).toBe(1)
    expect(metrics.unsubscribed).toBe(3)
  })

  it("returns all-null rates for a brand-new campaign with zero sends", () => {
    const metrics = toCampaignMetrics(counts())
    expect(metrics.sent).toBe(0)
    expect(metrics.openRate).toBeNull()
    expect(metrics.replyRate).toBeNull()
    expect(metrics.bounceRate).toBeNull()
  })

  it("surfaces a non-null openRate once opens exist", () => {
    const metrics = toCampaignMetrics(counts({ sent: 4, opened: 1 }))
    expect(metrics.openRate).toBe("25%")
  })
})

describe("toCampaignMetricsDto — DTO adds opened + audienceCount", () => {
  it("extends the metrics object with the raw opened and audience counters", () => {
    const dto = toCampaignMetricsDto(
      counts({ sent: 8, replied: 2, opened: 2, audienceCount: 12 }),
    )
    expect(dto.opened).toBe(2)
    expect(dto.audienceCount).toBe(12)
    expect(dto.replyRate).toBe("25%")
    expect(dto.openRate).toBe("25%")
    // still carries the base metrics fields
    expect(dto.sent).toBe(8)
  })
})

describe("buildCumulativeTrend", () => {
  // Fixed anchor so the test is timezone-deterministic. 2026-08-27T02:00:00Z is
  // 2026-08-27 10:00 in Asia/Shanghai, so "today" (CST) is 08-27.
  const now = new Date("2026-08-27T02:00:00.000Z")

  it("returns `days` points ending on today's CST calendar day", () => {
    const points = buildCumulativeTrend({ days: 30, reachedAt: [], repliedAt: [], openedAt: [], now })
    expect(points).toHaveLength(30)
    expect(points[points.length - 1]!.date).toBe("08-27")
    expect(points[0]!.date).toBe("07-29") // 29 days earlier
  })

  it("accumulates and the final point equals the all-time totals (matches headline)", () => {
    const points = buildCumulativeTrend({
      days: 30,
      reachedAt: [new Date("2026-08-25T03:00:00Z"), new Date("2026-08-27T01:00:00Z")],
      repliedAt: [new Date("2026-08-27T01:30:00Z")],
      openedAt: [],
      now,
    })
    const last = points[points.length - 1]!
    expect(last.reached).toBe(2)
    expect(last.replied).toBe(1)
    expect(last.opened).toBe(0)
    // cumulative never decreases
    for (let i = 1; i < points.length; i++) {
      expect(points[i]!.reached).toBeGreaterThanOrEqual(points[i - 1]!.reached)
      expect(points[i]!.replied).toBeGreaterThanOrEqual(points[i - 1]!.replied)
    }
    // the 08-25 send shows up on the 08-25 point, not before
    const d25 = points.find((p) => p.date === "08-25")!
    const d24 = points.find((p) => p.date === "08-24")!
    expect(d24.reached).toBe(0)
    expect(d25.reached).toBe(1)
  })

  it("counts events older than the window as baseline on every point", () => {
    const points = buildCumulativeTrend({
      days: 30,
      reachedAt: [new Date("2026-06-01T00:00:00Z")], // well before the 30-day window
      repliedAt: [],
      openedAt: [],
      now,
    })
    expect(points[0]!.reached).toBe(1)
    expect(points[points.length - 1]!.reached).toBe(1)
  })
})
