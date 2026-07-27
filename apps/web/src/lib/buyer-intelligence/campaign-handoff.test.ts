import { describe, expect, it } from "vitest"
import {
  BUYER_CAMPAIGN_HANDOFF_STORAGE_KEY,
  getBuyerCampaignHandoffs,
  saveBuyerCampaignHandoff,
} from "./campaign-handoff"
import { runDemoBuyerSearch } from "./demo-workflow"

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

describe("buyer campaign handoff", () => {
  it("persists one campaign-ready handoff per buyer and preserves intelligence context", () => {
    const storage = new MemoryStorage()
    const run = runDemoBuyerSearch("industrial bearing distributors in Ohio")
    const buyer = run.results[0]
    const buyerId = buyer.id ?? ""

    const first = saveBuyerCampaignHandoff({ run, buyerId, storage })
    const second = saveBuyerCampaignHandoff({ run, buyerId, storage })
    const saved = getBuyerCampaignHandoffs(storage)

    expect(first.id).toBe(second.id)
    expect(saved).toHaveLength(1)
    expect(saved[0].buyer.name).toBe(buyer.name)
    expect(saved[0].score.opportunityScore).toBe(buyer.opportunityScore)
    expect(saved[0].evidence.length).toBeGreaterThan(0)
    expect(saved[0].campaignDraft.name).toContain(buyer.name)
    expect(saved[0].campaignDraft.channels).toEqual(["email", "linkedin"])
    expect(saved[0].campaignDraft.firstEmail.subject).toContain(buyer.name)
    expect(storage.getItem(BUYER_CAMPAIGN_HANDOFF_STORAGE_KEY)).toContain(buyer.name)
  })
})
