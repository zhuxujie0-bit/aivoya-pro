import type {
  NormalizedBuyerResult,
  ProviderUsageRecord,
} from "../lib/buyer-intelligence/contracts"
import type { DemoBuyerSearchRun } from "../lib/buyer-intelligence/demo-workflow"

export interface StoredBuyerSearch {
  run: DemoBuyerSearchRun
  createdAt: string
  completedAt: string
  cacheKey: string
  idempotencyKey: string
  maxResults: number
}

export interface StoredCampaignHandoff {
  id: string
  buyerId: string
  searchJobId: string
  payload: Record<string, unknown>
  createdAt: string
}

export type BuyerActionType = "trade_profile" | "enrichment_pack" | "outreach"

export interface StoredBuyerAction {
  id: string
  buyerId: string
  searchJobId: string
  actionType: BuyerActionType
  payload: Record<string, unknown>
  createdAt: string
}

export interface BuyerIntelligenceRepository {
  getSearchById(searchJobId: string): Promise<StoredBuyerSearch | null>
  saveSearch(search: StoredBuyerSearch): Promise<void>
  getSearchIdByIdempotencyKey(idempotencyKey: string): Promise<string | null>
  saveIdempotencyKey(idempotencyKey: string, searchJobId: string): Promise<void>
  getSearchIdByCacheKey(cacheKey: string): Promise<string | null>
  saveSearchCacheKey(cacheKey: string, searchJobId: string): Promise<void>
  appendUsageRecord(record: ProviderUsageRecord): Promise<void>
  listUsageRecords(filter?: { searchJobId?: string }): Promise<ProviderUsageRecord[]>
  findBuyer(buyerId: string): Promise<{ search: StoredBuyerSearch; buyer: NormalizedBuyerResult } | null>
  saveBuyerAction(action: StoredBuyerAction): Promise<void>
  getBuyerAction(input: { buyerId: string; actionType: BuyerActionType }): Promise<StoredBuyerAction | null>
  saveCampaignHandoff(handoff: StoredCampaignHandoff): Promise<void>
  getCampaignHandoffByBuyerId(buyerId: string): Promise<StoredCampaignHandoff | null>
}

export function createInMemoryBuyerIntelligenceRepository(): BuyerIntelligenceRepository {
  const searches = new Map<string, StoredBuyerSearch>()
  const searchCache = new Map<string, string>()
  const idempotencyKeys = new Map<string, string>()
  const usageRecords: ProviderUsageRecord[] = []
  const buyerActions = new Map<string, StoredBuyerAction>()
  const campaignHandoffsByBuyerId = new Map<string, StoredCampaignHandoff>()

  return {
    async getSearchById(searchJobId) {
      return searches.get(searchJobId) ?? null
    },
    async saveSearch(search) {
      searches.set(search.run.searchJobId, search)
    },
    async getSearchIdByIdempotencyKey(idempotencyKey) {
      return idempotencyKeys.get(idempotencyKey) ?? null
    },
    async saveIdempotencyKey(idempotencyKey, searchJobId) {
      idempotencyKeys.set(idempotencyKey, searchJobId)
    },
    async getSearchIdByCacheKey(cacheKey) {
      return searchCache.get(cacheKey) ?? null
    },
    async saveSearchCacheKey(cacheKey, searchJobId) {
      searchCache.set(cacheKey, searchJobId)
    },
    async appendUsageRecord(record) {
      usageRecords.push(record)
    },
    async listUsageRecords(filter) {
      if (!filter?.searchJobId) return [...usageRecords]
      return usageRecords.filter((record) => record.searchJobId === filter.searchJobId)
    },
    async findBuyer(buyerId) {
      const normalizedBuyerId = normalizeLookupKey(buyerId)
      for (const search of searches.values()) {
        const buyer = search.run.results.find((candidate) => buyerLookupKeys(candidate).includes(normalizedBuyerId))
        if (buyer) return { search, buyer }
      }
      return null
    },
    async saveBuyerAction(action) {
      buyerActions.set(buyerActionKey(action.buyerId, action.actionType), action)
    },
    async getBuyerAction(input) {
      return buyerActions.get(buyerActionKey(input.buyerId, input.actionType)) ?? null
    },
    async saveCampaignHandoff(handoff) {
      campaignHandoffsByBuyerId.set(normalizeLookupKey(handoff.buyerId), handoff)
    },
    async getCampaignHandoffByBuyerId(buyerId) {
      return campaignHandoffsByBuyerId.get(normalizeLookupKey(buyerId)) ?? null
    },
  }
}

export function buildStoredBuyerSearch(input: {
  run: DemoBuyerSearchRun
  createdAt: string
  completedAt: string
  cacheKey: string
  idempotencyKey: string
  maxResults: number
}): StoredBuyerSearch {
  return {
    run: input.run,
    createdAt: input.createdAt,
    completedAt: input.completedAt,
    cacheKey: input.cacheKey,
    idempotencyKey: input.idempotencyKey,
    maxResults: input.maxResults,
  }
}

export function buildCachedUsageRecord(input: {
  run: DemoBuyerSearchRun
  recordedAt: string
  requestId: string
}): ProviderUsageRecord {
  return {
    providerId: input.run.usage.providerId,
    operation: input.run.usage.operation,
    credits: 0,
    totalCallCount: 1,
    cachedCallCount: 1,
    newCallCount: 0,
    notes: [`Reused cached buyer search ${input.run.searchJobId}; no provider credits consumed.`],
    estimated: false,
    recordedAt: input.recordedAt,
    requestId: input.requestId,
    searchJobId: input.run.searchJobId,
  }
}

export function summarizeUsageRecords(records: readonly ProviderUsageRecord[]) {
  return records.reduce((total, record) => ({
    credits: total.credits + record.credits,
    totalCallCount: total.totalCallCount + record.totalCallCount,
    cachedCallCount: total.cachedCallCount + record.cachedCallCount,
    newCallCount: total.newCallCount + record.newCallCount,
  }), {
    credits: 0,
    totalCallCount: 0,
    cachedCallCount: 0,
    newCallCount: 0,
  })
}

function buyerLookupKeys(buyer: NormalizedBuyerResult): string[] {
  return [
    buyer.id,
    buyer.name,
    buyer.domain,
    ...buyer.legalAliases,
  ].filter((value): value is string => Boolean(value)).map((value) => normalizeLookupKey(value))
}

function normalizeLookupKey(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase()
}

function buyerActionKey(buyerId: string, actionType: BuyerActionType): string {
  return `${normalizeLookupKey(buyerId)}:${actionType}`
}
