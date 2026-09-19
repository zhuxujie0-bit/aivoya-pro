import { randomUUID } from 'node:crypto'

export type SearchOrchestrationHttpDataMode = 'replay' | 'live'

export interface SearchOrchestrationHttpBridgeRequest {
  method: string
  path: string
  authorization?: string
  body: string
}

export interface SearchOrchestrationHttpBridgeResponse {
  status: number
  headers: { 'Content-Type': 'application/json; charset=utf-8' }
  json(): Promise<unknown>
}

export interface SearchOrchestrationHttpBridgeRunResult {
  handle?: string
  companies: readonly {
    id: string
    identityConfidence: number
    name?: string
    domain?: string
    country?: string
    state?: string
    city?: string
    contacts?: readonly unknown[]
  }[]
  providerOutcomes: readonly unknown[]
  tradeSnapshots: readonly unknown[]
  diagnostics?: Pick<SearchOrchestrationHttpDiagnostics, 'phase' | 'providerCounts' | 'tierCounts' | 'warnings'>
}

export interface SearchOrchestrationHttpBridge {
  handle(request: SearchOrchestrationHttpBridgeRequest): Promise<SearchOrchestrationHttpBridgeResponse>
}

export interface SearchOrchestrationHttpBridgeInput {
  token: string
  dataMode: SearchOrchestrationHttpDataMode
  orchestrator: {
    run(input: unknown): Promise<SearchOrchestrationHttpBridgeRunResult>
  }
  replayStore?: {
    run(input: unknown): Promise<SearchOrchestrationHttpBridgeRunResult>
  }
  apolloPeople?: {
    enrich(company: { id: string; identityConfidence: number }, handle: string): Promise<unknown>
  }
  shadowStore?: {
    persist(record: unknown, handle: string): Promise<unknown>
  }
  diagnosticsStore?: {
    getByTenantJob(input: { tenantId: string; jobId: string }): Promise<{
      dataMode: SearchOrchestrationHttpDataMode
      state: string
      diagnostics?: {
        providerCounts: SearchOrchestrationHttpDiagnostics['providerCounts']
        tierCounts: SearchOrchestrationHttpDiagnostics['tierCounts']
        warnings: SearchOrchestrationHttpDiagnostics['warnings']
        summary: SearchOrchestrationHttpDiagnostics['summary']
      }
    } | null>
  }
  maxBodyBytes?: number
}

interface RunAuthorization {
  tenantId?: string
  jobId?: string
  companyIds: Set<string>
  diagnostics: SearchOrchestrationHttpDiagnostics
}

export interface SearchOrchestrationHttpDiagnostics {
  dataMode: SearchOrchestrationHttpDataMode
  phase: 'completed' | 'partial' | 'failed'
  providerCounts: readonly { providerId: string; raw: number; unique: number; rejected: number; enriched: number; failed: number }[]
  tierCounts: Readonly<Record<string, number>>
  warnings: readonly string[]
  summary: { legacyResultCount: number; v2ResultCount: number }
  results?: readonly Record<string, unknown>[]
}

export function createSearchOrchestrationHttpBridge(input: SearchOrchestrationHttpBridgeInput): SearchOrchestrationHttpBridge {
  if (input.dataMode !== 'replay' && input.dataMode !== 'live') throw new Error('UNSUPPORTED_LOCAL_V2_DATA_MODE')
  if (!input.token.trim()) throw new Error('MISSING_LOCAL_V2_WORKER_TOKEN')
  const handles = new Map<string, RunAuthorization>()
  const maxBodyBytes = input.maxBodyBytes ?? 1_000_000

  return {
    async handle(request) {
      if (request.method !== 'GET' && request.method !== 'POST') return response(405, { error: 'METHOD_NOT_ALLOWED' })
      if (request.authorization !== `Bearer ${input.token}`) return response(401, { error: 'UNAUTHORIZED' })
      if (request.body.length > maxBodyBytes) return response(413, { error: 'REQUEST_TOO_LARGE' })

      const requestUrl = new URL(request.path, 'http://127.0.0.1')
      const diagnosticsMatch = requestUrl.pathname.match(/^\/v1\/search-orchestration\/shadow\/diagnostics\/([^/]+)$/)
      if (request.method === 'GET' && diagnosticsMatch) {
        const requestedJobId = diagnosticsMatch[1]
        const requestedTenantId = requestUrl.searchParams.get('tenantId')?.trim()
        const entry = requestedJobId && requestedTenantId ? [...handles.values()].find((value) =>
          value.jobId === decodeURIComponent(requestedJobId) && value.tenantId === requestedTenantId) : undefined
        if (entry) return response(200, entry.diagnostics)
        if (requestedJobId && requestedTenantId && input.diagnosticsStore) {
          const durable = await input.diagnosticsStore.getByTenantJob({
            tenantId: requestedTenantId,
            jobId: decodeURIComponent(requestedJobId),
          })
          if (durable?.diagnostics) return response(200, {
            dataMode: durable.dataMode,
            phase: durablePhase(durable.state),
            ...durable.diagnostics,
          })
        }
        return response(404, { error: 'NOT_FOUND' })
      }
      if (request.method === 'GET') return response(404, { error: 'NOT_FOUND' })

      let parsed: unknown
      try {
        parsed = JSON.parse(request.body)
      } catch {
        return response(400, { error: 'INVALID_JSON' })
      }
      // 请求体来自网络，逐字段收窄后再用；不把整个 body 当 any 到处传。
      const body = asRecord(parsed)

      try {
        if (request.path === '/v1/search-orchestration/shadow/run') {
          const run = asRecord(body.run)
          if (!body.run || !run) return response(400, { error: 'INVALID_RUN' })
          const runner = input.dataMode === 'replay' ? (input.replayStore ?? input.orchestrator) : input.orchestrator
          const result = await runner.run(run)
          const handle = result.handle?.trim() || randomUUID()
          const companyIds = new Set(result.companies.map((company) => company.id))
          handles.set(handle, {
            tenantId: optionalString(asRecord(run.actor)?.tenantId),
            jobId: optionalString(run.jobId),
            companyIds,
            diagnostics: {
              dataMode: input.dataMode,
              phase: result.diagnostics?.phase ?? 'completed',
              providerCounts: result.diagnostics?.providerCounts ?? [],
              tierCounts: result.diagnostics?.tierCounts ?? {},
              warnings: result.diagnostics?.warnings ?? [],
              summary: { legacyResultCount: Array.isArray(run.legacyResults) ? run.legacyResults.length : 0, v2ResultCount: companyIds.size },
              results: result.companies,
            },
          })
          return response(200, { ...result, handle })
        }

        if (request.path === '/v1/search-orchestration/shadow/apollo-people') {
          const auth = authorizeHandle(body, handles)
          const company = body.company
          if (!auth || !input.apolloPeople || !validCompany(company) || !auth.companyIds.has(company.id)) return response(403, { error: 'RUN_SCOPE_MISMATCH' })
          return response(200, await input.apolloPeople.enrich(company, body.handle as string))
        }

        if (request.path === '/v1/search-orchestration/shadow/persist') {
          const auth = authorizeHandle(body, handles)
          const recordRun = asRecord(asRecord(body.record)?.run)
          if (!auth || !input.shadowStore || !recordRun) return response(403, { error: 'RUN_SCOPE_MISMATCH' })
          const recordTenantId: unknown = asRecord(recordRun.actor)?.tenantId ?? recordRun.tenantId
          if (auth.tenantId && recordTenantId && auth.tenantId !== recordTenantId) return response(403, { error: 'RUN_SCOPE_MISMATCH' })
          return response(200, await input.shadowStore.persist(body.record, body.handle as string))
        }

        return response(404, { error: 'NOT_FOUND' })
      } catch (error) {
        console.error('[local-v2-worker] execution failed', error instanceof Error ? error.stack ?? error.message : error)
        const failure = error as { message?: unknown; code?: unknown; providerId?: unknown; statusCode?: unknown }
        return response(502, { error: 'V2_WORKER_EXECUTION_FAILED', detail: { message: typeof failure.message === 'string' ? failure.message : 'unknown', code: failure.code, providerId: failure.providerId, statusCode: failure.statusCode } })
      }
    },
  }
}

function durablePhase(state: string): SearchOrchestrationHttpDiagnostics['phase'] {
  return state === 'completed' || state === 'failed' || state === 'partial' ? state : 'partial'
}

type JsonRecord = Record<string, unknown>

/** 非对象（含 null / 数组）一律视为缺失，调用方按 undefined 处理。 */
function asRecord(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : undefined
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function authorizeHandle(body: JsonRecord, handles: Map<string, RunAuthorization>): RunAuthorization | undefined {
  const handle = body.handle
  if (typeof handle !== 'string' || !handle.trim()) return undefined
  return handles.get(handle)
}

function validCompany(value: unknown): value is { id: string; identityConfidence: number } {
  const company = asRecord(value)
  return Boolean(company && typeof company.id === 'string' && company.id.trim() && typeof company.identityConfidence === 'number' && Number.isFinite(company.identityConfidence))
}

function response(status: number, body: unknown): SearchOrchestrationHttpBridgeResponse {
  return {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    async json() { return body },
  }
}
