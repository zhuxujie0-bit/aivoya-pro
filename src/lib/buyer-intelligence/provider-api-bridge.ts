import type { ProviderRuntime } from "./providers"

export const BUYER_INTELLIGENCE_API_ENDPOINTS = {
  providerStatus: "/api/v1/buyer-intelligence/providers/status",
  importYetiTest: "/api/v1/buyer-intelligence/providers/importyeti/test",
  apolloTest: "/api/v1/buyer-intelligence/providers/apollo/test",
  searches: "/api/v1/buyer-intelligence/searches",
  searchEstimate: "/api/v1/buyer-intelligence/searches/estimate",
  searchResults: (searchId: string) => `/api/v1/buyer-intelligence/searches/${encodeURIComponent(searchId)}/results`,
  buyerDossier: (buyerId: string) => `/api/v1/buyer-intelligence/buyers/${encodeURIComponent(buyerId)}`,
  tradeProfile: (buyerId: string) => `/api/v1/buyer-intelligence/buyers/${encodeURIComponent(buyerId)}/load-trade-profile`,
  enrichmentPack: (buyerId: string) => `/api/v1/buyer-intelligence/buyers/${encodeURIComponent(buyerId)}/generate-enrichment-pack`,
  outreach: (buyerId: string) => `/api/v1/buyer-intelligence/buyers/${encodeURIComponent(buyerId)}/generate-outreach`,
  campaignHandoff: (buyerId: string) => `/api/v1/buyer-intelligence/buyers/${encodeURIComponent(buyerId)}/campaign-handoff`,
  usage: "/api/v1/buyer-intelligence/provider-usage",
} as const

export type BuyerApiProvider = "importyeti" | "apollo"

export interface BuyerApiRequest<TBody = unknown> {
  method: "GET" | "POST"
  url: string
  headers: Record<string, string>
  body: TBody
}

export interface BuyerProviderBridgeState {
  canUseDemo: boolean
  canUseLive: boolean
  label: string
  reason: string
}

export function buildBuyerSearchApiRequest(input: {
  query: string
  searchJobId: string
  maxResults: number
}): BuyerApiRequest<{
  query: string
  maxResults: number
  mode: "provider_or_demo"
}> {
  return {
    method: "POST",
    url: BUYER_INTELLIGENCE_API_ENDPOINTS.searches,
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": input.searchJobId,
    },
    body: {
      query: normalizeQuery(input.query),
      maxResults: clampInt(input.maxResults, 1, 100),
      mode: "provider_or_demo",
    },
  }
}

export function buildBuyerSearchEstimateApiRequest(input: {
  query: string
  searchJobId: string
  maxResults: number
}): BuyerApiRequest<{
  query: string
  maxResults: number
  mode: "estimate_only"
}> {
  return {
    method: "POST",
    url: BUYER_INTELLIGENCE_API_ENDPOINTS.searchEstimate,
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": input.searchJobId,
    },
    body: {
      query: normalizeQuery(input.query),
      maxResults: clampInt(input.maxResults, 1, 100),
      mode: "estimate_only",
    },
  }
}

export function buildBuyerProviderDiagnosticRequest(input: {
  provider: BuyerApiProvider
  idempotencyKey: string
  envPreview?: Record<string, unknown>
}): BuyerApiRequest<{
  provider: BuyerApiProvider
  envPreview: Record<string, string>
}> {
  return {
    method: "POST",
    url: input.provider === "importyeti"
      ? BUYER_INTELLIGENCE_API_ENDPOINTS.importYetiTest
      : BUYER_INTELLIGENCE_API_ENDPOINTS.apolloTest,
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": input.idempotencyKey,
    },
    body: {
      provider: input.provider,
      envPreview: redactEnvPreview(input.envPreview),
    },
  }
}

export function classifyBuyerProviderBridge(input: {
  runtime: ProviderRuntime
  hasBackendBaseUrl: boolean
  tradeDataProvider?: string
  hasImportYetiKey?: boolean
}): BuyerProviderBridgeState {
  const provider = input.tradeDataProvider?.trim().toLowerCase() || "mock"
  if (provider === "mock") {
    return {
      canUseDemo: true,
      canUseLive: false,
      label: "演示模式",
      reason: "TRADE_DATA_PROVIDER=mock; buyer intelligence will use local demo fixtures.",
    }
  }
  if (!input.hasBackendBaseUrl) {
    return {
      canUseDemo: true,
      canUseLive: false,
      label: "等待后端",
      reason: "No backend API base URL is configured for provider calls.",
    }
  }
  if (input.runtime === "browser") {
    return {
      canUseDemo: true,
      canUseLive: false,
      label: "后端代理必需",
      reason: "Browser runtime cannot call live providers directly; use the backend API bridge.",
    }
  }
  if (provider !== "importyeti" || !input.hasImportYetiKey) {
    return {
      canUseDemo: true,
      canUseLive: false,
      label: "缺少配置",
      reason: "TRADE_DATA_PROVIDER=importyeti and IMPORTYETI_API_KEY are required for live buyer searches.",
    }
  }
  return {
    canUseDemo: true,
    canUseLive: true,
    label: "实时接口可用",
    reason: "Backend runtime has provider configuration and may execute live ImportYeti calls.",
  }
}

function normalizeQuery(value: string): string {
  return value.trim().replace(/\s+/g, " ")
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(Math.max(Math.trunc(value), min), max)
}

function redactEnvPreview(env: Record<string, unknown> = {}): Record<string, string> {
  return Object.fromEntries(Object.entries(env).map(([key, value]) => [
    key,
    isSecretKey(key) && value ? "[configured]" : value ? String(value) : "[missing]",
  ]))
}

function isSecretKey(key: string): boolean {
  return /(api[_-]?key|token|secret|password|credential|authorization)/i.test(key)
}
