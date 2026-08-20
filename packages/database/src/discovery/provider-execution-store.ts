import { randomUUID } from 'node:crypto'

import { Prisma } from '../generated/prisma/client.js'

export type ProviderExecutionStoreErrorCode =
  | 'PROVIDER_EXECUTION_REQUEST_NOT_FOUND'
  | 'PROVIDER_EXECUTION_SCOPE_MISMATCH'
  | 'PROVIDER_EXECUTION_IDENTITY_CONFLICT'
  | 'PROVIDER_EXECUTION_VERSION_CONFLICT'
  | 'PROVIDER_EXECUTION_TRANSITION_INVALID'

export class ProviderExecutionStoreError extends Error {
  constructor(readonly code: ProviderExecutionStoreErrorCode) {
    super(code)
    this.name = 'ProviderExecutionStoreError'
  }
}

export type ProviderExecutionIdentity = Readonly<{
  tenantId: string
  discoveryRequestId: string
  providerId: 'outscraper' | 'apollo_organizations'
  providerRequestId: string
  requestFingerprint: string
}>

export type ProviderExecutionState =
  | 'SUBMITTING'
  | 'POLLING'
  | 'READY'
  | 'FAILED'
  | 'TIMED_OUT'
  | 'SUBMISSION_UNKNOWN'

export type ProviderExecutionCheckpoint = ProviderExecutionIdentity & Readonly<{
  id: string
  state: ProviderExecutionState
  remoteRequestId?: string
  submittedAt?: Date
  nextPollAt?: Date
  deadlineAt?: Date
  lastPolledAt?: Date
  pollCount: number
  failureCode?: string
  submissionLeaseExpiresAt?: Date
  resourceVersion: number
}>

export type ReserveProviderSubmissionInput = ProviderExecutionIdentity & Readonly<{
  now: Date
  leaseDurationMs: number
}>

export type ReserveProviderSubmissionResult =
  | Readonly<{
      disposition: 'ACQUIRED'
      checkpoint: ProviderExecutionCheckpoint
      leaseToken: string
    }>
  | Readonly<{
      disposition: 'ACTIVE_LEASE' | 'EXISTING'
      checkpoint: ProviderExecutionCheckpoint
    }>

export type RecordSubmittedInput = ProviderExecutionIdentity & Readonly<{
  expectedResourceVersion: number
  leaseToken: string
  remoteRequestId: string
  now: Date
  submittedAt: Date
  nextPollAt: Date
  deadlineAt: Date
}>

export type RecordPollPendingInput = ProviderExecutionIdentity & Readonly<{
  expectedResourceVersion: number
  polledAt: Date
  nextPollAt: Date
}>

export type RecordReadyInput = ProviderExecutionIdentity & Readonly<{
  expectedResourceVersion: number
  remoteRequestId: string
  now: Date
  leaseToken?: string
  submittedAt?: Date
}>

export type RecordTerminalInput = ProviderExecutionIdentity & Readonly<{
  expectedResourceVersion: number
  state: 'FAILED' | 'TIMED_OUT' | 'SUBMISSION_UNKNOWN'
  failureCode: string
  now: Date
  leaseToken?: string
  polledAt?: Date
}>

type ExecutionRow = {
  id: string
  tenantId: string
  discoveryRequestId: string
  providerId: string
  providerRequestId: string
  requestFingerprint: string
  state: ProviderExecutionState
  remoteRequestId: string | null
  submittedAt: Date | null
  nextPollAt: Date | null
  deadlineAt: Date | null
  lastPolledAt: Date | null
  pollCount: number
  failureCode: string | null
  submissionLeaseToken: string | null
  submissionLeaseExpiresAt: Date | null
  resourceVersion: number
}

const executionColumns = Prisma.sql`
  id,
  tenant_id AS "tenantId",
  discovery_request_id AS "discoveryRequestId",
  provider_id AS "providerId",
  provider_request_id AS "providerRequestId",
  request_fingerprint AS "requestFingerprint",
  state,
  remote_request_id AS "remoteRequestId",
  submitted_at AS "submittedAt",
  next_poll_at AS "nextPollAt",
  deadline_at AS "deadlineAt",
  last_polled_at AS "lastPolledAt",
  poll_count AS "pollCount",
  failure_code AS "failureCode",
  submission_lease_token AS "submissionLeaseToken",
  submission_lease_expires_at AS "submissionLeaseExpiresAt",
  resource_version AS "resourceVersion"
`

export class ProviderExecutionStore {
  async reserveSubmission(
    tx: Prisma.TransactionClient,
    input: ReserveProviderSubmissionInput,
  ): Promise<ReserveProviderSubmissionResult> {
    await assertScope(tx, input.tenantId)
    validateIdentity(input)
    if (!Number.isSafeInteger(input.leaseDurationMs) || input.leaseDurationMs <= 0) {
      throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_TRANSITION_INVALID')
    }
    await assertProviderPlanIdentity(tx, input)

    const leaseToken = randomUUID()
    const leaseExpiresAt = new Date(input.now.getTime() + input.leaseDurationMs)
    if (Number.isNaN(leaseExpiresAt.getTime())) {
      throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_TRANSITION_INVALID')
    }
    const inserted = await tx.$queryRaw<ExecutionRow[]>(Prisma.sql`
      INSERT INTO buyer_discovery_provider_executions (
        tenant_id,
        discovery_request_id,
        provider_id,
        provider_request_id,
        request_fingerprint,
        state,
        submission_lease_token,
        submission_lease_expires_at,
        created_at,
        updated_at
      ) VALUES (
        ${input.tenantId}::uuid,
        ${input.discoveryRequestId}::uuid,
        ${input.providerId},
        ${input.providerRequestId},
        ${input.requestFingerprint},
        'SUBMITTING',
        ${leaseToken}::uuid,
        ${leaseExpiresAt},
        ${input.now},
        ${input.now}
      )
      ON CONFLICT (tenant_id, discovery_request_id, provider_id, provider_request_id) DO NOTHING
      RETURNING ${executionColumns}
    `)
    if (inserted[0]) {
      return { disposition: 'ACQUIRED', checkpoint: hydrate(inserted[0]), leaseToken }
    }

    let existing = await findRow(tx, input)
    if (!existing) throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_TRANSITION_INVALID')
    assertRowIdentity(existing, input)
    if (existing.state !== 'SUBMITTING') {
      return { disposition: 'EXISTING', checkpoint: hydrate(existing) }
    }
    if (!existing.submissionLeaseExpiresAt || existing.submissionLeaseExpiresAt > input.now) {
      return { disposition: 'ACTIVE_LEASE', checkpoint: hydrate(existing) }
    }

    const expired = await tx.$queryRaw<ExecutionRow[]>(Prisma.sql`
      UPDATE buyer_discovery_provider_executions
      SET state = 'SUBMISSION_UNKNOWN',
          failure_code = 'PROVIDER_SUBMISSION_UNKNOWN',
          submission_lease_token = NULL,
          submission_lease_expires_at = NULL,
          resource_version = resource_version + 1,
          updated_at = ${input.now}
      WHERE tenant_id = ${input.tenantId}::uuid
        AND discovery_request_id = ${input.discoveryRequestId}::uuid
        AND provider_id = ${input.providerId}
        AND provider_request_id = ${input.providerRequestId}
        AND request_fingerprint = ${input.requestFingerprint}
        AND state = 'SUBMITTING'
        AND submission_lease_expires_at <= ${input.now}
        AND resource_version = ${existing.resourceVersion}
      RETURNING ${executionColumns}
    `)
    if (expired[0]) return { disposition: 'EXISTING', checkpoint: hydrate(expired[0]) }

    existing = await findRow(tx, input)
    if (!existing) throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_TRANSITION_INVALID')
    assertRowIdentity(existing, input)
    return {
      disposition: existing.state === 'SUBMITTING' ? 'ACTIVE_LEASE' : 'EXISTING',
      checkpoint: hydrate(existing),
    }
  }

  async load(
    tx: Prisma.TransactionClient,
    input: ProviderExecutionIdentity,
  ): Promise<ProviderExecutionCheckpoint | null> {
    await assertScope(tx, input.tenantId)
    validateIdentity(input)
    const row = await findRow(tx, input)
    if (!row) return null
    assertRowIdentity(row, input)
    return hydrate(row)
  }

  async recordSubmitted(
    tx: Prisma.TransactionClient,
    input: RecordSubmittedInput,
  ): Promise<ProviderExecutionCheckpoint> {
    await assertScope(tx, input.tenantId)
    validateTransitionInput(input)
    const expired = await convergeExpiredSubmission(tx, input, input.now)
    if (expired) return expired
    const rows = await tx.$queryRaw<ExecutionRow[]>(Prisma.sql`
      UPDATE buyer_discovery_provider_executions
      SET state = 'POLLING',
          remote_request_id = ${input.remoteRequestId},
          submitted_at = ${input.submittedAt},
          next_poll_at = ${input.nextPollAt},
          deadline_at = ${input.deadlineAt},
          submission_lease_token = NULL,
          submission_lease_expires_at = NULL,
          resource_version = resource_version + 1,
          updated_at = ${input.now}
      WHERE tenant_id = ${input.tenantId}::uuid
        AND discovery_request_id = ${input.discoveryRequestId}::uuid
        AND provider_id = ${input.providerId}
        AND provider_request_id = ${input.providerRequestId}
        AND request_fingerprint = ${input.requestFingerprint}
        AND state = 'SUBMITTING'
        AND resource_version = ${input.expectedResourceVersion}
        AND submission_lease_token = ${input.leaseToken}::uuid
        AND submission_lease_expires_at > ${input.now}
      RETURNING ${executionColumns}
    `)
    return this.resolveTransition(tx, input, rows)
  }

  async recordPollPending(
    tx: Prisma.TransactionClient,
    input: RecordPollPendingInput,
  ): Promise<ProviderExecutionCheckpoint> {
    await assertScope(tx, input.tenantId)
    validateTransitionInput(input)
    const rows = await tx.$queryRaw<ExecutionRow[]>(Prisma.sql`
      UPDATE buyer_discovery_provider_executions
      SET next_poll_at = ${input.nextPollAt},
          last_polled_at = ${input.polledAt},
          poll_count = poll_count + 1,
          resource_version = resource_version + 1,
          updated_at = ${input.polledAt}
      WHERE tenant_id = ${input.tenantId}::uuid
        AND discovery_request_id = ${input.discoveryRequestId}::uuid
        AND provider_id = ${input.providerId}
        AND provider_request_id = ${input.providerRequestId}
        AND request_fingerprint = ${input.requestFingerprint}
        AND state = 'POLLING'
        AND resource_version = ${input.expectedResourceVersion}
      RETURNING ${executionColumns}
    `)
    return this.resolveTransition(tx, input, rows)
  }

  async recordReady(
    tx: Prisma.TransactionClient,
    input: RecordReadyInput,
  ): Promise<ProviderExecutionCheckpoint> {
    await assertScope(tx, input.tenantId)
    validateTransitionInput(input)
    if (input.leaseToken !== undefined) {
      const expired = await convergeExpiredSubmission(tx, input, input.now)
      if (expired) return expired
    }
    const leaseToken = input.leaseToken ?? null
    const submittedAt = input.submittedAt ?? input.now
    const rows = await tx.$queryRaw<ExecutionRow[]>(Prisma.sql`
      UPDATE buyer_discovery_provider_executions
      SET state = 'READY',
          remote_request_id = ${input.remoteRequestId},
          submitted_at = CASE WHEN state = 'SUBMITTING' THEN ${submittedAt} ELSE submitted_at END,
          last_polled_at = CASE WHEN state = 'POLLING' THEN ${input.now} ELSE last_polled_at END,
          poll_count = CASE WHEN state = 'POLLING' THEN poll_count + 1 ELSE poll_count END,
          submission_lease_token = NULL,
          submission_lease_expires_at = NULL,
          resource_version = resource_version + 1,
          updated_at = ${input.now}
      WHERE tenant_id = ${input.tenantId}::uuid
        AND discovery_request_id = ${input.discoveryRequestId}::uuid
        AND provider_id = ${input.providerId}
        AND provider_request_id = ${input.providerRequestId}
        AND request_fingerprint = ${input.requestFingerprint}
        AND resource_version = ${input.expectedResourceVersion}
        AND (
          (state = 'SUBMITTING' AND ${leaseToken}::uuid IS NOT NULL
            AND submission_lease_token = ${leaseToken}::uuid
            AND submission_lease_expires_at > ${input.now})
          OR (state = 'POLLING' AND ${leaseToken}::uuid IS NULL
            AND remote_request_id = ${input.remoteRequestId})
        )
      RETURNING ${executionColumns}
    `)
    return this.resolveTransition(tx, input, rows)
  }

  async recordTerminal(
    tx: Prisma.TransactionClient,
    input: RecordTerminalInput,
  ): Promise<ProviderExecutionCheckpoint> {
    await assertScope(tx, input.tenantId)
    validateTransitionInput(input)
    validateFailureCode(input.failureCode)
    if (input.leaseToken !== undefined) {
      const expired = await convergeExpiredSubmission(tx, input, input.now)
      if (expired) return expired
    }
    const leaseToken = input.leaseToken ?? null
    const polledAt = input.polledAt ?? null
    const rows = await tx.$queryRaw<ExecutionRow[]>(Prisma.sql`
      UPDATE buyer_discovery_provider_executions
      SET state = ${input.state}::"BuyerDiscoveryProviderExecutionState",
          failure_code = ${input.failureCode},
          last_polled_at = CASE WHEN ${polledAt}::timestamptz IS NULL
            THEN last_polled_at ELSE ${polledAt}::timestamptz END,
          poll_count = CASE WHEN ${polledAt}::timestamptz IS NULL
            THEN poll_count ELSE poll_count + 1 END,
          submission_lease_token = NULL,
          submission_lease_expires_at = NULL,
          resource_version = resource_version + 1,
          updated_at = ${input.now}
      WHERE tenant_id = ${input.tenantId}::uuid
        AND discovery_request_id = ${input.discoveryRequestId}::uuid
        AND provider_id = ${input.providerId}
        AND provider_request_id = ${input.providerRequestId}
        AND request_fingerprint = ${input.requestFingerprint}
        AND resource_version = ${input.expectedResourceVersion}
        AND (
          (${input.state} = 'SUBMISSION_UNKNOWN' AND state = 'SUBMITTING'
            AND ${leaseToken}::uuid IS NOT NULL AND submission_lease_token = ${leaseToken}::uuid
            AND submission_lease_expires_at > ${input.now})
          OR (${input.state} = 'FAILED' AND (
            (state = 'SUBMITTING' AND ${leaseToken}::uuid IS NOT NULL
              AND submission_lease_token = ${leaseToken}::uuid
              AND submission_lease_expires_at > ${input.now})
            OR (state = 'POLLING' AND ${leaseToken}::uuid IS NULL)
          ))
          OR (${input.state} = 'TIMED_OUT' AND state = 'POLLING'
            AND ${leaseToken}::uuid IS NULL)
        )
      RETURNING ${executionColumns}
    `)
    return this.resolveTransition(tx, input, rows)
  }

  private async resolveTransition(
    tx: Prisma.TransactionClient,
    input: ProviderExecutionIdentity & { expectedResourceVersion: number },
    rows: ExecutionRow[],
  ): Promise<ProviderExecutionCheckpoint> {
    if (rows[0]) return hydrate(rows[0])
    const row = await findRow(tx, input)
    if (!row) throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_TRANSITION_INVALID')
    assertRowIdentity(row, input)
    if (isExpiredSubmissionConvergence(row, input.expectedResourceVersion)) return hydrate(row)
    if (row.resourceVersion !== input.expectedResourceVersion) {
      throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_VERSION_CONFLICT')
    }
    throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_TRANSITION_INVALID')
  }
}

async function convergeExpiredSubmission(
  tx: Prisma.TransactionClient,
  input: ProviderExecutionIdentity & { expectedResourceVersion: number },
  effectiveAt: Date,
): Promise<ProviderExecutionCheckpoint | null> {
  const rows = await tx.$queryRaw<ExecutionRow[]>(Prisma.sql`
    UPDATE buyer_discovery_provider_executions
    SET state = 'SUBMISSION_UNKNOWN',
        failure_code = 'PROVIDER_SUBMISSION_UNKNOWN',
        submission_lease_token = NULL,
        submission_lease_expires_at = NULL,
        resource_version = resource_version + 1,
        updated_at = ${effectiveAt}
    WHERE tenant_id = ${input.tenantId}::uuid
      AND discovery_request_id = ${input.discoveryRequestId}::uuid
      AND provider_id = ${input.providerId}
      AND provider_request_id = ${input.providerRequestId}
      AND request_fingerprint = ${input.requestFingerprint}
      AND state = 'SUBMITTING'
      AND resource_version = ${input.expectedResourceVersion}
      AND submission_lease_expires_at <= ${effectiveAt}
    RETURNING ${executionColumns}
  `)
  if (rows[0]) return hydrate(rows[0])

  const row = await findRow(tx, input)
  if (!row) return null
  assertRowIdentity(row, input)
  return isExpiredSubmissionConvergence(row, input.expectedResourceVersion) ? hydrate(row) : null
}

function isExpiredSubmissionConvergence(row: ExecutionRow, expectedResourceVersion: number): boolean {
  return row.state === 'SUBMISSION_UNKNOWN'
    && row.failureCode === 'PROVIDER_SUBMISSION_UNKNOWN'
    && row.resourceVersion === expectedResourceVersion + 1
    && row.submissionLeaseExpiresAt === null
}

async function assertScope(tx: Prisma.TransactionClient, tenantId: string): Promise<void> {
  const [scope] = await tx.$queryRaw<Array<{ tenantId: string | null }>>`
    SELECT app_private.current_tenant_id()::text AS "tenantId"
  `
  if (!scope?.tenantId || scope.tenantId !== tenantId) {
    throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_SCOPE_MISMATCH')
  }
}

async function assertProviderPlanIdentity(
  tx: Prisma.TransactionClient,
  input: ProviderExecutionIdentity,
): Promise<void> {
  const [request] = await tx.$queryRaw<Array<{ providerPlan: unknown }>>`
    SELECT provider_plan AS "providerPlan"
    FROM buyer_discovery_requests
    WHERE tenant_id = ${input.tenantId}::uuid
      AND id = ${input.discoveryRequestId}::uuid
  `
  if (!request) throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_REQUEST_NOT_FOUND')
  if (!Array.isArray(request.providerPlan) || !request.providerPlan.some((candidate) =>
    isRecord(candidate)
      && candidate.providerId === input.providerId
      && candidate.providerRequestId === input.providerRequestId
      && candidate.requestFingerprint === input.requestFingerprint,
  )) {
    throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_IDENTITY_CONFLICT')
  }
}

async function findRow(
  tx: Prisma.TransactionClient,
  input: Pick<ProviderExecutionIdentity, 'tenantId' | 'discoveryRequestId' | 'providerId' | 'providerRequestId'>,
): Promise<ExecutionRow | null> {
  const rows = await tx.$queryRaw<ExecutionRow[]>(Prisma.sql`
    SELECT ${executionColumns}
    FROM buyer_discovery_provider_executions
    WHERE tenant_id = ${input.tenantId}::uuid
      AND discovery_request_id = ${input.discoveryRequestId}::uuid
      AND provider_id = ${input.providerId}
      AND provider_request_id = ${input.providerRequestId}
  `)
  return rows[0] ?? null
}

function assertRowIdentity(row: ExecutionRow, input: ProviderExecutionIdentity): void {
  if (
    row.tenantId !== input.tenantId
    || row.discoveryRequestId !== input.discoveryRequestId
    || row.providerId !== input.providerId
    || row.providerRequestId !== input.providerRequestId
    || row.requestFingerprint !== input.requestFingerprint
  ) {
    throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_IDENTITY_CONFLICT')
  }
}

function validateTransitionInput(
  input: ProviderExecutionIdentity & { expectedResourceVersion: number },
): void {
  validateIdentity(input)
  if (!Number.isSafeInteger(input.expectedResourceVersion) || input.expectedResourceVersion < 0) {
    throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_VERSION_CONFLICT')
  }
}

function validateIdentity(input: ProviderExecutionIdentity): void {
  if (
    !['outscraper', 'apollo_organizations'].includes(input.providerId)
    || input.providerRequestId.length === 0
    || input.providerRequestId.length > 256
    || !/^[0-9a-f]{64}$/.test(input.requestFingerprint)
  ) {
    throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_IDENTITY_CONFLICT')
  }
}

function validateFailureCode(failureCode: string): void {
  if (!/^[A-Z][A-Z0-9_]{0,127}$/.test(failureCode)) {
    throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_TRANSITION_INVALID')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hydrate(row: ExecutionRow): ProviderExecutionCheckpoint {
  return {
    id: row.id,
    tenantId: row.tenantId,
    discoveryRequestId: row.discoveryRequestId,
    providerId: validateStoredProviderId(row.providerId),
    providerRequestId: row.providerRequestId,
    requestFingerprint: row.requestFingerprint,
    state: row.state,
    ...(row.remoteRequestId === null ? {} : { remoteRequestId: row.remoteRequestId }),
    ...(row.submittedAt === null ? {} : { submittedAt: row.submittedAt }),
    ...(row.nextPollAt === null ? {} : { nextPollAt: row.nextPollAt }),
    ...(row.deadlineAt === null ? {} : { deadlineAt: row.deadlineAt }),
    ...(row.lastPolledAt === null ? {} : { lastPolledAt: row.lastPolledAt }),
    pollCount: row.pollCount,
    ...(row.failureCode === null ? {} : { failureCode: row.failureCode }),
    ...(row.submissionLeaseExpiresAt === null
      ? {}
      : { submissionLeaseExpiresAt: row.submissionLeaseExpiresAt }),
    resourceVersion: row.resourceVersion,
  }
}

function validateStoredProviderId(value: string): ProviderExecutionIdentity['providerId'] {
  if (value === 'outscraper' || value === 'apollo_organizations') return value
  throw new ProviderExecutionStoreError('PROVIDER_EXECUTION_IDENTITY_CONFLICT')
}
