export interface Task3ClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
  idempotencyKey?: string
  signal?: AbortSignal
}

export interface Task3SearchLeadJobInput {
  query: string
  limit?: number
  location?: string
  radiusMiles?: number
  /**
   * "discovery" returns company-only results fast (skips synchronous per-company contact/email/AI
   * enrichment, ~24s/company). The interactive search page uses this so a single browser request
   * finishes well within the gateway timeout; contacts are enriched on demand from the drawer.
   */
  detailLevel?: 'discovery' | 'full'
  country?: string
  buyerType?: string
  idempotencyKey?: string
}

export interface V2ShadowDiagnostics {
  [key: string]: unknown
  dataMode: "replay" | "live"
  phase: string
  providerCounts: Array<{ providerId: string; raw: number; unique: number; rejected: number; enriched: number; failed: number }>
  tierCounts: Record<string, number>
  warnings: string[]
  summary: { legacyResultCount: number; v2ResultCount: number }
  results?: Array<Record<string, unknown>>
}

export interface SearchJobProgress {
  phase: 'analyzing' | 'planning' | 'discovering' | 'verifying' | 'deduplicating' | 'scoring' | 'completed' | 'failed'
  discovered: number
  unique: number
  processed: number
  target: number
  estimatedRemainingSeconds: number
  updatedAt: string
  providers: Array<{
    providerId: string
    status: 'running' | 'completed' | 'failed'
    raw: number
    unique: number
  }>
}

export interface Task3LeadInput {
  company: string
  website?: string
  importYetiSlug?: string
  contact?: string
  email?: string
  title?: string
  phone?: string
  country?: string
  city?: string
  state?: string
  source?: string
}

export interface ManualCustomerInput {
  company: {
    name: string
    website?: string
    category?: string
    country?: string
    state?: string
    city?: string
    address?: string
    phone?: string
  }
  contact: {
    fullName: string
    title?: string
    email?: string
    phone?: string
    linkedinUrl?: string
  }
}

export type Task3ApiResponse<T extends object> = T & {
  ok: boolean
  error?: {
    providerId?: string
    category?: string
    message?: string
    retryable?: boolean
  }
}

export function normalizeTask3ApiBaseUrl(value: string | undefined): string {
  return value?.trim().replace(/\/+$/, "") ?? ""
}

/** Keeps the browser progress poll keyed to the same idempotent job as the POST. */
export function createSearchLeadJobRequestIdentity(input: Task3SearchLeadJobInput): { idempotencyKey: string; jobId: string } {
  const idempotencySeed = `${input.query}:${input.location ?? ""}:${input.limit ?? 20}`
  const idempotencyKey = normalizeHeaderIdempotencyKey(
    input.idempotencyKey ?? `task3-search-${stableHash(idempotencySeed)}`,
    "task3-search",
  )
  return {
    idempotencyKey,
    jobId: `search-job-${stableHash(`${input.query}:${idempotencyKey}`)}`,
  }
}

export async function createSearchLeadJob(
  input: Task3SearchLeadJobInput,
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ job: unknown; results: unknown[] }>> {
  const { idempotencyKey } = createSearchLeadJobRequestIdentity(input)
  const { idempotencyKey: _idempotencyKey, ...body } = input
  void _idempotencyKey
  return requestTask3Api("/api/v1/search-jobs", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      ...body,
      limit: input.limit ?? 20,
    }),
  }, config)
}

export async function getSearchJobProgress(
  jobId: string,
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ progress: SearchJobProgress }>> {
  const response = await requestTask3Api<{ progress?: unknown }>(
    `/api/v1/search-jobs/${encodeURIComponent(jobId)}/progress`,
    { method: "GET" },
    config,
  )
  if (!response.ok) return response as Task3ApiResponse<{ progress: SearchJobProgress }>
  if (!isSearchJobProgress(response.progress)) return malformedTask3Response() as unknown as Task3ApiResponse<{ progress: SearchJobProgress }>
  return { ok: true, progress: response.progress }
}

/** Adds persisted search results by their server-owned IDs, preserving exact company identity. */
export async function addSearchResultsToLeadPool(
  jobId: string,
  resultIds: readonly string[],
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ leadIds: string[]; createdCount: number; duplicateCount: number }>> {
  return requestTask3Api(`/api/v1/search-jobs/${encodeURIComponent(jobId)}/lead-pool`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ resultIds }),
  }, config)
}

export async function getV2ShadowDiagnostics(
  jobId: string,
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<V2ShadowDiagnostics>> {
  const response = await requestTask3Api<{ data?: unknown }>(`/api/v1/search-jobs/${encodeURIComponent(jobId)}/v2-shadow`, { method: "GET" }, config)
  if (!response.ok) return response as Task3ApiResponse<V2ShadowDiagnostics>
  if (!isV2ShadowDiagnostics(response.data)) {
    return task3ClientError({
      category: "malformed_provider_response",
      message: "V2 diagnostics response is malformed.",
      retryable: false,
    }) as unknown as Task3ApiResponse<V2ShadowDiagnostics>
  }
  return { ok: true, ...response.data }
}

export async function createTask3Lead(
  input: Task3LeadInput,
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ lead: unknown }>> {
  return requestTask3Api("/api/v1/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }, config)
}

export async function createManualCustomer(
  input: ManualCustomerInput,
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ lead: unknown; duplicate: boolean }>> {
  const response: unknown = await requestTask3Api<Record<string, unknown>>("/api/v1/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      company: {
        name: input.company.name,
        website: input.company.website,
        category: input.company.category,
        country: input.company.country,
        state: input.company.state,
        city: input.company.city,
        address: input.company.address,
        phone: input.company.phone,
      },
      contact: {
        fullName: input.contact.fullName,
        title: input.contact.title,
        email: input.contact.email,
        phone: input.contact.phone,
        linkedinUrl: input.contact.linkedinUrl,
      },
    }),
  }, config)
  if (!isRecordValue(response)) return malformedTask3Response()
  if (response.ok === false) return task3ClientError(response.error as Task3ApiResponse<Record<string, unknown>>["error"])
  if (response.ok !== true) return malformedTask3Response()
  if (!isManualCustomerSuccess(response)) return malformedTask3Response()
  return { ok: true, lead: response.lead, duplicate: response.duplicate }
}

export interface LeadPoolSummaryDto {
  leadCount: number
  companyCount: number
  pendingCount: number
  highRiskCount: number
  fullyVerifiedCount: number
  fullyVerifiedRate: number
  verificationPassRate: number
  averageCredibility: number
  averagePriority: number
  highPriorityCount: number
}

export async function listTask3Leads(
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ leads: unknown[]; summary: LeadPoolSummaryDto }>> {
  return requestTask3Api("/api/v1/leads", { method: "GET" }, config)
}

export interface TradeSupplierDto {
  name: string
  country?: string
  shipments12m?: number
  businessLength?: string
  isNew?: boolean
  additionalFields: Record<string, SafeProviderValueDto>
}

export type SafeProviderValueDto = null | string | number | boolean | SafeProviderValueDto[] | {
  [key: string]: SafeProviderValueDto
}

export interface ImportYetiHsCodeNodeDto {
  hsCode?: string
  shipments?: number
  shipments12m?: number
  weight?: number
  teu?: number
  description?: string
  isActive?: boolean
  children: ImportYetiHsCodeNodeDto[]
  additionalFields: Record<string, SafeProviderValueDto>
}

export interface ImportYetiProfileRowDto {
  name?: string
  country?: string
  shipments?: number
  shipments12m?: number
  businessLength?: string
  isNew?: boolean
  additionalFields: Record<string, SafeProviderValueDto>
}

export interface CompleteImportYetiCompanyProfileDto {
  identity?: {
    title?: string
    aliases: string[]
    country?: string
    countryCode?: string
  }
  contacts?: {
    address?: string
    addressPlain?: string
    website?: string
    phoneNumber?: string
    otherWebsites: Array<{
      website?: string
      frequency?: number
      additionalFields: Record<string, SafeProviderValueDto>
    }>
    otherAddresses: Array<Record<string, SafeProviderValueDto>>
    contactInfo?: SafeProviderValueDto
  }
  shipmentSummary: {
    firstShipmentDate?: string
    lastShipmentDate?: string
    totalShipments?: number
    monthlyTeuRecent?: number
    monthlyTeuPrior?: number
    activeYears?: number
    monthsSinceLastShipment?: number
    trend?: "increasing" | "declining" | "steady"
    chinaShipmentSharePct?: number
  }
  hsCodes: ImportYetiHsCodeNodeDto[]
  suppliers: ImportYetiProfileRowDto[]
  tradingPartners: ImportYetiProfileRowDto[]
  logistics: Record<string, SafeProviderValueDto>
  additionalFields: Record<string, SafeProviderValueDto>
}

export interface ImportYetiSalesBriefDto {
  buyerSummary: string
  purchaseSignals: string[]
  productFocus: string[]
  supplierInsights: string[]
  targetRoles: string[]
  outreachAngle: string
  nextSteps: string[]
  cautions: string[]
  source: "openai" | "deterministic"
  model: string
  generatedAt: string
  schemaVersion: string
}

export interface CompanyTradeDetailDto {
  slug: string
  lastShipmentDate?: string
  firstShipmentDate?: string
  activeYears?: number
  monthsSinceLastShipment?: number
  trend?: "increasing" | "declining" | "steady"
  monthlyTeuRecent?: number
  monthlyTeuPrior?: number
  totalShipments?: number
  chinaShipmentSharePct?: number
  suppliers?: TradeSupplierDto[]
  newSupplierSignal?: boolean
  salesBrief?: ImportYetiSalesBriefDto
  profile: CompleteImportYetiCompanyProfileDto
}

export interface CompanyTradeDetailEnvelopeDto {
  detail?: CompanyTradeDetailDto
  cacheState?: "miss" | "durable_hit" | "idempotency_hit"
  fetchedAt?: string
  requestCost?: number
  schemaVersion?: string
}

/** Lazily fetch ImportYeti deep trade detail for one company. Cache provenance is returned with the detail. */
export async function fetchTask3CompanyTradeDetail(
  slug: string,
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<CompanyTradeDetailEnvelopeDto>> {
  return requestTask3Api(`/api/v1/companies/${encodeURIComponent(slug)}/trade-detail`, { method: "GET" }, config)
}

/** Resolve a general-discovery company to its customs profile, then load cached detail. */
export async function resolveTask3CompanyTradeDetail(
  input: { name: string; website?: string; country?: string },
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ slug?: string }>> {
  const params = new URLSearchParams({ name: input.name })
  if (input.website) params.set("website", input.website)
  if (input.country) params.set("country", input.country)
  return requestTask3Api(`/api/v1/companies/resolve-trade-detail?${params.toString()}`, { method: "GET" }, config)
}

/** Explicitly refresh one cached ImportYeti company profile after paid confirmation. */
export async function refreshTask3CompanyTradeDetail(
  slug: string,
  idempotencyKey: string,
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<CompanyTradeDetailEnvelopeDto>> {
  return requestTask3Api(`/api/v1/companies/${encodeURIComponent(slug)}/trade-detail/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ confirmPaidRefresh: true }),
  }, config)
}

export interface ProviderBalanceDto {
  kind: 'balance'
  unit: 'credits' | 'usd'
  value: number
  status?: string
  updatedAt: string
}

export interface ProviderUsageDto {
  kind: 'usage'
  unit: 'requests' | 'calls'
  used: number
  limit?: number
  updatedAt: string
}

export type ProviderCreditEntry = ProviderBalanceDto | ProviderUsageDto

export interface ProviderCreditsDto {
  importyeti?: ProviderCreditEntry | null
  outscraper?: ProviderCreditEntry | null
  apollo?: ProviderCreditEntry | null
  openai?: ProviderCreditEntry | null
}

export interface CompanySocialLinksDto {
  linkedin?: string
  facebook?: string
  twitter?: string
  instagram?: string
  youtube?: string
  tiktok?: string
}

/**
 * On-demand social enrichment for one company. Spends Outscraper credits, saves
 * the links onto the company in the database, and returns them.
 */
export async function enrichTask3CompanySocials(
  input: { domain: string; name?: string },
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ socials?: CompanySocialLinksDto; saved?: boolean }>> {
  return requestTask3Api("/api/v1/companies/social-enrich", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ domain: input.domain, name: input.name }),
  }, config)
}

/**
 * Read the latest provider credit balances. The default read is free (returns the
 * last value captured from prior calls); refresh=true forces a ~0.1-credit poll.
 */
export async function fetchTask3ProviderCredits(
  config: Task3ClientConfig = {},
  opts: { refresh?: boolean } = {},
): Promise<Task3ApiResponse<{ credits?: ProviderCreditsDto }>> {
  const query = opts.refresh ? "?refresh=true" : ""
  return requestTask3Api(`/api/v1/provider-credits${query}`, { method: "GET" }, config)
}

export async function verifyTask3Lead(
  leadId: string,
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ verification: unknown }>> {
  const idempotencyKey = config.idempotencyKey
    ? normalizeHeaderIdempotencyKey(config.idempotencyKey, "task3-verify")
    : undefined
  return requestTask3Api(`/api/v1/leads/${encodeURIComponent(leadId)}/verify`, {
    method: "POST",
    headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
  }, config)
}

async function requestTask3Api<T extends object>(
  path: string,
  init: RequestInit,
  config: Task3ClientConfig,
): Promise<Task3ApiResponse<T>> {
  const requestFetch = config.fetch ?? fetch
  const response = await requestFetch(`${normalizeTask3ApiBaseUrl(config.apiBaseUrl)}${path}`, {
    ...init,
    signal: config.signal ?? init.signal,
  })
  const body = await response.json().catch(() => ({
    ok: false,
    error: {
      category: "malformed_provider_response",
      message: "Task 3 API returned a non-JSON response.",
      retryable: false,
    },
  }))
  if (!response.ok && body && typeof body === "object" && "error" in body) {
    return body as Task3ApiResponse<T>
  }
  return body as Task3ApiResponse<T>
}

function isManualCustomerSuccess(value: Record<string, unknown>): value is Record<string, unknown> & {
  ok: true
  lead: unknown
  duplicate: boolean
} {
  return value.ok === true
    && "lead" in value
    && isRecordValue(value.lead)
    && typeof value.duplicate === "boolean"
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function isV2ShadowDiagnostics(value: unknown): value is V2ShadowDiagnostics {
  return isRecordValue(value)
    && (value.dataMode === "live" || value.dataMode === "replay")
    && typeof value.phase === "string"
    && Array.isArray(value.providerCounts)
    && isRecordValue(value.tierCounts)
    && Array.isArray(value.warnings)
    && isRecordValue(value.summary)
    && typeof value.summary.legacyResultCount === "number"
    && typeof value.summary.v2ResultCount === "number"
}

function isSearchJobProgress(value: unknown): value is SearchJobProgress {
  if (!isRecordValue(value) || !Array.isArray(value.providers)) return false
  return typeof value.phase === "string"
    && typeof value.discovered === "number"
    && typeof value.unique === "number"
    && typeof value.processed === "number"
    && typeof value.target === "number"
    && typeof value.estimatedRemainingSeconds === "number"
    && typeof value.updatedAt === "string"
}

function malformedTask3Response(): Task3ApiResponse<{ lead: unknown; duplicate: boolean }> {
  return task3ClientError({
    category: "malformed_provider_response",
    message: "Task 3 API returned a non-JSON response.",
    retryable: false,
  })
}

function task3ClientError(error: Task3ApiResponse<Record<string, unknown>>["error"]): Task3ApiResponse<{ lead: unknown; duplicate: boolean }> {
  return {
    ok: false,
    error,
  } as Task3ApiResponse<{ lead: unknown; duplicate: boolean }>
}

function stableHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function normalizeHeaderIdempotencyKey(value: string, prefix: string): string {
  const clean = value.trim()
  if (/^[A-Za-z0-9._:-]+$/.test(clean)) return clean
  return `${prefix}-${stableHash(clean)}`
}
