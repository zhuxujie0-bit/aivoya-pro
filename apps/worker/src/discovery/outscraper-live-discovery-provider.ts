import type {
  ProviderExecutionCheckpoint,
  ProviderExecutionIdentity,
} from '@aivoya/database'

import {
  type BuyerDiscoveryProviderPort,
  type BuyerDiscoveryProviderResult,
} from './buyer-discovery-shadow-orchestrator.js'
import type { LiveDiscoveryProviderExecutionStatePort } from './live-discovery-provider-execution-state.js'
import {
  classifyLiveProviderStatus,
  LiveDiscoveryProviderError,
  type LiveDiscoveryProviderErrorCode,
} from './live-discovery-provider-error.js'
import {
  containsEncodedSecret,
  isCredentialLikeParameter,
  urlContainsSecret,
} from './live-discovery-provider-security.js'
import {
  executeWithProviderTimeout,
  type LiveDiscoveryTimerScheduler,
  waitForProviderPoll,
} from './live-discovery-provider-timing.js'

const DEFAULT_OUTSCRAPER_ENDPOINT = 'https://api.outscraper.cloud/google-maps-search'
const DEFAULT_POLLING_BASE = 'https://api.outscraper.cloud/requests'
const DEFAULT_OUTSCRAPER_LIMIT = 25
const DEFAULT_REQUEST_TIMEOUT_MS = 8_000
const DEFAULT_EXECUTION_BUDGET_MS = 20_000
const DEFAULT_OVERALL_DEADLINE_MS = 240_000
const DEFAULT_SUBMISSION_LEASE_MS = 15_000
const MAX_REMOTE_REQUEST_ID_LENGTH = 256
const OUTSCRAPER_LICENSE = 'Outscraper Google Maps API response; retain only normalized fields permitted by provider agreement.'
const OUTSCRAPER_FIELDS = [
  'place_id', 'name', 'full_address', 'city', 'state', 'country',
  'site', 'phone', 'type', 'rating', 'reviews',
] as const
type OutscraperField = typeof OUTSCRAPER_FIELDS[number]

interface OutscraperRequest {
  query: string
  region?: string
  limit: number
  fields: readonly OutscraperField[]
}

interface OutscraperConfiguration {
  apiKey: string
  endpoint: URL
  pollingBase: URL
  fetch: typeof globalThis.fetch
  executionState: LiveDiscoveryProviderExecutionStatePort
  requestTimeoutMs: number
  executionBudgetMs: number
  overallDeadlineMs: number
  submissionLeaseMs: number
  now: () => Date
  scheduler?: LiveDiscoveryTimerScheduler
}

interface ExecutionBudget {
  startedAtMs: number
}

export interface OutscraperLiveDiscoveryProviderDependencies {
  apiKey: string
  endpoint?: string
  pollingBase?: string
  fetch: typeof globalThis.fetch
  executionState: LiveDiscoveryProviderExecutionStatePort
  requestTimeoutMs?: number
  executionBudgetMs?: number
  overallDeadlineMs?: number
  submissionLeaseMs?: number
  now?: () => Date
  scheduler?: LiveDiscoveryTimerScheduler
}

export class OutscraperLiveDiscoveryProvider implements BuyerDiscoveryProviderPort {
  readonly providerId = 'outscraper' as const
  readonly executionMode = 'POLLABLE' as const

  constructor(private readonly dependencies: OutscraperLiveDiscoveryProviderDependencies) {}

  async execute(
    input: Parameters<BuyerDiscoveryProviderPort['execute']>[0],
  ): Promise<BuyerDiscoveryProviderResult> {
    assertNotCancelled(input.signal)
    const configuration = validateOutscraperConfiguration(this.dependencies)
    const request = parseOutscraperRequest(input.request)
    const identity = parseExecutionIdentity(input)
    const budget = { startedAtMs: readNow(configuration).getTime() }

    if (!canFitRequest(configuration, budget)) return pendingResult(identity.tenantId)

    const reservation = await stateOperation(() => configuration.executionState.reserveSubmission({
      ...identity,
      now: readNow(configuration),
      leaseDurationMs: configuration.submissionLeaseMs,
    }))
    assertCheckpointIdentity(reservation.checkpoint, identity)

    if (reservation.disposition === 'ACTIVE_LEASE') {
      if (reservation.checkpoint.state !== 'SUBMITTING') throw pollStateError()
      return pendingResult(identity.tenantId)
    }
    if (reservation.disposition === 'ACQUIRED') {
      if (reservation.checkpoint.state !== 'SUBMITTING' || reservation.checkpoint.remoteRequestId) {
        throw pollStateError()
      }
      return this.submit(configuration, identity, request, reservation.checkpoint, reservation.leaseToken, budget, input.signal)
    }

    return this.resume(configuration, identity, reservation.checkpoint, budget, input.signal)
  }

  private async submit(
    configuration: OutscraperConfiguration,
    identity: ProviderExecutionIdentity,
    request: OutscraperRequest,
    checkpoint: ProviderExecutionCheckpoint,
    leaseToken: string,
    budget: ExecutionBudget,
    signal: AbortSignal | undefined,
  ): Promise<BuyerDiscoveryProviderResult> {
    const url = buildOutscraperUrl(configuration.endpoint, request)
    if (urlContainsSecret(url, configuration.apiKey)) throw requestError()

    let response: Response
    let payload: unknown
    try {
      const result = await fetchWithTimeout(configuration, url, signal, budget, undefined, false)
      response = result.response
      payload = result.payload
    } catch (error) {
      if (signal?.aborted) throw sanitizedAbortError()
      if (error instanceof LiveDiscoveryProviderError && error.code === 'PROVIDER_RESPONSE_INVALID') {
        await recordSubmissionFailure(configuration, identity, checkpoint, leaseToken, error.code)
        throw error
      }
      await recordSubmissionUnknown(configuration, identity, checkpoint, leaseToken)
      throw submissionUnknownError()
    }

    if (response.status !== 200 && response.status !== 202) {
      const error = statusError(response.status)
      await recordSubmissionFailure(configuration, identity, checkpoint, leaseToken, error.code)
      throw error
    }

    try {
      if (containsEncodedSecret(payload, configuration.apiKey)) throw responseError()
      if (!isPlainRecord(payload)) throw responseError()

      const remoteRequestId = readSafeRemoteRequestId(payload.id, configuration.apiKey, responseError)
      validateResultsLocation(payload.results_location, configuration.pollingBase, remoteRequestId)
      const submittedAt = readNow(configuration)

      if (response.status === 202 && hasStatus(payload, 'pending')) {
        const persisted = await stateOperation(() => configuration.executionState.recordSubmitted({
          ...identity,
          expectedResourceVersion: checkpoint.resourceVersion,
          leaseToken,
          remoteRequestId,
          now: submittedAt,
          submittedAt,
          nextPollAt: addMilliseconds(submittedAt, pollDelayMs(0)),
          deadlineAt: addMilliseconds(submittedAt, configuration.overallDeadlineMs),
        }))
        assertCheckpointIdentity(persisted, identity)
        if (persisted.state === 'SUBMISSION_UNKNOWN') throw submissionUnknownError()
        if (persisted.state !== 'POLLING' || persisted.remoteRequestId !== remoteRequestId) throw pollStateError()
        return this.poll(configuration, identity, persisted, budget, signal)
      }

      if (response.status === 200 && hasStatus(payload, 'success') && 'data' in payload) {
        const persisted = await stateOperation(() => configuration.executionState.recordReady({
          ...identity,
          expectedResourceVersion: checkpoint.resourceVersion,
          leaseToken,
          remoteRequestId,
          now: submittedAt,
          submittedAt,
        }))
        assertCheckpointIdentity(persisted, identity)
        if (persisted.state === 'SUBMISSION_UNKNOWN') throw submissionUnknownError()
        if (persisted.state !== 'READY' || persisted.remoteRequestId !== remoteRequestId) throw pollStateError()
        return completedResult(identity.tenantId, payload, submittedAt, url)
      }

      throw responseError()
    } catch (error) {
      if (isStateOrSubmissionError(error)) throw error
      const providerError = error instanceof LiveDiscoveryProviderError ? error : responseError()
      await recordSubmissionFailure(configuration, identity, checkpoint, leaseToken, providerError.code)
      throw providerError
    }
  }

  private async resume(
    configuration: OutscraperConfiguration,
    identity: ProviderExecutionIdentity,
    checkpoint: ProviderExecutionCheckpoint,
    budget: ExecutionBudget,
    signal: AbortSignal | undefined,
  ): Promise<BuyerDiscoveryProviderResult> {
    switch (checkpoint.state) {
      case 'SUBMITTING':
        return pendingResult(identity.tenantId)
      case 'POLLING':
      case 'READY':
        return this.poll(configuration, identity, checkpoint, budget, signal)
      case 'SUBMISSION_UNKNOWN':
        throw submissionUnknownError()
      case 'TIMED_OUT':
        throw pollDeadlineError()
      case 'FAILED':
        throw terminalCheckpointError(checkpoint.failureCode)
    }
  }

  private async poll(
    configuration: OutscraperConfiguration,
    identity: ProviderExecutionIdentity,
    startingCheckpoint: ProviderExecutionCheckpoint,
    budget: ExecutionBudget,
    signal: AbortSignal | undefined,
  ): Promise<BuyerDiscoveryProviderResult> {
    let checkpoint = startingCheckpoint
    const remoteRequestId = readSafeRemoteRequestId(
      checkpoint.remoteRequestId,
      configuration.apiKey,
      pollStateError,
    )
    const url = buildPollingUrl(configuration.pollingBase, remoteRequestId)
    if (urlContainsSecret(url, configuration.apiKey)) throw pollStateError()

    while (true) {
      assertNotCancelled(signal)
      assertCheckpointIdentity(checkpoint, identity)
      if (checkpoint.state !== 'POLLING' && checkpoint.state !== 'READY') throw pollStateError()
      if (checkpoint.remoteRequestId !== remoteRequestId) throw pollStateError()

      const readyReplay = checkpoint.state === 'READY'
      const now = readNow(configuration)
      if (!readyReplay && isDeadlineReached(checkpoint, now)) {
        await recordTimedOut(configuration, identity, checkpoint, now)
        throw pollDeadlineError()
      }

      const scheduledDelayMs = readyReplay ? 0 : remainingPollDelay(checkpoint, now)
      const durableRemainingMs = readyReplay
        ? Number.POSITIVE_INFINITY
        : requiredDeadline(checkpoint).getTime() - now.getTime()
      const waitReachesDeadline = !readyReplay && scheduledDelayMs >= durableRemainingMs
      const delayMs = waitReachesDeadline ? durableRemainingMs : scheduledDelayMs
      if (waitReachesDeadline && !canFitDelay(configuration, budget, delayMs)) {
        return pendingResult(identity.tenantId)
      }
      if (!readyReplay && !waitReachesDeadline
        && !canFitPoll(configuration, budget, checkpoint, delayMs)) {
        return pendingResult(identity.tenantId)
      }
      if (readyReplay && !canFitRequest(configuration, budget)) {
        return pendingResult(identity.tenantId)
      }

      if (delayMs > 0) {
        await waitForProviderPoll({
          delayMs,
          ...(signal ? { signal } : {}),
          ...(configuration.scheduler ? { scheduler: configuration.scheduler } : {}),
        })
      }
      assertNotCancelled(signal)
      const polledAt = readNow(configuration)
      if (!readyReplay && isDeadlineReached(checkpoint, polledAt)) {
        await recordTimedOut(configuration, identity, checkpoint, polledAt)
        throw pollDeadlineError()
      }

      let response: Response
      let payload: unknown
      try {
        const result = await fetchWithTimeout(
          configuration,
          url,
          signal,
          budget,
          readyReplay ? undefined : requiredDeadline(checkpoint),
          true,
        )
        response = result.response
        payload = result.payload
      } catch (error) {
        if (signal?.aborted) throw sanitizedAbortError()
        if (!readyReplay && error instanceof LiveDiscoveryProviderError
          && error.code === 'PROVIDER_POLL_DEADLINE_EXCEEDED') {
          await recordTimedOut(configuration, identity, checkpoint, readNow(configuration))
          throw error
        }
        if (!readyReplay && error instanceof LiveDiscoveryProviderError
          && error.code === 'PROVIDER_RESPONSE_INVALID') {
          await recordPollFailure(configuration, identity, checkpoint, error.code, readNow(configuration))
          throw error
        }
        if (error instanceof LiveDiscoveryProviderError) throw error
        throw upstreamError()
      }

      if (response.status !== 200 && response.status !== 202) {
        const error = statusError(response.status)
        if (!readyReplay && !error.retryable) {
          await recordPollFailure(configuration, identity, checkpoint, error.code, readNow(configuration))
        }
        throw error
      }

      try {
        if (containsEncodedSecret(payload, configuration.apiKey)) throw responseError()
        if (!isPlainRecord(payload)) throw responseError()
        if (payload.id !== undefined && payload.id !== remoteRequestId) throw responseError()
      } catch (error) {
        const providerError = error instanceof LiveDiscoveryProviderError ? error : responseError()
        if (!readyReplay) {
          await recordPollFailure(configuration, identity, checkpoint, providerError.code, readNow(configuration))
        }
        throw providerError
      }

      if (hasPendingStatus(payload)) {
        if (readyReplay || response.status !== 200 && response.status !== 202) throw pollStateError()
        const completedAt = readNow(configuration)
        checkpoint = await stateOperation(() => configuration.executionState.recordPollPending({
          ...identity,
          expectedResourceVersion: checkpoint.resourceVersion,
          polledAt: completedAt,
          nextPollAt: addMilliseconds(completedAt, pollDelayMs(checkpoint.pollCount + 1)),
        }))
        assertCheckpointIdentity(checkpoint, identity)
        if (checkpoint.state !== 'POLLING' || checkpoint.remoteRequestId !== remoteRequestId) throw pollStateError()
        continue
      }

      if (hasStatus(payload, 'failure')) {
        if (readyReplay) throw pollStateError()
        await recordPollFailure(
          configuration,
          identity,
          checkpoint,
          'PROVIDER_REMOTE_FAILED',
          readNow(configuration),
        )
        throw remoteFailedError()
      }

      if (response.status === 200 && hasStatus(payload, 'success') && 'data' in payload) {
        const completedAt = readNow(configuration)
        if (!readyReplay) {
          const persisted = await stateOperation(() => configuration.executionState.recordReady({
            ...identity,
            expectedResourceVersion: checkpoint.resourceVersion,
            remoteRequestId,
            now: completedAt,
          }))
          assertCheckpointIdentity(persisted, identity)
          if (persisted.state !== 'READY' || persisted.remoteRequestId !== remoteRequestId) throw pollStateError()
        }
        return completedResult(identity.tenantId, payload, completedAt, url)
      }

      if (!readyReplay) {
        await recordPollFailure(
          configuration,
          identity,
          checkpoint,
          'PROVIDER_RESPONSE_INVALID',
          readNow(configuration),
        )
      }
      throw responseError()
    }
  }
}

function validateOutscraperConfiguration(
  dependencies: OutscraperLiveDiscoveryProviderDependencies,
): OutscraperConfiguration {
  const apiKey = typeof dependencies.apiKey === 'string' ? dependencies.apiKey.trim() : ''
  if (!apiKey || typeof dependencies.fetch !== 'function' || !dependencies.executionState) {
    throw configurationError()
  }

  const endpoint = parseSecureUrl(dependencies.endpoint ?? DEFAULT_OUTSCRAPER_ENDPOINT, apiKey, true)
  const pollingBase = parseSecureUrl(dependencies.pollingBase ?? DEFAULT_POLLING_BASE, apiKey, false)
  pollingBase.pathname = pollingBase.pathname.replace(/\/+$/u, '')
  if (!pollingBase.pathname || pollingBase.pathname === '/') throw configurationError()

  return {
    apiKey,
    endpoint,
    pollingBase,
    fetch: dependencies.fetch,
    executionState: dependencies.executionState,
    requestTimeoutMs: positiveInteger(dependencies.requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS),
    executionBudgetMs: positiveInteger(dependencies.executionBudgetMs, DEFAULT_EXECUTION_BUDGET_MS),
    overallDeadlineMs: positiveInteger(dependencies.overallDeadlineMs, DEFAULT_OVERALL_DEADLINE_MS),
    submissionLeaseMs: positiveInteger(dependencies.submissionLeaseMs, DEFAULT_SUBMISSION_LEASE_MS),
    now: dependencies.now ?? (() => new Date()),
    ...(dependencies.scheduler ? { scheduler: dependencies.scheduler } : {}),
  }
}

function parseSecureUrl(value: string, apiKey: string, allowSafeSearch: boolean): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw configurationError()
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw configurationError()
  if (!allowSafeSearch && url.search) throw configurationError()
  if (Array.from(url.searchParams.keys()).some(isCredentialLikeParameter)) throw configurationError()
  if (urlContainsSecret(url, apiKey)) throw configurationError()
  return url
}

function positiveInteger(value: number | undefined, fallback: number): number {
  const resolved = value ?? fallback
  if (!Number.isSafeInteger(resolved) || resolved <= 0) throw configurationError()
  return resolved
}

function parseExecutionIdentity(
  input: Parameters<BuyerDiscoveryProviderPort['execute']>[0],
): ProviderExecutionIdentity {
  const discoveryRequestId = input.discoveryRequestId
  // V1 jobs use the stable `search-job-*` identifier. The V2 worker is
  // intentionally able to shadow those jobs, so keep the provider execution
  // identity validation aligned with the orchestrator preflight.
  if (typeof discoveryRequestId !== 'string'
    || (!isUuid(discoveryRequestId) && !isLegacySearchJobId(discoveryRequestId))) {
    throw pollStateError()
  }
  return {
    tenantId: input.tenantId,
    discoveryRequestId,
    providerId: 'outscraper',
    providerRequestId: input.providerRequestId,
    requestFingerprint: input.requestFingerprint,
  }
}

function isLegacySearchJobId(value: string): boolean {
  return /^search-job-[a-z0-9]+$/.test(value)
}

function parseOutscraperRequest(value: unknown): OutscraperRequest {
  if (!isPlainRecord(value)) throw requestError()
  const permitted = new Set(['query', 'region', 'limit', 'fields'])
  if (Object.keys(value).some((key) => !permitted.has(key))) throw requestError()

  const query = typeof value.query === 'string' ? value.query.trim() : ''
  if (!query) throw requestError()

  let region: string | undefined
  if (value.region !== undefined) {
    if (typeof value.region !== 'string' || !value.region.trim()) throw requestError()
    region = value.region.trim()
  }

  const limit = value.limit === undefined ? DEFAULT_OUTSCRAPER_LIMIT : value.limit
  if (!Number.isInteger(limit) || typeof limit !== 'number' || limit < 1 || limit > 100) throw requestError()

  const fields = value.fields === undefined ? [...OUTSCRAPER_FIELDS] : value.fields
  if (!Array.isArray(fields) || fields.length === 0 || !fields.every(isOutscraperField)) throw requestError()
  if (new Set(fields).size !== fields.length) throw requestError()

  return { query, limit, fields, ...(region ? { region } : {}) }
}

function buildOutscraperUrl(endpoint: URL, request: OutscraperRequest): URL {
  const url = new URL(endpoint.toString())
  // Outscraper's `region` parameter is an ISO-3166-1 alpha-2 country code,
  // while the normalized V2 plan carries human-readable city/state labels
  // (for example, "Seattle, Washington, US"). Keep those labels useful by
  // folding them into the Google Maps query and only sending valid ISO codes.
  const region = request.region?.trim()
  const query = region && !/^[A-Za-z]{2}$/.test(region)
    ? `${request.query} in ${region}`
    : request.query
  url.searchParams.set('query', query)
  url.searchParams.delete('region')
  if (region && /^[A-Za-z]{2}$/.test(region)) url.searchParams.set('region', region.toUpperCase())
  url.searchParams.set('limit', String(request.limit))
  url.searchParams.set('fields', request.fields.join(','))
  url.searchParams.set('async', 'true')
  return url
}

function buildPollingUrl(pollingBase: URL, remoteRequestId: string): URL {
  return new URL(`${pollingBase.toString()}/${encodeURIComponent(remoteRequestId)}`)
}

async function fetchWithTimeout(
  configuration: OutscraperConfiguration,
  url: URL,
  signal: AbortSignal | undefined,
  budget: ExecutionBudget,
  durableDeadline: Date | undefined,
  polling: boolean,
): Promise<{ response: Response; payload: unknown }> {
  const now = readNow(configuration)
  const timeoutMs = effectiveTimeoutMs(configuration, budget, now, durableDeadline)
  if (timeoutMs <= 0) {
    if (polling && durableDeadline && durableDeadline.getTime() <= now.getTime()) {
      throw pollDeadlineError()
    }
    throw polling ? requestTimeoutError() : submissionUnknownError()
  }
  const timeoutError = polling && durableDeadline
    && durableDeadline.getTime() - now.getTime() <= timeoutMs
    ? pollDeadlineError
    : polling ? requestTimeoutError : submissionUnknownError
  try {
    return await executeWithProviderTimeout({
      ...(signal ? { signal } : {}),
      timeoutMs,
      ...(configuration.scheduler ? { scheduler: configuration.scheduler } : {}),
      timeoutError,
      operation: async (localSignal) => {
        const response = await configuration.fetch(url, {
          headers: polling
            ? { 'X-API-KEY': configuration.apiKey, Accept: 'application/json' }
            : { 'X-API-KEY': configuration.apiKey },
          redirect: 'manual',
          signal: localSignal,
        })
        const payload = response.status === 200 || response.status === 202
          ? await readOutscraperJson(response)
          : undefined
        return { response, payload }
      },
    })
  } catch (error) {
    if (signal?.aborted) throw sanitizedAbortError()
    throw error
  }
}

function effectiveTimeoutMs(
  configuration: OutscraperConfiguration,
  budget: ExecutionBudget,
  now: Date,
  durableDeadline: Date | undefined,
): number {
  const executionRemaining = configuration.executionBudgetMs - (now.getTime() - budget.startedAtMs)
  const durableRemaining = durableDeadline ? durableDeadline.getTime() - now.getTime() : Number.POSITIVE_INFINITY
  return Math.max(0, Math.min(configuration.requestTimeoutMs, executionRemaining, durableRemaining))
}

function canFitRequest(configuration: OutscraperConfiguration, budget: ExecutionBudget): boolean {
  const elapsed = readNow(configuration).getTime() - budget.startedAtMs
  return configuration.executionBudgetMs - elapsed >= configuration.requestTimeoutMs
}

function canFitPoll(
  configuration: OutscraperConfiguration,
  budget: ExecutionBudget,
  checkpoint: ProviderExecutionCheckpoint,
  delayMs: number,
): boolean {
  const now = readNow(configuration)
  const executionRemaining = configuration.executionBudgetMs - (now.getTime() - budget.startedAtMs)
  const durableRemainingAfterDelay = requiredDeadline(checkpoint).getTime() - now.getTime() - delayMs
  return executionRemaining >= delayMs + Math.min(configuration.requestTimeoutMs, durableRemainingAfterDelay)
}

function canFitDelay(
  configuration: OutscraperConfiguration,
  budget: ExecutionBudget,
  delayMs: number,
): boolean {
  const elapsed = readNow(configuration).getTime() - budget.startedAtMs
  return configuration.executionBudgetMs - elapsed >= delayMs
}

function remainingPollDelay(checkpoint: ProviderExecutionCheckpoint, now: Date): number {
  if (!checkpoint.nextPollAt || Number.isNaN(checkpoint.nextPollAt.getTime())) throw pollStateError()
  return Math.max(0, checkpoint.nextPollAt.getTime() - now.getTime())
}

function requiredDeadline(checkpoint: ProviderExecutionCheckpoint): Date {
  if (!checkpoint.deadlineAt || Number.isNaN(checkpoint.deadlineAt.getTime())) throw pollStateError()
  return checkpoint.deadlineAt
}

function isDeadlineReached(checkpoint: ProviderExecutionCheckpoint, now: Date): boolean {
  return requiredDeadline(checkpoint).getTime() <= now.getTime()
}

function pollDelayMs(pollCount: number): number {
  return Math.min(1_000 * 2 ** pollCount, 8_000)
}

async function readOutscraperJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    throw responseError()
  }
}

function validateResultsLocation(value: unknown, pollingBase: URL, remoteRequestId: string): void {
  if (value === undefined) return
  if (typeof value !== 'string' || !value) throw responseError()

  let location: URL
  try {
    location = new URL(value)
  } catch {
    throw responseError()
  }
  if (location.origin !== pollingBase.origin || location.username || location.password
    || location.search || location.hash) throw responseError()
  const prefix = `${pollingBase.pathname}/`
  if (!location.pathname.startsWith(prefix)) throw responseError()
  const finalSegment = location.pathname.slice(prefix.length)
  if (!finalSegment || finalSegment.includes('/')) throw responseError()
  let decoded: string
  try {
    decoded = decodeURIComponent(finalSegment)
  } catch {
    throw responseError()
  }
  if (decoded !== remoteRequestId || decoded.includes('%')) throw responseError()
}

function readSafeRemoteRequestId(
  value: unknown,
  apiKey: string,
  errorFactory: () => LiveDiscoveryProviderError,
): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > MAX_REMOTE_REQUEST_ID_LENGTH
    || !/^[A-Za-z0-9][A-Za-z0-9._~-]*$/u.test(value)
    || value === '.' || value === '..'
    || containsEncodedSecret(value, apiKey)) {
    throw errorFactory()
  }
  return value
}

function hasPendingStatus(payload: Record<string, unknown>): boolean {
  return hasStatus(payload, 'pending', 'processing', 'in_progress')
}

function hasStatus(payload: Record<string, unknown>, ...statuses: string[]): boolean {
  return typeof payload.status === 'string' && statuses.includes(payload.status.toLowerCase())
}

async function recordSubmissionUnknown(
  configuration: OutscraperConfiguration,
  identity: ProviderExecutionIdentity,
  checkpoint: ProviderExecutionCheckpoint,
  leaseToken: string,
): Promise<void> {
  const persisted = await stateOperation(() => configuration.executionState.recordTerminal({
    ...identity,
    expectedResourceVersion: checkpoint.resourceVersion,
    leaseToken,
    state: 'SUBMISSION_UNKNOWN',
    failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
    now: readNow(configuration),
  }))
  assertCheckpointIdentity(persisted, identity)
  if (persisted.state !== 'SUBMISSION_UNKNOWN') throw pollStateError()
}

async function recordSubmissionFailure(
  configuration: OutscraperConfiguration,
  identity: ProviderExecutionIdentity,
  checkpoint: ProviderExecutionCheckpoint,
  leaseToken: string,
  failureCode: LiveDiscoveryProviderErrorCode,
): Promise<void> {
  const persisted = await stateOperation(() => configuration.executionState.recordTerminal({
    ...identity,
    expectedResourceVersion: checkpoint.resourceVersion,
    leaseToken,
    state: 'FAILED',
    failureCode,
    now: readNow(configuration),
  }))
  assertCheckpointIdentity(persisted, identity)
  if (persisted.state === 'SUBMISSION_UNKNOWN') throw submissionUnknownError()
  if (persisted.state !== 'FAILED') throw pollStateError()
}

async function recordPollFailure(
  configuration: OutscraperConfiguration,
  identity: ProviderExecutionIdentity,
  checkpoint: ProviderExecutionCheckpoint,
  failureCode: LiveDiscoveryProviderErrorCode,
  now: Date,
): Promise<void> {
  const persisted = await stateOperation(() => configuration.executionState.recordTerminal({
    ...identity,
    expectedResourceVersion: checkpoint.resourceVersion,
    state: 'FAILED',
    failureCode,
    now,
    polledAt: now,
  }))
  assertCheckpointIdentity(persisted, identity)
  if (persisted.state !== 'FAILED') throw pollStateError()
}

async function recordTimedOut(
  configuration: OutscraperConfiguration,
  identity: ProviderExecutionIdentity,
  checkpoint: ProviderExecutionCheckpoint,
  now: Date,
): Promise<void> {
  const persisted = await stateOperation(() => configuration.executionState.recordTerminal({
    ...identity,
    expectedResourceVersion: checkpoint.resourceVersion,
    state: 'TIMED_OUT',
    failureCode: 'PROVIDER_POLL_DEADLINE_EXCEEDED',
    now,
  }))
  assertCheckpointIdentity(persisted, identity)
  if (persisted.state !== 'TIMED_OUT') throw pollStateError()
}

async function stateOperation<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch {
    throw pollStateError()
  }
}

function assertCheckpointIdentity(
  checkpoint: ProviderExecutionCheckpoint,
  identity: ProviderExecutionIdentity,
): void {
  if (checkpoint.tenantId !== identity.tenantId
    || checkpoint.discoveryRequestId !== identity.discoveryRequestId
    || checkpoint.providerId !== identity.providerId
    || checkpoint.providerRequestId !== identity.providerRequestId
    || checkpoint.requestFingerprint !== identity.requestFingerprint
    || !Number.isSafeInteger(checkpoint.resourceVersion) || checkpoint.resourceVersion < 0
    || !Number.isSafeInteger(checkpoint.pollCount) || checkpoint.pollCount < 0) {
    throw pollStateError()
  }
}

function terminalCheckpointError(failureCode: string | undefined): LiveDiscoveryProviderError {
  switch (failureCode) {
    case 'PROVIDER_AUTHENTICATION_FAILED':
    case 'PROVIDER_AUTHORIZATION_FAILED':
    case 'PROVIDER_CREDIT_EXHAUSTED':
    case 'PROVIDER_REQUEST_INVALID':
    case 'PROVIDER_RESPONSE_INVALID':
      return providerError(failureCode, false)
    case 'PROVIDER_REMOTE_FAILED':
      return remoteFailedError()
    default:
      return pollStateError()
  }
}

function completedResult(
  tenantId: string,
  payload: unknown,
  retrievedAt: Date,
  sourceUri: URL,
): BuyerDiscoveryProviderResult {
  return {
    state: 'COMPLETED',
    tenantId,
    payload,
    retrievedAt: retrievedAt.toISOString(),
    sourceUri: sourceUri.toString(),
    license: OUTSCRAPER_LICENSE,
  }
}

function pendingResult(tenantId: string): BuyerDiscoveryProviderResult {
  return { state: 'PENDING', tenantId }
}

function readNow(configuration: OutscraperConfiguration): Date {
  const value = configuration.now()
  const now = new Date(value.getTime())
  if (Number.isNaN(now.getTime())) throw pollStateError()
  return now
}

function addMilliseconds(value: Date, milliseconds: number): Date {
  const result = new Date(value.getTime() + milliseconds)
  if (Number.isNaN(result.getTime())) throw pollStateError()
  return result
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isOutscraperField(value: unknown): value is OutscraperField {
  return typeof value === 'string' && (OUTSCRAPER_FIELDS as readonly string[]).includes(value)
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
}

function assertNotCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw sanitizedAbortError()
}

function isStateOrSubmissionError(error: unknown): boolean {
  return error instanceof LiveDiscoveryProviderError
    && (error.code === 'PROVIDER_POLL_STATE_INVALID' || error.code === 'PROVIDER_SUBMISSION_UNKNOWN')
}

function statusError(status: number): LiveDiscoveryProviderError {
  return new LiveDiscoveryProviderError({
    providerId: 'outscraper', statusCode: status, ...classifyLiveProviderStatus(status),
  })
}

function providerError(code: LiveDiscoveryProviderErrorCode, retryable: boolean): LiveDiscoveryProviderError {
  return new LiveDiscoveryProviderError({ code, providerId: 'outscraper', retryable })
}

function configurationError(): LiveDiscoveryProviderError {
  return providerError('PROVIDER_CONFIGURATION_INVALID', false)
}

function requestError(): LiveDiscoveryProviderError {
  return providerError('PROVIDER_REQUEST_INVALID', false)
}

function responseError(): LiveDiscoveryProviderError {
  return providerError('PROVIDER_RESPONSE_INVALID', false)
}

function requestTimeoutError(): LiveDiscoveryProviderError {
  return providerError('PROVIDER_REQUEST_TIMEOUT', true)
}

function pollDeadlineError(): LiveDiscoveryProviderError {
  return providerError('PROVIDER_POLL_DEADLINE_EXCEEDED', false)
}

function pollStateError(): LiveDiscoveryProviderError {
  return providerError('PROVIDER_POLL_STATE_INVALID', false)
}

function submissionUnknownError(): LiveDiscoveryProviderError {
  return providerError('PROVIDER_SUBMISSION_UNKNOWN', false)
}

function remoteFailedError(): LiveDiscoveryProviderError {
  return providerError('PROVIDER_REMOTE_FAILED', false)
}

function upstreamError(): LiveDiscoveryProviderError {
  return providerError('PROVIDER_UPSTREAM_FAILED', true)
}

function sanitizedAbortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError')
}
