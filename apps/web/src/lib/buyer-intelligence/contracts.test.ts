import { describe, expect, it } from "vitest"

import {
  BuyerSearchInputSchema,
  FactoryProductProfileSchema,
  LeadHandoffPayloadSchema,
  NormalizedBuyerResultSchema,
  PROVIDER_ERROR_CATEGORY_VALUES,
  ProviderErrorSchema,
  ProviderUsageEstimateSchema,
  SEARCH_JOB_STAGE_VALUES,
  SEARCH_STAGE_STATUS_VALUES,
  SearchStrategySchema,
} from "./contracts"

describe("buyer intelligence contracts", () => {
  it("tracks factory profile field provenance without requiring every field", () => {
    const profile = FactoryProductProfileSchema.parse({
      companyName: { status: "confirmed", value: "Ningbo Export Factory" },
      website: { status: "user_edited", value: "https://factory.example" },
      productNames: { status: "extracted", value: ["industrial bearing"] },
      certifications: { status: "missing" },
      oem: { status: "confirmed", value: true },
      targetBuyerType: { status: "inferred", value: "distributor" },
    })

    expect(profile.companyName?.status).toBe("confirmed")
    expect(profile.certifications?.status).toBe("missing")
    expect(FactoryProductProfileSchema.safeParse({
      companyName: { status: "guessed", value: "Bad status" },
    }).success).toBe(false)
  })

  it("validates buyer search strategy and allows fractional provider credits", () => {
    const input = BuyerSearchInputSchema.parse({
      productKeyword: " industrial bearing ",
      synonyms: ["ball bearing"],
      hsCode: "848210",
      targetCountry: "United States",
      targetUsState: "CA",
      buyerType: "distributor",
      shipmentRecency: "last_12_months",
      minimumShipmentFrequency: 4,
      chinaSourcingRequirement: "preferred",
      supplierConcentrationThreshold: 0.35,
      companySizePreference: "mid_market",
      excludedTerms: ["freight forwarder"],
    })

    expect(input.productKeyword).toBe("industrial bearing")

    const strategy = SearchStrategySchema.parse({
      exactProductQuery: { provider: "importyeti", query: "\"industrial bearing\"" },
      synonymQueries: [{ provider: "importyeti", query: "\"ball bearing\"" }],
      hsCodeQueries: [{ provider: "importyeti", query: "hs:848210" }],
      broaderCategoryQueries: [],
      providerCallEstimate: 2,
      creditEstimate: 0.4,
      cachedCallCount: 1,
      newCallCount: 1,
    })

    expect(strategy.creditEstimate).toBe(0.4)
    expect(SearchStrategySchema.safeParse({
      ...strategy,
      providerCallEstimate: 3,
    }).success).toBe(false)

    expect(ProviderUsageEstimateSchema.parse({
      providerId: "importyeti",
      operation: "trade_search",
      estimated: true,
      credits: 0.2,
      totalCallCount: 1,
      cachedCallCount: 0,
      newCallCount: 1,
    }).credits).toBe(0.2)
  })

  it("keeps search stages and stage statuses unique", () => {
    expect(SEARCH_JOB_STAGE_VALUES).toEqual([
      "product_profile",
      "ai_strategy",
      "trade_records",
      "normalize_dedupe",
      "google_verification",
      "apollo_contacts",
      "ai_recommendations",
    ])
    expect(new Set(SEARCH_STAGE_STATUS_VALUES).size).toBe(SEARCH_STAGE_STATUS_VALUES.length)
  })

  it("uses the Task 3 provider error taxonomy and retry rules", () => {
    expect(PROVIDER_ERROR_CATEGORY_VALUES).toEqual([
      "missing_config",
      "authentication_failed",
      "authorization_failed",
      "validation_failed",
      "rate_limited",
      "credit_exhausted",
      "provider_unavailable",
      "timeout",
      "malformed_response",
      "record_not_found",
      "duplicate_request",
      "cancelled_request",
      "unknown_provider_error",
    ])

    expect(ProviderErrorSchema.safeParse({
      category: "authentication_failed",
      providerId: "apollo",
      message: "Invalid key",
      retryable: true,
    }).success).toBe(false)

    expect(ProviderErrorSchema.parse({
      category: "provider_unavailable",
      providerId: "importyeti",
      message: "Temporary upstream error",
      retryable: true,
    }).retryable).toBe(true)
  })

  it("preserves buyer evidence and score during lead handoff", () => {
    const buyer = NormalizedBuyerResultSchema.parse({
      id: "buyer_1",
      name: "Bearing Depot",
      legalAliases: ["Bearing Depot Inc"],
      domain: "bearingdepot.example",
      location: { country: "United States", state: "TX", city: "Dallas" },
      buyerType: "distributor",
      productMatch: {
        score: 88,
        matchedKeywords: ["bearing"],
        matchedHsCodes: ["848210"],
      },
      shipmentFrequency: { period: "last_12_months", shipmentCount: 18 },
      shipmentTrend: "increasing",
      chinaSourcing: { status: "confirmed", shipmentCount: 12, share: 0.67 },
      supplierCount: 3,
      supplierConcentration: 0.62,
      opportunityScore: 86,
      confidence: 0.82,
      reasons: ["Active importer of matching bearings"],
      source: { provider: "importyeti", recordIds: ["shipment_1"] },
      freshness: { status: "fresh", latestObservedAt: "2026-06-01T00:00:00.000Z" },
      sourceMode: "mock",
      evidence: [{
        claim: "Imported matching bearings from China.",
        source: "trade_record",
        sourceRecordId: "shipment_1",
        confidence: 0.9,
        assessment: "confirmed",
      }],
    })

    const handoff = LeadHandoffPayloadSchema.parse({
      searchJobId: "search_1",
      buyer,
      evidence: buyer.evidence,
      score: {
        opportunityScore: 86,
        confidence: 0.82,
        reasons: buyer.reasons,
      },
      handoffMode: "manual",
    })

    expect(handoff.evidence[0]?.sourceRecordId).toBe("shipment_1")
    expect(LeadHandoffPayloadSchema.safeParse({
      ...handoff,
      score: { ...handoff.score, opportunityScore: 50 },
    }).success).toBe(false)
  })
})
