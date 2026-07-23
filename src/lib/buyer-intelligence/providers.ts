import type { ProviderErrorCategory } from "./contracts"

export const TRADE_DATA_PROVIDER = "TRADE_DATA_PROVIDER"
export const IMPORTYETI_API_KEY = "IMPORTYETI_API_KEY"
export const IMPORTYETI_BASE_URL = "IMPORTYETI_BASE_URL"
export const IMPORTYETI_TIMEOUT_MS = "IMPORTYETI_TIMEOUT_MS"
export const IMPORTYETI_MAX_RETRIES = "IMPORTYETI_MAX_RETRIES"
export const IMPORTYETI_CONCURRENCY_LIMIT = "IMPORTYETI_CONCURRENCY_LIMIT"
export const IMPORTYETI_SEARCH_CREDIT_COST = "IMPORTYETI_SEARCH_CREDIT_COST"
export const IMPORTYETI_PROFILE_CREDIT_COST = "IMPORTYETI_PROFILE_CREDIT_COST"
export const IMPORTYETI_SHIPMENT_CREDIT_COST = "IMPORTYETI_SHIPMENT_CREDIT_COST"

export const IMPORTYETI_ENV_NAMES = {
  TRADE_DATA_PROVIDER,
  IMPORTYETI_API_KEY,
  IMPORTYETI_BASE_URL,
  IMPORTYETI_TIMEOUT_MS,
  IMPORTYETI_MAX_RETRIES,
  IMPORTYETI_CONCURRENCY_LIMIT,
  IMPORTYETI_SEARCH_CREDIT_COST,
  IMPORTYETI_PROFILE_CREDIT_COST,
  IMPORTYETI_SHIPMENT_CREDIT_COST,
} as const

export type ProviderRuntime = "browser" | "server"
export type ProviderState = "mock" | "manual" | "disabled" | "live-ready"

export interface ProviderStatusView {
  provider: string
  state: ProviderState
  label: string
  isLive: boolean
  isOperationalFromBrowser: boolean
  requiresBackend: boolean
  secretsExposed: false
  safeConfig: Record<string, string>
  reasons: string[]
}

export function resolveProviderStatus(input: {
  provider: string
  configuredProvider?: string
  liveProvider: string
  runtime: ProviderRuntime
  requiredConfig?: Record<string, unknown>
  requiredConfigKeys?: readonly string[]
}): ProviderStatusView {
  const configured = (input.configuredProvider ?? "disabled").trim().toLowerCase()
  const safeConfig = redactProviderConfig(input.requiredConfig)
  if (configured === "mock") return status(input.provider, "mock", "Mock provider", false, true, false, safeConfig, "Mock provider mode is configured.")
  if (configured === "manual") return status(input.provider, "manual", "Manual provider", false, false, false, safeConfig, "Manual export mode is configured.")
  if (!configured || configured === "disabled" || configured !== input.liveProvider) return status(input.provider, "disabled", "Disabled provider", false, false, true, safeConfig, "Provider is disabled by configuration.")
  const missing = (input.requiredConfigKeys ?? []).filter((key) => !input.requiredConfig?.[key])
  if (missing.length > 0) return status(input.provider, "disabled", "Disabled provider", false, false, true, safeConfig, `Missing required backend config: ${missing.join(", ")}.`)
  if (input.runtime === "browser") return status(input.provider, "disabled", "Disabled provider", false, false, true, safeConfig, `Live ${input.provider} calls require a backend adapter.`)
  return status(input.provider, "live-ready", "Live-ready provider", true, false, true, safeConfig, "Backend configuration is present; live calls must run server-side.")
}

export function buildImportYetiSearchPayload(input: {
  productName: string
  productKeywords?: readonly string[]
  hsCodes?: readonly string[]
  buyerCountries?: readonly string[]
  supplierCountries?: readonly string[]
  limit?: number
  page?: number
}) {
  return {
    provider: "importyeti" as const,
    operation: "search_buyers" as const,
    query: {
      productName: required(input.productName),
      keywords: unique(input.productKeywords),
      hsCodes: unique(input.hsCodes),
      buyerCountries: unique(input.buyerCountries).map((value) => value.toUpperCase()),
      supplierCountries: unique(input.supplierCountries).map((value) => value.toUpperCase()),
    },
    pagination: {
      limit: clampInt(input.limit ?? 25, 1, 100),
      page: clampInt(input.page ?? 1, 1, 10000),
    },
    include: ["company", "shipment_summary", "trade_relationships"] as const,
    noLiveRequest: true as const,
  }
}

export function buildImportYetiCompanyProfilePayload(input: {
  externalCompanyId: string
  companyName?: string
  domain?: string
  shipmentLimit?: number
}) {
  return {
    provider: "importyeti" as const,
    operation: "company_profile" as const,
    externalCompanyId: required(input.externalCompanyId),
    ...(optional(input.companyName) ? { companyName: optional(input.companyName) } : {}),
    ...(normalizeDomain(input.domain) ? { domain: normalizeDomain(input.domain) } : {}),
    include: ["company", "shipments", "suppliers", "shipment_products"] as const,
    shipmentLimit: clampInt(input.shipmentLimit ?? 50, 1, 1000),
    noLiveRequest: true as const,
  }
}

export function estimateImportYetiUsage(input: {
  maxResults: number
  includeProfiles?: boolean
  includeShipments?: boolean
}, costs: {
  searchCreditCost: number
  profileCreditCost: number
  shipmentCreditCost: number
}) {
  const count = clampInt(input.maxResults, 0, 10000)
  const lineItems = [{ item: "search", quantity: 1, unitCredits: costs.searchCreditCost, credits: costs.searchCreditCost }]
  if (input.includeProfiles) lineItems.push({ item: "profile", quantity: count, unitCredits: costs.profileCreditCost, credits: count * costs.profileCreditCost })
  if (input.includeShipments) lineItems.push({ item: "shipment", quantity: count, unitCredits: costs.shipmentCreditCost, credits: count * costs.shipmentCreditCost })
  return {
    provider: "importyeti" as const,
    estimatedCredits: lineItems.reduce((total, item) => total + item.credits, 0),
    lineItems,
  }
}

export function createImportYetiAdapter(config: { runtime: ProviderRuntime; tradeDataProvider?: string; hasApiKey?: boolean }) {
  return {
    provider: "importyeti" as const,
    status: resolveProviderStatus({
      provider: "importyeti",
      configuredProvider: config.tradeDataProvider,
      liveProvider: "importyeti",
      runtime: config.runtime,
      requiredConfig: { IMPORTYETI_API_KEY: config.hasApiKey ? "[configured server-side]" : "" },
      requiredConfigKeys: ["IMPORTYETI_API_KEY"],
    }),
    capabilities: {
      canFetchLive: false,
      canBuildSearchPayload: true,
      canBuildProfilePayload: true,
      supportsManualImport: true,
    },
    buildSearchPayload: buildImportYetiSearchPayload,
    buildCompanyProfilePayload: buildImportYetiCompanyProfilePayload,
    estimateUsage: estimateImportYetiUsage,
  }
}

export function buildApolloContactEnrichmentPayload(input: {
  mode?: "manual" | "connected"
  company: { name: string; domain?: string; country?: string; website?: string }
  buyerProfile?: { productCategories?: readonly string[]; shipmentCount12m?: number; latestShipmentDate?: string; importEvidenceSummary?: string }
  searchCriteria?: { titles?: readonly string[]; departments?: readonly string[]; seniorities?: readonly string[]; maxContacts?: number }
}) {
  return {
    provider: "apollo" as const,
    operation: "contact_enrichment" as const,
    mode: input.mode ?? "manual",
    company: {
      name: required(input.company.name),
      ...(normalizeDomain(input.company.domain ?? input.company.website) ? { domain: normalizeDomain(input.company.domain ?? input.company.website) } : {}),
      ...(optional(input.company.country) ? { country: optional(input.company.country)?.toUpperCase() } : {}),
      ...(optional(input.company.website) ? { website: optional(input.company.website) } : {}),
    },
    buyerContext: {
      productCategories: unique(input.buyerProfile?.productCategories),
      ...(input.buyerProfile?.shipmentCount12m === undefined ? {} : { shipmentCount12m: input.buyerProfile.shipmentCount12m }),
      ...(input.buyerProfile?.latestShipmentDate === undefined ? {} : { latestShipmentDate: input.buyerProfile.latestShipmentDate }),
      ...(optional(input.buyerProfile?.importEvidenceSummary) ? { importEvidenceSummary: optional(input.buyerProfile?.importEvidenceSummary) } : {}),
    },
    contactFilters: {
      titles: unique(input.searchCriteria?.titles),
      departments: unique(input.searchCriteria?.departments),
      seniorities: unique(input.searchCriteria?.seniorities),
      maxContacts: clampInt(input.searchCriteria?.maxContacts ?? 10, 1, 100),
    },
    requestedFields: ["full_name", "title", "seniority", "department", "email_status", "linkedin_url"] as const,
    noLiveRequest: true as const,
  }
}

export function createApolloAdapter(config: { runtime: ProviderRuntime; contactEnrichmentProvider?: string; hasApiKey?: boolean }) {
  return {
    provider: "apollo" as const,
    status: resolveProviderStatus({
      provider: "apollo",
      configuredProvider: config.contactEnrichmentProvider,
      liveProvider: "apollo",
      runtime: config.runtime,
      requiredConfig: { APOLLO_API_KEY: config.hasApiKey ? "[configured server-side]" : "" },
      requiredConfigKeys: ["APOLLO_API_KEY"],
    }),
    capabilities: { canEnrichLive: false, supportsManualImport: true },
    buildContactEnrichmentPayload: buildApolloContactEnrichmentPayload,
  }
}

export function buildGoogleVerificationQueryPackage(input: {
  companyName: string
  domain?: string
  country?: string
  productKeywords?: readonly string[]
  hsCodes?: readonly string[]
  buyerSignals?: readonly string[]
}) {
  const company = required(input.companyName)
  const domain = normalizeDomain(input.domain)
  const product = unique(input.productKeywords)[0] ?? "products"
  const hs = unique(input.hsCodes)[0]
  const signal = unique(input.buyerSignals)[0] ?? "recent imports"
  return {
    provider: "google" as const,
    operation: "company_verification_query_package" as const,
    noLiveSearch: true as const,
    company: {
      name: company,
      ...(domain ? { domain } : {}),
      ...(optional(input.country) ? { country: optional(input.country)?.toUpperCase() } : {}),
    },
    groups: {
      identity: [{ label: "Official identity", query: join([quote(company), domain, "official website", "company address"]), purpose: "Verify official identity and location." }],
      product: [{ label: "Product fit", query: join([quote(company), quote(product), hs ? quote(hs) : undefined, "imports"]), purpose: "Check product category fit." }],
      procurement: [{ label: "Procurement behavior", query: join([quote(company), "supplier", "vendor", "procurement", "sourcing"]), purpose: "Find supplier and procurement signals." }],
      timing_signals: [{ label: "Timing signals", query: join([quote(company), quote(signal), "expansion", "new product", "hiring"]), purpose: "Find timing signals." }],
      contact_discovery: [{ label: "Contact discovery", query: join([quote(company), domain, "procurement", "sourcing", "manager", "contact"]), purpose: "Prepare manual contact discovery." }],
    },
  }
}

export function normalizeProviderError(input: {
  provider: string
  operation: string
  error: unknown
}) {
  const record = toRecord(input.error)
  const statusCode = numberValue(record.status) ?? numberValue(record.statusCode)
  const message = stringValue(record.message) ?? `${input.provider} ${input.operation} failed.`
  const category = providerCategory(statusCode, stringValue(record.code), message)
  return {
    provider: input.provider,
    operation: input.operation,
    category,
    retryable: ["rate_limited", "provider_unavailable", "timeout"].includes(category),
    safeMessage: redact(message),
    ...(statusCode === undefined ? {} : { statusCode }),
  }
}

function status(provider: string, state: ProviderState, label: string, isLive: boolean, isOperationalFromBrowser: boolean, requiresBackend: boolean, safeConfig: Record<string, string>, reason: string): ProviderStatusView {
  return { provider, state, label, isLive, isOperationalFromBrowser, requiresBackend, secretsExposed: false, safeConfig, reasons: [reason] }
}

function redactProviderConfig(config: Record<string, unknown> = {}) {
  return Object.fromEntries(Object.entries(config).map(([key, value]) => [
    key,
    value === undefined || value === null || value === ""
      ? "[missing]"
      : /(api[_-]?key|token|secret|password|credential|authorization)/i.test(key)
        ? "[configured]"
        : String(value),
  ]))
}

function providerCategory(statusCode: number | undefined, code: string | undefined, message: string): ProviderErrorCategory {
  const lowered = `${code ?? ""} ${message}`.toLowerCase()
  if (lowered.includes("missing_config")) return "missing_config"
  if (lowered.includes("cancel")) return "cancelled_request"
  if (lowered.includes("timeout") || statusCode === 408) return "timeout"
  if (statusCode === 400 || statusCode === 422) return "validation_failed"
  if (statusCode === 401) return "authentication_failed"
  if (statusCode === 403) return "authorization_failed"
  if (statusCode === 404) return "record_not_found"
  if (statusCode === 409) return "duplicate_request"
  if (statusCode === 429 && /(credit|quota|balance).*(exhaust|insufficient|deplet|spent)/i.test(message)) return "credit_exhausted"
  if (statusCode === 429) return "rate_limited"
  if (statusCode !== undefined && statusCode >= 500) return "provider_unavailable"
  if (/malformed|invalid json|parse error|unexpected token/i.test(message)) return "malformed_response"
  return "unknown_provider_error"
}

function redact(message: string): string {
  return message
    .replace(/(x-api-key:\s*)[^\s,;]+/gi, "$1[redacted]")
    .replace(/(x-api-key"\s*:\s*")[^"]+/gi, "$1[redacted]")
    .replace(/(authorization:\s*bearer\s+)[^\s,;]+/gi, "$1[redacted]")
    .replace(/(bearer\s+)[^\s,;]+/gi, "$1[redacted]")
    .replace(/([A-Z0-9_]*(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*\s*=\s*)[^\s,;]+/gi, "$1[redacted]")
}

function unique(values: readonly string[] = []): string[] {
  const seen = new Set<string>()
  return values.map((value) => value.trim().replace(/\s+/g, " ")).filter((value) => {
    const key = value.toLowerCase()
    if (!value || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function normalizeDomain(value: string | undefined): string | undefined {
  const raw = optional(value)
  if (!raw) return undefined
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`)
    return url.hostname.replace(/^www\./i, "").toLowerCase()
  } catch {
    return raw.split(/[/?#]/)[0]?.replace(/^www\./i, "").toLowerCase()
  }
}

function optional(value: string | undefined): string | undefined {
  const normalized = value?.trim().replace(/\s+/g, " ")
  return normalized ? normalized : undefined
}

function required(value: string): string {
  return optional(value) ?? ""
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(Math.max(Math.trunc(value), min), max)
}

function quote(value: string): string {
  return `"${value.replaceAll('"', '\\"')}"`
}

function join(values: readonly (string | undefined)[]): string {
  return values.filter((value): value is string => Boolean(value)).join(" ")
}

function toRecord(error: unknown): Record<string, unknown> {
  if (error instanceof Error) return { name: error.name, message: error.message }
  if (typeof error === "object" && error !== null) return error as Record<string, unknown>
  if (typeof error === "string") return { message: error }
  return { message: "Unknown provider error." }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}
