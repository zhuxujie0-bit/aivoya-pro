import type { ProviderUsageRecord } from "./contracts"
import {
  type BuyerEnrichmentPackage,
  type BuyerSearchRegion,
  type BuyerIntelligenceStrategy,
  type DemoBuyerSearchRun,
  runDemoBuyerSearch,
} from "./demo-workflow"
import { buildBuyerSearchApiRequest, BUYER_INTELLIGENCE_API_ENDPOINTS } from "./provider-api-bridge"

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

export interface BuyerIntelligenceClientConfig {
  apiBaseUrl?: string
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  fallbackToDemoOnError?: boolean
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
