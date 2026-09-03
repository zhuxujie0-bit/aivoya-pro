import { describe, expect, it } from "vitest"
import { task3DisplayResultsToCustomers, type Task3DisplayResult } from "./task3-real-data-workflow"

/** Minimal valid display row; individual tests override only the fields inference reads. */
function displayRow(overrides: Partial<Task3DisplayResult>): Task3DisplayResult {
  return {
    id: "row-1",
    company: "Test Co",
    importYetiSlug: "",
    website: "",
    domain: "",
    socialLinks: {},
    employees: 0,
    revenue: "",
    industry: "",
    foundedYear: 0,
    tradeStats: {},
    contact: "",
    title: "采购",
    email: "",
    linkedinUrl: "",
    phone: "",
    country: "",
    city: "",
    state: "",
    location: "位置待确认",
    credibility: 0,
    maturity: 0,
    priority: 0,
    reasons: [],
    fitSummary: "",
    companyOverview: "",
    buyingLikelihood: "",
    whyMatches: [],
    evidenceSummary: [],
    whoToContact: "",
    outreachAngle: "",
    drafts: { email: "", linkedin: "", whatsapp: "" },
    dataSources: [],
    ...overrides,
  }
}

describe("results-map country inference", () => {
  it("uses an explicit country when present", () => {
    const [c] = task3DisplayResultsToCustomers([displayRow({ country: "Germany" })])
    expect(c.countryIso).toBe("DE")
    expect(c.country).toBe("德国")
  })

  it("falls back to the country ccTLD of the company domain", () => {
    const [c] = task3DisplayResultsToCustomers([displayRow({ domain: "bayern-sitz.de" })])
    expect(c.countryIso).toBe("DE")
  })

  it("ignores generic TLDs and uses the phone country code", () => {
    const [c] = task3DisplayResultsToCustomers([displayRow({ domain: "etdonline.net", phone: "+1 312-555-0100" })])
    expect(c.countryIso).toBe("US")
  })

  it("treats ImportYeti entry ports as a US buyer signal", () => {
    const [c] = task3DisplayResultsToCustomers([
      displayRow({ domain: "acme.com", tradeStats: { entryPorts: ["Long Beach, CA"] } }),
    ])
    expect(c.countryIso).toBe("US")
  })

  it("inherits the searched country when a row has no location signal", () => {
    const [c] = task3DisplayResultsToCustomers([displayRow({})], "United States")
    expect(c.countryIso).toBe("US")
  })

  it("prefers a stronger per-row signal over the searched-country fallback", () => {
    const [c] = task3DisplayResultsToCustomers([displayRow({ domain: "polauto.pl" })], "United States")
    expect(c.countryIso).toBe("PL")
  })

  it("returns an unplaceable marker when nothing is known", () => {
    const [c] = task3DisplayResultsToCustomers([displayRow({})])
    expect(c.countryIso).toBe("--")
  })
})
