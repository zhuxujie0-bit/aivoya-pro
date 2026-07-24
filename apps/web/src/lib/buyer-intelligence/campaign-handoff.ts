import type { ChannelKey } from "@/data/mock"
import type { EvidenceClaim, LeadHandoffPayload, NormalizedBuyerResult } from "./contracts"
import type { BuyerEnrichmentPackage, BuyerLeadStorage, DemoBuyerSearchRun } from "./demo-workflow"

export const BUYER_CAMPAIGN_HANDOFF_STORAGE_KEY = "aivoya.buyer-intelligence.campaign-handoffs.v1"

export interface BuyerCampaignHandoff {
  id: string
  createdAt: string
  searchJobId: string
  query: string
  buyer: NormalizedBuyerResult
  evidence: EvidenceClaim[]
  score: LeadHandoffPayload["score"]
  enrichment: BuyerEnrichmentPackage
  campaignDraft: BuyerCampaignDraft
}

export interface BuyerCampaignDraft {
  name: string
  audienceLabel: string
  channels: readonly ChannelKey[]
  recommendedAngle: string
  firstEmail: {
    subject: string
    body: string
  }
  linkedinInvite: string
  followUps: readonly {
    waitDays: number
    channel: ChannelKey
    message: string
  }[]
}

export function saveBuyerCampaignHandoff(input: {
  run: DemoBuyerSearchRun
  buyerId: string
  storage?: BuyerLeadStorage | null
  createdAt?: string
}): BuyerCampaignHandoff {
  const buyer = input.run.results.find((candidate) => candidate.id === input.buyerId)
  if (!buyer) throw new Error(`Buyer ${input.buyerId} was not found in search ${input.run.searchJobId}.`)

  const storage = input.storage ?? getBrowserStorage()
  const existing = storage ? getBuyerCampaignHandoffs(storage) : []
  const current = existing.find((handoff) => sameBuyer(handoff.buyer, buyer))
  if (current) return current

  const enrichment = input.run.enrichment[buyer.id ?? buyer.name]
  const handoff: BuyerCampaignHandoff = {
    id: `campaign-handoff-${buyer.id ?? stableHash(buyer.name)}`,
    createdAt: input.createdAt ?? new Date().toISOString(),
    searchJobId: input.run.searchJobId,
    query: input.run.query,
    buyer,
    evidence: buyer.evidence,
    score: {
      opportunityScore: buyer.opportunityScore,
      confidence: buyer.confidence,
      reasons: buyer.reasons,
    },
    enrichment,
    campaignDraft: buildCampaignDraft(buyer, enrichment),
  }

  if (storage) {
    storage.setItem(BUYER_CAMPAIGN_HANDOFF_STORAGE_KEY, JSON.stringify([handoff, ...existing]))
  }
  return handoff
}

export function getBuyerCampaignHandoffs(storage: BuyerLeadStorage | null = getBrowserStorage()): BuyerCampaignHandoff[] {
  if (!storage) return []
  const raw = storage.getItem(BUYER_CAMPAIGN_HANDOFF_STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isBuyerCampaignHandoff)
  } catch {
    return []
  }
}

export function removeBuyerCampaignHandoff(input: {
  handoffId: string
  storage?: BuyerLeadStorage | null
}): BuyerCampaignHandoff[] {
  const storage = input.storage ?? getBrowserStorage()
  if (!storage) return []
  const remaining = getBuyerCampaignHandoffs(storage).filter((handoff) => handoff.id !== input.handoffId)
  storage.setItem(BUYER_CAMPAIGN_HANDOFF_STORAGE_KEY, JSON.stringify(remaining))
  return remaining
}

function buildCampaignDraft(buyer: NormalizedBuyerResult, enrichment: BuyerEnrichmentPackage): BuyerCampaignDraft {
  const product = buyer.topProducts[0] ?? buyer.productMatch.matchedKeywords[0] ?? "target products"
  const proof = buyer.reasons[0] ?? "your recent import activity matches our supply category"
  const angle = enrichment.outreachAngle || proof
  const city = buyer.location.city ? `${buyer.location.city}, ` : ""
  const state = buyer.location.state ?? buyer.location.country

  return {
    name: `${buyer.name} · 买家情报触达`,
    audienceLabel: `${city}${state} · ${buyerTypeLabel(buyer.buyerType)} · ${buyer.shipmentFrequency.shipmentCount} 次近 12 月匹配进口`,
    channels: ["email", "linkedin"],
    recommendedAngle: angle,
    firstEmail: {
      subject: `${buyer.name} - ${product} supplier option`,
      body: [
        `Hi {{firstName}},`,
        "",
        `I noticed ${buyer.name} has recent import activity around ${product}. We manufacture related products in China and can support stable supply, sampling, and factory-direct pricing.`,
        "",
        `The reason I thought this may be relevant: ${proof}.`,
        "",
        "Would it be useful if I sent a short catalog and pricing range for your team to review?",
      ].join("\n"),
    },
    linkedinInvite: `Hi {{firstName}}, I saw ${buyer.name} works with ${product}. We manufacture related products in China and may be a useful supplier option. Open to connecting?`,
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
  }
}

function sameBuyer(left: NormalizedBuyerResult, right: NormalizedBuyerResult): boolean {
  if (left.id && right.id && left.id === right.id) return true
  if (left.domain && right.domain && left.domain === right.domain) return true
  return left.name.trim().toLowerCase() === right.name.trim().toLowerCase()
}

function isBuyerCampaignHandoff(value: unknown): value is BuyerCampaignHandoff {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return typeof record.id === "string"
    && typeof record.searchJobId === "string"
    && typeof record.buyer === "object"
    && typeof record.score === "object"
    && typeof record.campaignDraft === "object"
}

function getBrowserStorage(): BuyerLeadStorage | null {
  if (typeof window === "undefined") return null
  return window.localStorage
}

function stableHash(value: string): string {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0
  }
  return hash.toString(36)
}

function buyerTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    brand: "品牌商",
    distributor: "分销商",
    retailer: "零售商",
    wholesaler: "批发商",
    manufacturer: "制造商",
    importer: "进口商",
    ecommerce: "电商卖家",
    hospitality: "酒店/工程买家",
    government: "政府采购",
    unknown: "待分类买家",
  }
  return labels[type] ?? "目标买家"
}
