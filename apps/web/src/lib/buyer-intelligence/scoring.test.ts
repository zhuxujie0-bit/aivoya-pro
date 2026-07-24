import { describe, expect, it } from "vitest"

import { scoreBuyerOpportunity } from "./scoring"
import type { BuyerScoringInput } from "./scoring"

const strongBuyer: BuyerScoringInput = {
  asOfDate: "2026-07-21",
  productCompatibility: {
    scoreRatio: 0.96,
    matchedTerms: ["industrial bearing"],
    matchedHsCodes: ["848210"],
    evidenceRefs: [{ source: "importyeti", id: "product_match_1" }],
  },
  shipments: {
    latestShipmentDate: "2026-06-15",
    shipmentCount12Months: 28,
    previousShipmentCount12Months: 13,
    chinaShipmentCount12Months: 18,
    totalShipmentCount12Months: 28,
    evidenceRefs: [{ source: "importyeti", id: "shipment_rollup_1" }],
  },
  supplierConcentration: {
    topSupplierShare: 0.7,
    supplierCount: 2,
    evidenceRefs: [{ source: "importyeti", id: "supplier_rollup_1" }],
  },
  buyerType: {
    type: "distributor",
    isTargetType: true,
    evidenceRefs: [{ source: "google", id: "company_type_1" }],
  },
  googleVerification: {
    identityVerified: true,
    domainVerified: true,
    activeWebsite: true,
    evidenceRefs: [{ source: "google", id: "google_1" }],
  },
  apolloContactability: {
    decisionMakerContacts: 4,
    verifiedEmails: 2,
    evidenceRefs: [{ source: "apollo", id: "apollo_1" }],
  },
}

describe("scoreBuyerOpportunity", () => {
  it("scores strong buyers with separate opportunity and confidence results", () => {
    const result = scoreBuyerOpportunity(strongBuyer)

    expect(result.opportunityScore).toBeGreaterThanOrEqual(90)
    expect(result.confidenceScore).toBeGreaterThanOrEqual(90)
    expect(result.components.productCompatibility.maxScore).toBe(25)
    expect(result.components.shipmentFrequencyTrend.explanation).toContain("growing")
    expect(result.recommendedAction).toBe("prioritize")
  })

  it("awards no points when evidence is absent and marks components unknown", () => {
    const result = scoreBuyerOpportunity({ asOfDate: "2026-07-21" })

    expect(result.opportunityScore).toBe(0)
    expect(result.confidenceScore).toBe(0)
    expect(Object.values(result.components).every((component) => component.score === 0)).toBe(true)
    expect(Object.values(result.components).every((component) => component.status === "unknown")).toBe(true)
  })

  it("does not treat zero observed suppliers as a concentration opportunity", () => {
    const result = scoreBuyerOpportunity({
      asOfDate: "2026-07-21",
      supplierConcentration: {
        supplierCount: 0,
        evidenceRefs: [{ source: "importyeti", id: "supplier_empty" }],
      },
    })

    expect(result.components.supplierConcentration.score).toBe(0)
    expect(result.components.supplierConcentration.status).toBe("negative")
    expect(result.components.supplierConcentration.explanation).toContain("No suppliers")
  })

  it("caps freight forwarders even if shipment evidence is strong", () => {
    const result = scoreBuyerOpportunity({
      ...strongBuyer,
      buyerType: {
        type: "freight_forwarder",
        isTargetType: false,
        evidenceRefs: [{ source: "google", id: "forwarder_1" }],
      },
    })

    expect(result.opportunityScore).toBeLessThanOrEqual(45)
    expect(result.components.buyerTypeMatch.status).toBe("risk")
    expect(result.recommendedAction).toBe("exclude")
  })
})
