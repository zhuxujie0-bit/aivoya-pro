import type { LeadHandoffPayload, ProviderUsageEstimate, ProviderUsageRecord } from "./contracts"
import type {
  BuyerGeneratedEnrichmentPack,
  BuyerGeneratedOutreach,
  BuyerTradeProfile,
} from "../../server/buyer-intelligence-actions"
import type { BuyerUsagePolicyDecision } from "../../server/buyer-intelligence-usage-policy"
import {
  type BuyerEnrichmentPackage,
  type BuyerSearchRegion,
  type BuyerIntelligenceStrategy,
  type DemoBuyerSearchRun,
  runDemoBuyerSearch,
} from "./demo-workflow"
import {
  buildBuyerSearchApiRequest,
  buildBuyerSearchEstimateApiRequest,
  BUYER_INTELLIGENCE_API_ENDPOINTS,
} from "./provider-api-bridge"

export type BuyerIntelligenceClientMode = "local_demo" | "backend_api"
export type BuyerIntelligenceSearchExecutionMode = BuyerIntelligenceClientMode | "backend_fallback_demo"

export interface BuyerIntelligenceSearchRequest {
  query: string
  maxResults?: number
  searchJobId?: string
}

export interface BuyerIntelligenceSearchResult {
  run: DemoBuyerSearchRun
  executionMode: BuyerIntelligenceSearchExecutionMode
  warning?: string
}

export interface BuyerSearchUsageEstimateResult {
  estimate: ProviderUsageEstimate
  policy: BuyerUsagePolicyDecision
}

export interface BuyerIntelligenceClientConfig {
  apiBaseUrl?: string
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  fallbackToDemoOnError?: boolean
}

export type BuyerActionCacheState = "miss" | "idempotency_hit"

export interface BuyerActionRequest {
  buyerId: string
  idempotencyKey?: string
}

export interface BuyerTradeProfileClientResult {
  cacheState: BuyerActionCacheState
  tradeProfile: BuyerTradeProfile
  usageRecord?: ProviderUsageRecord
}

export interface BuyerEnrichmentPackClientResult {
  cacheState: BuyerActionCacheState
  enrichmentPack: BuyerGeneratedEnrichmentPack
  usageRecords?: ProviderUsageRecord[]
}

export interface BuyerOutreachClientResult {
  cacheState: BuyerActionCacheState
  outreach: BuyerGeneratedOutreach
  usageRecord?: ProviderUsageRecord
}

export type BuyerCampaignHandoffPayload = LeadHandoffPayload & {
  id?: string
  enrichment?: BuyerEnrichmentPackage
  createdAt?: string
}

export interface BuyerCampaignHandoffClientResult {
  cacheState: BuyerActionCacheState
  handoff: BuyerCampaignHandoffPayload
}

interface BuyerSearchCreateResponse {
  ok?: boolean
  search?: {
    searchJobId?: string
    query?: string
    interpretedProduct?: string
    sourceMode?: "mock"
    targetRegion?: BuyerSearchRegion
  }
  strategy?: BuyerIntelligenceStrategy
  usage?: {
    records?: ProviderUsageRecord[]
  }
  error?: {
    message?: string
    category?: string
  }
}

interface BuyerSearchResultsResponse {
  ok?: boolean
  results?: DemoBuyerSearchRun["results"]
  enrichment?: Record<string, BuyerEnrichmentPackage>
  error?: {
    message?: string
    category?: string
  }
}

interface BuyerSearchEstimateResponse {
  ok?: boolean
  estimate?: ProviderUsageEstimate
  policy?: BuyerUsagePolicyDecision
  error?: {
    message?: string
    category?: string
  }
}

interface BuyerActionApiResponse {
  ok?: boolean
  cacheState?: BuyerActionCacheState
  error?: {
    message?: string
    category?: string
  }
}

interface BuyerTradeProfileApiResponse extends BuyerActionApiResponse {
  tradeProfile?: BuyerTradeProfile
  usageRecord?: ProviderUsageRecord
}

interface BuyerEnrichmentPackApiResponse extends BuyerActionApiResponse {
  enrichmentPack?: BuyerGeneratedEnrichmentPack
  usageRecords?: ProviderUsageRecord[]
}

interface BuyerOutreachApiResponse extends BuyerActionApiResponse {
  outreach?: BuyerGeneratedOutreach
  usageRecord?: ProviderUsageRecord
}

interface BuyerCampaignHandoffApiResponse extends BuyerActionApiResponse {
  handoff?: BuyerCampaignHandoffPayload
}

export function resolveBuyerIntelligenceClientMode(input: { apiBaseUrl?: string }): BuyerIntelligenceClientMode {
  return normalizeApiBaseUrl(input.apiBaseUrl) ? "backend_api" : "local_demo"
}

export async function runBuyerIntelligenceSearch(
  input: BuyerIntelligenceSearchRequest,
  config: BuyerIntelligenceClientConfig = {},
): Promise<BuyerIntelligenceSearchResult> {
  const query = normalizeQuery(input.query)
  if (!query) throw new Error("Buyer search query is required.")

  if (resolveBuyerIntelligenceClientMode(config) === "local_demo") {
    return { run: runDemoBuyerSearch(query), executionMode: "local_demo" }
  }

  try {
    return {
      run: await runBackendBuyerSearch(input, config),
      executionMode: "backend_api",
    }
  } catch (error) {
    if (config.fallbackToDemoOnError === false) throw error
    return {
      run: runDemoBuyerSearch(query),
      executionMode: "backend_fallback_demo",
      warning: error instanceof Error ? error.message : "Backend buyer search failed; using demo data.",
    }
  }
}

export async function estimateBuyerSearchUsage(
  input: BuyerIntelligenceSearchRequest,
  config: BuyerIntelligenceClientConfig = {},
): Promise<BuyerSearchUsageEstimateResult> {
  const query = normalizeQuery(input.query)
  if (!query) throw new Error("Buyer search query is required.")
  const apiBaseUrl = normalizeApiBaseUrl(config.apiBaseUrl)
  if (!apiBaseUrl) throw new Error("Buyer search estimate API base URL is required.")
  const executeFetch = config.fetch ?? defaultFetch()
  if (!executeFetch) throw new Error("No fetch implementation is available for buyer intelligence API calls.")

  const searchJobId = input.searchJobId ?? `buyer-search-estimate-${stableHash(`${query}:${input.maxResults ?? 20}`)}`
  const request = buildBuyerSearchEstimateApiRequest({
    query,
    searchJobId,
    maxResults: input.maxResults ?? 20,
  })

  const response = await executeFetch(toApiUrl(apiBaseUrl, request.url), {
    method: request.method,
    headers: request.headers,
    body: JSON.stringify(request.body),
  })
  const body = await parseApiJson<BuyerSearchEstimateResponse>(response)
  if (!response.ok || body.ok === false) {
    throw new Error(body.error?.message ?? `Buyer search estimate API returned HTTP ${response.status}.`)
  }
  if (!body.estimate || !body.policy) {
    throw new Error("Buyer search estimate API response was missing the estimate or policy.")
  }
  return {
    estimate: body.estimate,
    policy: body.policy,
  }
}

export async function loadBuyerTradeProfile(
  input: BuyerActionRequest,
  config: BuyerIntelligenceClientConfig = {},
): Promise<BuyerTradeProfileClientResult> {
  const body = await postBuyerAction<BuyerTradeProfileApiResponse>({
    buyerId: input.buyerId,
    idempotencyKey: input.idempotencyKey,
    actionName: "trade profile",
    url: BUYER_INTELLIGENCE_API_ENDPOINTS.tradeProfile(input.buyerId),
  }, config)
  if (!body.tradeProfile) throw new Error("Buyer trade profile response was missing the trade profile.")
  return {
    cacheState: body.cacheState ?? "miss",
    tradeProfile: body.tradeProfile,
    usageRecord: body.usageRecord,
  }
}

export async function generateBuyerEnrichmentPack(
  input: BuyerActionRequest,
  config: BuyerIntelligenceClientConfig = {},
): Promise<BuyerEnrichmentPackClientResult> {
  const body = await postBuyerAction<BuyerEnrichmentPackApiResponse>({
    buyerId: input.buyerId,
    idempotencyKey: input.idempotencyKey,
    actionName: "enrichment package",
    url: BUYER_INTELLIGENCE_API_ENDPOINTS.enrichmentPack(input.buyerId),
  }, config)
  if (!body.enrichmentPack) throw new Error("Buyer enrichment response was missing the enrichment package.")
  return {
    cacheState: body.cacheState ?? "miss",
    enrichmentPack: body.enrichmentPack,
    usageRecords: body.usageRecords,
  }
}

export async function generateBuyerOutreach(
  input: BuyerActionRequest,
  config: BuyerIntelligenceClientConfig = {},
): Promise<BuyerOutreachClientResult> {
  const body = await postBuyerAction<BuyerOutreachApiResponse>({
    buyerId: input.buyerId,
    idempotencyKey: input.idempotencyKey,
    actionName: "outreach",
    url: BUYER_INTELLIGENCE_API_ENDPOINTS.outreach(input.buyerId),
  }, config)
  if (!body.outreach) throw new Error("Buyer outreach response was missing the outreach package.")
  return {
    cacheState: body.cacheState ?? "miss",
    outreach: body.outreach,
    usageRecord: body.usageRecord,
  }
}

export async function createBuyerCampaignHandoff(
  input: BuyerActionRequest,
  config: BuyerIntelligenceClientConfig = {},
): Promise<BuyerCampaignHandoffClientResult> {
  const body = await postBuyerAction<BuyerCampaignHandoffApiResponse>({
    buyerId: input.buyerId,
    idempotencyKey: input.idempotencyKey,
    actionName: "campaign handoff",
    url: BUYER_INTELLIGENCE_API_ENDPOINTS.campaignHandoff(input.buyerId),
  }, config)
  if (!body.handoff) throw new Error("Buyer campaign handoff response was missing the handoff payload.")
  return {
    cacheState: body.cacheState ?? "miss",
    handoff: body.handoff,
  }
}

async function runBackendBuyerSearch(
  input: BuyerIntelligenceSearchRequest,
  config: BuyerIntelligenceClientConfig,
): Promise<DemoBuyerSearchRun> {
  const apiBaseUrl = normalizeApiBaseUrl(config.apiBaseUrl)
  const executeFetch = config.fetch ?? defaultFetch()
  if (!apiBaseUrl) return runDemoBuyerSearch(input.query)
  if (!executeFetch) throw new Error("No fetch implementation is available for buyer intelligence API calls.")

  const searchJobId = input.searchJobId ?? `buyer-search-${stableHash(`${normalizeQuery(input.query)}:${input.maxResults ?? 20}`)}`
  const request = buildBuyerSearchApiRequest({
    query: input.query,
    searchJobId,
    maxResults: input.maxResults ?? 20,
  })

  const searchResponse = await executeFetch(toApiUrl(apiBaseUrl, request.url), {
    method: request.method,
    headers: request.headers,
    body: JSON.stringify(request.body),
  })
  const searchBody = await parseApiJson<BuyerSearchCreateResponse>(searchResponse)
  if (!searchResponse.ok || searchBody.ok === false) {
    throw new Error(searchBody.error?.message ?? `Buyer search API returned HTTP ${searchResponse.status}.`)
  }

  const createdSearch = searchBody.search
  const createdSearchId = createdSearch?.searchJobId
  if (!createdSearchId || !searchBody.strategy) {
    throw new Error("Buyer search API response was missing the search id or strategy.")
  }

  const resultsResponse = await executeFetch(toApiUrl(apiBaseUrl, BUYER_INTELLIGENCE_API_ENDPOINTS.searchResults(createdSearchId)), {
    method: "GET",
    headers: { "Accept": "application/json" },
  })
  const resultsBody = await parseApiJson<BuyerSearchResultsResponse>(resultsResponse)
  if (!resultsResponse.ok || resultsBody.ok === false) {
    throw new Error(resultsBody.error?.message ?? `Buyer search results API returned HTTP ${resultsResponse.status}.`)
  }

  return {
    searchJobId: createdSearchId,
    query: createdSearch.query ?? normalizeQuery(input.query),
    interpretedProduct: createdSearch.interpretedProduct ?? "Buyer intelligence search",
    targetRegion: createdSearch.targetRegion ?? { country: "United States" },
    strategy: searchBody.strategy,
    results: resultsBody.results ?? [],
    enrichment: resultsBody.enrichment ?? {},
    usage: searchBody.usage?.records?.[0] ?? fallbackUsageRecord(createdSearchId),
    sourceMode: createdSearch.sourceMode ?? "mock",
  }
}

async function postBuyerAction<TResponse extends BuyerActionApiResponse>(
  input: {
    buyerId: string
    idempotencyKey?: string
    actionName: string
    url: string
  },
  config: BuyerIntelligenceClientConfig,
): Promise<TResponse> {
  const buyerId = normalizeQuery(input.buyerId)
  if (!buyerId) throw new Error("Buyer id is required.")
  const apiBaseUrl = normalizeApiBaseUrl(config.apiBaseUrl)
  if (!apiBaseUrl) throw new Error("Buyer action API base URL is required.")
  const executeFetch = config.fetch ?? defaultFetch()
  if (!executeFetch) throw new Error("No fetch implementation is available for buyer intelligence API calls.")

  const response = await executeFetch(toApiUrl(apiBaseUrl, input.url), {
    method: "POST",
    headers: {
      "Accept": "application/json",
      "Content-Type": "application/json",
      "Idempotency-Key": input.idempotencyKey ?? `buyer-action-${stableHash(`${input.actionName}:${buyerId}`)}`,
    },
  })
  const body = await parseApiJson<TResponse>(response)
  if (!response.ok || body.ok === false) {
    throw new Error(body.error?.message ?? `Buyer ${input.actionName} API returned HTTP ${response.status}.`)
  }
  return body
}

async function parseApiJson<T>(response: Response): Promise<T> {
  try {
    return await response.json() as T
  } catch {
    return {} as T
  }
}

function fallbackUsageRecord(searchJobId: string): ProviderUsageRecord {
  return {
    providerId: "buyer-intelligence-api",
    operation: "trade_search",
    credits: 0,
    totalCallCount: 0,
    cachedCallCount: 0,
    newCallCount: 0,
    notes: ["Backend did not return a usage record."],
    estimated: false,
    recordedAt: new Date().toISOString(),
    searchJobId,
  }
}

function toApiUrl(apiBaseUrl: string, path: string): string {
  return `${apiBaseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`
}

function normalizeApiBaseUrl(value: string | undefined): string {
  return value?.trim().replace(/\/+$/, "") ?? ""
}

function normalizeQuery(value: string): string {
  return value.trim().replace(/\s+/g, " ")
}

function stableHash(value: string): string {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0
  }
  return hash.toString(36)
}

function defaultFetch(): BuyerIntelligenceClientConfig["fetch"] | undefined {
  return typeof fetch === "function" ? fetch.bind(globalThis) : undefined
}
