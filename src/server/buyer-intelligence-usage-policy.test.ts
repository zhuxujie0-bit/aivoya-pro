import { describe, expect, it } from "vitest"
import type { ProviderUsageEstimate, ProviderUsageRecord } from "../lib/buyer-intelligence/contracts"
import {
  buildBuyerUsagePolicy,
  evaluateBuyerUsagePolicy,
} from "./buyer-intelligence-usage-policy"

const now = "2026-07-22T08:00:00.000Z"

function estimate(credits: number): ProviderUsageEstimate {
  return {
    providerId: "importyeti",
    operation: "trade_search",
    credits,
    totalCallCount: 1,
    cachedCallCount: 0,
    newCallCount: 1,
    notes: [],
    estimated: true,
  }
}

function usage(credits: number, recordedAt = now): ProviderUsageRecord {
  return {
    providerId: "importyeti",
    operation: "trade_search",
    credits,
    totalCallCount: 1,
    cachedCallCount: 0,
    newCallCount: 1,
    notes: [],
    estimated: false,
    recordedAt,
  }
}

describe("buyer intelligence usage policy", () => {
  it("allows searches within configured limits and reports remaining credits", () => {
    const policy = buildBuyerUsagePolicy({
      BUYER_INTELLIGENCE_DAILY_CREDIT_LIMIT: "1",
      BUYER_INTELLIGENCE_MONTHLY_CREDIT_LIMIT: "5",
      BUYER_INTELLIGENCE_SEARCH_CREDIT_LIMIT: "0.5",
    })

    const decision = evaluateBuyerUsagePolicy({
      policy,
      estimate: estimate(0.2),
      records: [usage(0.2)],
      now,
    })

    expect(decision).toMatchObject({
      canExecute: true,
      estimatedCredits: 0.2,
      dailyCreditsUsed: 0.2,
      monthlyCreditsUsed: 0.2,
      dailyCreditsRemainingAfterEstimate: 0.6,
      monthlyCreditsRemainingAfterEstimate: 4.6,
    })
  })

  it("blocks execution when the provider kill switch is enabled", () => {
    const policy = buildBuyerUsagePolicy({
      BUYER_INTELLIGENCE_PROVIDER_KILL_SWITCH: "true",
      BUYER_INTELLIGENCE_DAILY_CREDIT_LIMIT: "10",
    })

    const decision = evaluateBuyerUsagePolicy({
      policy,
      estimate: estimate(0.2),
      records: [],
      now,
    })

    expect(decision).toMatchObject({
      canExecute: false,
      category: "provider_unavailable",
      statusCode: 503,
      retryable: true,
    })
  })

  it("blocks execution before a search would exceed the daily credit limit", () => {
    const policy = buildBuyerUsagePolicy({
      BUYER_INTELLIGENCE_DAILY_CREDIT_LIMIT: "1",
      BUYER_INTELLIGENCE_MONTHLY_CREDIT_LIMIT: "20",
    })

    const decision = evaluateBuyerUsagePolicy({
      policy,
      estimate: estimate(0.2),
      records: [usage(0.95), usage(3, "2026-07-01T08:00:00.000Z")],
      now,
    })

    expect(decision).toMatchObject({
      canExecute: false,
      category: "credit_exhausted",
      statusCode: 402,
      dailyCreditsUsed: 0.95,
    })
  })
})
