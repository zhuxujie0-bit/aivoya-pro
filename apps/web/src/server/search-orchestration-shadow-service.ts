import type { ProviderSearchPlan, SearchIntentV1 } from "@aivoya/contracts"

import { compileProviderSearchPlan, parseSearchIntentV1 } from "../lib/search-leads/search-intent"
import type { RequestActor } from "./request-actor"
import type { SearchJobInput, SearchLeadResult } from "./search-leads-api"

/** Server-only switches. All three must be enabled before shadow work is dispatched. */
export interface SearchOrchestrationShadowEnv {
  SEARCH_ORCHESTRATION_V2_SHADOW?: string
  SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS?: string
  SEARCH_ORCHESTRATION_V2_TELEMETRY?: string
  SEARCH_ORCHESTRATION_V2_WORKER_URL?: string
  SEARCH_ORCHESTRATION_V2_WORKER_TOKEN?: string
}

export interface SearchOrchestrationShadowRunInput {
  actor: RequestActor
  jobId: string
  legacyInput: SearchJobInput
  legacyResults: readonly SearchLeadResult[]
  intent: SearchIntentV1
  plan: ProviderSearchPlan
}

/**
 * The web process owns only this scheduling boundary. The worker owns provider
 * credentials, orchestration, Apollo People sequencing, and sidecar writes.
 */
export interface SearchOrchestrationShadowRunner {
  run(input: SearchOrchestrationShadowRunInput): Promise<void>
}

/** Worker-owned ports used by the production runner composition. */
export interface SearchOrchestrationV2ExecutionPort {
  run(input: SearchOrchestrationShadowRunInput): Promise<{
    companies: readonly { id: string; identityConfidence: number }[]
    providerOutcomes: readonly unknown[]
    tradeSnapshots: readonly unknown[]
  }>
}

export interface SearchOrchestrationApolloPeoplePort {
  enrich(company: { id: string; identityConfidence: number }): Promise<unknown>
}

export interface SearchOrchestrationShadowStorePort {
  persist(input: {
    run: SearchOrchestrationShadowRunInput
    resolvedCompanies: readonly { id: string; identityConfidence: number }[]
    contacts: readonly unknown[]
    providerOutcomes: readonly unknown[]
    tradeSnapshots: readonly unknown[]
  }): Promise<unknown>
}

/**
 * Composes actual worker orchestration, the post-resolution Apollo People
 * phase, and sidecar-only persistence. It never receives or mutates legacy
 * persistence records.
 */
export function createSearchOrchestrationV2Runner(input: {
  orchestrator: SearchOrchestrationV2ExecutionPort
  apolloPeople: SearchOrchestrationApolloPeoplePort
  shadowStore: SearchOrchestrationShadowStorePort
  concurrency?: number
}): SearchOrchestrationShadowRunner {
  const concurrency = input.concurrency ?? 6
  return {
    async run(run) {
      const result = await input.orchestrator.run(run)
      const resolvedCompanies = result.companies.filter((company) => company.identityConfidence >= 0.9)
      const contacts = await mapWithConcurrency(resolvedCompanies, concurrency, (company) => input.apolloPeople.enrich(company))
      await input.shadowStore.persist({
        run,
        resolvedCompanies,
        contacts,
        providerOutcomes: result.providerOutcomes,
        tradeSnapshots: result.tradeSnapshots,
      })
    },
  }
}

/** Builds the production worker-port composition from an internal worker URL. */
export function createConfiguredSearchOrchestrationV2Runner(input: {
  env: SearchOrchestrationShadowEnv
  fetch?: typeof globalThis.fetch
}): SearchOrchestrationShadowRunner | undefined {
  const baseUrl = input.env.SEARCH_ORCHESTRATION_V2_WORKER_URL?.trim()
  if (!baseUrl || !input.fetch || !isSearchOrchestrationShadowEnabled(input.env)) return undefined
  const call = async (path: string, body: unknown): Promise<unknown> => {
    const response = await input.fetch!(new URL(path, baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(input.env.SEARCH_ORCHESTRATION_V2_WORKER_TOKEN ? { Authorization: `Bearer ${input.env.SEARCH_ORCHESTRATION_V2_WORKER_TOKEN}` } : {}) },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`shadow worker returned ${response.status}`)
    return response.json()
  }
  return createSearchOrchestrationV2Runner({
    orchestrator: { run: (run) => call("/v1/search-orchestration/shadow/run", run) as ReturnType<SearchOrchestrationV2ExecutionPort["run"]> },
    apolloPeople: { enrich: (company) => call("/v1/search-orchestration/shadow/apollo-people", company) },
    shadowStore: { persist: (record) => call("/v1/search-orchestration/shadow/persist", record) },
  })
}

export interface SearchOrchestrationShadowService {
  schedule(input: Omit<SearchOrchestrationShadowRunInput, "intent" | "plan">): void
}

export function createSearchOrchestrationShadowService(input: {
  env: SearchOrchestrationShadowEnv
  runner?: SearchOrchestrationShadowRunner
  reportFailure?: (jobId: string, error: unknown) => void
}): SearchOrchestrationShadowService {
  return {
    schedule(legacy) {
      if (!isSearchOrchestrationShadowEnabled(input.env) || !input.runner) return
      queueMicrotask(() => {
        try {
          const intent = parseSearchIntentV1(legacy.legacyInput.query, legacy.legacyInput.limit)
          const plan = compileProviderSearchPlan(intent)
          void Promise.resolve(input.runner!.run({ ...legacy, intent, plan })).catch((error: unknown) => {
            try {
              input.reportFailure?.(legacy.jobId, error)
            } catch {
              // Telemetry must never change the legacy request outcome.
            }
          })
        } catch (error) {
          try {
            input.reportFailure?.(legacy.jobId, error)
          } catch {
            // Telemetry must never change the legacy request outcome.
          }
        }
      })
    },
  }
}

export function isSearchOrchestrationShadowEnabled(env: SearchOrchestrationShadowEnv): boolean {
  return isEnabled(env.SEARCH_ORCHESTRATION_V2_SHADOW)
    && isEnabled(env.SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS)
    && isEnabled(env.SEARCH_ORCHESTRATION_V2_TELEMETRY)
}

function isEnabled(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === "true"
}

async function mapWithConcurrency<T, R>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  for (let index = 0; index < items.length; index += concurrency) {
    results.push(...await Promise.all(items.slice(index, index + concurrency).map(worker)))
  }
  return results
}
