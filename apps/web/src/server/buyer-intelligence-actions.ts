import type {
  EvidenceClaim,
  NormalizedBuyerResult,
  ProviderUsageRecord,
} from "../lib/buyer-intelligence/contracts"
import type {
  BuyerEnrichmentPackage,
  DemoBuyerSearchRun,
} from "../lib/buyer-intelligence/demo-workflow"
import type { BuyerActionType } from "./buyer-intelligence-repository"

export interface BuyerTradeProfile {
  buyerId: string
  buyerName: string
  searchJobId: string
  sourceMode: NormalizedBuyerResult["sourceMode"]
  generatedAt: string
  tradeActivity: {
    latestShipment?: NormalizedBuyerResult["latestShipment"]
    shipmentCount12Months: number
    averagePerMonth?: number
    shipmentTrend: NormalizedBuyerResult["shipmentTrend"]
    chinaSourcing: NormalizedBuyerResult["chinaSourcing"]
    supplierCount: number
    supplierConcentration: number
  }
  products: {
    topProducts: string[]
    topHsCodes: string[]
    productMatch: NormalizedBuyerResult["productMatch"]
  }
  suppliers: {
    observedSupplierCount: number
    concentrationShare: number
    concentrationRisk: "high" | "medium" | "low" | "unknown"
  }
  recommendation: {
    opportunityScore: number
    confidence: number
    reasons: string[]
    risks: string[]
  }
  evidence: EvidenceClaim[]
}

export interface BuyerGeneratedEnrichmentPack {
  buyerId: string
  buyerName: string
  searchJobId: string
  generatedAt: string
  mode: "manual"
  apollo: BuyerEnrichmentPackage["apollo"]
  google: BuyerEnrichmentPackage["google"]
  linkedin: BuyerEnrichmentPackage["linkedin"]
  evidenceIds: string[]
  sourceMode: NormalizedBuyerResult["sourceMode"]
}

export interface BuyerGeneratedOutreach {
  buyerId: string
  buyerName: string
  searchJobId: string
  generatedAt: string
  recommendedAngle: string
  firstEmail: {
    subject: string
    body: string
  }
  linkedinInvite: string
  followUps: Array<{
    waitDays: number
    channel: "email" | "linkedin"
    message: string
  }>
  confirmedFacts: EvidenceClaim[]
  inferredContext: EvidenceClaim[]
  compliance: {
    unsupportedClaimsExcluded: true
    notes: string[]
  }
}

export function buildBuyerTradeProfile(input: {
  buyer: NormalizedBuyerResult
  run: DemoBuyerSearchRun
  generatedAt: string
}): BuyerTradeProfile {
  const buyerId = resolveBuyerId(input.buyer)
  return {
    buyerId,
    buyerName: input.buyer.name,
    searchJobId: input.run.searchJobId,
    sourceMode: input.buyer.sourceMode,
    generatedAt: input.generatedAt,
    tradeActivity: {
      latestShipment: input.buyer.latestShipment,
      shipmentCount12Months: input.buyer.shipmentFrequency.shipmentCount,
      averagePerMonth: input.buyer.shipmentFrequency.averagePerMonth,
      shipmentTrend: input.buyer.shipmentTrend,
      chinaSourcing: input.buyer.chinaSourcing,
      supplierCount: input.buyer.supplierCount,
      supplierConcentration: input.buyer.supplierConcentration,
    },
    products: {
      topProducts: input.buyer.topProducts,
      topHsCodes: input.buyer.topHsCodes,
      productMatch: input.buyer.productMatch,
    },
    suppliers: {
      observedSupplierCount: input.buyer.supplierCount,
      concentrationShare: input.buyer.supplierConcentration,
      concentrationRisk: supplierRisk(input.buyer.supplierConcentration, input.buyer.supplierCount),
    },
    recommendation: {
      opportunityScore: input.buyer.opportunityScore,
      confidence: input.buyer.confidence,
      reasons: input.buyer.reasons,
      risks: buildBuyerRisks(input.buyer),
    },
    evidence: input.buyer.evidence,
  }
}

export function buildBuyerGeneratedEnrichmentPack(input: {
  buyer: NormalizedBuyerResult
  run: DemoBuyerSearchRun
  generatedAt: string
}): BuyerGeneratedEnrichmentPack {
  const buyerId = resolveBuyerId(input.buyer)
  const enrichment = input.run.enrichment[buyerId] ?? input.run.enrichment[input.buyer.name]
  if (!enrichment) throw new Error(`No enrichment package found for buyer ${buyerId}.`)

  return {
    buyerId,
    buyerName: input.buyer.name,
    searchJobId: input.run.searchJobId,
    generatedAt: input.generatedAt,
    mode: "manual",
    apollo: enrichment.apollo,
    google: enrichment.google,
    linkedin: enrichment.linkedin,
    evidenceIds: input.buyer.evidence.map((evidence, index) => evidence.id ?? evidence.sourceRecordId ?? `evidence-${index + 1}`),
    sourceMode: input.buyer.sourceMode,
  }
}

export function buildBuyerGeneratedOutreach(input: {
  buyer: NormalizedBuyerResult
  run: DemoBuyerSearchRun
  generatedAt: string
}): BuyerGeneratedOutreach {
  const buyerId = resolveBuyerId(input.buyer)
  const enrichment = input.run.enrichment[buyerId] ?? input.run.enrichment[input.buyer.name]
  const product = input.buyer.topProducts[0] ?? input.buyer.productMatch.matchedKeywords[0] ?? input.run.interpretedProduct
  const confirmedFacts = input.buyer.evidence.filter((evidence) => evidence.assessment === "confirmed")
  const inferredContext = input.buyer.evidence.filter((evidence) => evidence.assessment === "inferred")
  const proof = input.buyer.reasons[0] ?? "your recent import activity matches our product category"
  const angle = enrichment?.outreachAngle ?? proof

  return {
    buyerId,
    buyerName: input.buyer.name,
    searchJobId: input.run.searchJobId,
    generatedAt: input.generatedAt,
    recommendedAngle: angle,
    firstEmail: {
      subject: `${input.buyer.name} - ${product} supplier option`,
      body: [
        "Hi {{firstName}},",
        "",
        `I noticed ${input.buyer.name} has recent import activity related to ${product}.`,
        `We manufacture related products in China and can support stable supply, samples, and factory-direct pricing.`,
        "",
        `The reason I thought this may be relevant: ${proof}.`,
        "",
        "Would it be useful if I sent a short catalog and pricing range for your team to review?",
      ].join("\n"),
    },
    linkedinInvite: `Hi {{firstName}}, I saw ${input.buyer.name} works with ${product}. We manufacture related products in China and may be a useful supplier option. Open to connecting?`,
    followUps: [
      {
        waitDays: 3,
        channel: "email",
        message: `Following up in case ${product} is handled by your sourcing team. I can send catalog pages, MOQ, and lead-time details.`,
      },
      {
        waitDays: 7,
        channel: "linkedin",
        message: `Quick note: ${angle}. Happy to send a two-page factory overview if useful.`,
      },
    ],
    confirmedFacts,
    inferredContext,
    compliance: {
      unsupportedClaimsExcluded: true,
      notes: [
        "Outreach uses observed import activity and product-fit evidence only.",
        "It does not claim budget, supplier replacement intent, or supplier problems without evidence.",
      ],
    },
  }
}

export function buildBuyerActionUsageRecord(input: {
  buyer: NormalizedBuyerResult
  searchJobId: string
  actionType: BuyerActionType
  recordedAt: string
  requestId?: string
}): ProviderUsageRecord {
  return {
    providerId: input.buyer.sourceMode === "live" ? input.buyer.source.provider : "buyer-intelligence-demo",
    operation: operationForAction(input.actionType),
    credits: 0,
    totalCallCount: 1,
    cachedCallCount: 1,
    newCallCount: 0,
    notes: [`Generated ${input.actionType} from existing buyer-intelligence evidence; no external provider credits consumed.`],
    estimated: false,
    recordedAt: input.recordedAt,
    requestId: input.requestId,
    searchJobId: input.searchJobId,
  }
}

export function buildBuyerEnrichmentUsageRecords(input: {
  buyer: NormalizedBuyerResult
  searchJobId: string
  recordedAt: string
  requestId?: string
}): ProviderUsageRecord[] {
  return ["apollo_enrichment", "google_query", "linkedin_query"].map((operation) => ({
    providerId: input.buyer.sourceMode === "live" ? input.buyer.source.provider : "buyer-intelligence-demo",
    operation: operation as ProviderUsageRecord["operation"],
    credits: 0,
    totalCallCount: 1,
    cachedCallCount: 1,
    newCallCount: 0,
    notes: [`Generated ${operation} package from cached buyer intelligence; no live enrichment provider called.`],
    estimated: false,
    recordedAt: input.recordedAt,
    requestId: input.requestId,
    searchJobId: input.searchJobId,
  }))
}

function operationForAction(actionType: BuyerActionType): ProviderUsageRecord["operation"] {
  if (actionType === "trade_profile") return "company_profile"
  return "contact_enrichment"
}

function buildBuyerRisks(buyer: NormalizedBuyerResult): string[] {
  return [
    buyer.confidence < 0.5 ? "Confidence is below 50%; verify identity before outreach." : "",
    buyer.freshness.status === "stale" ? "Latest observed trade evidence is stale." : "",
    buyer.buyerType === "unknown" ? "Buyer type is not fully classified." : "",
  ].filter(Boolean)
}

function supplierRisk(concentration: number, supplierCount: number): BuyerTradeProfile["suppliers"]["concentrationRisk"] {
  if (supplierCount === 0) return "unknown"
  if (concentration >= 0.6) return "high"
  if (concentration >= 0.35) return "medium"
  return "low"
}

function resolveBuyerId(buyer: NormalizedBuyerResult): string {
  return buyer.id ?? buyer.name
}
