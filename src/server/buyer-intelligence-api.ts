import type {
  ProviderErrorCategory,
  ProviderUsageRecord,
} from "../lib/buyer-intelligence/contracts"
import type { DemoBuyerSearchRun } from "../lib/buyer-intelligence/demo-workflow"
import { buildBuyerProviderReadiness, type BuyerProviderEnv } from "../lib/buyer-intelligence/provider-readiness"
import {
  BUYER_INTELLIGENCE_API_ENDPOINTS,
  classifyBuyerProviderBridge,
} from "../lib/buyer-intelligence/provider-api-bridge"
import {
  BuyerProviderSearchError,
  createBuyerIntelligenceProvider,
  type BuyerIntelligenceSearchProvider,
} from "./buyer-intelligence-provider"
import {
  buildBuyerUsagePolicy,
  evaluateBuyerUsagePolicy,
  type BuyerUsagePolicyDecision,
  type BuyerUsagePolicyEnv,
} from "./buyer-intelligence-usage-policy"
import {
  buildBuyerActionUsageRecord,
  buildBuyerEnrichmentUsageRecords,
  buildBuyerGeneratedEnrichmentPack,
  buildBuyerGeneratedOutreach,
  buildBuyerTradeProfile,
} from "./buyer-intelligence-actions"
import {
  type BuyerActionType,
  buildCachedUsageRecord,
  buildStoredBuyerSearch,
  createInMemoryBuyerIntelligenceRepository,
  summarizeUsageRecords,
  type BuyerIntelligenceRepository,
  type StoredBuyerSearch,
} from "./buyer-intelligence-repository"

export interface BuyerIntelligenceServerEnv extends BuyerProviderEnv, BuyerUsagePolicyEnv {
  IMPORTYETI_DIAGNOSTIC_URL?: string
  IMPORTYETI_SEARCH_URL?: string
  APOLLO_DIAGNOSTIC_URL?: string
  IMPORTYETI_TIMEOUT_MS?: string
  IMPORTYETI_SEARCH_CREDIT_COST?: string
  APOLLO_DIAGNOSTIC_TIMEOUT_MS?: string
}

export type BuyerIntelligenceFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export interface BuyerIntelligenceServerContext {
  env: BuyerIntelligenceServerEnv
  fetch?: BuyerIntelligenceFetch
  now: () => string
  provider?: BuyerIntelligenceSearchProvider
  repository: BuyerIntelligenceRepository
}

export type BuyerIntelligenceServerStore = BuyerIntelligenceRepository

type CacheState = "miss" | "search_cache_hit" | "idempotency_hit"

const API_PREFIX = "/api/v1/buyer-intelligence"
const IMPORTYETI_DEFAULT_BASE_URL = "https://data.importyeti.com"

export const createInMemoryBuyerIntelligenceStore = createInMemoryBuyerIntelligenceRepository

export function createBuyerIntelligenceServerContext(input: {
  env?: BuyerIntelligenceServerEnv
  fetch?: BuyerIntelligenceFetch
  now?: () => string
  provider?: BuyerIntelligenceSearchProvider
  repository?: BuyerIntelligenceRepository
  store?: BuyerIntelligenceServerStore
} = {}): BuyerIntelligenceServerContext {
  return {
    env: input.env ?? {},
    fetch: input.fetch ?? defaultFetch(),
    now: input.now ?? (() => new Date().toISOString()),
    provider: input.provider,
    repository: input.repository ?? input.store ?? createInMemoryBuyerIntelligenceRepository(),
  }
}

export async function handleBuyerIntelligenceApiRequest(
  request: Request,
  context: BuyerIntelligenceServerContext = createBuyerIntelligenceServerContext(),
): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname

  if (request.method === "OPTIONS") return jsonResponse({}, 204)

  if (path === BUYER_INTELLIGENCE_API_ENDPOINTS.providerStatus) {
    return requireMethod(request, "GET") ?? handleProviderStatus(context)
  }

  if (path === BUYER_INTELLIGENCE_API_ENDPOINTS.searches) {
    return requireMethod(request, "POST") ?? handleCreateBuyerSearch(request, context)
  }

  if (path === BUYER_INTELLIGENCE_API_ENDPOINTS.searchEstimate) {
    return requireMethod(request, "POST") ?? handleBuyerSearchEstimate(request, context)
  }

  if (path === BUYER_INTELLIGENCE_API_ENDPOINTS.usage) {
    return requireMethod(request, "GET") ?? handleProviderUsage(context)
  }

  if (path === BUYER_INTELLIGENCE_API_ENDPOINTS.importYetiTest) {
    return requireMethod(request, "POST") ?? handleProviderDiagnostic("importyeti", context)
  }

  if (path === BUYER_INTELLIGENCE_API_ENDPOINTS.apolloTest) {
    return requireMethod(request, "POST") ?? handleProviderDiagnostic("apollo", context)
  }

  const searchResultsMatch = path.match(new RegExp(`^${API_PREFIX}/searches/([^/]+)/results$`))
  if (searchResultsMatch) {
    return requireMethod(request, "GET") ?? handleSearchResults(decodeURIComponent(searchResultsMatch[1]), context)
  }

  const buyerMatch = path.match(new RegExp(`^${API_PREFIX}/buyers/([^/]+)$`))
  if (buyerMatch) {
    return requireMethod(request, "GET") ?? handleBuyerDossier(decodeURIComponent(buyerMatch[1]), context)
  }

  const tradeProfileMatch = path.match(new RegExp(`^${API_PREFIX}/buyers/([^/]+)/load-trade-profile$`))
  if (tradeProfileMatch) {
    return requireMethod(request, "POST") ?? handleBuyerAction(decodeURIComponent(tradeProfileMatch[1]), "trade_profile", context, request)
  }

  const enrichmentPackMatch = path.match(new RegExp(`^${API_PREFIX}/buyers/([^/]+)/generate-enrichment-pack$`))
  if (enrichmentPackMatch) {
    return requireMethod(request, "POST") ?? handleBuyerAction(decodeURIComponent(enrichmentPackMatch[1]), "enrichment_pack", context, request)
  }

  const outreachMatch = path.match(new RegExp(`^${API_PREFIX}/buyers/([^/]+)/generate-outreach$`))
  if (outreachMatch) {
    return requireMethod(request, "POST") ?? handleBuyerAction(decodeURIComponent(outreachMatch[1]), "outreach", context, request)
  }

  const campaignHandoffMatch = path.match(new RegExp(`^${API_PREFIX}/buyers/([^/]+)/campaign-handoff$`))
  if (campaignHandoffMatch) {
    return requireMethod(request, "POST") ?? handleCampaignHandoff(decodeURIComponent(campaignHandoffMatch[1]), context)
  }

  return jsonResponse({
    ok: false,
    error: {
      category: "record_not_found",
      message: `No buyer-intelligence route matches ${path}.`,
      retryable: false,
    },
  }, 404)
}

async function handleProviderUsage(context: BuyerIntelligenceServerContext): Promise<Response> {
  const records = await context.repository.listUsageRecords()
  return jsonResponse(buildUsageResponse(records))
}

function handleProviderStatus(context: BuyerIntelligenceServerContext): Response {
  const tradeDataProvider = normalizeProviderName(context.env.TRADE_DATA_PROVIDER, "mock")
  const hasImportYetiKey = Boolean(context.env.IMPORTYETI_API_KEY)
  return jsonResponse({
    ok: true,
    runtime: "server",
    checkedAt: context.now(),
    bridge: classifyBuyerProviderBridge({
      runtime: "server",
      hasBackendBaseUrl: true,
      tradeDataProvider,
      hasImportYetiKey,
    }),
    providers: buildBuyerProviderReadiness({
      runtime: "server",
      env: context.env,
    }),
    safeConfig: redactEnv(context.env, BUYER_INTELLIGENCE_SAFE_ENV_KEYS),
  })
}

async function handleCreateBuyerSearch(request: Request, context: BuyerIntelligenceServerContext): Promise<Response> {
  const parsedInput = await parseSearchInput(request)
  if (!parsedInput.ok) return jsonResponse(parsedInput.body, parsedInput.status)

  const { query, maxResults } = parsedInput
  const idempotencyKey = normalizeQuery(request.headers.get("Idempotency-Key") ?? "") || `search:${stableHash(`${query}:${maxResults}`)}`
  const existingSearchId = await context.repository.getSearchIdByIdempotencyKey(idempotencyKey)
  if (existingSearchId) {
    const existing = await context.repository.getSearchById(existingSearchId)
    if (existing) return jsonResponse(buildSearchResponse(existing, "idempotency_hit"), 200)
  }

  const cacheKey = `buyer-search:${stableHash(`${normalizeQuery(query).toLowerCase()}:${maxResults}`)}`
  const cachedSearchId = await context.repository.getSearchIdByCacheKey(cacheKey)
  if (cachedSearchId) {
    const cached = await context.repository.getSearchById(cachedSearchId)
    if (cached) {
      await context.repository.saveIdempotencyKey(idempotencyKey, cached.run.searchJobId)
      await context.repository.appendUsageRecord(buildCachedUsageRecord({
        run: cached.run,
        recordedAt: context.now(),
        requestId: idempotencyKey,
      }))
      return jsonResponse(buildSearchResponse(cached, "search_cache_hit"), 200)
    }
  }

  let run: DemoBuyerSearchRun
  const provider = context.provider ?? createBuyerIntelligenceProvider({
    env: context.env,
    fetch: context.fetch,
    now: context.now,
  })
  const usageDecision = await estimateSearchUsageDecision({ query, maxResults, provider, context })
  if (!usageDecision.canExecute) {
    return jsonResponse({
      ok: false,
      error: providerError(
        "buyer-intelligence-usage-policy",
        usageDecision.category ?? "credit_exhausted",
        usageDecision.message ?? "Buyer-intelligence usage policy blocked this provider call.",
        usageDecision.retryable ?? false,
        usageDecision.statusCode,
      ),
      policy: usageDecision,
    }, usageDecision.statusCode ?? 402)
  }

  try {
    const result = await provider.search({
      query,
      maxResults,
      requestId: idempotencyKey,
    })
    run = result.run
  } catch (error) {
    if (error instanceof BuyerProviderSearchError) {
      return jsonResponse({
        ok: false,
        error: providerError(
          error.providerId,
          error.category,
          error.message,
          error.retryable,
          error.statusCode,
          error.requestId,
        ),
      }, statusCodeForProviderError(error.category, error.statusCode))
    }
    return jsonResponse({
      ok: false,
      error: providerError(
        "buyer-intelligence",
        "unknown_provider_error",
        "Buyer search failed before a safe provider response was available.",
        true,
      ),
    }, 502)
  }
  const stored = buildStoredBuyerSearch({
    run,
    createdAt: context.now(),
    completedAt: context.now(),
    cacheKey,
    idempotencyKey,
    maxResults,
  })
  await context.repository.saveSearch(stored)
  await context.repository.saveSearchCacheKey(cacheKey, run.searchJobId)
  await context.repository.saveIdempotencyKey(idempotencyKey, run.searchJobId)
  await context.repository.appendUsageRecord({
    ...run.usage,
    recordedAt: context.now(),
    requestId: run.usage.requestId ?? idempotencyKey,
    searchJobId: run.searchJobId,
  })

  return jsonResponse(buildSearchResponse(stored, "miss"), 201)
}

async function handleBuyerSearchEstimate(request: Request, context: BuyerIntelligenceServerContext): Promise<Response> {
  const parsedInput = await parseSearchInput(request)
  if (!parsedInput.ok) return jsonResponse(parsedInput.body, parsedInput.status)

  const provider = context.provider ?? createBuyerIntelligenceProvider({
    env: context.env,
    fetch: context.fetch,
    now: context.now,
  })
  const estimate = provider.estimateUsage(buildTradeSearchEstimateInput(parsedInput.query, parsedInput.maxResults))
  const records = await context.repository.listUsageRecords()
  const policy = evaluateBuyerUsagePolicy({
    policy: buildBuyerUsagePolicy(context.env),
    estimate,
    records,
    now: context.now(),
  })

  return jsonResponse({
    ok: true,
    estimate,
    policy,
  })
}

async function handleSearchResults(searchId: string, context: BuyerIntelligenceServerContext): Promise<Response> {
  const search = await context.repository.getSearchById(searchId)
  if (!search) {
    return jsonResponse({
      ok: false,
      error: {
        category: "record_not_found",
        message: `Search ${searchId} was not found.`,
        retryable: false,
      },
    }, 404)
  }

  return jsonResponse({
    ok: true,
    search: summarizeSearch(search, "miss"),
    results: search.run.results,
    enrichment: search.run.enrichment,
  })
}

async function handleBuyerDossier(buyerId: string, context: BuyerIntelligenceServerContext): Promise<Response> {
  const match = await context.repository.findBuyer(buyerId)
  if (!match) {
    return jsonResponse({
      ok: false,
      error: {
        category: "record_not_found",
        message: `Buyer ${buyerId} was not found in cached searches.`,
        retryable: false,
      },
    }, 404)
  }

  const enrichmentKey = match.buyer.id ?? match.buyer.name
  return jsonResponse({
    ok: true,
    buyer: match.buyer,
    evidence: match.buyer.evidence,
    enrichment: match.search.run.enrichment[enrichmentKey],
    search: summarizeSearch(match.search, "miss"),
  })
}

async function handleBuyerAction(
  buyerId: string,
  actionType: BuyerActionType,
  context: BuyerIntelligenceServerContext,
  request: Request,
): Promise<Response> {
  const match = await context.repository.findBuyer(buyerId)
  if (!match) {
    return jsonResponse({
      ok: false,
      error: {
        category: "record_not_found",
        message: `Buyer ${buyerId} was not found in cached searches.`,
        retryable: false,
      },
    }, 404)
  }

  const resolvedBuyerId = match.buyer.id ?? match.buyer.name
  const cached = await context.repository.getBuyerAction({ buyerId: resolvedBuyerId, actionType })
  if (cached) {
    return jsonResponse({
      ok: true,
      cacheState: "idempotency_hit",
      ...cached.payload,
    })
  }

  const requestId = normalizeQuery(request.headers.get("Idempotency-Key") ?? "") || `${actionType}:${stableHash(resolvedBuyerId)}`
  const createdAt = context.now()

  if (actionType === "trade_profile") {
    const tradeProfile = buildBuyerTradeProfile({
      buyer: match.buyer,
      run: match.search.run,
      generatedAt: createdAt,
    })
    const usageRecord = buildBuyerActionUsageRecord({
      buyer: match.buyer,
      searchJobId: match.search.run.searchJobId,
      actionType,
      recordedAt: createdAt,
      requestId,
    })
    await context.repository.appendUsageRecord(usageRecord)
    const payload = { tradeProfile, usageRecord }
    await context.repository.saveBuyerAction(buildStoredBuyerAction({
      buyerId: resolvedBuyerId,
      searchJobId: match.search.run.searchJobId,
      actionType,
      payload,
      createdAt,
    }))
    return jsonResponse({ ok: true, cacheState: "miss", ...payload })
  }

  if (actionType === "enrichment_pack") {
    const enrichmentPack = buildBuyerGeneratedEnrichmentPack({
      buyer: match.buyer,
      run: match.search.run,
      generatedAt: createdAt,
    })
    const usageRecords = buildBuyerEnrichmentUsageRecords({
      buyer: match.buyer,
      searchJobId: match.search.run.searchJobId,
      recordedAt: createdAt,
      requestId,
    })
    for (const usageRecord of usageRecords) {
      await context.repository.appendUsageRecord(usageRecord)
    }
    const payload = { enrichmentPack, usageRecords }
    await context.repository.saveBuyerAction(buildStoredBuyerAction({
      buyerId: resolvedBuyerId,
      searchJobId: match.search.run.searchJobId,
      actionType,
      payload,
      createdAt,
    }))
    return jsonResponse({ ok: true, cacheState: "miss", ...payload })
  }

  const outreach = buildBuyerGeneratedOutreach({
    buyer: match.buyer,
    run: match.search.run,
    generatedAt: createdAt,
  })
  const usageRecord = buildBuyerActionUsageRecord({
    buyer: match.buyer,
    searchJobId: match.search.run.searchJobId,
    actionType,
    recordedAt: createdAt,
    requestId,
  })
  await context.repository.appendUsageRecord(usageRecord)
  const payload = { outreach, usageRecord }
  await context.repository.saveBuyerAction(buildStoredBuyerAction({
    buyerId: resolvedBuyerId,
    searchJobId: match.search.run.searchJobId,
    actionType,
    payload,
    createdAt,
  }))
  return jsonResponse({ ok: true, cacheState: "miss", ...payload })
}

async function handleCampaignHandoff(buyerId: string, context: BuyerIntelligenceServerContext): Promise<Response> {
  const match = await context.repository.findBuyer(buyerId)
  if (!match) {
    return jsonResponse({
      ok: false,
      error: {
        category: "record_not_found",
        message: `Buyer ${buyerId} was not found in cached searches.`,
        retryable: false,
      },
    }, 404)
  }

  const resolvedBuyerId = match.buyer.id ?? match.buyer.name
  const existingHandoff = await context.repository.getCampaignHandoffByBuyerId(resolvedBuyerId)
  if (existingHandoff) {
    return jsonResponse({
      ok: true,
      handoff: existingHandoff.payload,
      cacheState: "idempotency_hit",
    })
  }

  const enrichmentKey = match.buyer.id ?? match.buyer.name
  const createdAt = context.now()
  const handoff = {
    id: `buyer-intel-${match.buyer.id ?? stableHash(match.buyer.name)}`,
    searchJobId: match.search.run.searchJobId,
    buyer: match.buyer,
    evidence: match.buyer.evidence,
    score: {
      opportunityScore: match.buyer.opportunityScore,
      confidence: match.buyer.confidence,
      reasons: match.buyer.reasons,
    },
    enrichment: match.search.run.enrichment[enrichmentKey],
    providerUsageRecords: await context.repository.listUsageRecords({ searchJobId: match.search.run.searchJobId }),
    handoffMode: "manual",
    createdAt,
  }
  await context.repository.saveCampaignHandoff({
    id: `campaign-handoff-${resolvedBuyerId}`,
    buyerId: resolvedBuyerId,
    searchJobId: match.search.run.searchJobId,
    payload: handoff,
    createdAt,
  })

  return jsonResponse({
    ok: true,
    handoff,
    cacheState: "miss",
  })
}

function buildStoredBuyerAction(input: {
  buyerId: string
  searchJobId: string
  actionType: BuyerActionType
  payload: Record<string, unknown>
  createdAt: string
}) {
  return {
    id: `buyer-action-${input.actionType}-${stableHash(input.buyerId)}`,
    buyerId: input.buyerId,
    searchJobId: input.searchJobId,
    actionType: input.actionType,
    payload: input.payload,
    createdAt: input.createdAt,
  }
}

async function estimateSearchUsageDecision(input: {
  query: string
  maxResults: number
  provider: BuyerIntelligenceSearchProvider
  context: BuyerIntelligenceServerContext
}): Promise<BuyerUsagePolicyDecision> {
  const estimate = input.provider.estimateUsage(buildTradeSearchEstimateInput(input.query, input.maxResults))
  const records = await input.context.repository.listUsageRecords()
  return evaluateBuyerUsagePolicy({
    policy: buildBuyerUsagePolicy(input.context.env),
    estimate,
    records,
    now: input.context.now(),
  })
}

function buildTradeSearchEstimateInput(query: string, maxResults: number) {
  return {
    productKeyword: query,
    synonyms: [],
    excludedTerms: [],
    maxResults,
  }
}

async function handleProviderDiagnostic(
  providerId: "importyeti" | "apollo",
  context: BuyerIntelligenceServerContext,
): Promise<Response> {
  const config = providerId === "importyeti"
    ? buildImportYetiDiagnosticConfig(context.env)
    : buildApolloDiagnosticConfig(context.env)

  if (!config.ok) {
    return jsonResponse({
      ok: false,
      providerId,
      checkedAt: context.now(),
      error: providerError(providerId, config.category, config.message, false),
      safeConfig: providerDiagnosticSafeConfig(providerId, context.env),
    })
  }

  if (!context.fetch) {
    return jsonResponse({
      ok: false,
      providerId,
      checkedAt: context.now(),
      error: providerError(providerId, "provider_unavailable", "No server-side fetch implementation is available for diagnostics.", true),
      safeConfig: providerDiagnosticSafeConfig(providerId, context.env),
    })
  }

  try {
    const response = await context.fetch(config.url, {
      method: config.method,
      headers: config.headers,
    })
    const requestId = response.headers.get("x-request-id") ?? response.headers.get("request-id") ?? undefined
    if (!response.ok) {
      return jsonResponse({
        ok: false,
        providerId,
        checkedAt: context.now(),
        mode: "configured",
        requestId,
        error: providerError(
          providerId,
          errorCategoryForStatus(response.status),
          `${providerId} diagnostic returned HTTP ${response.status}.`,
          isRetryableStatus(response.status),
          response.status,
          requestId,
        ),
        safeConfig: providerDiagnosticSafeConfig(providerId, context.env),
      })
    }

    return jsonResponse({
      ok: true,
      providerId,
      mode: "live-ready",
      checkedAt: context.now(),
      requestId,
      safeConfig: providerDiagnosticSafeConfig(providerId, context.env),
    })
  } catch {
    return jsonResponse({
      ok: false,
      providerId,
      checkedAt: context.now(),
      error: providerError(providerId, "provider_unavailable", `${providerId} diagnostic request failed before a response was received.`, true),
      safeConfig: providerDiagnosticSafeConfig(providerId, context.env),
    })
  }
}

function buildImportYetiDiagnosticConfig(env: BuyerIntelligenceServerEnv):
  | { ok: true; url: string; method: "GET" | "POST"; headers: HeadersInit }
  | { ok: false; category: ProviderErrorCategory; message: string } {
  if (normalizeProviderName(env.TRADE_DATA_PROVIDER, "mock") !== "importyeti") {
    return {
      ok: false,
      category: "missing_config",
      message: "Set TRADE_DATA_PROVIDER=importyeti before testing ImportYeti live connectivity.",
    }
  }
  if (!env.IMPORTYETI_API_KEY) {
    return {
      ok: false,
      category: "missing_config",
      message: "IMPORTYETI_API_KEY is required for ImportYeti diagnostics.",
    }
  }

  const baseUrl = trimTrailingSlash(env.IMPORTYETI_BASE_URL || IMPORTYETI_DEFAULT_BASE_URL)
  return {
    ok: true,
    url: env.IMPORTYETI_DIAGNOSTIC_URL || `${baseUrl}/v1.0/company/search?page_size=1&name=walmart`,
    method: "GET",
    headers: {
      "Accept": "application/json",
      "IYApiKey": env.IMPORTYETI_API_KEY,
    },
  }
}

function buildApolloDiagnosticConfig(env: BuyerIntelligenceServerEnv):
  | { ok: true; url: string; method: "GET" | "POST"; headers: HeadersInit }
  | { ok: false; category: ProviderErrorCategory; message: string } {
  if (normalizeProviderName(env.CONTACT_DATA_PROVIDER, "manual") !== "apollo") {
    return {
      ok: false,
      category: "missing_config",
      message: "Set CONTACT_DATA_PROVIDER=apollo before testing Apollo live connectivity.",
    }
  }
  if (!env.APOLLO_API_KEY) {
    return {
      ok: false,
      category: "missing_config",
      message: "APOLLO_API_KEY is required for Apollo diagnostics.",
    }
  }
  return {
    ok: true,
    url: env.APOLLO_DIAGNOSTIC_URL || "https://api.apollo.io/api/v1/usage_stats/api_usage_stats",
    method: "POST",
    headers: {
      "Accept": "application/json",
      "x-api-key": env.APOLLO_API_KEY,
    },
  }
}

async function parseSearchInput(request: Request): Promise<
  | { ok: true; query: string; maxResults: number }
  | { ok: false; status: number; body: Record<string, unknown> }
> {
  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody

  const query = normalizeQuery(stringValue(parsedBody.value.query))
  if (!query) {
    return {
      ok: false,
      status: 400,
      body: {
        ok: false,
        error: {
          category: "validation_failed",
          message: "query is required.",
          retryable: false,
        },
      },
    }
  }

  return {
    ok: true,
    query,
    maxResults: clampInt(numberValue(parsedBody.value.maxResults) ?? 20, 1, 100),
  }
}

async function parseJsonBody(request: Request): Promise<
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: number; body: Record<string, unknown> }
> {
  try {
    const raw = await request.text()
    if (!raw.trim()) return { ok: true, value: {} }
    const value = JSON.parse(raw)
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return {
        ok: false,
        status: 400,
        body: {
          ok: false,
          error: {
            category: "validation_failed",
            message: "JSON body must be an object.",
            retryable: false,
          },
        },
      }
    }
    return { ok: true, value: value as Record<string, unknown> }
  } catch {
    return {
      ok: false,
      status: 400,
      body: {
        ok: false,
        error: {
          category: "validation_failed",
          message: "Request body must be valid JSON.",
          retryable: false,
        },
      },
    }
  }
}

function buildSearchResponse(search: StoredBuyerSearch, cacheState: CacheState) {
  return {
    ok: true,
    search: summarizeSearch(search, cacheState),
    strategy: search.run.strategy,
    results: search.run.results,
    usage: {
      cacheState,
      records: search.run.usage ? [search.run.usage] : [],
    },
  }
}

function summarizeSearch(search: StoredBuyerSearch, cacheState: CacheState) {
  return {
    searchJobId: search.run.searchJobId,
    query: search.run.query,
    interpretedProduct: search.run.interpretedProduct,
    sourceMode: search.run.sourceMode,
    targetRegion: search.run.targetRegion,
    resultCount: search.run.results.length,
    maxResults: search.maxResults,
    createdAt: search.createdAt,
    completedAt: search.completedAt,
    cacheState,
  }
}

function buildUsageResponse(records: ProviderUsageRecord[]) {
  return {
    ok: true,
    summary: summarizeUsageRecords(records),
    records,
  }
}

function requireMethod(request: Request, method: "GET" | "POST"): Response | null {
  if (request.method === method) return null
  return jsonResponse({
    ok: false,
    error: {
      category: "validation_failed",
      message: `Use ${method} for this buyer-intelligence route.`,
      retryable: false,
    },
  }, 405)
}

function providerError(
  providerId: string,
  category: ProviderErrorCategory,
  message: string,
  retryable: boolean,
  statusCode?: number,
  requestId?: string,
) {
  return {
    providerId,
    category,
    message,
    retryable,
    ...(statusCode === undefined ? {} : { statusCode }),
    ...(requestId ? { requestId } : {}),
  }
}

function errorCategoryForStatus(status: number): ProviderErrorCategory {
  if (status === 401) return "authentication_failed"
  if (status === 403) return "authorization_failed"
  if (status === 404) return "record_not_found"
  if (status === 408) return "timeout"
  if (status === 409) return "duplicate_request"
  if (status === 422 || status === 400) return "validation_failed"
  if (status === 429) return "rate_limited"
  if (status >= 500) return "provider_unavailable"
  return "unknown_provider_error"
}

function statusCodeForProviderError(category: ProviderErrorCategory, statusCode?: number): number {
  if (statusCode && statusCode >= 400 && statusCode <= 599) return statusCode
  if (category === "authentication_failed") return 401
  if (category === "authorization_failed") return 403
  if (category === "validation_failed") return 400
  if (category === "credit_exhausted") return 402
  if (category === "record_not_found") return 404
  if (category === "duplicate_request") return 409
  if (category === "timeout") return 504
  if (category === "rate_limited") return 429
  if (category === "provider_unavailable") return 503
  return 502
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const BUYER_INTELLIGENCE_SAFE_ENV_KEYS = [
  "TRADE_DATA_PROVIDER",
  "IMPORTYETI_API_KEY",
  "IMPORTYETI_BASE_URL",
  "IMPORTYETI_SEARCH_URL",
  "IMPORTYETI_DIAGNOSTIC_URL",
  "CONTACT_DATA_PROVIDER",
  "APOLLO_API_KEY",
  "APOLLO_DIAGNOSTIC_URL",
  "WEB_RESEARCH_PROVIDER",
  "PROFESSIONAL_NETWORK_PROVIDER",
] as const

function providerDiagnosticSafeConfig(
  providerId: "importyeti" | "apollo",
  env: BuyerIntelligenceServerEnv,
): Record<string, string> {
  const keys = providerId === "importyeti"
    ? ["TRADE_DATA_PROVIDER", "IMPORTYETI_API_KEY", "IMPORTYETI_BASE_URL", "IMPORTYETI_DIAGNOSTIC_URL"]
    : ["CONTACT_DATA_PROVIDER", "APOLLO_API_KEY", "APOLLO_DIAGNOSTIC_URL"]

  return redactEnv(env, keys)
}

function redactEnv(env: BuyerIntelligenceServerEnv, keys: readonly string[]): Record<string, string> {
  return Object.fromEntries(keys.map((key) => {
    const value = env[key as keyof BuyerIntelligenceServerEnv]
    return [
    key,
      value ? (isSecretKey(key) ? "[configured]" : String(value)) : "[missing]",
    ]
  }))
}

function isSecretKey(key: string): boolean {
  return /(api[_-]?key|token|secret|password|credential|authorization)/i.test(key)
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function normalizeProviderName(value: string | undefined, fallback: string): string {
  return value?.trim().toLowerCase() || fallback
}

function normalizeQuery(value: string | undefined): string {
  return value?.trim().replace(/\s+/g, " ") ?? ""
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "")
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(Math.max(Math.trunc(value), min), max)
}

function stableHash(value: string): string {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0
  }
  return hash.toString(36)
}

function defaultFetch(): BuyerIntelligenceFetch | undefined {
  return typeof fetch === "function" ? fetch.bind(globalThis) : undefined
}
