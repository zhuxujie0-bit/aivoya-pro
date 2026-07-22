import { describe, expect, it } from "vitest"
import { runDemoBuyerSearch } from "../lib/buyer-intelligence/demo-workflow"
import {
  buildCachedUsageRecord,
  buildStoredBuyerSearch,
  createInMemoryBuyerIntelligenceRepository,
  summarizeUsageRecords,
} from "./buyer-intelligence-repository"

describe("buyer intelligence repository", () => {
  it("persists searches with idempotency and cache lookups", async () => {
    const repository = createInMemoryBuyerIntelligenceRepository()
    const run = runDemoBuyerSearch("HVAC distributors in Little Rock Arkansas")
    const stored = buildStoredBuyerSearch({
      run,
      cacheKey: "cache:hvac-little-rock",
      idempotencyKey: "idem:hvac-little-rock",
      maxResults: 20,
      createdAt: "2026-07-22T09:00:00.000Z",
      completedAt: "2026-07-22T09:00:01.000Z",
    })

    await repository.saveSearch(stored)
    await repository.saveIdempotencyKey("idem:hvac-little-rock", run.searchJobId)
    await repository.saveSearchCacheKey("cache:hvac-little-rock", run.searchJobId)

    await expect(repository.getSearchById(run.searchJobId)).resolves.toEqual(stored)
    await expect(repository.getSearchIdByIdempotencyKey("idem:hvac-little-rock")).resolves.toBe(run.searchJobId)
    await expect(repository.getSearchIdByCacheKey("cache:hvac-little-rock")).resolves.toBe(run.searchJobId)
  })

  it("stores usage records and summarizes cache savings", async () => {
    const repository = createInMemoryBuyerIntelligenceRepository()
    const run = runDemoBuyerSearch("industrial bearing distributors in Ohio")

    await repository.appendUsageRecord(run.usage)
    await repository.appendUsageRecord(buildCachedUsageRecord({
      run,
      recordedAt: "2026-07-22T09:30:00.000Z",
      requestId: "repeat-bearing-search",
    }))

    const records = await repository.listUsageRecords()
    expect(records).toHaveLength(2)
    expect(summarizeUsageRecords(records)).toMatchObject({
      totalCallCount: 2,
      newCallCount: 1,
      cachedCallCount: 1,
      credits: 0,
    })
  })

  it("finds buyers from persisted searches and reconstructs campaign handoff payloads", async () => {
    const repository = createInMemoryBuyerIntelligenceRepository()
    const run = runDemoBuyerSearch("small appliance importers in California")
    const buyer = run.results[0]
    const stored = buildStoredBuyerSearch({
      run,
      cacheKey: "cache:appliance-california",
      idempotencyKey: "idem:appliance-california",
      maxResults: 20,
      createdAt: "2026-07-22T10:00:00.000Z",
      completedAt: "2026-07-22T10:00:02.000Z",
    })

    await repository.saveSearch(stored)
    await repository.appendUsageRecord({ ...run.usage, searchJobId: run.searchJobId })

    const match = await repository.findBuyer(buyer.id ?? "")
    expect(match?.buyer.name).toBe(buyer.name)
    expect(match?.search.run.searchJobId).toBe(run.searchJobId)

    await repository.saveCampaignHandoff({
      id: `handoff:${buyer.id}`,
      buyerId: buyer.id ?? buyer.name,
      searchJobId: run.searchJobId,
      payload: {
        buyer,
        evidence: buyer.evidence,
        providerUsageRecords: await repository.listUsageRecords({ searchJobId: run.searchJobId }),
      },
      createdAt: "2026-07-22T10:00:03.000Z",
    })

    const handoff = await repository.getCampaignHandoffByBuyerId(buyer.id ?? "")
    expect(handoff?.searchJobId).toBe(run.searchJobId)
    expect(handoff?.payload).toMatchObject({
      buyer: { name: buyer.name },
      evidence: expect.arrayContaining([expect.objectContaining({ source: "trade_record" })]),
      providerUsageRecords: expect.arrayContaining([expect.objectContaining({ operation: "trade_search" })]),
    })
  })

  it("stores generated buyer action payloads by buyer and action type", async () => {
    const repository = createInMemoryBuyerIntelligenceRepository()

    await repository.saveBuyerAction({
      id: "action:trade-profile:buyer-1",
      buyerId: "buyer-1",
      searchJobId: "search-1",
      actionType: "trade_profile",
      payload: {
        buyerId: "buyer-1",
        summary: "cached trade profile",
      },
      createdAt: "2026-07-22T11:00:00.000Z",
    })

    await expect(repository.getBuyerAction({
      buyerId: "buyer-1",
      actionType: "trade_profile",
    })).resolves.toMatchObject({
      buyerId: "buyer-1",
      actionType: "trade_profile",
      payload: { summary: "cached trade profile" },
    })
    await expect(repository.getBuyerAction({
      buyerId: "buyer-1",
      actionType: "outreach",
    })).resolves.toBeNull()
  })
})
