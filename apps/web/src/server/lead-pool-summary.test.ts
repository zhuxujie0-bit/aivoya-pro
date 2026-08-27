import { describe, expect, it } from "vitest"

import { summarizeLeadPool, type LeadRecord, type VerificationResult } from "./search-leads-api"

function lead(id: string, overrides: Partial<LeadRecord> = {}): LeadRecord {
  const now = "2026-08-27T00:00:00.000Z"
  return {
    id,
    companyId: `company-${id}`,
    stage: "new",
    sourceIds: [],
    evidenceIds: [],
    scores: { credibility: 60, maturity: 20, priority: 50, reasons: [] },
    verificationStatus: "unknown",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

function verification(leadId: string, channel: VerificationResult["channel"], status: VerificationResult["status"], capturedAt = "2026-08-27T00:00:00.000Z") {
  return { leadId, channel, status, capturedAt }
}

describe("summarizeLeadPool", () => {
  it("aggregates all persisted rows and honest verification metrics", () => {
    const summary = summarizeLeadPool([
      lead("a", { verificationStatus: "verified", scores: { credibility: 80, maturity: 20, priority: 85, reasons: [] } }),
      lead("b", { verificationStatus: "undeliverable", stage: "disqualified", scores: { credibility: 40, maturity: 10, priority: 30, reasons: [] } }),
      lead("c"),
    ], 9, [
      verification("a", "email", "verified"),
      verification("a", "phone", "verified"),
      verification("a", "reverse_evidence", "verified"),
    ])
    expect(summary).toMatchObject({
      leadCount: 3,
      companyCount: 9,
      pendingCount: 1,
      highRiskCount: 1,
      fullyVerifiedCount: 1,
      highPriorityCount: 1,
      averageCredibility: 60,
      averagePriority: 55,
    })
    expect(summary.fullyVerifiedRate).toBeCloseTo(100 / 3)
    expect(summary.verificationPassRate).toBeCloseTo(100 / 3)
  })

  it("uses only the latest verification result per lead/channel", () => {
    const summary = summarizeLeadPool([lead("a")], 1, [
      verification("a", "email", "verified", "2026-08-26T00:00:00Z"),
      verification("a", "email", "undeliverable", "2026-08-27T00:00:00Z"),
      verification("a", "phone", "verified"),
      verification("a", "reverse_evidence", "verified"),
    ])
    expect(summary.fullyVerifiedCount).toBe(0)
  })

  it("returns zero-safe metrics for an empty pool", () => {
    expect(summarizeLeadPool([], 0, [])).toEqual({
      leadCount: 0,
      companyCount: 0,
      pendingCount: 0,
      highRiskCount: 0,
      fullyVerifiedCount: 0,
      fullyVerifiedRate: 0,
      verificationPassRate: 0,
      averageCredibility: 0,
      averagePriority: 0,
      highPriorityCount: 0,
    })
  })
})
