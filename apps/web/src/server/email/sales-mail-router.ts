import type { SalesMailSemanticClassification } from "../ai/sales-mail-ai"
import type {
  SalesMailCategory,
  SalesMailEvidenceReference,
  SalesMailRoute,
  SalesMailRuleResult,
} from "./sales-mail-types"

const ACCEPTED_CATEGORIES = new Set<SalesMailCategory>([
  "customer_buyer",
  "qualified_prospect",
])

const ACCEPTED_CONFIDENCE = 0.8
const EXCLUDED_CONFIDENCE = 0.95

export interface SalesMailRoutingDecision {
  category: SalesMailCategory
  confidence: number
  route: SalesMailRoute
  reasons: string[]
  evidenceReferences: SalesMailEvidenceReference[]
  citedEvidenceIds: string[]
  buyingSignals: string[]
  automationSignals: string[]
  language: string
  ruleVersion: string
  classifierVersion: string
}

export function routeSalesMail(input: {
  ruleResult: SalesMailRuleResult
  semanticResult?: SalesMailSemanticClassification | null
}): SalesMailRoutingDecision {
  const { ruleResult, semanticResult } = input

  if (ruleResult.category !== "uncertain") {
    if (semanticResult && semanticResult.category !== ruleResult.category) {
      return semanticDecision({
        semanticResult,
        ruleResult,
        category: "uncertain",
        route: "uncertain",
        confidence: Math.min(ruleResult.confidence, semanticResult.confidence),
        reasons: ["classification_conflict"],
      })
    }
    if (semanticResult) {
      const isAccepted = ACCEPTED_CATEGORIES.has(semanticResult.category)
      const threshold = isAccepted ? ACCEPTED_CONFIDENCE : EXCLUDED_CONFIDENCE
      if (semanticResult.confidence < threshold) {
        return semanticDecision({
          semanticResult,
          ruleResult,
          category: "uncertain",
          route: "uncertain",
        })
      }
    }
    return ruleDecision(ruleResult)
  }

  if (!semanticResult) {
    return {
      category: "uncertain",
      confidence: ruleResult.confidence,
      route: "uncertain",
      reasons: ["model_unavailable"],
      evidenceReferences: [...ruleResult.evidenceReferences],
      citedEvidenceIds: [],
      buyingSignals: [],
      automationSignals: [],
      language: "",
      ruleVersion: ruleResult.ruleVersion,
      classifierVersion: "",
    }
  }

  if (semanticResult.category === "uncertain") {
    return semanticDecision({
      semanticResult,
      ruleResult,
      category: "uncertain",
      route: "uncertain",
    })
  }

  const isAccepted = ACCEPTED_CATEGORIES.has(semanticResult.category)
  const threshold = isAccepted ? ACCEPTED_CONFIDENCE : EXCLUDED_CONFIDENCE
  if (semanticResult.confidence < threshold) {
    return semanticDecision({
      semanticResult,
      ruleResult,
      category: "uncertain",
      route: "uncertain",
    })
  }

  return semanticDecision({
    semanticResult,
    ruleResult,
    category: semanticResult.category,
    route: isAccepted ? "accepted" : "excluded",
  })
}

function ruleDecision(ruleResult: SalesMailRuleResult): SalesMailRoutingDecision {
  const isAccepted = ACCEPTED_CATEGORIES.has(ruleResult.category)
  const threshold = isAccepted ? ACCEPTED_CONFIDENCE : EXCLUDED_CONFIDENCE
  const meetsThreshold = ruleResult.category !== "uncertain" && ruleResult.confidence >= threshold
  return {
    category: meetsThreshold ? ruleResult.category : "uncertain",
    confidence: ruleResult.confidence,
    route: meetsThreshold ? (isAccepted ? "accepted" : "excluded") : "uncertain",
    reasons: [...ruleResult.reasonCodes],
    evidenceReferences: [...ruleResult.evidenceReferences],
    citedEvidenceIds: [],
    buyingSignals: [],
    automationSignals: [],
    language: "",
    ruleVersion: ruleResult.ruleVersion,
    classifierVersion: "",
  }
}

function semanticDecision(input: {
  semanticResult: SalesMailSemanticClassification
  ruleResult: SalesMailRuleResult
  category: SalesMailCategory
  route: SalesMailRoute
  confidence?: number
  reasons?: string[]
}): SalesMailRoutingDecision {
  return {
    category: input.category,
    confidence: input.confidence ?? input.semanticResult.confidence,
    route: input.route,
    reasons: input.reasons ?? [...input.semanticResult.reasons],
    evidenceReferences: [...input.ruleResult.evidenceReferences],
    citedEvidenceIds: [...input.semanticResult.citedEvidenceIds],
    buyingSignals: [...input.semanticResult.buyingSignals],
    automationSignals: [...input.semanticResult.automationSignals],
    language: input.semanticResult.language,
    ruleVersion: input.ruleResult.ruleVersion,
    classifierVersion: input.semanticResult.classifierVersion,
  }
}
