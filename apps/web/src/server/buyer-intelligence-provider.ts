import type {
  BuyerType,
  EvidenceClaim,
  NormalizedBuyerResult,
  ProviderErrorCategory,
  ProviderStatus,
  ProviderUsageEstimate,
  ProviderUsageRecord,
  SearchStrategy,
  TradeBuyerSearchInput,
} from "../lib/buyer-intelligence/contracts"
import {
  type BuyerEnrichmentPackage,
  type BuyerIntelligenceStrategy,
  type BuyerSearchRegion,
  type DemoBuyerSearchRun,
  runDemoBuyerSearch,
} from "../lib/buyer-intelligence/demo-workflow"
import {
  buildApolloContactEnrichmentPayload,
  buildGoogleVerificationQueryPackage,
  buildImportYetiSearchPayload,
  estimateImportYetiUsage,
} from "../lib/buyer-intelligence/providers"
import { scoreBuyerOpportunity } from "../lib/buyer-intelligence/scoring"

export interface BuyerIntelligenceProviderEnv {
  TRADE_DATA_PROVIDER?: string
  IMPORTYETI_API_KEY?: string
  IMPORTYETI_BASE_URL?: string
  IMPORTYETI_SEARCH_URL?: string
  IMPORTYETI_SEARCH_CREDIT_COST?: string
}

export type BuyerIntelligenceProviderFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export interface BuyerProviderSearchInput {
  query: string
  maxResults: number
  requestId: string
}

export interface BuyerProviderSearchResult {
  run: DemoBuyerSearchRun
  warnings: string[]
}

export interface BuyerIntelligenceProviderContext {
  env: BuyerIntelligenceProviderEnv
  fetch?: BuyerIntelligenceProviderFetch
  now: () => string
}

export interface BuyerIntelligenceSearchProvider {
  mode: "mock" | "importyeti"
  search(input: BuyerProviderSearchInput): Promise<BuyerProviderSearchResult>
  getStatus(): Promise<ProviderStatus>
  estimateUsage(input: TradeBuyerSearchInput): ProviderUsageEstimate
}

export class BuyerProviderSearchError extends Error {
  providerId: string
  category: ProviderErrorCategory
  retryable: boolean
  statusCode?: number
  requestId?: string

  constructor(input: {
    providerId: string
    category: ProviderErrorCategory
    message: string
    retryable: boolean
    statusCode?: number
    requestId?: string
  }) {
    super(input.message)
    this.name = "BuyerProviderSearchError"
    this.providerId = input.providerId
    this.category = input.category
    this.retryable = input.retryable
    this.statusCode = input.statusCode
    this.requestId = input.requestId
  }
}

const IMPORTYETI_DEFAULT_BASE_URL = "https://data.importyeti.com"
const DEFAULT_IMPORTYETI_SEARCH_CREDIT_COST_PER_10_RECORDS = 1
const AS_OF_DATE = "2026-07-22T00:00:00.000Z"

export function createBuyerIntelligenceProvider(
  context: BuyerIntelligenceProviderContext,
): BuyerIntelligenceSearchProvider {
  if (normalizeProviderName(context.env.TRADE_DATA_PROVIDER, "mock") === "importyeti" && context.env.IMPORTYETI_API_KEY) {
    return createImportYetiSearchProvider(context)
  }
  return createMockSearchProvider(context)
}

export function normalizeImportYetiBuyerSearchResponse(
  payload: unknown,
  context: {
    query: string
    searchJobId: string
    interpretedProduct: string
    now: string
  },
): NormalizedBuyerResult[] {
  const records = extractProviderRecords(payload)
  return records
    .map((record, index) => normalizeImportYetiBuyerRecord(record, context, index))
    .filter((buyer): buyer is NormalizedBuyerResult => Boolean(buyer))
}

function createMockSearchProvider(context: BuyerIntelligenceProviderContext): BuyerIntelligenceSearchProvider {
  return {
    mode: "mock",
    async search(input) {
      const run = limitRunResults(runDemoBuyerSearch(input.query), input.maxResults)
      return {
        run: {
          ...run,
          usage: {
            ...run.usage,
            recordedAt: context.now(),
            requestId: input.requestId,
            searchJobId: run.searchJobId,
          },
        },
        warnings: [],
      }
    },
    async getStatus() {
      return {
        providerId: "importyeti-demo",
        providerType: "trade_data",
        mode: "mock",
        health: "available",
        hasCredentials: false,
        supportsLiveCalls: false,
        checkedAt: context.now(),
        message: "Demo buyer-intelligence provider is active.",
      }
    },
    estimateUsage() {
      return {
        providerId: "importyeti-demo",
        operation: "trade_search",
        credits: 0,
        totalCallCount: 1,
        cachedCallCount: 0,
        newCallCount: 1,
        notes: ["Demo mode does not consume external provider credits."],
        estimated: true,
      }
    },
  }
}

function createImportYetiSearchProvider(context: BuyerIntelligenceProviderContext): BuyerIntelligenceSearchProvider {
  return {
    mode: "importyeti",
    async search(input) {
      if (!context.fetch) {
        throw new BuyerProviderSearchError({
          providerId: "importyeti",
          category: "provider_unavailable",
          message: "No server-side fetch implementation is available for ImportYeti search.",
          retryable: true,
        })
      }

      const searchJobId = `buyer-search-live-${stableHash(`${input.query}:${input.maxResults}:${input.requestId}`)}`
      const url = buildImportYetiSearchUrl(context.env, input)
      const response = await context.fetch(url, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "IYApiKey": context.env.IMPORTYETI_API_KEY ?? "",
        },
      })
      const requestId = readRequestId(response) ?? input.requestId
      const responsePayload = await safeReadJson(response)

      if (!response.ok) {
        throw new BuyerProviderSearchError({
          providerId: "importyeti",
          category: errorCategoryForStatus(response.status),
          message: `ImportYeti buyer search returned HTTP ${response.status}.`,
          retryable: isRetryableStatus(response.status),
          statusCode: response.status,
          requestId,
        })
      }

      const buyers = normalizeImportYetiBuyerSearchResponse(responsePayload, {
        query: input.query,
        searchJobId,
        interpretedProduct: input.query,
        now: context.now(),
      }).slice(0, input.maxResults)
      const region = deriveSearchRegion(input.query, buyers)
      const strategy = buildLiveStrategy(input.query, input.maxResults, region, buyers.length)
      const usage = buildLiveUsageRecord({
        searchJobId,
        requestId,
        recordedAt: context.now(),
        responsePayload,
        maxResults: input.maxResults,
        searchCreditCost: parseCreditCost(context.env.IMPORTYETI_SEARCH_CREDIT_COST),
      })
      return {
        run: {
          searchJobId,
          query: input.query,
          interpretedProduct: input.query,
          targetRegion: region,
          strategy,
          results: buyers,
          enrichment: buildEnrichmentPackages(buyers),
          usage,
          sourceMode: "live",
        },
        warnings: buyers.length === 0 ? ["ImportYeti returned no normalized buyers for this search."] : [],
      }
    },
    async getStatus() {
      return {
        providerId: "importyeti",
        providerType: "trade_data",
        mode: "connected",
        health: "available",
        hasCredentials: Boolean(context.env.IMPORTYETI_API_KEY),
        supportsLiveCalls: true,
        checkedAt: context.now(),
        message: "ImportYeti live provider is configured for server-side search.",
      }
    },
    estimateUsage(input) {
      const estimated = estimateImportYetiUsage({
        maxResults: input.maxResults ?? 20,
      }, {
        searchCreditCost: estimateImportYetiSearchCredits(input.maxResults ?? 20, parseCreditCost(context.env.IMPORTYETI_SEARCH_CREDIT_COST)),
        profileCreditCost: 1,
        shipmentCreditCost: 1,
      })
      return {
        providerId: "importyeti",
        operation: "trade_search",
        credits: estimated.estimatedCredits,
        totalCallCount: 1,
        cachedCallCount: 0,
        newCallCount: 1,
        notes: [`Estimated ImportYeti credits: ${estimated.estimatedCredits}.`],
        estimated: true,
      }
    },
  }
}

function normalizeImportYetiBuyerRecord(
  record: Record<string, unknown>,
  context: {
    query: string
    searchJobId: string
    interpretedProduct: string
    now: string
  },
  index: number,
): NormalizedBuyerResult | null {
  const name = firstString(record, ["companyName", "company_name", "importerName", "importer_name", "buyerName", "buyer_name", "name", "key", "title"])
  if (!name) return null

  const id = normalizeImportYetiExternalId(firstString(record, ["id", "companyId", "company_id", "importerId", "importer_id", "company_link"])) ?? `importyeti-${stableHash(name)}`
  const legalName = firstString(record, ["legalName", "legal_name"])
  const domain = normalizeDomain(firstString(record, ["domain", "website", "url", "company_website", "companyWebsite"]))
  const address = firstString(record, ["address", "company_address", "address_plain"])
  const city = firstString(record, ["city", "headquartersCity", "headquarters_city"])
  const state = firstString(record, ["state", "region", "province", "headquartersState", "headquarters_state"]) || stateFromAddress(address)
  const country = firstString(record, ["country", "company_country", "headquartersCountry", "headquarters_country"]) ?? "United States"
  const buyerType = normalizeBuyerType(firstString(record, ["buyerType", "buyer_type", "type", "companyType", "company_type"]))
  const productDescriptions = uniqueStrings(firstArray(record, ["productDescriptions", "product_descriptions", "product_description", "topProducts", "top_products", "products"]))
  const hsCodes = uniqueStrings(firstArray(record, ["hsCodes", "hs_codes", "hs_code", "topHsCodes", "top_hs_codes"])).filter(isHsCode)
  const latestDate = normalizeDate(firstString(record, ["latestShipmentDate", "latest_shipment_date", "lastShipmentDate", "last_shipment_date"]))
  const shipmentCount = firstNumber(record, ["shipmentCount12Months", "shipment_count_12_months", "shipments12m", "shipments_12m", "shipmentCount", "matching_shipments", "doc_count", "company_total_shipments", "total_shipments"]) ?? 0
  const previousShipmentCount = firstNumber(record, ["previousShipmentCount12Months", "previous_shipment_count_12_months", "previousShipments12m", "previous_shipments_12m"]) ?? shipmentCount
  const chinaShipmentCount = firstNumber(record, ["chinaShipmentCount12Months", "china_shipment_count_12_months", "chinaShipments12m", "china_shipments_12m"])
    ?? bucketCountByKey(firstArray(record, ["supplier_country", "origin_country", "originCountries"]), "China")
  const supplierCount = Math.max(0, firstNumber(record, ["supplierCount", "supplier_count", "suppliers", "total_suppliers"]) ?? 0)
  const supplierConcentration = normalizeShare(firstNumber(record, ["topSupplierShare", "top_supplier_share", "supplierConcentration", "supplier_concentration"]))
    || inferTopBucketShare(firstArray(record, ["supplier", "suppliers", "supplier_name"]), shipmentCount)
  const evidenceId = `${id}-trade-summary`
  const observedAt = latestDate ?? context.now
  const evidence: EvidenceClaim[] = [{
    id: evidenceId,
    claim: `ImportYeti live data returned ${shipmentCount} matching shipments for ${name}.`,
    source: "trade_record",
    sourceRecordId: id,
    observedAt,
    confidence: 0.82,
    assessment: "confirmed",
  }]
  const score = scoreBuyerOpportunity({
    asOfDate: context.now,
    productCompatibility: {
      scoreRatio: productDescriptions.length > 0 || hsCodes.length > 0 ? 0.82 : 0.5,
      matchedTerms: productDescriptions,
      matchedHsCodes: hsCodes,
      evidenceRefs: [{ source: "importyeti", id: evidenceId }],
    },
    shipments: {
      latestShipmentDate: observedAt,
      shipmentCount12Months: shipmentCount,
      previousShipmentCount12Months: previousShipmentCount,
      chinaShipmentCount12Months: chinaShipmentCount ?? 0,
      totalShipmentCount12Months: shipmentCount,
      evidenceRefs: [{ source: "importyeti", id: evidenceId }],
    },
    supplierConcentration: {
      topSupplierShare: supplierConcentration,
      supplierCount,
      evidenceRefs: [{ source: "importyeti", id: evidenceId }],
    },
    buyerType: {
      type: buyerType,
      isTargetType: buyerType !== "unknown",
      evidenceRefs: [{ source: "importyeti", id: evidenceId }],
    },
  })
  const latestProduct = productDescriptions[0]
  const latestHsCode = hsCodes[0]

  return {
    id,
    externalIds: { importyeti: id },
    name,
    legalAliases: legalName && legalName !== name ? [legalName] : [],
    ...(domain ? { domain } : {}),
    location: {
      country,
      ...(state ? { state } : {}),
      ...(city ? { city } : {}),
    },
    buyerType,
    productMatch: {
      score: Math.max(50, Math.min(100, Math.round(score.components.productCompatibility.score / score.components.productCompatibility.maxScore * 100))),
      matchedKeywords: productDescriptions,
      matchedHsCodes: hsCodes,
      method: hsCodes.length > 0 ? "hs_code" : "keyword",
      explanation: latestProduct
        ? `Live ImportYeti descriptions include ${latestProduct}.`
        : `Live ImportYeti returned this buyer for ${context.interpretedProduct}.`,
    },
    ...(latestDate ? {
      latestShipment: {
        observedAt: latestDate,
        originCountry: chinaShipmentCount && chinaShipmentCount > 0 ? "China" : undefined,
        productDescription: latestProduct,
        hsCode: latestHsCode,
        sourceRecordId: id,
      },
    } : {}),
    shipmentFrequency: {
      period: "last_12_months",
      shipmentCount,
      averagePerMonth: Number((shipmentCount / 12).toFixed(1)),
    },
    shipmentTrend: shipmentTrend(shipmentCount, previousShipmentCount),
    chinaSourcing: {
      status: chinaShipmentCount && chinaShipmentCount > 0 ? "confirmed" : "unknown",
      ...(chinaShipmentCount === undefined ? {} : { shipmentCount: chinaShipmentCount }),
      ...(shipmentCount > 0 && chinaShipmentCount !== undefined ? { share: Number((chinaShipmentCount / shipmentCount).toFixed(2)) } : {}),
    },
    supplierCount,
    supplierConcentration,
    topProducts: productDescriptions,
    topHsCodes: hsCodes,
    opportunityScore: score.opportunityScore,
    confidence: Number((score.confidenceScore / 100).toFixed(2)),
    reasons: buildReasons({
      name,
      productDescriptions,
      shipmentCount,
      chinaShipmentCount,
      supplierConcentration,
      index,
    }),
    source: {
      provider: "importyeti",
      recordIds: [id],
      searchId: context.searchJobId,
    },
    freshness: {
      status: freshnessFromDate(latestDate),
      ...(latestDate ? { latestObservedAt: latestDate } : {}),
      refreshedAt: context.now,
    },
    sourceMode: "live",
    evidence,
  }
}

function buildLiveStrategy(
  query: string,
  maxResults: number,
  region: BuyerSearchRegion,
  buyerCount: number,
): BuyerIntelligenceStrategy {
  const input: TradeBuyerSearchInput = {
    productKeyword: query,
    synonyms: [],
    targetCountry: region.country,
    targetUsState: region.state,
    buyerType: "unknown",
    shipmentRecency: "last_12_months",
    chinaSourcingRequirement: "preferred",
    excludedTerms: ["freight forwarder", "logistics", "carrier"],
    maxResults,
  }
  const providerStrategy: SearchStrategy = {
    exactProductQuery: {
      provider: "importyeti",
      query,
      filters: {
        targetCountry: region.country,
        targetUsState: region.state ?? "all",
      },
      sourceMode: "live",
    },
    synonymQueries: [],
    hsCodeQueries: [],
    broaderCategoryQueries: [{
      provider: "importyeti",
      query: `${query} importer distributor`,
      filters: { targetCountry: region.country, targetUsState: region.state ?? "all" },
      sourceMode: "live",
    }],
    providerCallEstimate: 1,
    creditEstimate: estimateImportYetiSearchCredits(maxResults, DEFAULT_IMPORTYETI_SEARCH_CREDIT_COST_PER_10_RECORDS),
    cachedCallCount: 0,
    newCallCount: 1,
  }

  return {
    input,
    importYetiPayload: buildImportYetiSearchPayload({
      productName: query,
      productKeywords: [query],
      buyerCountries: ["US"],
      supplierCountries: ["CN"],
      limit: maxResults,
    }),
    providerStrategy,
    sourcePlan: [
      { provider: "买家信号", mode: "connected", purpose: "执行服务端买家进口记录搜索并标准化结果", expectedCalls: 1 },
      { provider: "公开网页核验", mode: "manual", purpose: "生成官网、采购页和近期信号核验查询", expectedCalls: buyerCount },
      { provider: "联系人补全", mode: "manual", purpose: "生成联系人筛选包，后续可接入联系人补全能力执行", expectedCalls: buyerCount },
      { provider: "LinkedIn 检索", mode: "manual", purpose: "生成 LinkedIn 人工搜索条件，不做未授权抓取", expectedCalls: buyerCount },
    ],
    notes: [
      "实时买家信号会先在服务端标准化，再返回 UI。",
      "联系人、公开网页与 LinkedIn 能力在合规接入前保持手动包模式。",
    ],
  }
}

function buildEnrichmentPackages(buyers: NormalizedBuyerResult[]): Record<string, BuyerEnrichmentPackage> {
  return Object.fromEntries(buyers.map((buyer) => [buyer.id ?? buyer.name, buildEnrichmentPackage(buyer)]))
}

function buildEnrichmentPackage(buyer: NormalizedBuyerResult): BuyerEnrichmentPackage {
  const recommendations = roleRecommendationsForBuyerType(buyer.buyerType)
  const productKeywords = [...buyer.productMatch.matchedKeywords, ...buyer.topProducts].slice(0, 6)
  return {
    apollo: buildApolloContactEnrichmentPayload({
      mode: "manual",
      company: {
        name: buyer.name,
        domain: buyer.domain,
        country: "US",
        website: buyer.domain,
      },
      buyerProfile: {
        productCategories: productKeywords,
        shipmentCount12m: buyer.shipmentFrequency.shipmentCount,
        latestShipmentDate: buyer.latestShipment?.observedAt,
        importEvidenceSummary: buyer.reasons[0],
      },
      searchCriteria: {
        titles: recommendations.titles,
        departments: recommendations.functions,
        seniorities: recommendations.seniority,
        maxContacts: 8,
      },
    }),
    google: buildGoogleVerificationQueryPackage({
      companyName: buyer.name,
      domain: buyer.domain,
      country: "US",
      productKeywords,
      hsCodes: buyer.topHsCodes,
      buyerSignals: ["recent imports", "supplier", "warehouse"],
    }),
    linkedin: {
      mode: "manual",
      companyName: buyer.name,
      domain: buyer.domain,
      geography: [buyer.location.city, buyer.location.state, buyer.location.country].filter(Boolean).join(", "),
      functions: recommendations.functions,
      seniority: recommendations.seniority,
      titleQuery: `("${recommendations.titles.join('" OR "')}") NOT ("assistant" OR "intern" OR "student")`,
      keywords: productKeywords,
      excludedTitles: ["assistant", "intern", "student", "recruiter"],
    },
    outreachAngle: buyer.reasons[0] ?? "Lead with verified import activity and product-fit evidence.",
  }
}

function buildLiveUsageRecord(input: {
  searchJobId: string
  requestId: string
  recordedAt: string
  responsePayload: unknown
  maxResults: number
  searchCreditCost: number
}): ProviderUsageRecord {
  const payload = asRecord(input.responsePayload)
  const requestCost = firstNumber(payload, ["requestCost", "request_cost", "creditsUsed", "credits_used"])
  const creditsRemaining = firstNumber(payload, ["creditsRemaining", "credits_remaining"])
  return {
    providerId: "importyeti",
    operation: "trade_search",
    credits: requestCost ?? estimateImportYetiSearchCredits(input.maxResults, input.searchCreditCost),
    totalCallCount: 1,
    cachedCallCount: 0,
    newCallCount: 1,
    notes: [
      creditsRemaining === undefined
        ? "ImportYeti live search completed; provider did not return remaining credits."
        : `ImportYeti live search completed; provider reports ${creditsRemaining} credits remaining.`,
    ],
    estimated: false,
    recordedAt: input.recordedAt,
    requestId: input.requestId,
    searchJobId: input.searchJobId,
  }
}

function limitRunResults(run: DemoBuyerSearchRun, maxResults: number): DemoBuyerSearchRun {
  const results = run.results.slice(0, maxResults)
  const ids = new Set(results.map((buyer) => buyer.id ?? buyer.name))
  return {
    ...run,
    results,
    enrichment: Object.fromEntries(Object.entries(run.enrichment).filter(([buyerId]) => ids.has(buyerId))),
    usage: {
      ...run.usage,
      notes: [`Demo mode returned ${results.length} buyer-intelligence records without external credits.`],
    },
  }
}

function extractProviderRecords(payload: unknown): Record<string, unknown>[] {
  const record = asRecord(payload)
  const direct = firstArray(record, ["results", "data", "companies", "buyers", "items"])
  if (direct.length > 0) return flattenProviderRows(direct)
  const nested = asRecord(record.data)
  const nestedItems = firstArray(nested, ["results", "data", "companies", "buyers", "items"])
  return flattenProviderRows(nestedItems)
}

function deriveSearchRegion(query: string, buyers: readonly NormalizedBuyerResult[]): BuyerSearchRegion {
  const firstBuyer = buyers[0]
  return {
    country: "United States",
    state: firstBuyer?.location.state ?? detectState(query),
    city: firstBuyer?.location.city,
  }
}

function detectState(query: string): string | undefined {
  const match = US_STATE_NAMES.find((state) => new RegExp(`\\b${escapeRegExp(state)}\\b`, "i").test(query))
  return match
}

function stateFromAddress(address: string | undefined): string | undefined {
  if (!address) return undefined
  return US_STATE_NAMES.find((state) => new RegExp(`\\b${escapeRegExp(state)}\\b`, "i").test(address))
}

function roleRecommendationsForBuyerType(buyerType: BuyerType): {
  titles: string[]
  functions: string[]
  seniority: string[]
} {
  if (buyerType === "retailer" || buyerType === "ecommerce") {
    return {
      titles: ["Category Manager", "Merchandising Manager", "Sourcing Manager", "Product Development Manager", "Buyer"],
      functions: ["Merchandising", "Sourcing", "Product", "Procurement"],
      seniority: ["Manager", "Director", "VP", "Owner"],
    }
  }
  if (buyerType === "manufacturer" || buyerType === "brand") {
    return {
      titles: ["Commodity Manager", "Strategic Sourcing Manager", "Supplier Development Manager", "Director of Procurement"],
      functions: ["Procurement", "Supply Chain", "Operations", "Product"],
      seniority: ["Manager", "Director", "VP"],
    }
  }
  return {
    titles: ["Purchasing Manager", "Procurement Manager", "Sourcing Manager", "Owner", "President"],
    functions: ["Procurement", "Supply Chain", "Operations"],
    seniority: ["Manager", "Director", "VP", "Owner"],
  }
}

function buildReasons(input: {
  name: string
  productDescriptions: readonly string[]
  shipmentCount: number
  chinaShipmentCount?: number
  supplierConcentration: number
  index: number
}): string[] {
  const reasons = [
    input.productDescriptions[0]
      ? `Product descriptions match ${input.productDescriptions[0]}.`
      : `${input.name} appeared in the live buyer search response.`,
    input.shipmentCount > 0
      ? `${input.shipmentCount} observed shipments in the last 12 months.`
      : "Shipment volume is unknown and should be verified before outreach.",
    input.chinaShipmentCount && input.chinaShipmentCount > 0
      ? "China sourcing is present in the observed import activity."
      : "China sourcing evidence is not confirmed yet.",
  ]
  if (input.supplierConcentration >= 0.5) reasons.push("Supplier concentration suggests a secondary-source conversation may be relevant.")
  return reasons.slice(0, Math.max(3, Math.min(4, input.index + 3)))
}

function shipmentTrend(current: number, previous: number): NormalizedBuyerResult["shipmentTrend"] {
  if (current === 0) return "unknown"
  if (previous === 0) return "new"
  if (current > previous * 1.15) return "increasing"
  if (current < previous * 0.85) return "declining"
  return "steady"
}

function freshnessFromDate(value: string | undefined): NormalizedBuyerResult["freshness"]["status"] {
  const date = Date.parse(value ?? "")
  const asOf = Date.parse(AS_OF_DATE)
  if (!Number.isFinite(date)) return "unknown"
  const ageDays = Math.max(0, Math.floor((asOf - date) / (24 * 60 * 60 * 1000)))
  if (ageDays <= 180) return "fresh"
  if (ageDays <= 545) return "aging"
  return "stale"
}

function buildImportYetiSearchUrl(env: BuyerIntelligenceProviderEnv, input: BuyerProviderSearchInput): string {
  const endpoint = env.IMPORTYETI_SEARCH_URL || `${trimTrailingSlash(env.IMPORTYETI_BASE_URL || IMPORTYETI_DEFAULT_BASE_URL)}/v1.0/powerquery/us-import/companies`
  const url = new URL(endpoint)
  setSearchParamIfMissing(url, "page_size", String(Math.max(1, Math.min(100, Math.round(input.maxResults)))))
  setSearchParamIfMissing(url, "offset", "0")
  setSearchParamIfMissing(url, "product_description", input.query)
  setSearchParamIfMissing(url, "supplier_country", "China")
  return url.toString()
}

function setSearchParamIfMissing(url: URL, key: string, value: string): void {
  if (!url.searchParams.has(key)) url.searchParams.set(key, value)
}

async function safeReadJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return {}
  }
}

function readRequestId(response: Response): string | undefined {
  return response.headers.get("x-request-id") ?? response.headers.get("request-id") ?? undefined
}

function errorCategoryForStatus(status: number): ProviderErrorCategory {
  if (status === 401) return "authentication_failed"
  if (status === 403) return "authorization_failed"
  if (status === 404) return "record_not_found"
  if (status === 408) return "timeout"
  if (status === 409) return "duplicate_request"
  if (status === 400 || status === 422) return "validation_failed"
  if (status === 402) return "credit_exhausted"
  if (status === 429) return "rate_limited"
  if (status >= 500) return "provider_unavailable"
  return "unknown_provider_error"
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = stringFromProviderValue(record[key])
    if (value) return value
  }
  return undefined
}

function firstNumber(record: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === "number" && Number.isFinite(value)) return value
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value)
  }
  return undefined
}

function firstArray(record: Record<string, unknown>, keys: readonly string[]): unknown[] {
  for (const key of keys) {
    const value = record[key]
    if (Array.isArray(value)) return value
  }
  return []
}

function uniqueStrings(values: readonly unknown[]): string[] {
  return [...new Set(values.map(stringFromProviderValue).filter((value): value is string => Boolean(value)))]
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function hasKeys(record: Record<string, unknown>): boolean {
  return Object.keys(record).length > 0
}

function flattenProviderRows(values: readonly unknown[]): Record<string, unknown>[] {
  return values.flatMap((value) => Array.isArray(value) ? value : [value]).map(asRecord).filter(hasKeys)
}

function stringFromProviderValue(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim()
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  if (Array.isArray(value)) {
    for (const item of value) {
      const clean = stringFromProviderValue(item)
      if (clean) return clean
    }
  }
  if (!value || typeof value !== "object") return undefined
  const record = asRecord(value)
  for (const key of ["key", "value", "name", "title", "website", "domain"]) {
    const clean = stringFromProviderValue(record[key])
    if (clean) return clean
  }
  return undefined
}

function normalizeImportYetiExternalId(value: string | undefined): string | undefined {
  if (!value) return undefined
  const parts = value.split("/").filter(Boolean)
  return parts[parts.length - 1] ?? value
}

function bucketCountByKey(values: readonly unknown[], targetKey: string): number | undefined {
  const target = targetKey.toLowerCase()
  for (const item of values) {
    const record = asRecord(item)
    const key = stringFromProviderValue(record.key)?.toLowerCase()
    if (key === target) return firstNumber(record, ["doc_count", "count", "total", "value"])
  }
  return undefined
}

function inferTopBucketShare(values: readonly unknown[], total: number): number {
  if (total <= 0) return 0
  const topCount = values.map((item) => firstNumber(asRecord(item), ["doc_count", "count", "total"])).filter((value): value is number => value !== undefined).sort((a, b) => b - a)[0]
  return normalizeShare(topCount === undefined ? undefined : topCount / total)
}

function normalizeBuyerType(value: string | undefined): BuyerType {
  const normalized = value?.trim().toLowerCase().replace(/[\s-]+/g, "_")
  if (normalized === "brand") return "brand"
  if (normalized === "distributor") return "distributor"
  if (normalized === "retailer") return "retailer"
  if (normalized === "wholesaler") return "wholesaler"
  if (normalized === "manufacturer") return "manufacturer"
  if (normalized === "importer") return "importer"
  if (normalized === "ecommerce" || normalized === "e_commerce") return "ecommerce"
  if (normalized === "hospitality") return "hospitality"
  if (normalized === "government") return "government"
  return "unknown"
}

function normalizeDate(value: string | undefined): string | undefined {
  if (!value) return undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T00:00:00.000Z`
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

function normalizeShare(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value > 1 ? value / 100 : value))
}

function normalizeDomain(value: string | undefined): string | undefined {
  if (!value) return undefined
  return value.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "").toLowerCase()
}

function isHsCode(value: string): boolean {
  return /^\d{2,10}$/.test(value)
}

function parseCreditCost(value: string | undefined): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_IMPORTYETI_SEARCH_CREDIT_COST_PER_10_RECORDS
}

function estimateImportYetiSearchCredits(maxResults: number, costPer10Records: number): number {
  return Math.max(1, Math.ceil(Math.max(1, maxResults) / 10)) * costPer10Records
}

function normalizeProviderName(value: string | undefined, fallback: string): string {
  return value?.trim().toLowerCase() || fallback
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "")
}

function stableHash(value: string): string {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0
  }
  return hash.toString(36)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

const US_STATE_NAMES = [
  "Alabama",
  "Alaska",
  "Arizona",
  "Arkansas",
  "California",
  "Colorado",
  "Connecticut",
  "Delaware",
  "Florida",
  "Georgia",
  "Hawaii",
  "Idaho",
  "Illinois",
  "Indiana",
  "Iowa",
  "Kansas",
  "Kentucky",
  "Louisiana",
  "Maine",
  "Maryland",
  "Massachusetts",
  "Michigan",
  "Minnesota",
  "Mississippi",
  "Missouri",
  "Montana",
  "Nebraska",
  "Nevada",
  "New Hampshire",
  "New Jersey",
  "New Mexico",
  "New York",
  "North Carolina",
  "North Dakota",
  "Ohio",
  "Oklahoma",
  "Oregon",
  "Pennsylvania",
  "Rhode Island",
  "South Carolina",
  "South Dakota",
  "Tennessee",
  "Texas",
  "Utah",
  "Vermont",
  "Virginia",
  "Washington",
  "West Virginia",
  "Wisconsin",
  "Wyoming",
]
