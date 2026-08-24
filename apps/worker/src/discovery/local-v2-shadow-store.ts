import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import type {
  ProviderExecutionCheckpoint,
  ProviderExecutionIdentity,
  ReserveProviderSubmissionResult,
} from '@aivoya/database'

import type { LiveDiscoveryProviderExecutionStatePort } from './live-discovery-provider-execution-state.js'

const STORE_FILE = 'local-v2-shadow-store.json'
const LOCK_FILE = 'local-v2-shadow-store.lock'
const STORE_VERSION = 1 as const
const STALE_LOCK_MS = 30_000
const LOCK_TIMEOUT_MS = 5_000

type DataMode = 'replay' | 'live'
type RunState = 'initiated' | 'running' | 'completed' | 'partial' | 'failed'

export interface LocalV2ShadowRunScope {
  tenantId: string
  jobId: string
  runId: string
}

export interface LocalV2ShadowProviderCount {
  providerId: string
  raw: number
  unique: number
  rejected: number
  enriched: number
  failed: number
}

export interface LocalV2ShadowDiagnostics {
  providerCounts: readonly LocalV2ShadowProviderCount[]
  tierCounts: Readonly<Record<string, number>>
  warnings: readonly string[]
  summary: { legacyResultCount: number; v2ResultCount: number }
  results?: readonly Record<string, unknown>[]
}

export interface LocalV2ShadowRunRecord extends LocalV2ShadowRunScope {
  dataMode: DataMode
  state: RunState
  createdAt: string
  updatedAt: string
  diagnostics?: LocalV2ShadowDiagnostics
}

export interface LocalV2ShadowStoreStart extends LocalV2ShadowRunScope {
  /** Opaque authorization material is hashed before it reaches disk. */
  handle: string
  dataMode: DataMode
  legacyResultCount: number
  now: string
}

export interface LocalV2ShadowStoreDiagnostics extends LocalV2ShadowRunScope {
  phase: Exclude<RunState, 'initiated'>
  providerCounts: readonly LocalV2ShadowProviderCount[]
  tierCounts: Readonly<Record<string, number>>
  warnings: readonly string[]
  v2ResultCount: number
  now: string
  results: readonly Record<string, unknown>[]
}

interface StoredRun extends LocalV2ShadowRunRecord {
  handleHash: string
  legacyResultCount: number
}

interface StoredCheckpoint {
  id: string
  tenantId: string
  discoveryRequestId: string
  providerId: 'outscraper' | 'apollo_organizations'
  providerRequestId: string
  requestFingerprint: string
  state: 'SUBMITTING' | 'POLLING' | 'READY' | 'FAILED' | 'TIMED_OUT' | 'SUBMISSION_UNKNOWN'
  remoteRequestId?: string
  submittedAt?: string
  nextPollAt?: string
  deadlineAt?: string
  lastPolledAt?: string
  pollCount: number
  failureCode?: string
  submissionLeaseHash?: string
  submissionLeaseExpiresAt?: string
  resourceVersion: number
  updatedAt: string
}

type CheckpointPatch = { [Key in keyof StoredCheckpoint]?: StoredCheckpoint[Key] | undefined }

interface StoreDocument {
  version: typeof STORE_VERSION
  runs: StoredRun[]
  checkpoints: StoredCheckpoint[]
}

export class LocalV2ShadowStoreValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalV2ShadowStoreValidationError'
  }
}

export class LocalV2ShadowStoreConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalV2ShadowStoreConflictError'
  }
}

export class LocalV2ShadowStoreNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalV2ShadowStoreNotFoundError'
  }
}

export class LocalV2ShadowExecutionStateError extends Error {
  constructor(readonly code: 'PROVIDER_EXECUTION_IDENTITY_CONFLICT' | 'PROVIDER_EXECUTION_VERSION_CONFLICT' | 'PROVIDER_EXECUTION_TRANSITION_INVALID') {
    super(code)
    this.name = 'LocalV2ShadowExecutionStateError'
  }
}

/**
 * Localhost-only durable state for the V2 bridge. It persists bounded diagnostics
 * and a hash of the opaque run handle; provider payloads and credentials have no
 * representable field in this format.
 */
export class LocalV2ShadowStore {
  private constructor(private readonly directory: string) {}

  static async open(input: { directory: string }): Promise<LocalV2ShadowStore> {
    if (!isAbsolute(input.directory)) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_STORE_DIRECTORY_MUST_BE_ABSOLUTE')
    const directory = resolve(input.directory)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    return new LocalV2ShadowStore(directory)
  }

  async begin(input: LocalV2ShadowStoreStart): Promise<{ replayed: boolean; record: LocalV2ShadowRunRecord }> {
    const start = validateStart(input)
    return this.mutate((document) => {
      const handleHash = hashHandle(start.handle)
      const existing = document.runs.find((record) => sameScope(record, start))
      if (existing) {
        if (existing.handleHash !== handleHash
          || existing.dataMode !== start.dataMode
          || existing.legacyResultCount !== start.legacyResultCount) {
          throw new LocalV2ShadowStoreConflictError('LOCAL_V2_SHADOW_RUN_IDEMPOTENCY_CONFLICT')
        }
        return { replayed: true, record: publicRecord(existing) }
      }
      if (document.runs.some((record) => record.handleHash === handleHash)) {
        throw new LocalV2ShadowStoreConflictError('LOCAL_V2_SHADOW_HANDLE_SCOPE_CONFLICT')
      }
      const record: StoredRun = {
        tenantId: start.tenantId,
        jobId: start.jobId,
        runId: start.runId,
        handleHash,
        legacyResultCount: start.legacyResultCount,
        dataMode: start.dataMode,
        state: 'initiated',
        createdAt: start.now,
        updatedAt: start.now,
      }
      document.runs.push(record)
      return { replayed: false, record: publicRecord(record) }
    })
  }

  async recordDiagnostics(input: LocalV2ShadowStoreDiagnostics): Promise<LocalV2ShadowRunRecord> {
    const update = validateDiagnosticsUpdate(input)
    return this.mutate((document) => {
      const record = document.runs.find((candidate) => sameScope(candidate, update))
      if (!record) throw new LocalV2ShadowStoreNotFoundError('LOCAL_V2_SHADOW_RUN_NOT_FOUND')
      const diagnostics: LocalV2ShadowDiagnostics = {
        providerCounts: update.providerCounts,
        tierCounts: update.tierCounts,
        warnings: update.warnings,
        summary: {
          legacyResultCount: record.legacyResultCount,
          v2ResultCount: update.v2ResultCount,
        },
        results: update.results ?? [],
      }
      if (isTerminal(record.state)) {
        if (record.state === update.phase && sameJson(record.diagnostics, diagnostics)) return publicRecord(record)
        throw new LocalV2ShadowStoreConflictError('LOCAL_V2_SHADOW_FINAL_DIAGNOSTICS_CONFLICT')
      }
      if (!validTransition(record.state, update.phase)) throw new LocalV2ShadowStoreConflictError('LOCAL_V2_SHADOW_INVALID_PHASE_TRANSITION')
      record.state = update.phase
      record.updatedAt = update.now
      record.diagnostics = diagnostics
      return publicRecord(record)
    })
  }

  async get(scope: LocalV2ShadowRunScope): Promise<LocalV2ShadowRunRecord | null> {
    const parsed = validateScope(scope)
    const document = await this.readDocument()
    const record = document.runs.find((candidate) => sameScope(candidate, parsed))
    return record ? publicRecord(record) : null
  }

  async getByHandle(handle: string): Promise<LocalV2ShadowRunRecord | null> {
    const handleHash = hashHandle(validateHandle(handle))
    const document = await this.readDocument()
    const record = document.runs.find((candidate) => candidate.handleHash === handleHash)
    return record ? publicRecord(record) : null
  }

  async getByTenantJob(input: Pick<LocalV2ShadowRunScope, 'tenantId' | 'jobId'>): Promise<LocalV2ShadowRunRecord | null> {
    const tenantId = validateIdentifier(input.tenantId, 'tenantId')
    const jobId = validateIdentifier(input.jobId, 'jobId')
    const document = await this.readDocument()
    const records = document.runs.filter((record) => record.tenantId === tenantId && record.jobId === jobId)
    records.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.runId.localeCompare(left.runId))
    return records[0] ? publicRecord(records[0]) : null
  }

  async loadCheckpoint(input: ProviderExecutionIdentity): Promise<ProviderExecutionCheckpoint | null> {
    const identity = validateExecutionIdentity(input)
    const document = await this.readDocument()
    const checkpoint = document.checkpoints.find((candidate) => sameExecutionIdentity(candidate, identity))
    if (!checkpoint) return null
    assertCheckpointIdentity(checkpoint, identity)
    return hydrateCheckpoint(checkpoint)
  }

  async mutateCheckpoint<T>(
    identityInput: ProviderExecutionIdentity,
    maxEntries: number,
    mutation: (current: StoredCheckpoint | null) => { checkpoint: StoredCheckpoint; result: T },
  ): Promise<T> {
    const identity = validateExecutionIdentity(identityInput)
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 4_096) {
      throw new LocalV2ShadowExecutionStateError('PROVIDER_EXECUTION_TRANSITION_INVALID')
    }
    return this.mutate((document) => {
      const index = document.checkpoints.findIndex((candidate) => sameExecutionIdentity(candidate, identity))
      const current = index === -1 ? null : document.checkpoints[index]!
      if (current) assertCheckpointIdentity(current, identity)
      const { checkpoint, result } = mutation(current ? cloneCheckpoint(current) : null)
      assertCheckpointIdentity(checkpoint, identity)
      if (index === -1) document.checkpoints.push(checkpoint)
      else document.checkpoints[index] = checkpoint
      document.checkpoints.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || checkpointKey(left).localeCompare(checkpointKey(right)))
      document.checkpoints.splice(maxEntries)
      return result
    })
  }

  private async mutate<T>(mutator: (document: StoreDocument) => T): Promise<T> {
    const release = await this.acquireLock()
    try {
      const document = await this.readDocument()
      const result = mutator(document)
      document.runs.sort((left, right) => scopeKey(left).localeCompare(scopeKey(right)))
      document.checkpoints.sort((left, right) => checkpointKey(left).localeCompare(checkpointKey(right)))
      await this.writeDocument(document)
      return result
    } finally {
      await release()
    }
  }

  private async readDocument(): Promise<StoreDocument> {
    try {
      return validateDocument(JSON.parse(await readFile(this.storePath, 'utf8')))
    } catch (error: unknown) {
      if (isMissing(error)) return { version: STORE_VERSION, runs: [], checkpoints: [] }
      if (error instanceof LocalV2ShadowStoreValidationError) throw error
      throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_STORE_CORRUPT')
    }
  }

  private async writeDocument(document: StoreDocument): Promise<void> {
    const temporaryPath = join(this.directory, `.${STORE_FILE}.${randomUUID()}.tmp`)
    const serialized = `${JSON.stringify(document)}\n`
    const file = await open(temporaryPath, 'wx', 0o600)
    try {
      await file.writeFile(serialized, 'utf8')
      await file.sync()
    } finally {
      await file.close()
    }
    try {
      await rename(temporaryPath, this.storePath)
      const directory = await open(this.directory, 'r')
      try {
        await directory.sync()
      } finally {
        await directory.close()
      }
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined)
      throw error
    }
  }

  private async acquireLock(): Promise<() => Promise<void>> {
    const deadline = Date.now() + LOCK_TIMEOUT_MS
    for (;;) {
      try {
        const lock = await open(this.lockPath, 'wx', 0o600)
        return async () => {
          await lock.close()
          await unlink(this.lockPath).catch((error: unknown) => { if (!isMissing(error)) throw error })
        }
      } catch (error: unknown) {
        if (!isAlreadyExists(error)) throw error
        await this.clearStaleLock()
        if (Date.now() >= deadline) throw new LocalV2ShadowStoreConflictError('LOCAL_V2_SHADOW_STORE_LOCK_TIMEOUT')
        await delay(20)
      }
    }
  }

  private async clearStaleLock(): Promise<void> {
    try {
      const lock = await stat(this.lockPath)
      if (Date.now() - lock.mtimeMs > STALE_LOCK_MS) await unlink(this.lockPath)
    } catch (error: unknown) {
      if (!isMissing(error)) throw error
    }
  }

  private get storePath(): string { return join(this.directory, STORE_FILE) }
  private get lockPath(): string { return join(this.directory, LOCK_FILE) }
}

/** A bounded, localhost-only implementation of the worker provider checkpoint port. */
export function createLocalV2ShadowExecutionState(input: {
  store: LocalV2ShadowStore
  maxEntries?: number
}): LiveDiscoveryProviderExecutionStatePort {
  const maxEntries = input.maxEntries ?? 256
  return {
    async reserveSubmission(value): Promise<ReserveProviderSubmissionResult> {
      const identity = validateExecutionIdentity(value)
      const now = executionDate(value.now)
      if (!Number.isSafeInteger(value.leaseDurationMs) || value.leaseDurationMs <= 0) failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
      const expiresAt = new Date(now.getTime() + value.leaseDurationMs)
      if (Number.isNaN(expiresAt.getTime())) failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
      return input.store.mutateCheckpoint<ReserveProviderSubmissionResult>(identity, maxEntries, (current) => {
        if (!current) {
          const leaseToken = randomUUID()
          const checkpoint = checkpointFor(identity, 'SUBMITTING', 0, now, {
            submissionLeaseHash: hashHandle(leaseToken),
            submissionLeaseExpiresAt: expiresAt.toISOString(),
          })
          return { checkpoint, result: { disposition: 'ACQUIRED' as const, checkpoint: hydrateCheckpoint(checkpoint), leaseToken } }
        }
        if (current.state !== 'SUBMITTING') return { checkpoint: current, result: { disposition: 'EXISTING' as const, checkpoint: hydrateCheckpoint(current) } }
        if (current.submissionLeaseExpiresAt && new Date(current.submissionLeaseExpiresAt) > now) {
          return { checkpoint: current, result: { disposition: 'ACTIVE_LEASE' as const, checkpoint: hydrateCheckpoint(current) } }
        }
        const expired = transitionCheckpoint(current, 'SUBMISSION_UNKNOWN', now, {
          failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
          submissionLeaseHash: undefined,
          submissionLeaseExpiresAt: undefined,
        })
        return { checkpoint: expired, result: { disposition: 'EXISTING' as const, checkpoint: hydrateCheckpoint(expired) } }
      })
    },

    load: (value) => input.store.loadCheckpoint(value),

    async recordSubmitted(value) {
      const identity = validateExecutionIdentity(value)
      const now = executionDate(value.now)
      const submittedAt = executionDate(value.submittedAt)
      const nextPollAt = executionDate(value.nextPollAt)
      const deadlineAt = executionDate(value.deadlineAt)
      const expected = executionVersion(value.expectedResourceVersion)
      const remoteRequestId = executionRemoteId(value.remoteRequestId)
      const leaseToken = executionLeaseToken(value.leaseToken)
      return input.store.mutateCheckpoint(identity, maxEntries, (current) => {
        const checkpoint = requireCheckpoint(current, expected)
        const expired = convergeExpiredSubmission(checkpoint, now)
        if (expired) return { checkpoint: expired, result: hydrateCheckpoint(expired) }
        if (checkpoint.state !== 'SUBMITTING' || checkpoint.submissionLeaseHash !== hashHandle(leaseToken)) failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
        const next = transitionCheckpoint(checkpoint, 'POLLING', now, {
          remoteRequestId,
          submittedAt: submittedAt.toISOString(),
          nextPollAt: nextPollAt.toISOString(),
          deadlineAt: deadlineAt.toISOString(),
          submissionLeaseHash: undefined,
          submissionLeaseExpiresAt: undefined,
        })
        return { checkpoint: next, result: hydrateCheckpoint(next) }
      })
    },

    async recordPollPending(value) {
      const identity = validateExecutionIdentity(value)
      const polledAt = executionDate(value.polledAt)
      const nextPollAt = executionDate(value.nextPollAt)
      const expected = executionVersion(value.expectedResourceVersion)
      return input.store.mutateCheckpoint(identity, maxEntries, (current) => {
        const checkpoint = requireCheckpoint(current, expected)
        if (checkpoint.state !== 'POLLING') failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
        const next = transitionCheckpoint(checkpoint, 'POLLING', polledAt, {
          lastPolledAt: polledAt.toISOString(),
          nextPollAt: nextPollAt.toISOString(),
          pollCount: checkpoint.pollCount + 1,
        })
        return { checkpoint: next, result: hydrateCheckpoint(next) }
      })
    },

    async recordReady(value) {
      const identity = validateExecutionIdentity(value)
      const now = executionDate(value.now)
      const expected = executionVersion(value.expectedResourceVersion)
      const remoteRequestId = executionRemoteId(value.remoteRequestId)
      const leaseToken = value.leaseToken === undefined ? undefined : executionLeaseToken(value.leaseToken)
      const submittedAt = value.submittedAt === undefined ? now : executionDate(value.submittedAt)
      return input.store.mutateCheckpoint(identity, maxEntries, (current) => {
        const checkpoint = requireCheckpoint(current, expected)
        const expired = leaseToken ? convergeExpiredSubmission(checkpoint, now) : undefined
        if (expired) return { checkpoint: expired, result: hydrateCheckpoint(expired) }
        const fromSubmitting = checkpoint.state === 'SUBMITTING' && leaseToken && checkpoint.submissionLeaseHash === hashHandle(leaseToken)
        const fromPolling = checkpoint.state === 'POLLING' && !leaseToken && checkpoint.remoteRequestId === remoteRequestId
        if (!fromSubmitting && !fromPolling) failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
        const next = transitionCheckpoint(checkpoint, 'READY', now, {
          remoteRequestId,
          submittedAt: fromSubmitting ? submittedAt.toISOString() : checkpoint.submittedAt,
          lastPolledAt: fromPolling ? now.toISOString() : checkpoint.lastPolledAt,
          pollCount: fromPolling ? checkpoint.pollCount + 1 : checkpoint.pollCount,
          submissionLeaseHash: undefined,
          submissionLeaseExpiresAt: undefined,
        })
        return { checkpoint: next, result: hydrateCheckpoint(next) }
      })
    },

    async recordTerminal(value) {
      const identity = validateExecutionIdentity(value)
      const now = executionDate(value.now)
      const expected = executionVersion(value.expectedResourceVersion)
      const leaseToken = value.leaseToken === undefined ? undefined : executionLeaseToken(value.leaseToken)
      const polledAt = value.polledAt === undefined ? undefined : executionDate(value.polledAt)
      if (value.state !== 'FAILED' && value.state !== 'TIMED_OUT' && value.state !== 'SUBMISSION_UNKNOWN') failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
      const failureCode = validateCode(value.failureCode, 'failureCode')
      return input.store.mutateCheckpoint(identity, maxEntries, (current) => {
        const checkpoint = requireCheckpoint(current, expected)
        const expired = leaseToken ? convergeExpiredSubmission(checkpoint, now) : undefined
        if (expired) return { checkpoint: expired, result: hydrateCheckpoint(expired) }
        const fromSubmitting = checkpoint.state === 'SUBMITTING' && leaseToken && checkpoint.submissionLeaseHash === hashHandle(leaseToken)
        const fromPolling = checkpoint.state === 'POLLING' && !leaseToken
        if (!fromSubmitting && !fromPolling) failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
        const next = transitionCheckpoint(checkpoint, value.state, now, {
          failureCode,
          lastPolledAt: polledAt?.toISOString() ?? checkpoint.lastPolledAt,
          pollCount: polledAt ? checkpoint.pollCount + 1 : checkpoint.pollCount,
          submissionLeaseHash: undefined,
          submissionLeaseExpiresAt: undefined,
        })
        return { checkpoint: next, result: hydrateCheckpoint(next) }
      })
    },
  }
}

function validateStoredCheckpoint(value: unknown): StoredCheckpoint {
  const object = strictObject(value, [
    'id', 'tenantId', 'discoveryRequestId', 'providerId', 'providerRequestId', 'requestFingerprint', 'state',
    'remoteRequestId', 'submittedAt', 'nextPollAt', 'deadlineAt', 'lastPolledAt', 'pollCount', 'failureCode',
    'submissionLeaseHash', 'submissionLeaseExpiresAt', 'resourceVersion', 'updatedAt',
  ])
  const identity = validateExecutionIdentity(object)
  const state = object.state
  if (state !== 'SUBMITTING' && state !== 'POLLING' && state !== 'READY' && state !== 'FAILED' && state !== 'TIMED_OUT' && state !== 'SUBMISSION_UNKNOWN') {
    throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_CHECKPOINT_STATE_INVALID')
  }
  const timestamps = {
    submittedAt: optionalTimestamp(object.submittedAt, 'submittedAt'),
    nextPollAt: optionalTimestamp(object.nextPollAt, 'nextPollAt'),
    deadlineAt: optionalTimestamp(object.deadlineAt, 'deadlineAt'),
    lastPolledAt: optionalTimestamp(object.lastPolledAt, 'lastPolledAt'),
    submissionLeaseExpiresAt: optionalTimestamp(object.submissionLeaseExpiresAt, 'submissionLeaseExpiresAt'),
  }
  return {
    id: validateIdentifier(object.id, 'checkpointId'),
    ...identity,
    state,
    ...(object.remoteRequestId === undefined ? {} : { remoteRequestId: executionRemoteId(object.remoteRequestId) }),
    ...(timestamps.submittedAt === undefined ? {} : { submittedAt: timestamps.submittedAt }),
    ...(timestamps.nextPollAt === undefined ? {} : { nextPollAt: timestamps.nextPollAt }),
    ...(timestamps.deadlineAt === undefined ? {} : { deadlineAt: timestamps.deadlineAt }),
    ...(timestamps.lastPolledAt === undefined ? {} : { lastPolledAt: timestamps.lastPolledAt }),
    pollCount: validateCount(object.pollCount, 'pollCount'),
    ...(object.failureCode === undefined ? {} : { failureCode: validateCode(object.failureCode, 'failureCode') }),
    ...(object.submissionLeaseHash === undefined ? {} : { submissionLeaseHash: validateHash(object.submissionLeaseHash) }),
    ...(timestamps.submissionLeaseExpiresAt === undefined ? {} : { submissionLeaseExpiresAt: timestamps.submissionLeaseExpiresAt }),
    resourceVersion: validateCount(object.resourceVersion, 'resourceVersion'),
    updatedAt: validateTimestamp(object.updatedAt, 'updatedAt'),
  }
}

function validateExecutionIdentity(value: unknown): ProviderExecutionIdentity {
  if (!isObject(value)) failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
  const providerId = value.providerId
  if (providerId !== 'outscraper' && providerId !== 'apollo_organizations') failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
  return {
    tenantId: validateIdentifier(value.tenantId, 'tenantId'),
    discoveryRequestId: validateIdentifier(value.discoveryRequestId, 'discoveryRequestId'),
    providerId,
    providerRequestId: validateIdentifier(value.providerRequestId, 'providerRequestId'),
    requestFingerprint: validateHash(value.requestFingerprint),
  }
}

function checkpointFor(
  identity: ProviderExecutionIdentity,
  state: StoredCheckpoint['state'],
  resourceVersion: number,
  now: Date,
  changes: CheckpointPatch = {},
): StoredCheckpoint {
  return withoutUndefined({
    id: randomUUID(), ...identity, state, pollCount: 0, resourceVersion, updatedAt: now.toISOString(), ...changes,
  }) as unknown as StoredCheckpoint
}

function transitionCheckpoint(
  current: StoredCheckpoint,
  state: StoredCheckpoint['state'],
  now: Date,
  changes: CheckpointPatch,
): StoredCheckpoint {
  const next = { ...current, ...changes, state, resourceVersion: current.resourceVersion + 1, updatedAt: now.toISOString() }
  return withoutUndefined(next) as unknown as StoredCheckpoint
}

function convergeExpiredSubmission(checkpoint: StoredCheckpoint, now: Date): StoredCheckpoint | null {
  if (checkpoint.state !== 'SUBMITTING' || !checkpoint.submissionLeaseExpiresAt || new Date(checkpoint.submissionLeaseExpiresAt) > now) return null
  return transitionCheckpoint(checkpoint, 'SUBMISSION_UNKNOWN', now, {
    failureCode: 'PROVIDER_SUBMISSION_UNKNOWN', submissionLeaseHash: undefined, submissionLeaseExpiresAt: undefined,
  })
}

function requireCheckpoint(current: StoredCheckpoint | null, expectedResourceVersion: number): StoredCheckpoint {
  if (!current) failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
  if (current.resourceVersion !== expectedResourceVersion) failExecution('PROVIDER_EXECUTION_VERSION_CONFLICT')
  return current
}

function assertCheckpointIdentity(checkpoint: StoredCheckpoint, identity: ProviderExecutionIdentity): void {
  if (checkpoint.tenantId !== identity.tenantId
    || checkpoint.discoveryRequestId !== identity.discoveryRequestId
    || checkpoint.providerId !== identity.providerId
    || checkpoint.providerRequestId !== identity.providerRequestId
    || checkpoint.requestFingerprint !== identity.requestFingerprint) failExecution('PROVIDER_EXECUTION_IDENTITY_CONFLICT')
}

function sameExecutionIdentity(left: Pick<StoredCheckpoint, 'tenantId' | 'discoveryRequestId' | 'providerId' | 'providerRequestId'>, right: ProviderExecutionIdentity): boolean {
  return left.tenantId === right.tenantId
    && left.discoveryRequestId === right.discoveryRequestId
    && left.providerId === right.providerId
    && left.providerRequestId === right.providerRequestId
}

function checkpointKey(value: Pick<StoredCheckpoint, 'tenantId' | 'discoveryRequestId' | 'providerId' | 'providerRequestId'>): string {
  return `${value.tenantId}\u0000${value.discoveryRequestId}\u0000${value.providerId}\u0000${value.providerRequestId}`
}

function hydrateCheckpoint(value: StoredCheckpoint): ProviderExecutionCheckpoint {
  return {
    id: value.id,
    tenantId: value.tenantId,
    discoveryRequestId: value.discoveryRequestId,
    providerId: value.providerId,
    providerRequestId: value.providerRequestId,
    requestFingerprint: value.requestFingerprint,
    state: value.state,
    ...(value.remoteRequestId === undefined ? {} : { remoteRequestId: value.remoteRequestId }),
    ...(value.submittedAt === undefined ? {} : { submittedAt: new Date(value.submittedAt) }),
    ...(value.nextPollAt === undefined ? {} : { nextPollAt: new Date(value.nextPollAt) }),
    ...(value.deadlineAt === undefined ? {} : { deadlineAt: new Date(value.deadlineAt) }),
    ...(value.lastPolledAt === undefined ? {} : { lastPolledAt: new Date(value.lastPolledAt) }),
    pollCount: value.pollCount,
    ...(value.failureCode === undefined ? {} : { failureCode: value.failureCode }),
    ...(value.submissionLeaseExpiresAt === undefined ? {} : { submissionLeaseExpiresAt: new Date(value.submissionLeaseExpiresAt) }),
    resourceVersion: value.resourceVersion,
  }
}

function cloneCheckpoint(value: StoredCheckpoint): StoredCheckpoint {
  return JSON.parse(JSON.stringify(value)) as StoredCheckpoint
}

function executionDate(value: unknown): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
  return value
}

function executionVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
  return value
}

function executionLeaseToken(value: unknown): string {
  if (typeof value !== 'string' || value.length < 16 || value.length > 512) failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
  return value
}

function executionRemoteId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(value)) failExecution('PROVIDER_EXECUTION_TRANSITION_INVALID')
  return value
}

function failExecution(code: LocalV2ShadowExecutionStateError['code']): never {
  throw new LocalV2ShadowExecutionStateError(code)
}

function validateStart(value: unknown): LocalV2ShadowStoreStart {
  const object = strictObject(value, ['tenantId', 'jobId', 'runId', 'handle', 'dataMode', 'legacyResultCount', 'now'])
  return {
    ...validateScope(object),
    handle: validateHandle(object.handle),
    dataMode: validateDataMode(object.dataMode),
    legacyResultCount: validateCount(object.legacyResultCount, 'legacyResultCount'),
    now: validateTimestamp(object.now, 'now'),
  }
}

function validateDiagnosticsUpdate(value: unknown): LocalV2ShadowStoreDiagnostics {
  const object = strictObject(value, ['tenantId', 'jobId', 'runId', 'phase', 'providerCounts', 'tierCounts', 'warnings', 'v2ResultCount', 'now', 'results'])
  const phase = validateState(object.phase)
  if (phase === 'initiated') throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_PHASE_INVALID')
  return {
    ...validateScope(object),
    phase,
    providerCounts: validateProviderCounts(object.providerCounts),
    tierCounts: validateTierCounts(object.tierCounts),
    warnings: validateCodes(object.warnings, 'warnings'),
    v2ResultCount: validateCount(object.v2ResultCount, 'v2ResultCount'),
    now: validateTimestamp(object.now, 'now'),
    results: validateResults(object.results ?? []),
  }
}

function validateDocument(value: unknown): StoreDocument {
  const object = strictObject(value, ['version', 'runs', 'checkpoints'])
  if (object.version !== STORE_VERSION || !Array.isArray(object.runs) || !Array.isArray(object.checkpoints)) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_STORE_SCHEMA_INVALID')
  const seen = new Set<string>()
  const runs = object.runs.map((item) => {
    const record = strictObject(item, ['tenantId', 'jobId', 'runId', 'handleHash', 'legacyResultCount', 'dataMode', 'state', 'createdAt', 'updatedAt', 'diagnostics'])
    const scope = validateScope(record)
    const handleHash = validateHash(record.handleHash)
    const parsed: StoredRun = {
      ...scope,
      handleHash,
      legacyResultCount: validateCount(record.legacyResultCount, 'legacyResultCount'),
      dataMode: validateDataMode(record.dataMode),
      state: validateState(record.state),
      createdAt: validateTimestamp(record.createdAt, 'createdAt'),
      updatedAt: validateTimestamp(record.updatedAt, 'updatedAt'),
      ...(record.diagnostics === undefined ? {} : { diagnostics: validateDiagnostics(record.diagnostics) }),
    }
    if (seen.has(scopeKey(parsed))) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_STORE_DUPLICATE_SCOPE')
    seen.add(scopeKey(parsed))
    return parsed
  })
  if (object.checkpoints.length > 4_096) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_STORE_CHECKPOINTS_INVALID')
  const checkpointKeys = new Set<string>()
  const checkpoints = object.checkpoints.map((item) => {
    const checkpoint = validateStoredCheckpoint(item)
    if (checkpointKeys.has(checkpointKey(checkpoint))) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_STORE_DUPLICATE_CHECKPOINT')
    checkpointKeys.add(checkpointKey(checkpoint))
    return checkpoint
  })
  return { version: STORE_VERSION, runs, checkpoints }
}

function validateDiagnostics(value: unknown): LocalV2ShadowDiagnostics {
  const object = strictObject(value, ['providerCounts', 'tierCounts', 'warnings', 'summary', 'results'])
  const summary = strictObject(object.summary, ['legacyResultCount', 'v2ResultCount'])
  return {
    providerCounts: validateProviderCounts(object.providerCounts),
    tierCounts: validateTierCounts(object.tierCounts),
    warnings: validateCodes(object.warnings, 'warnings'),
    summary: {
      legacyResultCount: validateCount(summary.legacyResultCount, 'legacyResultCount'),
      v2ResultCount: validateCount(summary.v2ResultCount, 'v2ResultCount'),
    },
    results: validateResults(object.results ?? []),
  }
}

function validateResults(value: unknown): readonly Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > 10_000) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_RESULTS_INVALID')
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_RESULT_INVALID')
    return item as Record<string, unknown>
  })
}

function validateProviderCounts(value: unknown): readonly LocalV2ShadowProviderCount[] {
  if (!Array.isArray(value) || value.length > 64) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_PROVIDER_COUNTS_INVALID')
  const providers = new Set<string>()
  return value.map((item) => {
    const object = strictObject(item, ['providerId', 'raw', 'unique', 'rejected', 'enriched', 'failed'])
    const providerId = validateProviderId(object.providerId)
    if (providers.has(providerId)) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_PROVIDER_COUNTS_DUPLICATE')
    providers.add(providerId)
    return {
      providerId,
      raw: validateCount(object.raw, 'raw'),
      unique: validateCount(object.unique, 'unique'),
      rejected: validateCount(object.rejected, 'rejected'),
      enriched: validateCount(object.enriched, 'enriched'),
      failed: validateCount(object.failed, 'failed'),
    }
  })
}

function validateTierCounts(value: unknown): Readonly<Record<string, number>> {
  if (!isObject(value) || Array.isArray(value) || Object.keys(value).length > 32) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_TIER_COUNTS_INVALID')
  return Object.fromEntries(Object.entries(value).map(([tier, count]) => [validateCode(tier, 'tier'), validateCount(count, 'tierCount')]))
}

function validateCodes(value: unknown, field: string): readonly string[] {
  if (!Array.isArray(value) || value.length > 128) throw new LocalV2ShadowStoreValidationError(`LOCAL_V2_SHADOW_${field.toUpperCase()}_INVALID`)
  return value.map((item) => validateCode(item, field))
}

function validateScope(value: unknown): LocalV2ShadowRunScope {
  if (!isObject(value)) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_SCOPE_INVALID')
  return { tenantId: validateIdentifier(value.tenantId, 'tenantId'), jobId: validateIdentifier(value.jobId, 'jobId'), runId: validateIdentifier(value.runId, 'runId') }
}

function strictObject(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!isObject(value) || Array.isArray(value)) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_SCHEMA_INVALID')
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_SCHEMA_UNKNOWN_FIELD')
  return value
}

function validateIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)) throw new LocalV2ShadowStoreValidationError(`LOCAL_V2_SHADOW_${field.toUpperCase()}_INVALID`)
  return value
}

function validateHandle(value: unknown): string {
  if (typeof value !== 'string' || value.length < 16 || value.length > 512) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_HANDLE_INVALID')
  return value
}

function validateDataMode(value: unknown): DataMode {
  if (value !== 'replay' && value !== 'live') throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_DATA_MODE_INVALID')
  return value
}

function validateState(value: unknown): RunState {
  if (value !== 'initiated' && value !== 'running' && value !== 'completed' && value !== 'partial' && value !== 'failed') throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_PHASE_INVALID')
  return value
}

function validateProviderId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(value)) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_PROVIDER_ID_INVALID')
  return value
}

function validateCode(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(value)) throw new LocalV2ShadowStoreValidationError(`LOCAL_V2_SHADOW_${field.toUpperCase()}_INVALID`)
  return value
}

function validateCount(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new LocalV2ShadowStoreValidationError(`LOCAL_V2_SHADOW_${field.toUpperCase()}_INVALID`)
  return value
}

function validateTimestamp(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || Number.isNaN(Date.parse(value))) throw new LocalV2ShadowStoreValidationError(`LOCAL_V2_SHADOW_${field.toUpperCase()}_INVALID`)
  return value
}

function optionalTimestamp(value: unknown, field: string): string | undefined {
  return value === undefined ? undefined : validateTimestamp(value, field)
}

function validateHash(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new LocalV2ShadowStoreValidationError('LOCAL_V2_SHADOW_HANDLE_HASH_INVALID')
  return value
}

function publicRecord(record: StoredRun): LocalV2ShadowRunRecord {
  return JSON.parse(JSON.stringify({
    tenantId: record.tenantId,
    jobId: record.jobId,
    runId: record.runId,
    dataMode: record.dataMode,
    state: record.state,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(record.diagnostics === undefined ? {} : { diagnostics: record.diagnostics }),
  })) as LocalV2ShadowRunRecord
}

function hashHandle(handle: string): string {
  return createHash('sha256').update(handle).digest('hex')
}

function sameScope(left: LocalV2ShadowRunScope, right: LocalV2ShadowRunScope): boolean {
  return left.tenantId === right.tenantId && left.jobId === right.jobId && left.runId === right.runId
}

function scopeKey(scope: LocalV2ShadowRunScope): string {
  return `${scope.tenantId}\u0000${scope.jobId}\u0000${scope.runId}`
}

function validTransition(from: RunState, to: Exclude<RunState, 'initiated'>): boolean {
  return from === 'initiated' || (from === 'running' && (to === 'completed' || to === 'partial' || to === 'failed'))
}

function isTerminal(state: RunState): boolean {
  return state === 'completed' || state === 'partial' || state === 'failed'
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object')
}

function isMissing(error: unknown): boolean {
  return isObject(error) && error.code === 'ENOENT'
}

function isAlreadyExists(error: unknown): boolean {
  return isObject(error) && error.code === 'EEXIST'
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds))
}

function withoutUndefined<T extends Record<string, unknown>>(value: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined))
}
