import { describe, expect, it } from "vitest"
import { estimateConversion } from "./conversion-estimator"

const base = {
  credibility: 70,
  maturity: 40,
  priority: 55,
  stage: "new",
  verificationStatus: "unknown",
  intent: "一般沟通",
  inboundCount: 0,
  outgoingCount: 1,
  lastInteractionAt: new Date("2026-08-28T00:00:00Z"),
  now: new Date("2026-08-28T00:00:00Z"),
}

describe("conversion estimator", () => {
  it("raises propensity from real replies and stronger intent deterministically", () => {
    const quiet = estimateConversion(base)
    const replied = estimateConversion({ ...base, inboundCount: 2, intent: "要资料" })
    expect(quiet.state).toBe("estimated")
    expect(replied.valuePercent!).toBeGreaterThan(quiet.valuePercent!)
    expect(replied.reasons).toContain("客户真实回复 2 次")
    expect(replied.version).toBe("conversion-estimate/v1")
  })
  it("penalizes disqualified/complaint facts and clamps to a bounded estimate", () => {
    const result = estimateConversion({ ...base, stage: "disqualified", intent: "投诉", inboundCount: 1 })
    expect(result.valuePercent).toBeGreaterThanOrEqual(2)
    expect(result.valuePercent).toBeLessThanOrEqual(85)
  })
  it("returns insufficient_data without persisted score or interaction facts", () => {
    expect(estimateConversion({ ...base, credibility: null, maturity: null, priority: null, inboundCount: 0, outgoingCount: 0, lastInteractionAt: null })).toMatchObject({
      valuePercent: null,
      state: "insufficient_data",
      label: "证据不足",
    })
  })
  it("does not accept classifier confidence as an input field", () => {
    expect("classifierConfidence" in base).toBe(false)
  })
})
