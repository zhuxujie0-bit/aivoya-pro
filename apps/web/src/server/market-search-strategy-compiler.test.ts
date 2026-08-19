import { describe, expect, it } from "vitest"
import type { BuyerSearchStrategy } from "@aivoya/contracts"

import { compileMarketSearchStrategy, MarketSearchStrategyCompileError } from "./market-search-strategy-compiler"

const identity = {
  tenantId: "tenant-a",
  productId: "product-a",
  productProfileVersion: "product-profile/1.0.0",
  productProfileFingerprint: "a".repeat(64),
  marketBriefVersion: "market-brief/1.0.0",
  marketBriefFingerprint: "b".repeat(64),
}

function strategy(overrides: Partial<BuyerSearchStrategy> = {}): BuyerSearchStrategy {
  return { ...createStrategy(), ...overrides }
}

function createStrategy(): BuyerSearchStrategy {
  return {
    schemaVersion: "buyer-search-strategy/v1",
    version: "buyer-search-strategy/1.0.0",
    fingerprint: "c".repeat(64),
    ...identity,
    queryFamilies: [{ type: "EXACT", terms: ["sanitary pump"], geographyCodes: ["DE"] }],
    inclusionRules: ["industrial buyers"],
    exclusionRules: ["consumer retail"],
    executionMode: "EXECUTABLE",
    evidenceRequirements: { requiredTypes: ["trade"], minimumEvidenceRefs: 1, freshnessWindowDays: 30 },
    freshness: { capturedAt: "2026-08-10T00:00:00Z", maxAgeDays: 30 },
    assumptions: [{ state: "UNKNOWN", statement: "route uncertain", evidenceRefs: [] }],
    evidenceRefs: ["ev-1"],
    budgets: { maxResults: 100, maxProviderCalls: 5, maxCredits: 100 },
    deduplicationKeys: ["DOMAIN"],
  }
}

function compile(overrides: Partial<Parameters<typeof compileMarketSearchStrategy>[0]> = {}) {
  return compileMarketSearchStrategy({
    strategy: strategy(),
    ...identity,
    asOf: "2026-08-10T01:00:00Z",
    evidence: [{ id: "ev-1", type: "trade" }],
    estimatedProviderCalls: 2,
    ...overrides,
  })
}

describe("market search strategy compiler", () => {
  it("compiles provider-neutral terms, rules, geography, budget, and strategy identity", () => {
    const result = compile()
    expect(result.input).toMatchObject({ query: "sanitary pump | include:industrial buyers | exclude:consumer retail", limit: 100, location: "DE", country: "DE" })
    expect(result.input.queryFamilies).toEqual([{ type: "EXACT", terms: ["sanitary pump"], geographyCodes: ["DE"] }])
    expect(result.input.inclusionRules).toEqual(["industrial buyers"])
    expect(result.input.exclusionRules).toEqual(["consumer retail"])
    expect(result.strategyFingerprint).toBe("c".repeat(64))
    expect(result.estimatedProviderCalls).toBe(2)
  })

  it("preserves HS-code families and all geography codes in the handoff metadata", () => {
    const result = compile({ strategy: strategy({ queryFamilies: [
      { type: "HS_CODE", terms: ["841370"], geographyCodes: ["DE", "NL"] },
    ] }) })
    expect(result.input.queryFamilies[0]).toEqual({ type: "HS_CODE", terms: ["841370"], geographyCodes: ["DE", "NL"] })
    expect(result.input.location).toBe("DE, NL")
    expect(result.input.budgets).toEqual({ maxResults: 100, maxProviderCalls: 5, maxCredits: 100 })
  })

  it("fails closed when the current search path cannot guarantee required strategy capabilities", () => {
    expect(() => compile({
      strategy: strategy({
        requiredCapabilities: ["STRUCTURED_EXCLUSIONS", "SOURCE_SEPARATED_QUERIES", "SELECTABLE_DEDUPLICATION"],
      }),
    })).toThrow(/coarse screening|manual review/i)
  })

  it.each([
    ["DRAFT", () => ({ strategy: strategy({ executionMode: "DRAFT" }) })],
    ["profile mismatch", () => ({ productProfileFingerprint: "d".repeat(64) })],
    ["brief mismatch", () => ({ marketBriefFingerprint: "d".repeat(64) })],
    ["tenant mismatch", () => ({ tenantId: "tenant-other" })],
    ["product mismatch", () => ({ productId: "product-other" })],
    ["stale", () => ({ asOf: "2027-01-01T00:00:00Z" })],
    ["malformed asOf", () => ({ asOf: "2026-08-10" })],
    ["invalid calendar asOf", () => ({ asOf: "2026-09-31T00:00:00Z" })],
    ["future capture", () => ({ strategy: strategy({ freshness: { capturedAt: "2026-08-10T02:00:00Z", maxAgeDays: 30 } }) })],
    ["evidence", () => ({ evidence: [] })],
    ["duplicate minimum evidence", () => ({ strategy: strategy({ evidenceRefs: ["ev-1", "ev-1"], evidenceRequirements: { requiredTypes: ["trade"], minimumEvidenceRefs: 2, freshnessWindowDays: 30 } }) })],
    ["required evidence type", () => ({ strategy: strategy({ evidenceRequirements: { requiredTypes: ["public_business"], minimumEvidenceRefs: 1, freshnessWindowDays: 30 } }) })],
    ["budget", () => ({ estimatedProviderCalls: 6 })],
  ])("rejects %s strategy handoff", (_label, makeOverrides) => {
    expect(() => compile(makeOverrides() as never)).toThrow(MarketSearchStrategyCompileError)
  })
})
