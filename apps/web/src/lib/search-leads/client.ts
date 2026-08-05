export interface Task3ClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
  idempotencyKey?: string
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

export async function createSearchLeadJob(
  input: Task3SearchLeadJobInput,
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ job: unknown; results: unknown[] }>> {
  const idempotencySeed = `${input.query}:${input.location ?? ""}:${input.limit ?? 20}`
  const idempotencyKey = normalizeHeaderIdempotencyKey(
    input.idempotencyKey ?? `task3-search-${stableHash(idempotencySeed)}`,
    "task3-search",
  )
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

export async function listTask3Leads(
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<{ leads: unknown[] }>> {
  return requestTask3Api("/api/v1/leads", { method: "GET" }, config)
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
  const response = await requestFetch(`${normalizeTask3ApiBaseUrl(config.apiBaseUrl)}${path}`, init)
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
