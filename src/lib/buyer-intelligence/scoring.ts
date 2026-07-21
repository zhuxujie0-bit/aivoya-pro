export type BuyerScoreComponentKey =
  | "productCompatibility"
  | "shipmentRecency"
  | "shipmentFrequencyTrend"
  | "chinaSourcing"
  | "supplierConcentration"
  | "buyerTypeMatch"
  | "googleVerification"
  | "apolloContactability"

export type BuyerScoreStatus = "positive" | "partial" | "negative" | "unknown" | "risk"

export interface BuyerEvidenceRef {
  source: "importyeti" | "demo" | "google" | "apollo" | "manual" | (string & {})
  id: string
}

export interface BuyerScoringInput {
  asOfDate?: string
  productCompatibility?: {
    scoreRatio?: number
    matchedTerms?: readonly string[]
    matchedHsCodes?: readonly string[]
    evidenceRefs?: readonly BuyerEvidenceRef[]
  }
  shipments?: {
    latestShipmentDate?: string
    shipmentCount12Months?: number
    previousShipmentCount12Months?: number
    chinaShipmentCount12Months?: number
    totalShipmentCount12Months?: number
    evidenceRefs?: readonly BuyerEvidenceRef[]
  }
  supplierConcentration?: {
    topSupplierShare?: number
    supplierCount?: number
    evidenceRefs?: readonly BuyerEvidenceRef[]
  }
  buyerType?: {
    type?: string
    isTargetType?: boolean
    evidenceRefs?: readonly BuyerEvidenceRef[]
  }
  googleVerification?: {
    identityVerified?: boolean
    domainVerified?: boolean
    activeWebsite?: boolean
    evidenceRefs?: readonly BuyerEvidenceRef[]
  }
  apolloContactability?: {
    decisionMakerContacts?: number
    verifiedEmails?: number
    evidenceRefs?: readonly BuyerEvidenceRef[]
  }
}

export type BuyerScoringWeights = Record<BuyerScoreComponentKey, number>

export interface BuyerScoreComponent {
  key: BuyerScoreComponentKey
  score: number
  maxScore: number
  status: BuyerScoreStatus
  evidenceRefs: BuyerEvidenceRef[]
  explanation: string
}

export interface BuyerOpportunityScoreResult {
  modelVersion: string
  opportunityScore: number
  confidenceScore: number
  components: Record<BuyerScoreComponentKey, BuyerScoreComponent>
  resolvedWeights: BuyerScoringWeights
  recommendedAction: "prioritize" | "verify_first" | "nurture" | "exclude"
  riskFlags: string[]
}

export const BUYER_SCORING_MODEL_VERSION = "buyer-intelligence-opportunity-v1"

export const DEFAULT_BUYER_SCORING_WEIGHTS: BuyerScoringWeights = {
  productCompatibility: 25,
  shipmentRecency: 20,
  shipmentFrequencyTrend: 15,
  chinaSourcing: 10,
  supplierConcentration: 10,
  buyerTypeMatch: 10,
  googleVerification: 5,
  apolloContactability: 5,
}

const millisecondsPerDay = 24 * 60 * 60 * 1000

export function scoreBuyerOpportunity(input: BuyerScoringInput): BuyerOpportunityScoreResult {
  const weights = DEFAULT_BUYER_SCORING_WEIGHTS
  const components = {
    productCompatibility: scoreProduct(input.productCompatibility, weights.productCompatibility),
    shipmentRecency: scoreRecency(input.shipments, input.asOfDate, weights.shipmentRecency),
    shipmentFrequencyTrend: scoreTrend(input.shipments, weights.shipmentFrequencyTrend),
    chinaSourcing: scoreChina(input.shipments, weights.chinaSourcing),
    supplierConcentration: scoreSupplier(input.supplierConcentration, weights.supplierConcentration),
    buyerTypeMatch: scoreBuyerType(input.buyerType, weights.buyerTypeMatch),
    googleVerification: scoreGoogle(input.googleVerification, weights.googleVerification),
    apolloContactability: scoreApollo(input.apolloContactability, weights.apolloContactability),
  }
  const riskFlags = input.buyerType?.type === "freight_forwarder" || input.buyerType?.type === "logistics_intermediary"
    ? ["logistics_intermediary"]
    : []
  const rawScore = Object.values(components).reduce((total, component) => total + component.score, 0)
  const opportunityScore = round(riskFlags.length > 0 ? Math.min(rawScore, 45) : rawScore)
  const confidenceScore = round([
    hasEvidence(input.shipments?.evidenceRefs) ? 20 : 0,
    hasEvidence(input.productCompatibility?.evidenceRefs) ? 20 : 0,
    input.googleVerification?.identityVerified === true ? 20 : 0,
    input.googleVerification?.domainVerified === true ? 15 : 0,
    hasEvidence(input.apolloContactability?.evidenceRefs) ? 15 : 0,
    components.shipmentRecency.status === "positive" ? 10 : 0,
  ].reduce((total, value) => total + value, 0))

  return {
    modelVersion: BUYER_SCORING_MODEL_VERSION,
    opportunityScore,
    confidenceScore,
    components,
    resolvedWeights: weights,
    recommendedAction: getRecommendedAction(opportunityScore, confidenceScore, riskFlags),
    riskFlags,
  }
}

function scoreProduct(evidence: BuyerScoringInput["productCompatibility"], maxScore: number): BuyerScoreComponent {
  if (evidence?.scoreRatio === undefined && !evidence?.matchedTerms?.length && !evidence?.matchedHsCodes?.length) {
    return component("productCompatibility", 0, maxScore, "unknown", evidence?.evidenceRefs, "No product compatibility evidence is available.")
  }
  const ratio = clamp(evidence.scoreRatio ?? 0.75)
  return component("productCompatibility", maxScore * ratio, maxScore, status(ratio), evidence.evidenceRefs, "Product compatibility is supported by matching product terms or HS codes.")
}

function scoreRecency(evidence: BuyerScoringInput["shipments"], asOfDate: string | undefined, maxScore: number): BuyerScoreComponent {
  const latest = Date.parse(evidence?.latestShipmentDate ?? "")
  const asOf = Date.parse(asOfDate ?? "")
  if (!Number.isFinite(latest) || !Number.isFinite(asOf)) {
    return component("shipmentRecency", 0, maxScore, "unknown", evidence?.evidenceRefs, "No dated shipment evidence is available.")
  }
  const ageDays = Math.max(0, Math.floor((asOf - latest) / millisecondsPerDay))
  const ratio = ageDays <= 90 ? 1 : ageDays <= 180 ? 0.8 : ageDays <= 365 ? 0.55 : ageDays <= 730 ? 0.2 : 0
  return component("shipmentRecency", maxScore * ratio, maxScore, ratio === 0 ? "negative" : status(ratio), evidence?.evidenceRefs, ratio === 0 ? `Latest shipment evidence is stale at ${ageDays} days old.` : `Latest shipment is ${ageDays} days old.`)
}

function scoreTrend(evidence: BuyerScoringInput["shipments"], maxScore: number): BuyerScoreComponent {
  if (evidence?.shipmentCount12Months === undefined) {
    return component("shipmentFrequencyTrend", 0, maxScore, "unknown", evidence?.evidenceRefs, "No 12-month shipment evidence is available.")
  }
  const current = Math.max(0, evidence.shipmentCount12Months)
  const previous = evidence.previousShipmentCount12Months
  if (current === 0) {
    return component("shipmentFrequencyTrend", 0, maxScore, "negative", evidence.evidenceRefs, "No shipment activity is present in the last 12 months.")
  }
  let ratio = current >= 24 ? 0.85 : current >= 12 ? 0.7 : current >= 4 ? 0.5 : 0.25
  let trend = "steady"
  if (previous !== undefined && current >= previous * 1.2) {
    ratio = Math.min(1, ratio + 0.15)
    trend = "growing"
  }
  return component("shipmentFrequencyTrend", maxScore * ratio, maxScore, status(ratio), evidence.evidenceRefs, `${current} shipments in the last 12 months; activity is ${trend}.`)
}

function scoreChina(evidence: BuyerScoringInput["shipments"], maxScore: number): BuyerScoreComponent {
  if (evidence?.chinaShipmentCount12Months === undefined || evidence.totalShipmentCount12Months === undefined) {
    return component("chinaSourcing", 0, maxScore, "unknown", evidence?.evidenceRefs, "No China sourcing evidence is available.")
  }
  if (evidence.totalShipmentCount12Months <= 0) {
    return component("chinaSourcing", 0, maxScore, "negative", evidence.evidenceRefs, "No recent shipment volume is present.")
  }
  const ratio = clamp(evidence.chinaShipmentCount12Months / evidence.totalShipmentCount12Months)
  return component("chinaSourcing", maxScore * ratio, maxScore, status(ratio), evidence.evidenceRefs, `${evidence.chinaShipmentCount12Months} of ${evidence.totalShipmentCount12Months} recent shipments source from China.`)
}

function scoreSupplier(evidence: BuyerScoringInput["supplierConcentration"], maxScore: number): BuyerScoreComponent {
  if (evidence?.topSupplierShare === undefined && evidence?.supplierCount === undefined) {
    return component("supplierConcentration", 0, maxScore, "unknown", evidence?.evidenceRefs, "No supplier concentration evidence is available.")
  }
  if (evidence.topSupplierShare !== undefined) {
    const ratio = evidence.topSupplierShare >= 0.6 ? 1 : evidence.topSupplierShare >= 0.4 ? 0.75 : evidence.topSupplierShare >= 0.25 ? 0.5 : evidence.topSupplierShare > 0 ? 0.25 : 0
    return component("supplierConcentration", maxScore * ratio, maxScore, ratio === 0 ? "negative" : status(ratio), evidence.evidenceRefs, `Top supplier represents ${Math.round(clamp(evidence.topSupplierShare) * 100)}% of observed volume.`)
  }
  const count = Math.max(0, evidence.supplierCount ?? 0)
  if (count === 0) {
    return component("supplierConcentration", 0, maxScore, "negative", evidence.evidenceRefs, "No suppliers were observed, so concentration cannot support the opportunity.")
  }
  const ratio = count === 1 ? 1 : count <= 3 ? 0.75 : count <= 6 ? 0.5 : 0.25
  return component("supplierConcentration", maxScore * ratio, maxScore, status(ratio), evidence.evidenceRefs, `${count} observed suppliers indicate supplier concentration.`)
}

function scoreBuyerType(evidence: BuyerScoringInput["buyerType"], maxScore: number): BuyerScoreComponent {
  if (evidence?.type === "freight_forwarder" || evidence?.type === "logistics_intermediary") {
    return component("buyerTypeMatch", 0, maxScore, "risk", evidence.evidenceRefs, "Company appears to be a logistics intermediary, not an end buyer.")
  }
  if (evidence?.isTargetType === true) {
    return component("buyerTypeMatch", maxScore, maxScore, "positive", evidence.evidenceRefs, "Buyer type matches the target profile.")
  }
  if (evidence?.isTargetType === false) {
    return component("buyerTypeMatch", 0, maxScore, "negative", evidence.evidenceRefs, "Buyer type does not match the target profile.")
  }
  return component("buyerTypeMatch", 0, maxScore, "unknown", evidence?.evidenceRefs, "No buyer type evidence is available.")
}

function scoreGoogle(evidence: BuyerScoringInput["googleVerification"], maxScore: number): BuyerScoreComponent {
  if (evidence?.identityVerified === undefined && evidence?.domainVerified === undefined && evidence?.activeWebsite === undefined) {
    return component("googleVerification", 0, maxScore, "unknown", evidence?.evidenceRefs, "No Google verification evidence is available.")
  }
  const ratio = (evidence.identityVerified ? 0.4 : 0) + (evidence.domainVerified ? 0.4 : 0) + (evidence.activeWebsite ? 0.2 : 0)
  return component("googleVerification", maxScore * ratio, maxScore, status(ratio), evidence.evidenceRefs, "Google verification evidence is present.")
}

function scoreApollo(evidence: BuyerScoringInput["apolloContactability"], maxScore: number): BuyerScoreComponent {
  if (evidence?.decisionMakerContacts === undefined && evidence?.verifiedEmails === undefined) {
    return component("apolloContactability", 0, maxScore, "unknown", evidence?.evidenceRefs, "No Apollo contactability evidence is available.")
  }
  const ratio = (evidence.verifiedEmails ?? 0) > 0 ? 1 : (evidence.decisionMakerContacts ?? 0) > 0 ? 0.7 : 0
  return component("apolloContactability", maxScore * ratio, maxScore, ratio === 0 ? "negative" : status(ratio), evidence.evidenceRefs, "Apollo contactability evidence is present.")
}

function component(key: BuyerScoreComponentKey, score: number, maxScore: number, statusValue: BuyerScoreStatus, refs: readonly BuyerEvidenceRef[] = [], explanation: string): BuyerScoreComponent {
  return { key, score: round(score), maxScore, status: statusValue, evidenceRefs: [...refs], explanation }
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function status(ratio: number): BuyerScoreStatus {
  return ratio >= 0.7 ? "positive" : ratio > 0 ? "partial" : "negative"
}

function hasEvidence(refs: readonly BuyerEvidenceRef[] | undefined): boolean {
  return (refs?.length ?? 0) > 0
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

function getRecommendedAction(score: number, confidence: number, riskFlags: readonly string[]) {
  if (riskFlags.length > 0) return "exclude"
  if (score >= 75 && confidence >= 60) return "prioritize"
  if (score === 0 && confidence === 0) return "verify_first"
  return "nurture"
}
