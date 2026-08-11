import { describe, expect, it, vi } from "vitest"
import type { BuyerSearchStrategy } from "@aivoya/contracts"

import { handleSearchLeadsApiRequest } from "./search-leads-api"
import type { MarketSearchStrategyRepository } from "./market-search-strategy-prisma-repository"

const strategy: BuyerSearchStrategy = {
  schemaVersion: "buyer-search-strategy/v1",
  version: "buyer-search-strategy/1.0.0",
  fingerprint: "c".repeat(64),
  tenantId: "tenant-a",
  productId: "product-a",
  productProfileVersion: "product-profile/1.0.0",
  productProfileFingerprint: "a".repeat(64),
  marketBriefVersion: "market-brief/1.0.0",
  marketBriefFingerprint: "b".repeat(64),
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

describe("strategy discovery handoff boundary", () => {
  it("reads the immutable strategy, compiles, and binds without invoking providers", async () => {
    const bindDiscovery = vi.fn().mockResolvedValue({ discoveryRunId: "run-1", strategyFingerprint: strategy.fingerprint })
    const repository = {
      getBuyerSearchStrategy: vi.fn().mockResolvedValue({
        id: "strategy-1",
        tenantId: "tenant-a",
        productId: "product-a",
        productProfileVersion: strategy.productProfileVersion,
        productProfileFingerprint: strategy.productProfileFingerprint,
        marketBriefVersion: strategy.marketBriefVersion,
        marketBriefFingerprint: strategy.marketBriefFingerprint,
        version: strategy.version,
        fingerprint: strategy.fingerprint,
        canonicalJson: strategy,
        evidenceRefs: strategy.evidenceRefs,
        createdAt: new Date("2026-08-10T00:00:00Z"),
      }),
      bindDiscovery,
    } as unknown as MarketSearchStrategyRepository
    const fetch = vi.fn()
    const response = await handleSearchLeadsApiRequest(
      new Request("http://localhost/api/v1/search-jobs/strategy-handoff", {
        method: "POST",
        body: JSON.stringify({
          productId: "product-a",
          productProfileVersion: strategy.productProfileVersion,
          productProfileFingerprint: strategy.productProfileFingerprint,
          marketBriefVersion: strategy.marketBriefVersion,
          marketBriefFingerprint: strategy.marketBriefFingerprint,
          strategyVersion: strategy.version,
          strategyFingerprint: strategy.fingerprint,
          asOf: "2026-08-10T01:00:00Z",
          evidence: [{ id: "ev-1", type: "trade" }],
          estimatedProviderCalls: 2,
          discoveryRunId: "run-1",
        }),
      }),
      {
        actor: { tenantId: "tenant-a", userId: "agent", role: "sales" },
        env: {},
        fetch,
        now: () => "2026-08-10T01:00:00Z",
        repository: {} as never,
        marketSearchStrategyRepository: repository,
      },
    )
    expect(response.status).toBe(200)
    expect((await response.json()).handoff.input.strategyFingerprint).toBe(strategy.fingerprint)
    expect(repository.getBuyerSearchStrategy).toHaveBeenCalledWith({ tenantId: "tenant-a", productId: "product-a", version: strategy.version, fingerprint: strategy.fingerprint })
    expect(bindDiscovery).toHaveBeenCalledOnce()
    expect(fetch).not.toHaveBeenCalled()
  })
})
