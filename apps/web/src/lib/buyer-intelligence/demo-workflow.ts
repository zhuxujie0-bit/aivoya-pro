import type {
  EvidenceClaim,
  LeadHandoffPayload,
  NormalizedBuyerResult,
  ProviderUsageRecord,
  SearchStrategy,
  SourceMode,
  TradeBuyerSearchInput,
} from "./contracts"
import {
  buildApolloContactEnrichmentPayload,
  buildGoogleVerificationQueryPackage,
  buildImportYetiSearchPayload,
} from "./providers"
import { scoreBuyerOpportunity } from "./scoring"

export const BUYER_LEAD_POOL_STORAGE_KEY = "aivoya.buyer-intelligence.lead-pool.v1"

const AS_OF_DATE = "2026-07-22T00:00:00.000Z"

export interface BuyerLeadStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface BuyerSearchRegion {
  country: "United States"
  state?: string
  city?: string
}

export interface BuyerSearchSourcePlan {
  provider: "买家信号" | "公开网页核验" | "联系人补全" | "LinkedIn 检索"
  mode: "demo" | "manual" | "connected"
  purpose: string
  expectedCalls: number
}

export interface BuyerIntelligenceStrategy {
  input: TradeBuyerSearchInput
  importYetiPayload: ReturnType<typeof buildImportYetiSearchPayload>
  providerStrategy: SearchStrategy
  sourcePlan: BuyerSearchSourcePlan[]
  notes: string[]
}

export interface LinkedInSearchPackage {
  mode: "manual" | "connected"
  companyName: string
  domain?: string
  geography: string
  functions: string[]
  seniority: string[]
  titleQuery: string
  keywords: string[]
  excludedTitles: string[]
}

export interface BuyerEnrichmentPackage {
  apollo: ReturnType<typeof buildApolloContactEnrichmentPayload>
  google: ReturnType<typeof buildGoogleVerificationQueryPackage>
  linkedin: LinkedInSearchPackage
  outreachAngle: string
}

export interface DemoBuyerSearchRun {
  searchJobId: string
  query: string
  interpretedProduct: string
  targetRegion: BuyerSearchRegion
  strategy: BuyerIntelligenceStrategy
  results: NormalizedBuyerResult[]
  enrichment: Record<string, BuyerEnrichmentPackage>
  usage: ProviderUsageRecord
  sourceMode: SourceMode
}

export interface SavedBuyerLead {
  leadId: string
  savedAt: string
  searchJobId: string
  query: string
  buyer: NormalizedBuyerResult
  evidence: EvidenceClaim[]
  score: LeadHandoffPayload["score"]
  enrichment: BuyerEnrichmentPackage
}

type ProductFamily = "hvac" | "bearings" | "appliances" | "hardware" | "automotive"

interface BuyerSeed {
  id: string
  name: string
  legalAliases?: string[]
  domain?: string
  city: string
  state: string
  buyerType: NormalizedBuyerResult["buyerType"]
  role: string
  productTerms: string[]
  hsCodes: string[]
  productMatchScore: number
  latestShipmentDate: string
  shipmentCount12Months: number
  previousShipmentCount12Months: number
  chinaShipmentCount12Months: number
  supplierCount: number
  topSupplierShare: number
  topProducts: string[]
  topReasons: [string, string, string]
  outreachAngle: string
  contactability: { decisionMakerContacts: number; verifiedEmails: number }
  employees: string
  revenue: string
  intro: string
}

interface ProductScenario {
  family: ProductFamily
  interpretedProduct: string
  productKeyword: string
  synonyms: string[]
  hsCodes: string[]
  buyerType: NormalizedBuyerResult["buyerType"]
  recommendedTitles: string[]
  recommendedFunctions: string[]
  recommendedSeniority: string[]
  seeds: BuyerSeed[]
}

export function runDemoBuyerSearch(query: string): DemoBuyerSearchRun {
  const normalizedQuery = normalizeQuery(query)
  const scenario = selectScenario(normalizedQuery)
  const targetRegion = detectRegion(normalizedQuery)
  const searchJobId = `buyer-search-${stableHash(`${scenario.family}:${normalizedQuery}`)}`
  const scopedSeeds = selectSeedsForRegion(scenario.seeds, targetRegion)
  const buyers = scopedSeeds.map((seed) => toBuyerResult(seed, scenario, searchJobId))
  const usage = buildUsageRecord(searchJobId, buyers.length)
  const input: TradeBuyerSearchInput = {
    searchJobId,
    productKeyword: scenario.productKeyword,
    synonyms: scenario.synonyms,
    hsCode: scenario.hsCodes[0],
    targetCountry: "United States",
    targetUsState: targetRegion.state,
    buyerType: scenario.buyerType,
    shipmentRecency: "last_12_months",
    minimumShipmentFrequency: 3,
    chinaSourcingRequirement: "preferred",
    supplierConcentrationThreshold: 0.35,
    companySizePreference: "any",
    excludedTerms: ["freight forwarder", "logistics", "carrier"],
    maxResults: 20,
  }
  const strategy = buildStrategy(input, scenario, targetRegion, buyers.length)
  const enrichment = Object.fromEntries(
    buyers.map((buyer) => [buyer.id ?? buyer.name, buildEnrichmentPackage(buyer, scenario)]),
  )

  return {
    searchJobId,
    query,
    interpretedProduct: scenario.interpretedProduct,
    targetRegion,
    strategy,
    results: buyers,
    enrichment,
    usage,
    sourceMode: "mock",
  }
}

export function saveBuyerToLeadPool(input: {
  run: DemoBuyerSearchRun
  buyerId: string
  storage?: BuyerLeadStorage | null
  savedAt?: string
}): SavedBuyerLead {
  const buyer = input.run.results.find((candidate) => candidate.id === input.buyerId)
  if (!buyer) throw new Error(`Buyer ${input.buyerId} was not found in search ${input.run.searchJobId}.`)

  const storage = input.storage ?? getBrowserStorage()
  const existing = storage ? getSavedBuyerLeads(storage) : []
  const existingLead = existing.find((lead) => sameBuyer(lead.buyer, buyer))
  if (existingLead) return existingLead

  const lead: SavedBuyerLead = {
    leadId: `buyer-intel-${buyer.id ?? stableHash(buyer.name)}`,
    savedAt: input.savedAt ?? new Date().toISOString(),
    searchJobId: input.run.searchJobId,
    query: input.run.query,
    buyer,
    evidence: buyer.evidence,
    score: {
      opportunityScore: buyer.opportunityScore,
      confidence: buyer.confidence,
      reasons: buyer.reasons,
    },
    enrichment: input.run.enrichment[buyer.id ?? buyer.name],
  }

  if (storage) {
    storage.setItem(BUYER_LEAD_POOL_STORAGE_KEY, JSON.stringify([lead, ...existing]))
  }
  return lead
}

export function getSavedBuyerLeads(storage: BuyerLeadStorage | null = getBrowserStorage()): SavedBuyerLead[] {
  if (!storage) return []
  const raw = storage.getItem(BUYER_LEAD_POOL_STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isSavedBuyerLead)
  } catch {
    return []
  }
}

export function clearSavedBuyerLeads(storage: BuyerLeadStorage | null = getBrowserStorage()): void {
  storage?.removeItem(BUYER_LEAD_POOL_STORAGE_KEY)
}

function buildStrategy(
  input: TradeBuyerSearchInput,
  scenario: ProductScenario,
  region: BuyerSearchRegion,
  buyerCount: number,
): BuyerIntelligenceStrategy {
  const importYetiPayload = buildImportYetiSearchPayload({
    productName: scenario.productKeyword,
    productKeywords: [scenario.productKeyword, ...scenario.synonyms],
    hsCodes: scenario.hsCodes,
    buyerCountries: ["US"],
    supplierCountries: ["CN"],
    limit: 20,
  })
  const providerCallEstimate = 4
  const cachedCallCount = 0
  const newCallCount = 4
  return {
    input,
    importYetiPayload,
    providerStrategy: {
      exactProductQuery: {
        provider: "importyeti",
        query: scenario.productKeyword,
        filters: {
          targetCountry: region.country,
          targetUsState: region.state ?? "all",
          buyerType: scenario.buyerType,
          minShipmentFrequency: 3,
        },
        sourceMode: "mock",
      },
      synonymQueries: scenario.synonyms.map((synonym) => ({
        provider: "importyeti",
        query: synonym,
        filters: { targetCountry: region.country, targetUsState: region.state ?? "all" },
        sourceMode: "mock",
      })),
      hsCodeQueries: scenario.hsCodes.map((hsCode) => ({
        provider: "importyeti",
        query: hsCode,
        filters: { targetCountry: region.country, supplierCountry: "CN" },
        sourceMode: "mock",
      })),
      broaderCategoryQueries: [{
        provider: "importyeti",
        query: `${scenario.productKeyword} importer distributor`,
        filters: { targetCountry: region.country, targetUsState: region.state ?? "all" },
        sourceMode: "mock",
      }],
      providerCallEstimate,
      creditEstimate: 0.2,
      cachedCallCount,
      newCallCount,
    },
    sourcePlan: [
      { provider: "买家信号", mode: "demo", purpose: "验证美国买家的进口记录、采购品类和供应商集中度", expectedCalls: 1 },
      { provider: "公开网页核验", mode: "manual", purpose: "生成官网、采购页和近期信号核验查询", expectedCalls: buyerCount },
      { provider: "联系人补全", mode: "manual", purpose: "生成联系人筛选包，后续可接入联系人补全能力执行", expectedCalls: buyerCount },
      { provider: "LinkedIn 检索", mode: "manual", purpose: "生成 LinkedIn 人工搜索条件，不做未授权抓取", expectedCalls: buyerCount },
    ],
    notes: [
      "演示模式使用同一套买家情报服务；接入实时买家信号后替换数据来源，不需要改前端。",
      "当前结果会按产品、地区、进口活动和中国采购证据生成，不会固定回退到汽车行业。",
    ],
  }
}

function toBuyerResult(seed: BuyerSeed, scenario: ProductScenario, searchJobId: string): NormalizedBuyerResult {
  const evidenceId = `${seed.id}-trade-summary`
  const latest = `${seed.latestShipmentDate}T00:00:00.000Z`
  const score = scoreBuyerOpportunity({
    asOfDate: AS_OF_DATE,
    productCompatibility: {
      scoreRatio: seed.productMatchScore / 100,
      matchedTerms: seed.productTerms,
      matchedHsCodes: seed.hsCodes,
      evidenceRefs: [{ source: "demo", id: evidenceId }],
    },
    shipments: {
      latestShipmentDate: latest,
      shipmentCount12Months: seed.shipmentCount12Months,
      previousShipmentCount12Months: seed.previousShipmentCount12Months,
      chinaShipmentCount12Months: seed.chinaShipmentCount12Months,
      totalShipmentCount12Months: seed.shipmentCount12Months,
      evidenceRefs: [{ source: "demo", id: evidenceId }],
    },
    supplierConcentration: {
      topSupplierShare: seed.topSupplierShare,
      supplierCount: seed.supplierCount,
      evidenceRefs: [{ source: "demo", id: evidenceId }],
    },
    buyerType: {
      type: seed.buyerType,
      isTargetType: true,
      evidenceRefs: [{ source: "demo", id: `${seed.id}-classification` }],
    },
    googleVerification: {
      identityVerified: true,
      domainVerified: Boolean(seed.domain),
      activeWebsite: true,
      evidenceRefs: [{ source: "google", id: `${seed.id}-google-package` }],
    },
    apolloContactability: {
      decisionMakerContacts: seed.contactability.decisionMakerContacts,
      verifiedEmails: seed.contactability.verifiedEmails,
      evidenceRefs: [{ source: "apollo", id: `${seed.id}-apollo-package` }],
    },
  })
  const trend = seed.shipmentCount12Months > seed.previousShipmentCount12Months
    ? "increasing"
    : seed.shipmentCount12Months === seed.previousShipmentCount12Months
      ? "steady"
      : "declining"
  const evidence: EvidenceClaim[] = [
    {
      id: evidenceId,
      claim: `Demo buyer-signal records show ${seed.shipmentCount12Months} matching shipments in the last 12 months.`,
      source: "trade_record",
      sourceRecordId: `demo-importyeti-${seed.id}`,
      observedAt: latest,
      confidence: 0.86,
      assessment: "confirmed",
    },
    {
      id: `${seed.id}-classification`,
      claim: `${seed.name} is classified as a ${seed.buyerType} for ${scenario.productKeyword}.`,
      source: "ai_inference",
      sourceRecordId: `demo-classification-${seed.id}`,
      observedAt: AS_OF_DATE,
      confidence: 0.78,
      assessment: "inferred",
    },
  ]

  return {
    id: seed.id,
    externalIds: { importyeti: `demo-importyeti-${seed.id}` },
    name: seed.name,
    legalAliases: seed.legalAliases ?? [],
    domain: seed.domain,
    location: { country: "United States", state: seed.state, city: seed.city },
    buyerType: seed.buyerType,
    productMatch: {
      score: seed.productMatchScore,
      matchedKeywords: seed.productTerms,
      matchedHsCodes: seed.hsCodes,
      method: "keyword",
      explanation: `Matches ${scenario.productKeyword} through shipment descriptions and buyer category.`,
    },
    latestShipment: {
      observedAt: latest,
      originCountry: "China",
      productDescription: seed.topProducts[0],
      hsCode: seed.hsCodes[0],
      sourceRecordId: `demo-importyeti-${seed.id}`,
    },
    shipmentFrequency: {
      period: "last_12_months",
      shipmentCount: seed.shipmentCount12Months,
      averagePerMonth: Number((seed.shipmentCount12Months / 12).toFixed(1)),
    },
    shipmentTrend: trend,
    chinaSourcing: {
      status: seed.chinaShipmentCount12Months > 0 ? "confirmed" : "not_found",
      shipmentCount: seed.chinaShipmentCount12Months,
      share: seed.shipmentCount12Months === 0 ? 0 : Number((seed.chinaShipmentCount12Months / seed.shipmentCount12Months).toFixed(2)),
    },
    supplierCount: seed.supplierCount,
    supplierConcentration: seed.topSupplierShare,
    topProducts: seed.topProducts,
    topHsCodes: seed.hsCodes,
    opportunityScore: score.opportunityScore,
    confidence: Number((score.confidenceScore / 100).toFixed(2)),
    reasons: seed.topReasons,
    source: {
      provider: "importyeti-demo",
      recordIds: [`demo-importyeti-${seed.id}`],
      searchId: searchJobId,
    },
    freshness: {
      status: "fresh",
      latestObservedAt: latest,
      refreshedAt: AS_OF_DATE,
    },
    sourceMode: "mock",
    evidence,
  }
}

function buildEnrichmentPackage(buyer: NormalizedBuyerResult, scenario: ProductScenario): BuyerEnrichmentPackage {
  const productKeywords = [...buyer.productMatch.matchedKeywords, ...buyer.topProducts].slice(0, 6)
  const titleQuery = `("${scenario.recommendedTitles.join('" OR "')}") NOT ("assistant" OR "intern" OR "student")`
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
        titles: scenario.recommendedTitles,
        departments: scenario.recommendedFunctions,
        seniorities: scenario.recommendedSeniority,
        maxContacts: 8,
      },
    }),
    google: buildGoogleVerificationQueryPackage({
      companyName: buyer.name,
      domain: buyer.domain,
      country: "US",
      productKeywords,
      hsCodes: buyer.topHsCodes,
      buyerSignals: ["recent imports", "new warehouse", "supplier"],
    }),
    linkedin: {
      mode: "manual",
      companyName: buyer.name,
      domain: buyer.domain,
      geography: [buyer.location.city, buyer.location.state, buyer.location.country].filter(Boolean).join(", "),
      functions: scenario.recommendedFunctions,
      seniority: scenario.recommendedSeniority,
      titleQuery,
      keywords: productKeywords,
      excludedTitles: ["assistant", "intern", "student", "recruiter"],
    },
    outreachAngle: buyer.reasons[0] ?? "Use verified import activity as the opening reason.",
  }
}

function buildUsageRecord(searchJobId: string, resultCount: number): ProviderUsageRecord {
  return {
    providerId: "importyeti-demo",
    operation: "trade_search",
    credits: 0,
    totalCallCount: 1,
    cachedCallCount: 0,
    newCallCount: 1,
    notes: [`Demo mode returned ${resultCount} buyer-intelligence records without external credits.`],
    estimated: false,
    recordedAt: AS_OF_DATE,
    requestId: `demo-${searchJobId}`,
    searchJobId,
  }
}

function selectScenario(query: string): ProductScenario {
  if (/\b(hvac|air conditioner|air conditioning|heating|ventilation|climate)\b|空调|暖通/i.test(query)) return SCENARIOS.hvac
  if (/\b(bearing|bearings|power transmission|motion control)\b|轴承/i.test(query)) return SCENARIOS.bearings
  if (/\b(appliance|home goods|kitchen|storage box|household)\b|家电|收纳|厨房/i.test(query)) return SCENARIOS.appliances
  if (/\b(fastener|hardware|bolt|screw|industrial supplies)\b|紧固|螺丝|五金/i.test(query)) return SCENARIOS.hardware
  return SCENARIOS.automotive
}

function detectRegion(query: string): BuyerSearchRegion {
  const match = US_REGIONS.find((region) => region.patterns.some((pattern) => pattern.test(query)))
  return { country: "United States", state: match?.state, city: match?.city }
}

function selectSeedsForRegion(seeds: BuyerSeed[], region: BuyerSearchRegion): BuyerSeed[] {
  const stateMatches = region.state ? seeds.filter((seed) => seed.state === region.state) : []
  const selected = stateMatches.length > 0 ? stateMatches : seeds
  return selected
    .sort((left, right) => right.productMatchScore - left.productMatchScore || right.shipmentCount12Months - left.shipmentCount12Months)
    .slice(0, 8)
}

function sameBuyer(left: NormalizedBuyerResult, right: NormalizedBuyerResult): boolean {
  if (left.id && right.id && left.id === right.id) return true
  if (left.domain && right.domain && left.domain === right.domain) return true
  return left.name.trim().toLowerCase() === right.name.trim().toLowerCase()
}

function isSavedBuyerLead(value: unknown): value is SavedBuyerLead {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return typeof record.leadId === "string"
    && typeof record.searchJobId === "string"
    && typeof record.buyer === "object"
    && typeof record.score === "object"
    && typeof record.enrichment === "object"
}

function getBrowserStorage(): BuyerLeadStorage | null {
  if (typeof window === "undefined") return null
  return window.localStorage
}

function normalizeQuery(query: string): string {
  return query.trim().replace(/\s+/g, " ").toLowerCase()
}

function stableHash(value: string): string {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0
  }
  return hash.toString(36)
}

const US_REGIONS: Array<{ state: string; city?: string; patterns: RegExp[] }> = [
  { state: "Arkansas", city: "Little Rock", patterns: [/\barkansas\b/i, /\blittle rock\b/i] },
  { state: "California", patterns: [/\bcalifornia\b/i, /\blos angeles\b/i, /\bsan diego\b/i, /\bsan jose\b/i] },
  { state: "Ohio", patterns: [/\bohio\b/i, /\bcleveland\b/i, /\bakron\b/i, /\bcincinnati\b/i] },
  { state: "Texas", patterns: [/\btexas\b/i, /\bdallas\b/i, /\bhouston\b/i, /\baustin\b/i] },
  { state: "Michigan", patterns: [/\bmichigan\b/i, /\bdetroit\b/i, /\bkalamazoo\b/i] },
  { state: "Florida", patterns: [/\bflorida\b/i, /\bmiami\b/i, /\borlando\b/i] },
  { state: "Illinois", patterns: [/\billinois\b/i, /\bchicago\b/i] },
]

const SCENARIOS: Record<ProductFamily, ProductScenario> = {
  hvac: {
    family: "hvac",
    interpretedProduct: "HVAC and air-conditioning distribution",
    productKeyword: "HVAC replacement parts",
    synonyms: ["air-conditioning components", "refrigeration parts", "climate control supply"],
    hsCodes: ["841590", "841510"],
    buyerType: "distributor",
    recommendedTitles: ["Procurement Manager", "Purchasing Manager", "Operations Manager", "Owner"],
    recommendedFunctions: ["Procurement", "Operations", "Supply Chain"],
    recommendedSeniority: ["Manager", "Director", "Owner"],
    seeds: [
      buyer("hvac-ar-1", "Arkansas Air Systems Supply", "Little Rock", "Arkansas", "arkansasair.com", "HVAC distributor", ["HVAC replacement parts", "air conditioning components"], ["Imported HVAC replacement kits 18 times in the last year", "China sourcing confirmed on condenser and fan parts", "Owner-led distributor with reachable procurement path"], "Use import continuity and replacement-part availability as the opening.", 94, 18, 12, 14, 4, 0.52),
      buyer("hvac-ar-2", "Natural State HVAC Wholesale", "North Little Rock", "Arkansas", "naturalstatehvac.com", "regional HVAC wholesaler", ["refrigeration parts", "HVAC controls"], ["Recent import records match refrigeration and control assemblies", "Supplier concentration suggests backup supplier need", "Serves contractors across central Arkansas"], "Lead with faster replenishment for contractor-heavy demand.", 91, 14, 10, 11, 3, 0.61),
      buyer("hvac-ar-3", "Delta Mechanical Supply", "Little Rock", "Arkansas", "deltamechanicalsupply.com", "mechanical supply distributor", ["climate control supply", "HVAC hardware"], ["Recurring China-origin HVAC hardware shipments", "Mid-size distributor likely buys through owner or operations", "Product vocabulary matches climate control supply"], "Position as a secondary source for high-turnover components.", 88, 11, 9, 8, 3, 0.49),
      buyer("hvac-ar-4", "Ozark Refrigeration Parts", "Conway", "Arkansas", "ozarkrefrigerationparts.com", "refrigeration parts distributor", ["HVAC refrigeration parts", "compressor accessories"], ["Latest matching shipment observed within 60 days", "Imports refrigeration accessories from China", "Regional buyer likely values stable MOQ and lead time"], "Open with small-batch replenishment and catalog coverage.", 86, 9, 5, 7, 2, 0.66),
      buyer("hvac-ar-5", "Central Arkansas Climate Supply", "Benton", "Arkansas", "centralarclimate.com", "HVAC supply house", ["HVAC replacement parts", "HVAC fan motor brackets"], ["Shipment descriptions match HVAC replacement components", "China sourcing is present but supplier base is narrow", "Local supply house can be reached through owner or branch manager"], "Offer fast quote turnaround for seasonal replacement demand.", 84, 8, 6, 6, 2, 0.58),
      buyer("hvac-ca-1", "Pacific HVAC Distribution", "Los Angeles", "California", "pacifichvacdist.com", "HVAC distributor", ["HVAC replacement parts", "air-conditioning components"], ["High-frequency imports of HVAC service parts", "Multiple China-origin suppliers indicate category familiarity", "California contractor network creates repeat demand"], "Lead with inventory backup for high-volume service parts.", 93, 24, 18, 19, 5, 0.38),
      buyer("hvac-ca-2", "Golden State Mechanical Supply", "Fresno", "California", "gsmechanicalsupply.com", "mechanical supply distributor", ["refrigeration parts", "climate control supply"], ["Matching shipments increased versus prior year", "Procurement path likely sits with operations leadership", "Website category aligns with HVAC replacement supply"], "Use shipment growth and faster China production cycles.", 89, 16, 11, 13, 4, 0.46),
    ],
  },
  bearings: {
    family: "bearings",
    interpretedProduct: "Industrial bearings and power-transmission distribution",
    productKeyword: "industrial bearings",
    synonyms: ["power transmission components", "motion control parts", "roller bearings"],
    hsCodes: ["848210", "848220"],
    buyerType: "distributor",
    recommendedTitles: ["Procurement Manager", "Sourcing Manager", "Purchasing Manager", "Product Manager", "Owner"],
    recommendedFunctions: ["Procurement", "Supply Chain", "Product"],
    recommendedSeniority: ["Manager", "Director", "Owner"],
    seeds: [
      buyer("bearing-oh-1", "Buckeye Bearing & Power Transmission", "Cleveland", "Ohio", "buckeyebearing.com", "bearing distributor", ["industrial bearings", "power transmission components"], ["Imported matching bearing assemblies 21 times in 12 months", "China sourcing confirmed on roller bearing categories", "Distributor product line aligns with OEM and MRO buyers"], "Lead with quality consistency and replacement stock reliability.", 95, 21, 15, 17, 4, 0.44),
      buyer("bearing-oh-2", "Midwest Motion Components", "Akron", "Ohio", "midwestmotioncomponents.com", "motion control distributor", ["motion control parts", "roller bearings"], ["Shipment trend is growing in motion-control parts", "Supplier concentration indicates room for backup sourcing", "Ohio industrial base creates recurring MRO demand"], "Open with secondary-source resilience and short lead times.", 90, 15, 10, 12, 3, 0.57),
      buyer("bearing-oh-3", "Cincinnati Drive Components", "Cincinnati", "Ohio", "cincinnatidriveparts.com", "power transmission distributor", ["power transmission components", "industrial bearings"], ["Recent imports include bearing and drive components", "China-origin sourcing exists in current records", "Target titles map to purchasing and product management"], "Position catalog breadth for MRO replenishment.", 87, 12, 9, 9, 3, 0.5),
      buyer("bearing-oh-4", "Great Lakes MRO Distribution", "Toledo", "Ohio", "greatlakesmro.com", "industrial MRO distributor", ["roller bearings", "industrial supplies"], ["Imports relevant bearing-adjacent MRO parts", "Buyer is reachable through branch operations", "Shipment recency supports active purchasing"], "Lead with dependable stock and mixed-cart consolidation.", 83, 7, 5, 5, 2, 0.62),
      buyer("bearing-ca-1", "Sierra Bearing Supply", "San Jose", "California", "sierrabearing.com", "bearing distributor", ["industrial bearings", "precision bearings"], ["Precision bearing imports match the factory product family", "Recent China sourcing reduces onboarding friction", "Product manager persona likely influences SKU selection"], "Use precision tolerance and sample-pack offer.", 88, 13, 9, 10, 3, 0.41),
    ],
  },
  appliances: {
    family: "appliances",
    interpretedProduct: "Small household appliance and home-goods buyers",
    productKeyword: "small household appliances",
    synonyms: ["home appliance imports", "kitchen appliance products", "home storage products"],
    hsCodes: ["850980", "392490"],
    buyerType: "importer",
    recommendedTitles: ["Category Manager", "Sourcing Manager", "Product Development Manager", "Owner"],
    recommendedFunctions: ["Sourcing", "Product", "Merchandising", "Procurement"],
    recommendedSeniority: ["Manager", "Director", "VP", "Owner"],
    seeds: [
      buyer("appliance-ca-1", "West Coast Home Goods Import", "Los Angeles", "California", "westcoasthomegoods.com", "home-goods importer", ["small household appliances", "home storage products"], ["Imports matching home goods categories from China", "Retail and private-label buyer profile fits OEM/ODM offers", "Category team can be found through contact and professional-network enrichment"], "Lead with private-label speed, packaging options, and MOQ flexibility.", 92, 19, 13, 18, 5, 0.36),
      buyer("appliance-ca-2", "Pacific Appliance Supply", "Anaheim", "California", "pacificappliancesupply.com", "appliance distributor", ["kitchen appliance products", "replacement appliance parts"], ["Recent appliance-category shipments are active", "China sourcing is confirmed across multiple product lines", "Distributor likely responds to catalog and pricing comparisons"], "Open with catalog fit and sample-ready SKUs.", 90, 17, 12, 14, 4, 0.47),
      buyer("appliance-ca-3", "CalHome Kitchen Products", "Irvine", "California", "calhomekitchen.com", "kitchen products importer", ["small household appliances", "kitchen appliance products"], ["Product line fits compact appliances and kitchen accessories", "Supplier base is concentrated enough for backup sourcing", "California importer likely evaluates ODM capability"], "Use ODM customization and fast packaging proofing.", 87, 11, 8, 10, 3, 0.63),
      buyer("appliance-ca-4", "Urban Living Imports", "Oakland", "California", "urbanlivingimports.com", "home-goods importer", ["home storage products", "household appliance accessories"], ["Imports household and storage products from China", "Buyer profile fits factories with mixed product catalogues", "Recent shipments indicate current category demand"], "Lead with assortment expansion and factory-direct replenishment.", 84, 9, 6, 8, 3, 0.54),
      buyer("appliance-tx-1", "Lone Star Home Products", "Dallas", "Texas", "lonestarhomeproducts.com", "home products distributor", ["small household appliances", "home storage products"], ["Texas distributor imports matching household goods", "Procurement titles likely exist in contact enrichment", "Current import cadence supports near-term outreach"], "Open with replenishment speed and low-MOQ test orders.", 85, 10, 7, 7, 2, 0.58),
    ],
  },
  hardware: {
    family: "hardware",
    interpretedProduct: "Industrial hardware and fastener distribution",
    productKeyword: "industrial fasteners",
    synonyms: ["hardware supplies", "bolts and screws", "metal stamping hardware"],
    hsCodes: ["731815", "731816"],
    buyerType: "wholesaler",
    recommendedTitles: ["Purchasing Manager", "Commodity Manager", "Sourcing Manager", "Owner"],
    recommendedFunctions: ["Procurement", "Supply Chain", "Operations"],
    recommendedSeniority: ["Manager", "Director", "Owner"],
    seeds: [
      buyer("hardware-il-1", "Chicago Industrial Hardware", "Chicago", "Illinois", "chicagoindustrialhardware.com", "hardware wholesaler", ["industrial fasteners", "bolts and screws"], ["High-frequency imports in fastener HS codes", "China sourcing is confirmed and current", "Wholesaler profile fits recurring replenishment"], "Lead with stable plating quality and mixed-container pricing.", 91, 20, 14, 17, 4, 0.48),
      buyer("hardware-ca-1", "Coastal Fastener Supply", "Long Beach", "California", "coastalfastener.com", "fastener distributor", ["industrial fasteners", "metal stamping hardware"], ["Recent import records match bolts and industrial hardware", "Port-adjacent distributor likely buys containerized supply", "Supplier concentration suggests backup supplier opportunity"], "Use port proximity and container consolidation as the angle.", 88, 13, 8, 10, 3, 0.59),
      buyer("hardware-tx-1", "Texas Plant Maintenance Supply", "Houston", "Texas", "txplantsupply.com", "industrial supply distributor", ["hardware supplies", "industrial fasteners"], ["Imports industrial hardware used by plant maintenance buyers", "Active shipment cadence suggests ongoing demand", "Owner or branch manager is likely reachable"], "Open with MRO stock reliability and quick reorder support.", 84, 8, 6, 5, 2, 0.55),
    ],
  },
  automotive: {
    family: "automotive",
    interpretedProduct: "Automotive parts buyers and distributors",
    productKeyword: "automotive replacement parts",
    synonyms: ["auto parts importer", "suspension components", "brake and chassis parts"],
    hsCodes: ["870899", "870829"],
    buyerType: "distributor",
    recommendedTitles: ["Purchasing Manager", "Sourcing Manager", "Procurement Manager", "Owner"],
    recommendedFunctions: ["Procurement", "Supply Chain", "Product"],
    recommendedSeniority: ["Manager", "Director", "Owner"],
    seeds: [
      buyer("auto-mi-1", "Great Lakes Auto Parts Distribution", "Detroit", "Michigan", "greatlakesautoparts.com", "automotive parts distributor", ["automotive replacement parts", "suspension components"], ["Imports automotive components from China regularly", "Product vocabulary matches chassis and replacement parts", "Distributor likely evaluates alternative factory supply"], "Lead with tested replacement parts and supplier diversification.", 94, 23, 15, 18, 4, 0.42),
      buyer("auto-ca-1", "Pacific Chassis Supply", "Ontario", "California", "pacificchassis.com", "automotive distributor", ["brake and chassis parts", "suspension components"], ["Recent chassis-part imports are active", "China sourcing is confirmed", "California warehouse buyer can move fast on samples"], "Open with fitment coverage and landed-cost savings.", 89, 15, 11, 13, 3, 0.51),
      buyer("auto-fl-1", "Southeast Aftermarket Parts", "Orlando", "Florida", "southeastaftermarketparts.com", "aftermarket distributor", ["auto parts importer", "automotive replacement parts"], ["Imports aftermarket replacement parts from China", "Supplier base is narrow", "Purchasing manager persona is likely reachable"], "Use backup supply and fast quote response.", 86, 10, 7, 8, 2, 0.64),
    ],
  },
}

function buyer(
  id: string,
  name: string,
  city: string,
  state: string,
  domain: string,
  role: string,
  productTerms: string[],
  topReasons: [string, string, string],
  outreachAngle: string,
  productMatchScore: number,
  shipmentCount12Months: number,
  previousShipmentCount12Months: number,
  chinaShipmentCount12Months: number,
  supplierCount: number,
  topSupplierShare: number,
): BuyerSeed {
  return {
    id,
    name,
    legalAliases: [`${name} Inc`],
    domain,
    city,
    state,
    buyerType: role.includes("importer") ? "importer" : role.includes("wholesaler") ? "wholesaler" : "distributor",
    role,
    productTerms,
    hsCodes: productTerms.some((term) => /bearing|motion/i.test(term))
      ? ["848210"]
      : productTerms.some((term) => /hvac|air|refrigeration|climate/i.test(term))
        ? ["841590"]
        : productTerms.some((term) => /appliance|home|kitchen|storage/i.test(term))
          ? ["850980"]
          : productTerms.some((term) => /fastener|screw|hardware/i.test(term))
            ? ["731815"]
            : ["870899"],
    productMatchScore,
    latestShipmentDate: "2026-06-18",
    shipmentCount12Months,
    previousShipmentCount12Months,
    chinaShipmentCount12Months,
    supplierCount,
    topSupplierShare,
    topProducts: productTerms,
    topReasons,
    outreachAngle,
    contactability: {
      decisionMakerContacts: 3,
      verifiedEmails: productMatchScore >= 88 ? 2 : 1,
    },
    employees: shipmentCount12Months >= 18 ? "80-250 人" : "25-120 人",
    revenue: shipmentCount12Months >= 18 ? "$25M-$80M" : "$8M-$35M",
    intro: `${name} is a ${role} in ${city}, ${state} with recent demo trade evidence matching ${productTerms[0]}.`,
  }
}
