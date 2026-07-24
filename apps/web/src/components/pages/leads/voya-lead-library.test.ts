import { describe, expect, it } from "vitest"

import {
  VOYA_IMPORTED_LEAD_TOTAL,
  generateVoyaAivoyaLeads,
  generateVoyaSeedLead,
  getVoyaLeadLibraryStats,
  voyaSeedLeadToAivoyaLead,
} from "./voya-lead-library"

describe("Voya lead library import", () => {
  it("preserves Voya seed lead fields and deterministic scoring", () => {
    const lead = generateVoyaSeedLead("auto", 0)

    expect(lead).toEqual({
      id: "voya-auto-000001",
      company: "Summit Auto Parts 000001",
      contact: "James Smith",
      email: "james.smith.1@summitautoparts000001.com",
      country: "US",
      industry: "auto-parts",
      title: "Purchasing Manager",
      source: "智能客户搜索",
      verifyStatus: "verified",
      icpScore: 100,
      stage: "new",
      dedupKey: "summit auto parts 000001|james.smith.1@summitautoparts000001.com",
    })
  })

  it("maps Voya lead rows into Aivoya's existing lead model", () => {
    const lead = voyaSeedLeadToAivoyaLead(generateVoyaSeedLead("auto", 0))

    expect(lead).toMatchObject({
      id: "voya-auto-000001",
      company: "Summit Auto Parts 000001",
      country: "美国",
      countryIso: "US",
      role: "汽车配件",
      contact: {
        name: "James Smith",
        title: "Purchasing Manager",
      },
      verification: ["pending", "pass", "pending"],
      scores: {
        credibility: 100,
        maturity: 84,
        priority: 100,
      },
      stage: "新发现",
      source: "Voya",
    })
    expect(lead.email?.address).toBe("james.smith.1@summitautoparts000001.com")
  })

  it("exposes the full Voya seed count while returning a capped visible subset", () => {
    const stats = getVoyaLeadLibraryStats()
    const visible = generateVoyaAivoyaLeads(25)

    expect(VOYA_IMPORTED_LEAD_TOTAL).toBe(100_000)
    expect(stats.total).toBe(100_000)
    expect(stats.industries.length).toBeGreaterThanOrEqual(15)
    expect(visible).toHaveLength(25)
    expect(new Set(visible.map((lead) => lead.id)).size).toBe(25)
  })
})
