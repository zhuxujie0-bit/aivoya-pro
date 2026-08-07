import { describe, expect, it } from "vitest"

import type { SalesMailSemanticClassification } from "../ai/sales-mail-ai"
import { SALES_MAIL_CLASSIFIER_VERSION } from "../ai/sales-mail-ai"
import { routeSalesMail } from "./sales-mail-router"
import { SALES_MAIL_RULE_VERSION } from "./sales-mail-rules"
import type { SalesMailCategory, SalesMailRuleResult } from "./sales-mail-types"

describe("sales mail router", () => {
  it.each([
    ["customer_buyer", 0.799, "uncertain", "uncertain"],
    ["qualified_prospect", 0.8, "accepted", "qualified_prospect"],
    ["marketing_newsletter", 0.949, "uncertain", "uncertain"],
    ["marketing_newsletter", 0.95, "excluded", "marketing_newsletter"],
  ] as const)("routes %s at confidence %s to %s", (category, confidence, route, routedCategory) => {
    const decision = routeSalesMail({
      ruleResult: uncertainRule(),
      semanticResult: semantic({ category, confidence }),
    })

    expect(decision).toMatchObject({
      category: routedCategory,
      confidence,
      route,
    })
  })

  it.each([
    ["customer_buyer", "accepted"],
    ["qualified_prospect", "accepted"],
    ["marketing_newsletter", "excluded"],
    ["personal_internal", "excluded"],
    ["transactional_system", "excluded"],
    ["out_of_office", "excluded"],
    ["bounce", "excluded"],
    ["spam_phishing", "excluded"],
    ["uncertain", "uncertain"],
  ] as const)("maps a high-confidence %s semantic category to %s", (category, route) => {
    const decision = routeSalesMail({
      ruleResult: uncertainRule(),
      semanticResult: semantic({ category, confidence: 0.99 }),
    })

    expect(decision.route).toBe(route)
    expect(decision.category).toBe(route === "uncertain" ? "uncertain" : category)
  })

  it("routes deterministic results without requiring the model", () => {
    const decision = routeSalesMail({
      ruleResult: rule({ category: "bounce", confidence: 1, reasonCodes: ["bounce_detected"] }),
    })

    expect(decision).toMatchObject({
      category: "bounce",
      confidence: 1,
      route: "excluded",
      reasons: ["bounce_detected"],
      ruleVersion: SALES_MAIL_RULE_VERSION,
      classifierVersion: "",
      citedEvidenceIds: [],
    })
  })

  it.each([
    ["accepted", "qualified_prospect", 0.1],
    ["excluded", "marketing_newsletter", 0.949],
  ] as const)("routes an agreeing %s classification to uncertain when semantic confidence is low", (
    _routeKind,
    category,
    confidence,
  ) => {
    const decision = routeSalesMail({
      ruleResult: rule({ category, confidence: 0.98 }),
      semanticResult: semantic({ category, confidence }),
    })

    expect(decision).toMatchObject({
      category: "uncertain",
      confidence,
      route: "uncertain",
      classifierVersion: SALES_MAIL_CLASSIFIER_VERSION,
    })
  })

  it("routes model unavailability for a semantic fallback to uncertain", () => {
    const decision = routeSalesMail({ ruleResult: uncertainRule(), semanticResult: null })

    expect(decision).toMatchObject({
      category: "uncertain",
      route: "uncertain",
      reasons: ["model_unavailable"],
      classifierVersion: "",
    })
  })

  it("routes conflicting deterministic and semantic classifications to uncertain", () => {
    const decision = routeSalesMail({
      ruleResult: rule({ category: "qualified_prospect", confidence: 0.98 }),
      semanticResult: semantic({ category: "marketing_newsletter", confidence: 0.97 }),
    })

    expect(decision).toMatchObject({
      category: "uncertain",
      route: "uncertain",
      confidence: 0.97,
      reasons: ["classification_conflict"],
      classifierVersion: SALES_MAIL_CLASSIFIER_VERSION,
    })
  })

  it("preserves cited semantic evidence and signals without letting them choose the route", () => {
    const decision = routeSalesMail({
      ruleResult: uncertainRule(),
      semanticResult: semantic({
        category: "qualified_prospect",
        confidence: 0.88,
        reasons: ["The sender asks for MOQ."],
        buyingSignals: ["MOQ request"],
        automationSignals: [],
        citedEvidenceIds: ["subject", "body"],
      }),
    })

    expect(decision).toEqual({
      category: "qualified_prospect",
      confidence: 0.88,
      route: "accepted",
      reasons: ["The sender asks for MOQ."],
      evidenceReferences: [{ source: "metadata", key: "normalizedSubject" }],
      citedEvidenceIds: ["subject", "body"],
      buyingSignals: ["MOQ request"],
      automationSignals: [],
      language: "English",
      ruleVersion: SALES_MAIL_RULE_VERSION,
      classifierVersion: SALES_MAIL_CLASSIFIER_VERSION,
    })
  })
})

function uncertainRule(): SalesMailRuleResult {
  return rule({
    category: "uncertain",
    confidence: 0.5,
    reasonCodes: ["semantic_fallback_required"],
  })
}

function rule(overrides: Partial<SalesMailRuleResult> = {}): SalesMailRuleResult {
  return {
    category: "uncertain",
    confidence: 0.5,
    reasonCodes: ["semantic_fallback_required"],
    evidenceReferences: [{ source: "metadata", key: "normalizedSubject" }],
    ruleVersion: SALES_MAIL_RULE_VERSION,
    ...overrides,
  }
}

function semantic(overrides: Partial<SalesMailSemanticClassification> & { category?: SalesMailCategory } = {}): SalesMailSemanticClassification {
  return {
    category: "qualified_prospect",
    confidence: 0.9,
    reasons: ["The sender asks about purchasing."],
    language: "English",
    buyingSignals: ["Purchase question"],
    automationSignals: [],
    classifierVersion: SALES_MAIL_CLASSIFIER_VERSION,
    citedEvidenceIds: ["body"],
    ...overrides,
  }
}
