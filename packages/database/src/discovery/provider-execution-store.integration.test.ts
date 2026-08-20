import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'
import {
  ProviderExecutionStore,
  type ProviderExecutionCheckpoint,
  type ProviderExecutionIdentity,
} from './provider-execution-store.js'

const STARTED_AT = new Date('2026-08-11T04:00:00.000Z')
const FIRST_POLL_AT = new Date('2026-08-11T04:00:01.000Z')
const DEADLINE_AT = new Date('2026-08-11T04:04:00.000Z')
const PROHIBITED_EXPIRED_EXITS = ['recordSubmitted', 'recordReady', 'recordFailed'] as const

describe('ProviderExecutionStore PostgreSQL persistence', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  const app = createDatabaseClient(fixture.urls.app)
  const store = new ProviderExecutionStore()
  let owner: TenantTransactionContext
  let outsider: TenantTransactionContext

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `provider-execution-${randomUUID()}@aivoya.local`,
      displayName: 'Provider execution actor',
    } })
    const [ownerTenant, outsiderTenant] = await Promise.all([
      admin.tenant.create({ data: {
        slug: `pe-${randomUUID()}`,
        name: 'Provider execution owner',
        createdById: actor.id,
      } }),
      admin.tenant.create({ data: {
        slug: `pe-o-${randomUUID()}`,
        name: 'Provider execution outsider',
        createdById: actor.id,
      } }),
    ])
    owner = { tenantId: ownerTenant.id, actorId: actor.id, requestId: randomUUID() }
    outsider = { tenantId: outsiderTenant.id, actorId: actor.id, requestId: randomUUID() }
  })

  afterAll(async () => Promise.all([
    admin.$disconnect(),
    worker.$disconnect(),
    app.$disconnect(),
  ]))

  it('acquires exactly one submission lease under eight concurrent reservations', async () => {
    const identity = await seedRequest()

    const results = await Promise.all(Array.from({ length: 8 }, (_, index) => workerTransaction(
      { ...owner, requestId: randomUUID() },
      (tx) => store.reserveSubmission(tx, {
        ...identity,
        now: new Date(STARTED_AT.getTime() + index),
        leaseDurationMs: 15_000,
      }),
    )))

    expect(results.filter(({ disposition }) => disposition === 'ACQUIRED')).toHaveLength(1)
    expect(results.filter(({ disposition }) => disposition === 'ACTIVE_LEASE')).toHaveLength(7)
    expect(new Set(results.map(({ checkpoint }) => checkpoint.id)).size).toBe(1)
    expect(results.every(({ checkpoint }) => checkpoint.state === 'SUBMITTING')).toBe(true)
  })

  it('reports an active lease without exposing its token', async () => {
    const identity = await seedRequest()
    const first = await reserve(identity)
    const second = await reserve(identity, new Date(STARTED_AT.getTime() + 1_000))

    expect(first).toMatchObject({ disposition: 'ACQUIRED', leaseToken: expect.any(String) })
    expect(second).toEqual({ disposition: 'ACTIVE_LEASE', checkpoint: first.checkpoint })
    expect('leaseToken' in second).toBe(false)
  })

  it('keeps same request IDs independent across OutScraper and Apollo', async () => {
    const discoveryRequestId = randomUUID()
    const providerRequestId = `shared-${randomUUID()}`
    const outscraper: ProviderExecutionIdentity = { tenantId: owner.tenantId, discoveryRequestId, providerId: 'outscraper', providerRequestId, requestFingerprint: 'c'.repeat(64) }
    const apollo: ProviderExecutionIdentity = { ...outscraper, providerId: 'apollo_organizations', requestFingerprint: 'e'.repeat(64) }
    const job = await admin.backgroundJob.create({ data: { tenantId: owner.tenantId, type: 'buyer.discovery.v1', businessKey: `provider-execution:${discoveryRequestId}`, requestedById: owner.actorId, requestId: randomUUID(), input: { discoveryRequestId } } })
    await admin.buyerDiscoveryRequest.create({ data: { id: discoveryRequestId, tenantId: owner.tenantId, backgroundJobId: job.id, requestedById: owner.actorId, schemaVersion: 'buyer-discovery/request-v1', requestFingerprint: 'd'.repeat(64), productQualificationProfileVersion: 'profile/1', productQualificationProfileFingerprint: 'a'.repeat(64), searchStrategyVersion: 'buyer-search/1', searchStrategyFingerprint: 'b'.repeat(64), requestedAt: STARTED_AT, providerPlan: [
      { providerId: outscraper.providerId, providerRequestId, requestFingerprint: outscraper.requestFingerprint, requestedAt: STARTED_AT.toISOString(), sourceConfidence: 0.8, request: { query: 'industrial bearing distributors' } },
      { providerId: apollo.providerId, providerRequestId, requestFingerprint: apollo.requestFingerprint, requestedAt: STARTED_AT.toISOString(), sourceConfidence: 0.8, request: { q_organization_keyword_tags: ['industrial bearings'] } },
    ] } })
    const [outResult, apolloResult] = await Promise.all([reserve(outscraper), reserve(apollo)])
    expect(outResult).toMatchObject({ disposition: 'ACQUIRED', checkpoint: { providerId: 'outscraper', providerRequestId } })
    expect(apolloResult).toMatchObject({ disposition: 'ACQUIRED', checkpoint: { providerId: 'apollo_organizations', providerRequestId } })
    expect(outResult.checkpoint.id).not.toBe(apolloResult.checkpoint.id)
    await expect(workerTransaction(owner, (tx) => store.load(tx, outscraper))).resolves.toMatchObject({ providerId: 'outscraper' })
    await expect(workerTransaction(owner, (tx) => store.load(tx, apollo))).resolves.toMatchObject({ providerId: 'apollo_organizations' })
  })

  it('atomically makes an expired submission ambiguous and never reacquires it', async () => {
    const identity = await seedRequest()
    const acquired = await reserve(identity, STARTED_AT, 1_000)
    const expired = await reserve(identity, new Date(STARTED_AT.getTime() + 1_000), 1_000)
    const replay = await reserve(identity, new Date(STARTED_AT.getTime() + 30_000), 1_000)

    expect(acquired.disposition).toBe('ACQUIRED')
    expect(expired).toMatchObject({
      disposition: 'EXISTING',
      checkpoint: {
        state: 'SUBMISSION_UNKNOWN',
        failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
        resourceVersion: 1,
      },
    })
    expect(expired.checkpoint).not.toHaveProperty('submissionLeaseExpiresAt')
    expect(replay).toEqual(expired)
  })

  it.each(PROHIBITED_EXPIRED_EXITS)(
    'converges a late lease holder calling %s to SUBMISSION_UNKNOWN',
    async (exit) => {
      const identity = await seedRequest()
      const acquired = await reserve(identity, STARTED_AT, 1_000)
      if (acquired.disposition !== 'ACQUIRED') throw new Error('expected acquired reservation')
      const expiresAt = new Date(STARTED_AT.getTime() + 1_000)

      const checkpoint = await attemptSubmissionExit(identity, acquired, exit, expiresAt)
      const replay = await reserve(identity, new Date(expiresAt.getTime() + 1_000), 1_000)

      expect(checkpoint).toMatchObject({
        state: 'SUBMISSION_UNKNOWN',
        failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
        resourceVersion: 1,
      })
      expect(checkpoint).not.toHaveProperty('submissionLeaseExpiresAt')
      expect(replay).toEqual({ disposition: 'EXISTING', checkpoint })
    },
  )

  it.each(PROHIBITED_EXPIRED_EXITS)(
    'makes the %s versus lease-expiry reservation race lock-order independent',
    async (exit) => {
      const identity = await seedRequest()
      const acquired = await reserve(identity, STARTED_AT, 1_000)
      if (acquired.disposition !== 'ACQUIRED') throw new Error('expected acquired reservation')
      const expiresAt = new Date(STARTED_AT.getTime() + 1_000)

      const [reservation, transition] = await Promise.all([
        reserve(identity, expiresAt, 1_000),
        attemptSubmissionExit(identity, acquired, exit, expiresAt),
      ])
      const loaded = await workerTransaction(owner, (tx) => store.load(tx, identity))

      expect(reservation.checkpoint.state).toBe('SUBMISSION_UNKNOWN')
      expect(transition.state).toBe('SUBMISSION_UNKNOWN')
      expect(loaded).toEqual(transition)
      expect(loaded).toMatchObject({ failureCode: 'PROVIDER_SUBMISSION_UNKNOWN', resourceVersion: 1 })
    },
  )

  it('fences SUBMITTING to POLLING to POLLING to READY transitions', async () => {
    const identity = await seedRequest()
    const acquired = await reserve(identity)
    if (acquired.disposition !== 'ACQUIRED') throw new Error('expected acquired reservation')

    const submitted = await workerTransaction(owner, (tx) => store.recordSubmitted(tx, {
      ...identity,
      expectedResourceVersion: acquired.checkpoint.resourceVersion,
      leaseToken: acquired.leaseToken,
      remoteRequestId: 'remote-request-1',
      now: STARTED_AT,
      submittedAt: STARTED_AT,
      nextPollAt: FIRST_POLL_AT,
      deadlineAt: DEADLINE_AT,
    }))
    const pending = await workerTransaction(owner, (tx) => store.recordPollPending(tx, {
      ...identity,
      expectedResourceVersion: submitted.resourceVersion,
      polledAt: FIRST_POLL_AT,
      nextPollAt: new Date('2026-08-11T04:00:03.000Z'),
    }))
    const ready = await workerTransaction(owner, (tx) => store.recordReady(tx, {
      ...identity,
      expectedResourceVersion: pending.resourceVersion,
      remoteRequestId: 'remote-request-1',
      now: new Date('2026-08-11T04:00:03.000Z'),
    }))

    expect(submitted).toMatchObject({
      state: 'POLLING', remoteRequestId: 'remote-request-1', submittedAt: STARTED_AT,
      nextPollAt: FIRST_POLL_AT, deadlineAt: DEADLINE_AT, pollCount: 0, resourceVersion: 1,
    })
    expect(submitted).not.toHaveProperty('submissionLeaseExpiresAt')
    expect(pending).toMatchObject({
      state: 'POLLING', lastPolledAt: FIRST_POLL_AT, pollCount: 1, resourceVersion: 2,
    })
    expect(ready).toMatchObject({
      state: 'READY', lastPolledAt: new Date('2026-08-11T04:00:03.000Z'),
      pollCount: 2, resourceVersion: 3,
    })
  })

  it('fails closed for wrong lease tokens and stale resource versions', async () => {
    const identity = await seedRequest()
    const acquired = await reserve(identity)
    if (acquired.disposition !== 'ACQUIRED') throw new Error('expected acquired reservation')
    const submittedInput = {
      ...identity,
      expectedResourceVersion: 0,
      remoteRequestId: 'remote-request-fenced',
      now: STARTED_AT,
      submittedAt: STARTED_AT,
      nextPollAt: FIRST_POLL_AT,
      deadlineAt: DEADLINE_AT,
    }

    await expect(workerTransaction(owner, (tx) => store.recordSubmitted(tx, {
      ...submittedInput,
      leaseToken: randomUUID(),
    }))).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_TRANSITION_INVALID' })
    const submitted = await workerTransaction(owner, (tx) => store.recordSubmitted(tx, {
      ...submittedInput,
      leaseToken: acquired.leaseToken,
    }))
    await expect(workerTransaction(owner, (tx) => store.recordPollPending(tx, {
      ...identity,
      expectedResourceVersion: 0,
      polledAt: FIRST_POLL_AT,
      nextPollAt: new Date('2026-08-11T04:00:03.000Z'),
    }))).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_VERSION_CONFLICT' })
    await expect(workerTransaction(owner, (tx) => store.load(tx, identity))).resolves.toEqual(submitted)
  })

  it('records immediate success only for the submission lease holder', async () => {
    const identity = await seedRequest()
    const acquired = await reserve(identity)
    if (acquired.disposition !== 'ACQUIRED') throw new Error('expected acquired reservation')
    const input = {
      ...identity,
      expectedResourceVersion: acquired.checkpoint.resourceVersion,
      remoteRequestId: 'remote-immediate-success',
      submittedAt: STARTED_AT,
      now: STARTED_AT,
    }

    await expect(workerTransaction(owner, (tx) => store.recordReady(tx, {
      ...input,
      leaseToken: randomUUID(),
    }))).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_TRANSITION_INVALID' })
    await expect(workerTransaction(owner, (tx) => store.recordReady(tx, {
      ...input,
      leaseToken: acquired.leaseToken,
    }))).resolves.toMatchObject({
      state: 'READY',
      remoteRequestId: 'remote-immediate-success',
      submittedAt: STARTED_AT,
      pollCount: 0,
      resourceVersion: 1,
    })
  })

  it('records ambiguous submission and polling timeout as fenced terminal states', async () => {
    const ambiguousIdentity = await seedRequest()
    const ambiguous = await reserve(ambiguousIdentity)
    if (ambiguous.disposition !== 'ACQUIRED') throw new Error('expected acquired reservation')
    await expect(workerTransaction(owner, (tx) => store.recordTerminal(tx, {
      ...ambiguousIdentity,
      expectedResourceVersion: ambiguous.checkpoint.resourceVersion,
      leaseToken: ambiguous.leaseToken,
      state: 'SUBMISSION_UNKNOWN',
      failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
      now: STARTED_AT,
    }))).resolves.toMatchObject({
      state: 'SUBMISSION_UNKNOWN',
      failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
      resourceVersion: 1,
    })

    const timedOutIdentity = await seedRequest()
    const timedOutReservation = await reserve(timedOutIdentity)
    if (timedOutReservation.disposition !== 'ACQUIRED') throw new Error('expected acquired reservation')
    const submitted = await workerTransaction(owner, (tx) => store.recordSubmitted(tx, {
      ...timedOutIdentity,
      expectedResourceVersion: timedOutReservation.checkpoint.resourceVersion,
      leaseToken: timedOutReservation.leaseToken,
      remoteRequestId: 'remote-timeout',
      now: STARTED_AT,
      submittedAt: STARTED_AT,
      nextPollAt: FIRST_POLL_AT,
      deadlineAt: DEADLINE_AT,
    }))
    await expect(workerTransaction(owner, (tx) => store.recordTerminal(tx, {
      ...timedOutIdentity,
      expectedResourceVersion: submitted.resourceVersion,
      state: 'TIMED_OUT',
      failureCode: 'PROVIDER_POLL_DEADLINE_EXCEEDED',
      now: DEADLINE_AT,
    }))).resolves.toMatchObject({
      state: 'TIMED_OUT',
      remoteRequestId: 'remote-timeout',
      deadlineAt: DEADLINE_AT,
      failureCode: 'PROVIDER_POLL_DEADLINE_EXCEEDED',
      resourceVersion: 2,
    })
  })

  it('validates the immutable request provider plan before reservation', async () => {
    const identity = await seedRequest()

    await expect(reserve({
      ...identity,
      requestFingerprint: 'f'.repeat(64),
    })).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_IDENTITY_CONFLICT' })
    await expect(reserve({
      ...identity,
      providerRequestId: 'not-in-provider-plan',
    })).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_IDENTITY_CONFLICT' })
    await expect(reserve({
      ...identity,
      discoveryRequestId: randomUUID(),
    })).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_REQUEST_NOT_FOUND' })
    await expect(admin.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) AS count FROM buyer_discovery_provider_executions
      WHERE tenant_id = ${identity.tenantId}::uuid
        AND discovery_request_id = ${identity.discoveryRequestId}::uuid
    `).resolves.toEqual([{ count: 0n }])
  })

  it('hides the row from foreign tenants and rejects cross-scope mutations', async () => {
    const identity = await seedRequest()
    const acquired = await reserve(identity)
    if (acquired.disposition !== 'ACQUIRED') throw new Error('expected acquired reservation')

    await expect(workerTransaction(outsider, (tx) => store.load(tx, identity)))
      .rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_SCOPE_MISMATCH' })
    await expect(workerTransaction(outsider, (tx) => store.load(tx, {
      ...identity,
      tenantId: outsider.tenantId,
    }))).resolves.toBeNull()
    await expect(workerTransaction(outsider, (tx) => store.recordSubmitted(tx, {
      ...identity,
      expectedResourceVersion: 0,
      leaseToken: acquired.leaseToken,
      remoteRequestId: 'foreign-mutation',
      now: STARTED_AT,
      submittedAt: STARTED_AT,
      nextPollAt: FIRST_POLL_AT,
      deadlineAt: DEADLINE_AT,
    }))).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_SCOPE_MISMATCH' })
    await expect(workerTransaction(outsider, (tx) => tx.$executeRaw`
      UPDATE buyer_discovery_provider_executions
      SET updated_at = CURRENT_TIMESTAMP
      WHERE id = ${acquired.checkpoint.id}::uuid
    `)).resolves.toBe(0)
  })

  it('exposes only safe columns and grants mutable access only to the worker', async () => {
    const [columns, privileges, rls, enumLabels, indexes, constraintNames] = await Promise.all([
      admin.$queryRaw<Array<{ columnName: string }>>`
        SELECT column_name AS "columnName"
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'buyer_discovery_provider_executions'
        ORDER BY ordinal_position
      `,
      Promise.all([app, worker].map((client) => client.$queryRaw<Array<{
        canSelect: boolean
        canInsert: boolean
        canUpdate: boolean
        canDelete: boolean
      }>>`
        SELECT
          has_table_privilege(current_user, 'buyer_discovery_provider_executions', 'SELECT') AS "canSelect",
          has_table_privilege(current_user, 'buyer_discovery_provider_executions', 'INSERT') AS "canInsert",
          has_table_privilege(current_user, 'buyer_discovery_provider_executions', 'UPDATE') AS "canUpdate",
          has_table_privilege(current_user, 'buyer_discovery_provider_executions', 'DELETE') AS "canDelete"
      `)),
      admin.$queryRaw<Array<{ enabled: boolean; forced: boolean }>>`
        SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced
        FROM pg_class
        WHERE oid = 'buyer_discovery_provider_executions'::regclass
      `,
      admin.$queryRaw<Array<{ label: string }>>`
        SELECT enumlabel AS label
        FROM pg_enum
        WHERE enumtypid = '"BuyerDiscoveryProviderExecutionState"'::regtype
        ORDER BY enumsortorder
      `,
      admin.$queryRaw<Array<{ name: string }>>`
        SELECT indexname AS name
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'buyer_discovery_provider_executions'
          AND indexname IN (
            'buyer_discovery_provider_executions_request_idx',
            'buyer_discovery_provider_executions_poll_idx'
          )
        ORDER BY indexname
      `,
      admin.$queryRaw<Array<{ name: string }>>`
        SELECT conname AS name
        FROM pg_constraint
        WHERE conrelid = 'buyer_discovery_provider_executions'::regclass
          AND conname IN (
            'buyer_discovery_provider_executions_provider_valid',
            'buyer_discovery_provider_executions_fingerprint_valid',
            'buyer_discovery_provider_executions_counters_valid',
            'buyer_discovery_provider_executions_lease_pair_valid',
            'buyer_discovery_provider_executions_state_valid',
            'buyer_discovery_provider_executions_request_fkey',
            'buyer_discovery_provider_executions_request_key'
          )
        ORDER BY conname
      `,
    ])
    const columnNames = columns.map(({ columnName }) => columnName)
    const [providerConstraint] = await admin.$queryRaw<Array<{ definition: string }>>`
      SELECT pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE conrelid = 'buyer_discovery_provider_executions'::regclass
        AND conname = 'buyer_discovery_provider_executions_provider_valid'
    `

    expect(columnNames).toEqual([
      'id', 'tenant_id', 'discovery_request_id', 'provider_id', 'provider_request_id',
      'request_fingerprint', 'state', 'remote_request_id', 'submitted_at', 'next_poll_at',
      'deadline_at', 'last_polled_at', 'poll_count', 'failure_code', 'submission_lease_token',
      'submission_lease_expires_at', 'resource_version', 'created_at', 'updated_at',
    ])
    expect(columnNames.filter((column) =>
      /payload|response|url|uri|header|credential|error_message/i.test(column),
    )).toEqual([])
    expect(privileges).toEqual([
      [{ canSelect: false, canInsert: false, canUpdate: false, canDelete: false }],
      [{ canSelect: true, canInsert: true, canUpdate: true, canDelete: false }],
    ])
    expect(rls).toEqual([{ enabled: true, forced: true }])
    expect(enumLabels.map(({ label }) => label)).toEqual([
      'SUBMITTING', 'POLLING', 'READY', 'FAILED', 'TIMED_OUT', 'SUBMISSION_UNKNOWN',
    ])
    expect(indexes.map(({ name }) => name)).toEqual([
      'buyer_discovery_provider_executions_poll_idx',
      'buyer_discovery_provider_executions_request_idx',
    ])
    expect(constraintNames.map(({ name }) => name)).toEqual([
      'buyer_discovery_provider_executions_counters_valid',
      'buyer_discovery_provider_executions_fingerprint_valid',
      'buyer_discovery_provider_executions_lease_pair_valid',
      'buyer_discovery_provider_executions_provider_valid',
      'buyer_discovery_provider_executions_request_fkey',
      'buyer_discovery_provider_executions_request_key',
      'buyer_discovery_provider_executions_state_valid',
    ])
    expect(providerConstraint?.definition).toContain("'apollo_organizations'")
  })

  async function seedRequest(): Promise<ProviderExecutionIdentity> {
    const discoveryRequestId = randomUUID()
    const providerRequestId = `outscraper-${randomUUID()}`
    const requestFingerprint = 'c'.repeat(64)
    const job = await admin.backgroundJob.create({ data: {
      tenantId: owner.tenantId,
      type: 'buyer.discovery.v1',
      businessKey: `provider-execution:${discoveryRequestId}`,
      requestedById: owner.actorId,
      requestId: randomUUID(),
      input: { discoveryRequestId },
    } })
    await admin.buyerDiscoveryRequest.create({ data: {
      id: discoveryRequestId,
      tenantId: owner.tenantId,
      backgroundJobId: job.id,
      requestedById: owner.actorId,
      schemaVersion: 'buyer-discovery/request-v1',
      requestFingerprint: 'd'.repeat(64),
      productQualificationProfileVersion: 'profile/1',
      productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'buyer-search/1',
      searchStrategyFingerprint: 'b'.repeat(64),
      requestedAt: STARTED_AT,
      providerPlan: [{
        providerId: 'outscraper',
        providerRequestId,
        requestFingerprint,
        requestedAt: STARTED_AT.toISOString(),
        sourceConfidence: 0.8,
        request: { query: 'industrial bearing distributors' },
      }],
    } })
    return {
      tenantId: owner.tenantId,
      discoveryRequestId,
      providerId: 'outscraper',
      providerRequestId,
      requestFingerprint,
    }
  }

  function reserve(identity: ProviderExecutionIdentity, now = STARTED_AT, leaseDurationMs = 15_000) {
    return workerTransaction(owner, (tx) => store.reserveSubmission(tx, {
      ...identity,
      now,
      leaseDurationMs,
    }))
  }

  function attemptSubmissionExit(
    identity: ProviderExecutionIdentity,
    acquired: { checkpoint: ProviderExecutionCheckpoint; leaseToken: string },
    exit: typeof PROHIBITED_EXPIRED_EXITS[number],
    now: Date,
  ): Promise<ProviderExecutionCheckpoint> {
    if (exit === 'recordSubmitted') {
      return workerTransaction(owner, (tx) => store.recordSubmitted(tx, {
        ...identity,
        expectedResourceVersion: acquired.checkpoint.resourceVersion,
        leaseToken: acquired.leaseToken,
        remoteRequestId: 'remote-late-submission',
        now,
        submittedAt: now,
        nextPollAt: new Date(now.getTime() + 1_000),
        deadlineAt: new Date(now.getTime() + 240_000),
      }))
    }
    if (exit === 'recordReady') {
      return workerTransaction(owner, (tx) => store.recordReady(tx, {
        ...identity,
        expectedResourceVersion: acquired.checkpoint.resourceVersion,
        leaseToken: acquired.leaseToken,
        remoteRequestId: 'remote-late-ready',
        submittedAt: now,
        now,
      }))
    }
    return workerTransaction(owner, (tx) => store.recordTerminal(tx, {
      ...identity,
      expectedResourceVersion: acquired.checkpoint.resourceVersion,
      leaseToken: acquired.leaseToken,
      state: 'FAILED',
      failureCode: 'PROVIDER_REMOTE_FAILED',
      now,
    }))
  }

  function workerTransaction<T>(
    context: TenantTransactionContext,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
      return callback(tx)
    })
  }
})
