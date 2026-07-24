import type {
  ProviderErrorCategory,
  ProviderUsageEstimate,
  ProviderUsageRecord,
} from "../lib/buyer-intelligence/contracts"

export interface BuyerUsagePolicyEnv {
  BUYER_INTELLIGENCE_PROVIDER_KILL_SWITCH?: string
  BUYER_INTELLIGENCE_DAILY_CREDIT_LIMIT?: string
  BUYER_INTELLIGENCE_MONTHLY_CREDIT_LIMIT?: string
  BUYER_INTELLIGENCE_SEARCH_CREDIT_LIMIT?: string
}

export interface BuyerUsagePolicy {
  providerKillSwitch: boolean
  dailyCreditLimit: number | null
  monthlyCreditLimit: number | null
  searchCreditLimit: number | null
}

export interface BuyerUsagePolicyDecision {
  canExecute: boolean
  estimatedCredits: number
  dailyCreditsUsed: number
  monthlyCreditsUsed: number
  dailyCreditsRemainingAfterEstimate?: number
  monthlyCreditsRemainingAfterEstimate?: number
  searchCreditLimit?: number
  dailyCreditLimit?: number
  monthlyCreditLimit?: number
  category?: ProviderErrorCategory
  message?: string
  retryable?: boolean
  statusCode?: number
}

export function buildBuyerUsagePolicy(env: BuyerUsagePolicyEnv): BuyerUsagePolicy {
  return {
    providerKillSwitch: parseBoolean(env.BUYER_INTELLIGENCE_PROVIDER_KILL_SWITCH),
    dailyCreditLimit: parseLimit(env.BUYER_INTELLIGENCE_DAILY_CREDIT_LIMIT),
    monthlyCreditLimit: parseLimit(env.BUYER_INTELLIGENCE_MONTHLY_CREDIT_LIMIT),
    searchCreditLimit: parseLimit(env.BUYER_INTELLIGENCE_SEARCH_CREDIT_LIMIT),
  }
}

export function evaluateBuyerUsagePolicy(input: {
  policy: BuyerUsagePolicy
  estimate: ProviderUsageEstimate
  records: readonly ProviderUsageRecord[]
  now: string
}): BuyerUsagePolicyDecision {
  const estimatedCredits = roundCredits(input.estimate.credits)
  const dailyCreditsUsed = roundCredits(sumCredits(input.records.filter((record) => isSameUtcDay(record.recordedAt, input.now))))
  const monthlyCreditsUsed = roundCredits(sumCredits(input.records.filter((record) => isSameUtcMonth(record.recordedAt, input.now))))
  const base = buildAllowedDecision(input.policy, estimatedCredits, dailyCreditsUsed, monthlyCreditsUsed)

  if (input.policy.providerKillSwitch) {
    return block(base, {
      category: "provider_unavailable",
      message: "Buyer-intelligence provider execution is paused by BUYER_INTELLIGENCE_PROVIDER_KILL_SWITCH.",
      retryable: true,
      statusCode: 503,
    })
  }

  if (input.policy.searchCreditLimit !== null && estimatedCredits > input.policy.searchCreditLimit) {
    return block(base, {
      category: "credit_exhausted",
      message: `Estimated search cost ${estimatedCredits} exceeds per-search limit ${input.policy.searchCreditLimit}.`,
      retryable: false,
      statusCode: 402,
    })
  }

  if (input.policy.dailyCreditLimit !== null && dailyCreditsUsed + estimatedCredits > input.policy.dailyCreditLimit) {
    return block(base, {
      category: "credit_exhausted",
      message: `Estimated search cost would exceed the daily buyer-intelligence credit limit ${input.policy.dailyCreditLimit}.`,
      retryable: false,
      statusCode: 402,
    })
  }

  if (input.policy.monthlyCreditLimit !== null && monthlyCreditsUsed + estimatedCredits > input.policy.monthlyCreditLimit) {
    return block(base, {
      category: "credit_exhausted",
      message: `Estimated search cost would exceed the monthly buyer-intelligence credit limit ${input.policy.monthlyCreditLimit}.`,
      retryable: false,
      statusCode: 402,
    })
  }

  return base
}

function buildAllowedDecision(
  policy: BuyerUsagePolicy,
  estimatedCredits: number,
  dailyCreditsUsed: number,
  monthlyCreditsUsed: number,
): BuyerUsagePolicyDecision {
  return {
    canExecute: true,
    estimatedCredits,
    dailyCreditsUsed,
    monthlyCreditsUsed,
    ...(policy.dailyCreditLimit === null ? {} : {
      dailyCreditLimit: policy.dailyCreditLimit,
      dailyCreditsRemainingAfterEstimate: roundCredits(Math.max(0, policy.dailyCreditLimit - dailyCreditsUsed - estimatedCredits)),
    }),
    ...(policy.monthlyCreditLimit === null ? {} : {
      monthlyCreditLimit: policy.monthlyCreditLimit,
      monthlyCreditsRemainingAfterEstimate: roundCredits(Math.max(0, policy.monthlyCreditLimit - monthlyCreditsUsed - estimatedCredits)),
    }),
    ...(policy.searchCreditLimit === null ? {} : { searchCreditLimit: policy.searchCreditLimit }),
  }
}

function block(
  base: BuyerUsagePolicyDecision,
  error: {
    category: ProviderErrorCategory
    message: string
    retryable: boolean
    statusCode: number
  },
): BuyerUsagePolicyDecision {
  return {
    ...base,
    canExecute: false,
    category: error.category,
    message: error.message,
    retryable: error.retryable,
    statusCode: error.statusCode,
  }
}

function sumCredits(records: readonly ProviderUsageRecord[]): number {
  return records.reduce((total, record) => total + record.credits, 0)
}

function parseBoolean(value: string | undefined): boolean {
  return /^(1|true|yes|on)$/i.test(value?.trim() ?? "")
}

function parseLimit(value: string | undefined): number | null {
  if (!value?.trim()) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

function isSameUtcDay(left: string, right: string): boolean {
  const leftDate = new Date(left)
  const rightDate = new Date(right)
  if (!Number.isFinite(leftDate.getTime()) || !Number.isFinite(rightDate.getTime())) return false
  return leftDate.getUTCFullYear() === rightDate.getUTCFullYear()
    && leftDate.getUTCMonth() === rightDate.getUTCMonth()
    && leftDate.getUTCDate() === rightDate.getUTCDate()
}

function isSameUtcMonth(left: string, right: string): boolean {
  const leftDate = new Date(left)
  const rightDate = new Date(right)
  if (!Number.isFinite(leftDate.getTime()) || !Number.isFinite(rightDate.getTime())) return false
  return leftDate.getUTCFullYear() === rightDate.getUTCFullYear()
    && leftDate.getUTCMonth() === rightDate.getUTCMonth()
}

function roundCredits(value: number): number {
  return Number(value.toFixed(6))
}
