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

export type Task3ApiResponse<T extends Record<string, unknown>> = T & {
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
    'task3-search',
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
    { method: 'GET' },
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
    return {
      ok: false,
      error: {
        category: "malformed_provider_response",
        message: "V2 diagnostics response is malformed.",
        retryable: false,
      },
    } as Task3ApiResponse<V2ShadowDiagnostics>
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

export async function listTask3Leads(
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ leads: unknown[] }>> {
  return requestTask3Api("/api/v1/leads", { method: "GET" }, config)
}

export interface RevealedSearchContact {
  fullName?: string
  title?: string
  email?: string
  phone?: string
  linkedinUrl?: string
  verificationStatus?: string
}

/** Reveal one contact's email on demand via Apollo (spends Apollo credits per call). */
export async function revealSearchContact(
  input: {
    companyName?: string
    companyDomain?: string
    contactName?: string
    title?: string
    linkedinUrl?: string
  },
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ contact?: RevealedSearchContact }>> {
  return requestTask3Api("/api/v1/search-contacts/reveal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }, config)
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

async function requestTask3Api<T extends Record<string, unknown>>(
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
  return typeof value.phase === 'string'
    && typeof value.discovered === 'number'
    && typeof value.unique === 'number'
    && typeof value.processed === 'number'
    && typeof value.target === 'number'
    && typeof value.estimatedRemainingSeconds === 'number'
    && typeof value.updatedAt === 'string'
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
