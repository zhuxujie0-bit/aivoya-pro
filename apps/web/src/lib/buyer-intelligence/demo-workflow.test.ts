import { describe, expect, it } from "vitest"
import { NormalizedBuyerResultSchema } from "./contracts"
import {
  BUYER_LEAD_POOL_STORAGE_KEY,
  getSavedBuyerLeads,
  runDemoBuyerSearch,
  saveBuyerToLeadPool,
} from "./demo-workflow"

class MemoryStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string) {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string) {
    this.values.set(key, value)
  }

  removeItem(key: string) {
    this.values.delete(key)
  }
}

describe("demo buyer-intelligence workflow", () => {
  it("keeps HVAC searches in the HVAC buyer universe", () => {
    const run = runDemoBuyerSearch("HVAC distributors in Little Rock Arkansas")

    expect(run.interpretedProduct).toBe("HVAC and air-conditioning distribution")
    expect(run.targetRegion.state).toBe("Arkansas")
    expect(run.results.length).toBeGreaterThanOrEqual(4)
    expect(run.results.every((buyer) => buyer.location.state === "Arkansas")).toBe(true)
    expect(run.results.every((buyer) => /hvac|air|climate|mechanical|supply/i.test([
      buyer.name,
      buyer.productMatch.matchedKeywords.join(" "),
      buyer.topProducts.join(" "),
    ].join(" ")))).toBe(true)
  })

  it("returns contract-valid buyer results with manual enrichment packages", () => {
    const run = runDemoBuyerSearch("industrial bearing distributors in Ohio")
    const first = run.results[0]

    expect(first).toBeDefined()
    expect(() => NormalizedBuyerResultSchema.parse(first)).not.toThrow()
    expect(run.enrichment[first.id ?? ""].apollo.company.name).toBe(first.name)
    expect(run.enrichment[first.id ?? ""].google.groups.identity.length).toBeGreaterThan(0)
    expect(run.enrichment[first.id ?? ""].linkedin.titleQuery.toLowerCase()).toContain("procurement")
    expect(run.strategy.sourcePlan.map((source) => source.provider)).toEqual(["买家信号", "公开网页核验", "联系人补全", "LinkedIn 检索"])
    expect(run.strategy.sourcePlan.map((source) => source.provider).join(" ")).not.toContain("Apollo")
  })

  it("persists selected buyers once and preserves evidence for the lead pool", () => {
    const storage = new MemoryStorage()
    const run = runDemoBuyerSearch("small appliance importers in California")
    const buyerId = run.results[0].id ?? ""

    const firstSave = saveBuyerToLeadPool({ run, buyerId, storage })
    const secondSave = saveBuyerToLeadPool({ run, buyerId, storage })
    const saved = getSavedBuyerLeads(storage)

    expect(firstSave.leadId).toBe(secondSave.leadId)
    expect(saved).toHaveLength(1)
    expect(saved[0].buyer.name).toBe(run.results[0].name)
    expect(saved[0].evidence.length).toBeGreaterThan(0)
    expect(saved[0].score.opportunityScore).toBe(run.results[0].opportunityScore)
    expect(storage.getItem(BUYER_LEAD_POOL_STORAGE_KEY)).toContain(run.results[0].name)
  })
})
