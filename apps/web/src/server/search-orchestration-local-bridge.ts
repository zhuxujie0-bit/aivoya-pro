import { z } from "zod"

import {
  createSearchOrchestrationV2Runner,
  isSearchOrchestrationShadowEnabled,
  type SearchOrchestrationShadowEnv,
  type SearchOrchestrationShadowRunInput,
  type SearchOrchestrationShadowRunner,
} from "./search-orchestration-shadow-service"

const LOCAL_WORKER_TIMEOUT_MS = 30_000

export interface SearchOrchestrationLocalBridgeEnv extends SearchOrchestrationShadowEnv {
  NODE_ENV?: string
  SEARCH_ORCHESTRATION_V2_LOCAL_RUNNER?: string
  /** Worker-owned setting. It is parsed here only to share the local contract. */
  SEARCH_ORCHESTRATION_V2_DATA_MODE?: string
}

export type LocalV2DataMode = "replay" | "live"
export type SearchOrchestrationLocalRunHandle = string

export interface SearchOrchestrationLocalRunRequest {
  run: SearchOrchestrationShadowRunInput
}

export interface SearchOrchestrationLocalApolloPeopleRequest {
  handle: SearchOrchestrationLocalRunHandle
  company: { id: string; identityConfidence: number }
}

export interface SearchOrchestrationLocalPersistRequest {
  handle: SearchOrchestrationLocalRunHandle
  record: {
    run: SearchOrchestrationShadowRunInput
    resolvedCompanies: readonly { id: string; identityConfidence: number }[]
    contacts: readonly unknown[]
    providerOutcomes: readonly unknown[]
    tradeSnapshots: readonly unknown[]
  }
}

export interface SearchOrchestrationLocalDiagnosticsReader {
  getShadowDiagnostics(input: { tenantId: string; jobId: string }): Promise<SearchOrchestrationLocalDiagnostics | null>
}

export interface SearchOrchestrationLocalDiagnostics {
  dataMode: "replay" | "live"
  phase: string
  providerCounts: readonly { providerId: string; raw: number; unique: number; rejected: number; enriched: number; failed: number }[]
  tierCounts: Readonly<Record<string, number>>
  warnings: readonly string[]
  summary: { legacyResultCount: number; v2ResultCount: number }
  results?: readonly Record<string, unknown>[]
}

const localRunResponseSchema = z.object({
  handle: z.string().trim().min(1),
  companies: z.array(z.object({ id: z.string().min(1), identityConfidence: z.number().finite() })),
  providerOutcomes: z.array(z.unknown()),
  tradeSnapshots: z.array(z.unknown()),
})

/** Defaults to replay; callers cannot use an invalid value to select live mode. */
export function parseLocalV2DataMode(value: string | undefined): LocalV2DataMode | undefined {
  if (value === undefined || value.trim() === "") return "replay"
  const normalized = value.trim().toLowerCase()
  return normalized === "replay" || normalized === "live" ? normalized : undefined
}

/** Validates the server-only, development-only configuration for the loopback bridge. */
export function isLocalV2RunnerEnabled(env: SearchOrchestrationLocalBridgeEnv): boolean {
  return env.NODE_ENV === "development"
    && isEnabled(env.SEARCH_ORCHESTRATION_V2_LOCAL_RUNNER)
    && isSearchOrchestrationShadowEnabled(env)
    && Boolean(nonEmpty(env.SEARCH_ORCHESTRATION_V2_WORKER_TOKEN))
    && isExactLoopbackWorkerUrl(env.SEARCH_ORCHESTRATION_V2_WORKER_URL)
}

/**
 * Builds the web-side adapter for the worker-owned V2 pipeline. Data mode is
 * intentionally absent from every request: the worker chooses it from its own
 * server environment.
 */
export function createLocalV2ShadowRunner(input: {
  env: SearchOrchestrationLocalBridgeEnv
  fetch?: typeof globalThis.fetch
}): SearchOrchestrationShadowRunner | undefined {
  if (!input.fetch || !isLocalV2RunnerEnabled(input.env)) return undefined

  const baseUrl = new URL(input.env.SEARCH_ORCHESTRATION_V2_WORKER_URL!.trim())
  const token = nonEmpty(input.env.SEARCH_ORCHESTRATION_V2_WORKER_TOKEN)!
  const call = <T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> => postLocalV2Json({
    fetch: input.fetch!, baseUrl, token, path, body, schema,
  })

  return createSearchOrchestrationV2Runner({
    orchestrator: {
      async run(run) {
        const response = await call("/v1/search-orchestration/shadow/run", { run } satisfies SearchOrchestrationLocalRunRequest, localRunResponseSchema)
        return {
          companies: response.companies,
          providerOutcomes: response.providerOutcomes,
          tradeSnapshots: response.tradeSnapshots,
          handle: response.handle,
        }
      },
    },
    apolloPeople: {
      enrich(company, handle) {
        return call("/v1/search-orchestration/shadow/apollo-people", { handle: requiredHandle(handle), company } satisfies SearchOrchestrationLocalApolloPeopleRequest, z.unknown())
      },
    },
    shadowStore: {
      persist(record, handle) {
        return call("/v1/search-orchestration/shadow/persist", { handle: requiredHandle(handle), record } satisfies SearchOrchestrationLocalPersistRequest, z.unknown())
      },
    },
  })
}

export function createLocalV2ShadowDiagnosticsReader(input: {
  env: SearchOrchestrationLocalBridgeEnv
  fetch?: typeof globalThis.fetch
}): SearchOrchestrationLocalDiagnosticsReader | undefined {
  if (!input.fetch || !isLocalV2RunnerEnabled(input.env)) return undefined
  const baseUrl = new URL(input.env.SEARCH_ORCHESTRATION_V2_WORKER_URL!.trim())
  const token = nonEmpty(input.env.SEARCH_ORCHESTRATION_V2_WORKER_TOKEN)!
  return {
    async getShadowDiagnostics({ tenantId, jobId }) {
      const response = await input.fetch!(new URL(`/v1/search-orchestration/shadow/diagnostics/${encodeURIComponent(jobId)}?tenantId=${encodeURIComponent(tenantId)}`, baseUrl), {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(LOCAL_WORKER_TIMEOUT_MS),
      })
      if (response.status === 404) return null
      if (!response.ok) throw new Error(`local V2 worker returned ${response.status}`)
      return response.json() as Promise<SearchOrchestrationLocalDiagnostics>
    },
  }
}

/** Shared JSON parser for worker response handling; malformed or mismatched bodies fail closed. */
export async function parseLocalV2JsonResponse<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new Error("INVALID_LOCAL_V2_WORKER_RESPONSE")
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new Error("INVALID_LOCAL_V2_WORKER_RESPONSE")
  return parsed.data
}

async function postLocalV2Json<T>(input: {
  fetch: typeof globalThis.fetch
  baseUrl: URL
  token: string
  path: string
  body: unknown
  schema: z.ZodType<T>
}): Promise<T> {
  const response = await input.fetch(new URL(input.path, input.baseUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${input.token}` },
    body: JSON.stringify(input.body),
    signal: AbortSignal.timeout(LOCAL_WORKER_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`local V2 worker returned ${response.status}`)
  return parseLocalV2JsonResponse(response, input.schema)
}

function requiredHandle(handle: string | undefined): SearchOrchestrationLocalRunHandle {
  if (!handle) throw new Error("MISSING_LOCAL_V2_RUN_HANDLE")
  return handle
}

function isEnabled(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === "true"
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

function isExactLoopbackWorkerUrl(value: string | undefined): boolean {
  if (!value?.trim()) return false
  try {
    const url = new URL(value.trim())
    return url.protocol === "http:"
      && url.hostname === "127.0.0.1"
      && Boolean(url.port)
      && url.username === ""
      && url.password === ""
      && (url.pathname === "/" || url.pathname === "")
      && url.search === ""
      && url.hash === ""
  } catch {
    return false
  }
}
