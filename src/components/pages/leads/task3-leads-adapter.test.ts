import { describe, expect, it } from "vitest"

import { task3LeadToLead } from "./task3-leads-adapter"

describe("Task 3 leads adapter", () => {
  it("maps a persisted Task 3 lead into the existing lead table model", () => {
    const lead = task3LeadToLead({
      id: "lead-1",
      stage: "new",
      verificationStatus: "verified",
      scores: { credibility: 90, maturity: 78, priority: 84 },
      company: {
        name: "Little Rock HVAC Supply",
        country: "United States",
        city: "Little Rock",
        state: "Arkansas",
        phone: "+1 501-555-0100",
      },
      contact: {
        fullName: "Morgan Chen",
        title: "Procurement Manager",
        email: "morgan.chen@littlerockhvacsupply.example",
      },
      evidence: [{ claim: "Found by Outscraper and Apollo.", capturedAt: "2026-07-22T08:00:00.000Z" }],
    })

    expect(lead).toMatchObject({
      id: "lead-1",
      company: "Little Rock HVAC Supply",
      country: "美国",
      countryIso: "US",
      contact: { name: "Morgan Chen", title: "Procurement Manager" },
      verification: ["pass", "pass", "pending"],
      scores: { credibility: 90, maturity: 78, priority: 84 },
      stage: "新发现",
      source: "搜索",
    })
    expect(lead.timeline[0].text).toContain("Task 3")
  })
})
