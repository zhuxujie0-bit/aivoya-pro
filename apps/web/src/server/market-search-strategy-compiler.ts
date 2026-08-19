import type { BuyerSearchStrategy } from "@aivoya/contracts"

import type { SearchJobInput } from "./search-leads-api"

export type StrategyEvidenceDescriptor = { id: string; type: string }

export type CompileMarketSearchStrategyInput = {
  strategy: BuyerSearchStrategy
  tenantId: string
  productId: string
  productProfileVersion: string
  productProfileFingerprint: string
  marketBriefVersion: string
  marketBriefFingerprint: string
  asOf: string
  evidence: StrategyEvidenceDescriptor[]
  estimatedProviderCalls: number
}

export type CompiledMarketSearchStrategy = {
  input: SearchJobInput & {
    queryFamilies: BuyerSearchStrategy["queryFamilies"]
    inclusionRules: string[]
    exclusionRules: string[]
    budgets: BuyerSearchStrategy["budgets"]
    strategyVersion: string
    strategyFingerprint: string
  }
  tenantId: string
  productId: string
  productProfileVersion: string
  productProfileFingerprint: string
  marketBriefVersion: string
  marketBriefFingerprint: string
  strategyVersion: string
  strategyFingerprint: string
  estimatedProviderCalls: number
}

export class MarketSearchStrategyCompileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "MarketSearchStrategyCompileError"
  }
}

export function compileMarketSearchStrategy(input: CompileMarketSearchStrategyInput): CompiledMarketSearchStrategy {
  const { strategy } = input
  if (strategy.executionMode !== "EXECUTABLE") throw new MarketSearchStrategyCompileError("Only EXECUTABLE buyer search strategies can be handed to discovery")
  if (strategy.tenantId !== input.tenantId || strategy.productId !== input.productId) throw new MarketSearchStrategyCompileError("Strategy tenant or product binding does not match discovery context")
  if (strategy.productProfileVersion !== input.productProfileVersion || strategy.productProfileFingerprint !== input.productProfileFingerprint) throw new MarketSearchStrategyCompileError("Strategy product profile binding does not match discovery context")
  if (strategy.marketBriefVersion !== input.marketBriefVersion || strategy.marketBriefFingerprint !== input.marketBriefFingerprint) throw new MarketSearchStrategyCompileError("Strategy market brief binding does not match discovery context")
  const asOfMs = parseDateTime(input.asOf, "asOf")
  const capturedAtMs = parseDateTime(strategy.freshness.capturedAt, "freshness.capturedAt")
  if (capturedAtMs > asOfMs) throw new MarketSearchStrategyCompileError("Strategy freshness is from the future relative to explicit asOf")
  if (asOfMs - capturedAtMs > strategy.freshness.maxAgeDays * DAY_MS) throw new MarketSearchStrategyCompileError("Strategy freshness window is stale")
  const descriptors = new Map(input.evidence.map((item) => [item.id, item.type]))
  const missingRefs = strategy.evidenceRefs.filter((id) => !descriptors.has(id))
  const distinctEvidenceRefs = unique(strategy.evidenceRefs)
  if (missingRefs.length > 0 || distinctEvidenceRefs.length < strategy.evidenceRequirements.minimumEvidenceRefs) throw new MarketSearchStrategyCompileError("Strategy evidence references are missing or below the required minimum")
  const missingTypes = strategy.evidenceRequirements.requiredTypes.filter((type) => !distinctEvidenceRefs.some((id) => descriptors.get(id) === type))
  if (missingTypes.length > 0) throw new MarketSearchStrategyCompileError(`Strategy evidence types are missing: ${missingTypes.join(",")}`)
  if (!Number.isInteger(input.estimatedProviderCalls) || input.estimatedProviderCalls < 0 || input.estimatedProviderCalls > strategy.budgets.maxProviderCalls) throw new MarketSearchStrategyCompileError("Estimated provider calls exceed strategy budget")
  const missingCapabilities = strategy.requiredCapabilities ?? []
  if (missingCapabilities.length > 0) {
    throw new MarketSearchStrategyCompileError(`Current search path cannot guarantee required strategy capabilities (${missingCapabilities.join(", ")}); route to downstream coarse screening or manual review`)
  }
  const geographyCodes = unique(strategy.queryFamilies.flatMap((family) => family.geographyCodes))
  const terms = unique(strategy.queryFamilies.flatMap((family) => family.terms))
  const queryParts = [
    ...terms,
    ...strategy.inclusionRules.map((rule) => `include:${rule}`),
    ...strategy.exclusionRules.map((rule) => `exclude:${rule}`),
  ]
  if (queryParts.length === 0) throw new MarketSearchStrategyCompileError("Strategy contains no provider-neutral search terms")
  return {
    input: {
      query: queryParts.join(" | "),
      limit: strategy.budgets.maxResults,
      queryFamilies: strategy.queryFamilies,
      inclusionRules: strategy.inclusionRules,
      exclusionRules: strategy.exclusionRules,
      budgets: strategy.budgets,
      strategyVersion: strategy.version,
      strategyFingerprint: strategy.fingerprint,
      ...(geographyCodes.length > 0 ? { location: geographyCodes.join(", ") } : {}),
      ...(geographyCodes[0] && /^[A-Z]{2}$/.test(geographyCodes[0]) ? { country: geographyCodes[0] } : {}),
    },
    tenantId: input.tenantId,
    productId: input.productId,
    productProfileVersion: input.productProfileVersion,
    productProfileFingerprint: input.productProfileFingerprint,
    marketBriefVersion: input.marketBriefVersion,
    marketBriefFingerprint: input.marketBriefFingerprint,
    strategyVersion: strategy.version,
    strategyFingerprint: strategy.fingerprint,
    estimatedProviderCalls: input.estimatedProviderCalls,
  }
}

const DAY_MS = 86_400_000

function parseDateTime(value: string, label: string): number {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/)
  if (!match) throw new MarketSearchStrategyCompileError(`${label} must be an offset date-time`)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) throw new MarketSearchStrategyCompileError(`${label} must contain a real calendar date`)
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new MarketSearchStrategyCompileError(`${label} must be a valid date-time`)
  return parsed
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))]
}
