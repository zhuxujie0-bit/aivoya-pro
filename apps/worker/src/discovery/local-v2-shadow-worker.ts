import { createHash, randomUUID } from 'node:crypto'
import { searchIntentV2Schema } from '@aivoya/contracts'

import { compileBuyerCohortProviderPlan, DEFAULT_BUYER_COHORT_PROVIDER_BUDGET } from './buyer-cohort-provider-plan.js'
import {
  BuyerDiscoveryShadowOrchestrator,
  type BuyerDiscoveryProviderId,
  type BuyerDiscoveryProviderPort,
  type BuyerDiscoveryShadowRequest,
  type BuyerDiscoveryShadowResult,
} from './buyer-discovery-shadow-orchestrator.js'
import { LiveDiscoveryProviderError } from './live-discovery-provider-error.js'
import { createSearchOrchestrationHttpBridge, type SearchOrchestrationHttpDataMode } from './search-orchestration-http-bridge.js'
import { createLocalV2ShadowHttpServer } from './search-orchestration-http-server.js'
import { ImportYetiLiveDiscoveryProvider } from './importyeti-live-discovery-provider.js'
import { ApolloOrganizationLiveDiscoveryProvider } from './apollo-organization-live-discovery-provider.js'
import { OutscraperLiveDiscoveryProvider } from './outscraper-live-discovery-provider.js'
import { ApolloPeopleLiveEnrichmentAdapter } from './apollo-people-live-enrichment-adapter.js'
import { createLocalV2IdentityEnrichment, type LocalV2IdentityEnrichment } from './local-v2-identity-enrichment.js'
import type { ProviderExecutionCheckpoint, ProviderExecutionIdentity } from '@aivoya/database'
import type { LiveDiscoveryProviderExecutionStatePort } from './live-discovery-provider-execution-state.js'
import {
  createLocalV2ShadowExecutionState,
  type LocalV2ShadowStore,
} from './local-v2-shadow-store.js'

const LOCAL_V2_RUN_TIMEOUT_MS = 120_000

/** Local-only composition. It intentionally has no durable database dependency. */
export function createLocalV2ShadowWorkerHost(input: {
  env: NodeJS.ProcessEnv
  port?: number
  fetch?: typeof globalThis.fetch
  store?: LocalV2ShadowStore
}) {
  const token = input.env.SEARCH_ORCHESTRATION_V2_WORKER_TOKEN?.trim()
  if (!token) throw new Error('MISSING_LOCAL_V2_WORKER_TOKEN')
  const dataMode = parseDataMode(input.env.SEARCH_ORCHESTRATION_V2_DATA_MODE)
  const apolloPeopleAdapter = new ApolloPeopleLiveEnrichmentAdapter({
    apiKey: dataMode === 'replay' ? 'local-replay-key' : input.env.APOLLO_API_KEY?.trim() ?? '',
    fetch: dataMode === 'replay' ? replayApolloPeopleFetch : input.fetch ?? globalThis.fetch,
    now: () => '2026-08-21T00:00:00.000Z',
  })
  const identity = createLocalV2IdentityEnrichment({ apolloPeople: apolloPeopleAdapter })
  const orchestrator = new BuyerDiscoveryShadowOrchestrator({
    providers: dataMode === 'replay'
      ? replayProviders()
      : liveProviders(
        input.env,
        input.fetch ?? globalThis.fetch,
        input.store ? createLocalV2ShadowExecutionState({ store: input.store }) : undefined,
      ),
    identityEnrichment: identity.identityEnrichment,
  })
  const bridge = createSearchOrchestrationHttpBridge({
    token,
    dataMode,
    orchestrator: { run: async (value) => {
      const shadowRequest = toShadowRequest(value, dataMode)
      const handle = `local-v2-run:${fingerprint({
        tenantId: shadowRequest.tenantId,
        jobId: shadowRequest.searchJobId,
        requestFingerprint: shadowRequest.requestFingerprint,
        token,
      })}`
      const legacyResultCount = Array.isArray((value as { legacyResults?: unknown }).legacyResults)
        ? ((value as { legacyResults: unknown[] }).legacyResults.length)
        : 0
      if (input.store && shadowRequest.searchJobId) {
        await input.store.begin({
          tenantId: shadowRequest.tenantId,
          jobId: shadowRequest.searchJobId,
          runId: handle,
          handle,
          dataMode,
          legacyResultCount,
          now: shadowRequest.startedAt,
        })
      }
      let mapped
      try {
        mapped = mapResult(await withTimeout(orchestrator.run(shadowRequest), LOCAL_V2_RUN_TIMEOUT_MS), identity, handle)
      } catch (error) {
        if (input.store && shadowRequest.searchJobId) {
          await input.store.recordDiagnostics({
            tenantId: shadowRequest.tenantId,
            jobId: shadowRequest.searchJobId,
            runId: handle,
            phase: 'failed',
            providerCounts: [],
            tierCounts: {},
            warnings: [error instanceof Error && error.message === 'LOCAL_V2_RUN_TIMEOUT' ? 'LOCAL_V2_RUN_TIMEOUT' : 'V2_WORKER_EXECUTION_FAILED'],
            v2ResultCount: 0,
            results: [],
            now: shadowRequest.completedAt,
          })
        }
        throw error
      }
      if (input.store && shadowRequest.searchJobId) {
        await input.store.recordDiagnostics({
          tenantId: shadowRequest.tenantId,
          jobId: shadowRequest.searchJobId,
          runId: handle,
          phase: mapped.diagnostics.phase,
          providerCounts: mapped.diagnostics.providerCounts,
          tierCounts: mapped.diagnostics.tierCounts,
          warnings: mapped.diagnostics.warnings,
          v2ResultCount: mapped.companies.length,
          results: mapped.companies,
          now: shadowRequest.completedAt,
        })
      }
      return mapped
    } },
    // Apollo is executed once inside the identity/ranking boundary. The post-run
    // bridge phase returns that run-scoped normalized artifact without a second paid call.
    apolloPeople: { enrich: async (company) => identity.getContact(company.id)
      ?? ({ status: 'UNAVAILABLE', code: 'UNRESOLVED_COMPANY_IDENTITY', retryable: false }) },
    shadowStore: { persist: async () => input.store
      ? ({ status: 'LOCAL_DURABLE', durability: 'local_file' })
      : ({ status: 'LOCAL_EPHEMERAL', durability: 'none' }) },
    ...(input.store ? { diagnosticsStore: input.store } : {}),
  })
  return {
    bridge,
    ...(input.port ? { server: createLocalV2ShadowHttpServer({ bridge, port: input.port }) } : {}),
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('LOCAL_V2_RUN_TIMEOUT')), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function parseDataMode(value: string | undefined): SearchOrchestrationHttpDataMode {
  const mode = value?.trim().toLowerCase() || 'replay'
  if (mode !== 'replay' && mode !== 'live') throw new Error('UNSUPPORTED_LOCAL_V2_DATA_MODE')
  return mode
}

function replayProviders(): BuyerDiscoveryProviderPort[] {
  return (['outscraper', 'importyeti', 'apollo_organizations'] as const).map((providerId) => ({
    providerId,
    async execute(input) {
      return { state: 'COMPLETED' as const, tenantId: input.tenantId, payload: replayPayload(providerId, input.request), retrievedAt: '2026-08-21T00:00:00.000Z', sourceUri: `https://replay.local/${providerId}` }
    },
  }))
}

function liveProviders(
  env: NodeJS.ProcessEnv,
  fetch: typeof globalThis.fetch,
  executionState?: LiveDiscoveryProviderExecutionStatePort,
): BuyerDiscoveryProviderPort[] {
  return [
    env.OUTSCRAPER_API_KEY?.trim()
      ? new OutscraperLiveDiscoveryProvider({ apiKey: env.OUTSCRAPER_API_KEY, fetch, executionState: executionState ?? createBoundedLocalExecutionState() })
      : unavailableProvider('outscraper', 'PROVIDER_CONFIGURATION_INVALID'),
    env.IMPORTYETI_API_KEY?.trim()
      ? new ImportYetiLiveDiscoveryProvider({ apiKey: env.IMPORTYETI_API_KEY, fetch })
      : unavailableProvider('importyeti', 'PROVIDER_CONFIGURATION_INVALID'),
    env.APOLLO_API_KEY?.trim()
      ? new ApolloOrganizationLiveDiscoveryProvider({ apiKey: env.APOLLO_API_KEY, fetch })
      : unavailableProvider('apollo_organizations', 'PROVIDER_CONFIGURATION_INVALID'),
  ]
}

/** Ephemeral local-only state, bounded to avoid retaining provider execution history. */
export function createBoundedLocalExecutionState(maxEntries = 256): LiveDiscoveryProviderExecutionStatePort {
  const checkpoints = new Map<string, ProviderExecutionCheckpoint>()
  const key = (input: ProviderExecutionIdentity) => `${input.tenantId}\u0000${input.discoveryRequestId}\u0000${input.providerId}\u0000${input.providerRequestId}`
  const put = (checkpoint: ProviderExecutionCheckpoint) => {
    checkpoints.delete(key(checkpoint)); checkpoints.set(key(checkpoint), checkpoint)
    while (checkpoints.size > maxEntries) checkpoints.delete(checkpoints.keys().next().value!)
    return checkpoint
  }
  const current = (input: ProviderExecutionIdentity) => checkpoints.get(key(input))
  const base = (input: ProviderExecutionIdentity, state: ProviderExecutionCheckpoint['state'], version: number): ProviderExecutionCheckpoint => ({ id: randomUUID(), ...input, state, pollCount: 0, resourceVersion: version })
  return {
    async reserveSubmission(input) {
      const existing = current(input)
      if (existing) return { disposition: existing.state === 'SUBMITTING' && (existing.submissionLeaseExpiresAt?.getTime() ?? 0) > input.now.getTime() ? 'ACTIVE_LEASE' as const : 'EXISTING' as const, checkpoint: existing }
      const checkpoint = put({ ...base(input, 'SUBMITTING', 0), submissionLeaseExpiresAt: new Date(input.now.getTime() + input.leaseDurationMs) })
      return { disposition: 'ACQUIRED' as const, checkpoint, leaseToken: randomUUID() }
    },
    async load(input) { return current(input) ?? null },
    async recordSubmitted(input) { return put({ ...base(input, 'POLLING', input.expectedResourceVersion + 1), remoteRequestId: input.remoteRequestId, submittedAt: input.submittedAt, nextPollAt: input.nextPollAt, deadlineAt: input.deadlineAt }) },
    async recordPollPending(input) { const previous = current(input); return put(withoutUndefined({ ...base(input, 'POLLING', input.expectedResourceVersion + 1), remoteRequestId: previous?.remoteRequestId, submittedAt: previous?.submittedAt, deadlineAt: previous?.deadlineAt, nextPollAt: input.nextPollAt, lastPolledAt: input.polledAt, pollCount: (previous?.pollCount ?? 0) + 1 }) as ProviderExecutionCheckpoint) },
    async recordReady(input) { const previous = current(input); return put(withoutUndefined({ ...base(input, 'READY', input.expectedResourceVersion + 1), remoteRequestId: input.remoteRequestId, submittedAt: previous?.submittedAt ?? input.submittedAt ?? input.now, deadlineAt: previous?.deadlineAt, pollCount: previous?.pollCount ?? 0 }) as ProviderExecutionCheckpoint) },
    async recordTerminal(input) { const previous = current(input); return put(withoutUndefined({ ...base(input, input.state, input.expectedResourceVersion + 1), remoteRequestId: previous?.remoteRequestId, submittedAt: previous?.submittedAt, deadlineAt: previous?.deadlineAt, pollCount: previous?.pollCount ?? 0, failureCode: input.failureCode }) as ProviderExecutionCheckpoint) },
  }
}

function unavailableProvider(providerId: BuyerDiscoveryProviderId, code: 'PROVIDER_CONFIGURATION_INVALID'): BuyerDiscoveryProviderPort {
  return { providerId, async execute() { throw new LiveDiscoveryProviderError({ providerId, code, retryable: false }) } }
}

function replayPayload(providerId: BuyerDiscoveryProviderId, request: unknown): unknown {
  if (providerId === 'outscraper') {
    const query = typeof (request as { query?: unknown })?.query === 'string'
      ? (request as { query: string }).query.toLowerCase()
      : ''
    const fixture = query.includes('cleaning')
      ? { id: 'cleaning', name: 'Replay Cleaning Supply', address: '100 Main St, Little Rock, AR', city: 'Little Rock', state: 'AR', site: 'https://replay-cleaning.example' }
      : query.includes('hvac')
        ? { id: 'hvac', name: 'Replay HVAC Supply', address: '200 W Lake St, Chicago, IL', city: 'Chicago', state: 'IL', site: 'https://replay-hvac.example' }
        : { id: 'tire', name: 'Replay Tire Distribution', address: '100 W Lake St, Chicago, IL', city: 'Chicago', state: 'IL', site: 'https://replay-tire.example' }
    return { data: [{ place_id: `replay-${fixture.id}-1`, name: fixture.name, full_address: fixture.address, city: fixture.city, state: fixture.state, country: 'US', site: fixture.site }] }
  }
  if (providerId === 'importyeti') return { data: [] }
  return { organizations: [] }
}

function toShadowRequest(value: unknown, dataMode: SearchOrchestrationHttpDataMode): BuyerDiscoveryShadowRequest {
  const run = value as { actor?: { tenantId?: unknown }; jobId?: unknown; legacyInput?: { query?: unknown }; legacyResults?: unknown[]; intentV2?: unknown }
  const tenantId = typeof run.actor?.tenantId === 'string' ? run.actor.tenantId : ''
  const jobId = typeof run.jobId === 'string' ? run.jobId : ''
  const query = typeof run.legacyInput?.query === 'string' ? run.legacyInput.query.trim() : ''
  if (!tenantId || !jobId || !query) throw new Error('INVALID_RUN')
  const replay = dataMode === 'replay'
  const now = replay
    ? '2026-08-21T00:00:00.000Z'
    : new Date().toISOString()
  const completedAt = replay
    ? now
    : new Date(Date.parse(now) + 300_000).toISOString()
  const base = {
    tenantId, discoveryRequestId: jobId, searchJobId: jobId, legacySearchJobId: jobId, requestFingerprint: fingerprint({ tenantId, jobId, query }),
    startedAt: now, completedAt, productProfile: { version: 'local-v2', fingerprint: fingerprint({ query }) },
    searchStrategy: { version: 'local-v2', fingerprint: fingerprint({ query, strategy: 'local' }) },
  }
  const parsedIntent = searchIntentV2Schema.safeParse(run.intentV2)
  if (!parsedIntent.success) throw new Error('INVALID_V2_INTENT')
  const packages = compileBuyerCohortProviderPlan(parsedIntent.data, DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)
  return { ...base, intentV2: parsedIntent.data, providerPackagesV2: packages }
}

function mapResult(result: BuyerDiscoveryShadowResult, identity: LocalV2IdentityEnrichment, handle: string) {
  const completed = result.state === 'COMPLETED'
  const candidates = result.candidates ?? []
  const rawEvidence = result.rawEvidence ?? []
  const providerCountRows = result.providerOutcomes.map((outcome) => {
      if (completed) {
      const count = result.providerVariantCounts?.find((item) => item.providerId === outcome.providerId && item.providerRequestId === outcome.providerRequestId)
      const raw = rawEvidence.filter((evidence) => evidence.providerId === outcome.providerId).length
      const unique = candidates.filter((candidate) => candidate.providerIdentities.some((identity) => identity.providerId === outcome.providerId)).length
      return { providerId: outcome.providerId, raw: count?.rawCandidates ?? raw, unique: count?.uniqueCompanies ?? unique, rejected: count?.rejectedCandidates ?? 0, enriched: count?.enrichedCompanies ?? 0, failed: outcome.state === 'FAILED' ? 1 : 0 }
      }
      const raw = rawEvidence.filter((evidence) => evidence.providerId === outcome.providerId).length
      const unique = candidates.filter((candidate) => candidate.providerIdentities.some((identity) => identity.providerId === outcome.providerId)).length
      return { providerId: outcome.providerId, raw, unique, rejected: 0, enriched: 0, failed: outcome.state === 'FAILED' ? 1 : 0 }
    })
  const providerCounts = aggregateProviderCounts(providerCountRows)
  if (candidates.length > 0) {
    for (const count of providerCounts) {
      const providerCandidates = candidates.filter((candidate) =>
        candidate.providerIdentities.some((providerIdentity) => providerIdentity.providerId === count.providerId))
      count.unique = providerCandidates.length
      count.enriched = new Set(providerCandidates.flatMap((candidate) => {
        const resolved = identity.projectCandidate(result.tenantId, candidate)
        return resolved ? [resolved.id] : []
      })).size
    }
  }
  const tierCounts = completed ? result.activeBuyerRanking?.status === 'INPUTS_AVAILABLE'
    ? countTiers(result.activeBuyerRanking.snapshots) : {} : {}
  return {
    handle,
    companies: candidates.flatMap((candidate) => {
      const location = candidateLocation(candidate)
      const resolved = identity.projectCandidate(result.tenantId, candidate)
      if (!resolved) {
        const name = candidate.facts.find((fact) => fact.key === 'name' && typeof fact.value === 'string')?.value
        return typeof name === 'string' && name.trim()
          ? [{ id: candidate.id, name: name.trim(), domain: '', identityConfidence: 0.55, contacts: [], ...location }]
          : []
      }
      const contactOutcome = identity.getContact(resolved.id)
      const contacts = contactOutcome?.status === 'COMPLETED' ? contactOutcome.response.contacts : []
      return [{
        id: resolved.id,
        ...(resolved.name ? { name: resolved.name } : {}),
        domain: resolved.domain,
        identityConfidence: resolved.identityConfidence,
        contacts,
        ...location,
      }]
    }),
    providerOutcomes: result.providerOutcomes,
    tradeSnapshots: completed && result.trade.status === 'NORMALIZED_NON_DURABLE' ? result.trade.shipments : [],
    diagnostics: { providerCounts, tierCounts, warnings: completed ? result.providerWarnings.map((warning) => warning.code) : result.providerWarnings?.map((warning) => warning.code) ?? result.providerOutcomes.filter((outcome) => outcome.state === 'FAILED').map((outcome) => outcome.providerErrorCode ?? outcome.code), phase: completed ? 'completed' as const : 'partial' as const },
  }
}

function candidateLocation(candidate: { facts: readonly { key: string; value?: unknown }[] }): {
  country?: string
  state?: string
  city?: string
} {
  const fact = (key: string) => {
    const value = candidate.facts.find((item) => item.key === key)?.value
    return typeof value === 'string' ? value.trim() : ''
  }
  const country = fact('country')
  const state = fact('state')
  const city = fact('city')
  return {
    ...(country ? { country } : {}),
    ...(state ? { state } : {}),
    ...(city ? { city } : {}),
  }
}

async function replayApolloPeopleFetch(input: string | URL | Request): Promise<Response> {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  const domain = url.searchParams.get('q_organization_domains_list[]')
    ?? url.searchParams.get('domain')
    ?? 'replay.example'
  const person = {
    id: `replay-person-${fingerprint(domain).slice(0, 12)}`,
    name: 'Replay Purchasing Director',
    title: 'Procurement Director',
    email: `purchasing@${domain}`,
    linkedin_url: 'https://www.linkedin.com/in/replay-purchasing-director',
    organization: { primary_domain: domain },
  }
  return new Response(JSON.stringify(url.pathname.endsWith('/people/match') ? { person } : { people: [person] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function countTiers(snapshots: readonly { tier: string }[]): Record<string, number> { return snapshots.reduce<Record<string, number>>((counts, snapshot) => ({ ...counts, [snapshot.tier]: (counts[snapshot.tier] ?? 0) + 1 }), {}) }
function aggregateProviderCounts(rows: readonly { providerId: string; raw: number; unique: number; rejected: number; enriched: number; failed: number }[]) {
  const totals = new Map<string, { providerId: string; raw: number; unique: number; rejected: number; enriched: number; failed: number }>()
  for (const row of rows) {
    const current = totals.get(row.providerId) ?? { providerId: row.providerId, raw: 0, unique: 0, rejected: 0, enriched: 0, failed: 0 }
    current.raw += row.raw
    current.unique += row.unique
    current.rejected += row.rejected
    current.enriched += row.enriched
    current.failed += row.failed
    totals.set(row.providerId, current)
  }
  return [...totals.values()].sort((left, right) => left.providerId.localeCompare(right.providerId))
}
function fingerprint(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex') }
function withoutUndefined(value: Record<string, unknown>): Record<string, unknown> { return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) }
