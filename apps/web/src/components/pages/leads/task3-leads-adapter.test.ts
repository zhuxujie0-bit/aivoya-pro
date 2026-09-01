import { describe, expect, it } from "vitest"

import { leadRecordToDisplayResult, task3LeadToLead } from "./task3-leads-adapter"
import { ALL_SOURCES } from "./leads-data"

describe("Task 3 leads adapter", () => {
  it("maps a persisted Task 3 lead into the existing lead table model", () => {
    const lead = task3LeadToLead({
      id: "lead-1",
      stage: "new",
      verificationStatus: "verified",
      verification: { phone: "verified", email: "verified", reverseEvidence: "unknown" },
      scores: { credibility: 90, maturity: 78, priority: 84 },
      company: {
        name: "Little Rock HVAC Supply",
        country: "United States",
        city: "Little Rock",
        state: "Arkansas",
        phone: "+1 501-555-0100",
        description: "Regional HVAC parts distributor serving commercial contractors.",
        category: "hvac_supplier",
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
      lastActivity: "搜索",
    })
    expect(lead.timeline[0].text).toBe("搜索")
    const display = leadRecordToDisplayResult({
      company: {
        name: "Little Rock HVAC Supply",
        description: "Regional HVAC parts distributor serving commercial contractors.",
        category: "hvac_supplier",
      },
      evidence: [],
    })
    expect(display.companyOverview).toBe("Regional HVAC parts distributor serving commercial contractors.")
    expect(display.industry).toBe("hvac_supplier")
  })

  it("maps the overseas evidence marker to the overseas lead-pool display semantics", () => {
    const lead = task3LeadToLead({
      id: "lead-overseas-1",
      stage: "new",
      verificationStatus: "unknown",
      scores: { credibility: 62, maturity: 55, priority: 70 },
      sourceIds: ["overseas-abc123"],
      company: { name: "Atlantic Imports", country: "Germany" },
      contact: { fullName: "Alex Morgan" },
      evidence: [{ providerId: "overseas", claim: "Imported from overseas CSV", capturedAt: "2026-08-05T10:00:00.000Z" }],
    })

    expect(lead).toMatchObject({
      source: "海外线索",
      lastActivity: "海外线索",
      stage: "新发现",
    })
    expect(lead.timeline[0].text).toBe("海外线索入池")
  })

  it("maps manual evidence into the approved hand-added lead display semantics", () => {
    const lead = task3LeadToLead({
      id: "lead-manual-1",
      stage: "new",
      verificationStatus: "unknown",
      scores: { credibility: 58, maturity: 45, priority: 52 },
      company: { name: "Nordwind Automotive GmbH", country: "Germany" },
      contact: { fullName: "Jan Becker" },
      evidence: [
        { providerId: "search", claim: "A public search result", capturedAt: "2026-08-04T10:00:00.000Z" },
        { providerId: "manual", claim: "Entered by the sales team", capturedAt: "2026-08-04T10:01:00.000Z" },
      ],
    })

    expect(lead).toMatchObject({
      source: "手动添加",
      stage: "新发现",
      verification: ["pending", "pending", "pending"],
      lastActivity: "手动添加客户 · 刚刚",
    })
    expect(lead.timeline[0].text).toBe("手动添加客户入池")
  })
  it("maps desktop evidence to 桌面端导入 and exposes the source filter", () => {
    const lead = task3LeadToLead({
      id: "lead-desktop-1",
      sourceIds: ["desktop:canonical-lead-1"],
      stage: "new",
      verificationStatus: "unknown",
      scores: { credibility: 60, maturity: 30, priority: 45 },
      company: { name: "Desktop Collected Co.", country: "US" },
      evidence: [{ providerId: "desktop", claim: "Desktop collector", capturedAt: "2026-08-27T00:00:00Z" }],
    })
    expect(lead).toMatchObject({
      source: "桌面端导入",
      lastActivity: "桌面端导入",
    })
    expect(lead.timeline[0].text).toBe("桌面端导入")
    expect(ALL_SOURCES).toContain("桌面端导入")
  })

  it("uses only persisted per-channel results, never the mere presence of a phone or email", () => {
    const pending = task3LeadToLead({
      id: "lead-unverified",
      stage: "new",
      verificationStatus: "verified", // compatibility field must not override channel truth
      verification: { phone: "unknown", email: "risky", reverseEvidence: "verified" },
      scores: {},
      company: { name: "Evidence Driven Co", phone: "+1 501 555 0123", country: "United States", tradeStats: { shipments: 12 } },
      contact: { email: "buyer@example.com" },
      evidence: [{ providerId: "importyeti", claim: "12 recorded shipments", capturedAt: "2026-09-01T00:00:00Z" }],
    })
    expect(pending.verification).toEqual(["pending", "pending", "pass"])
    expect(pending.phone?.status).toBe("待验证")
    expect(pending.email).toMatchObject({ mx: false, smtp: false, risk: "中" })
    expect(pending.customs).toMatchObject({ ok: true, shipments: 12 })
  })

  it("makes hand-added leads available through the existing source filter", () => {
    expect(ALL_SOURCES).toEqual(["搜索", "导入", "转介绍", "买家情报", "手动添加", "桌面端导入", "海外线索"])
  })
})
