import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client as PgClient } from 'pg'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { discoveryScheduleOccurrenceIdentities } from './discovery-schedule-time.js'
import {
  DiscoveryScheduleStore,
} from './discovery-schedule-store.js'

const CLOCK = new Date('2035-08-12T00:00:00.000Z')

describe('DiscoveryScheduleStore PostgreSQL 16 lifecycle and security', () => {
  let admin: DatabaseClient
  let app: DatabaseClient
  let worker: DatabaseClient
  let blockerClient: PgClient
  let observerClient: PgClient
  const store = new DiscoveryScheduleStore()

  beforeAll(async () => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    app = createDatabaseClient(fixture.urls.app)
    worker = createDatabaseClient(fixture.urls.worker)
    blockerClient = new PgClient({ connectionString: fixture.urls.admin })
    observerClient = new PgClient({ connectionString: fixture.urls.admin })
    await blockerClient.connect()
    await observerClient.connect()
  })

  afterAll(async () => Promise.all([
    admin.$disconnect(), app.$disconnect(), worker.$disconnect(), blockerClient.end(), observerClient.end(),
  ]))

  it('deploys the complete migration with forced RLS and exact no-delete role privileges', async () => {
    const expectedMigrations = (await readdir(new URL('../../prisma/migrations/', import.meta.url), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
    const applied = await admin.$queryRaw<Array<{ migrationName: string }>>`
      SELECT migration_name AS "migrationName" FROM _prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name
    `
    expect(applied.map(({ migrationName }) => migrationName)).toEqual(expectedMigrations)

    const security = await admin.$queryRaw<Array<{
      tableName: string; relrowsecurity: boolean; relforcerowsecurity: boolean
    }>>`
      SELECT relname AS "tableName", relrowsecurity, relforcerowsecurity FROM pg_class
      WHERE oid IN ('buyer_discovery_schedules'::regclass, 'buyer_discovery_schedule_occurrences'::regclass)
      ORDER BY relname
    `
    expect(security).toEqual([
      { tableName: 'buyer_discovery_schedule_occurrences', relrowsecurity: true, relforcerowsecurity: true },
      { tableName: 'buyer_discovery_schedules', relrowsecurity: true, relforcerowsecurity: true },
    ])

    const privileges = await admin.$queryRaw<Array<{
      role: string; tableName: string; canSelect: boolean; canInsert: boolean; canUpdate: boolean; canDelete: boolean
    }>>`
      SELECT role, table_name AS "tableName",
        has_table_privilege(role, table_name, 'SELECT') AS "canSelect",
        has_table_privilege(role, table_name, 'INSERT') AS "canInsert",
        has_table_privilege(role, table_name, 'UPDATE') AS "canUpdate",
        has_table_privilege(role, table_name, 'DELETE') AS "canDelete"
      FROM unnest(ARRAY['aivoya_app', 'aivoya_worker']) AS role
      CROSS JOIN unnest(ARRAY['buyer_discovery_schedule_occurrences', 'buyer_discovery_schedules']) AS table_name
      ORDER BY role, table_name
    `
    expect(privileges).toEqual([
      { role: 'aivoya_app', tableName: 'buyer_discovery_schedule_occurrences', canSelect: true, canInsert: true, canUpdate: false, canDelete: false },
      { role: 'aivoya_app', tableName: 'buyer_discovery_schedules', canSelect: true, canInsert: true, canUpdate: true, canDelete: false },
      { role: 'aivoya_worker', tableName: 'buyer_discovery_schedule_occurrences', canSelect: true, canInsert: false, canUpdate: false, canDelete: false },
      { role: 'aivoya_worker', tableName: 'buyer_discovery_schedules', canSelect: true, canInsert: false, canUpdate: false, canDelete: false },
    ])
    const publicAcl = await admin.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) FROM pg_class AS relation
      CROSS JOIN LATERAL aclexplode(COALESCE(relation.relacl, acldefault('r', relation.relowner))) AS privilege
      WHERE relation.oid IN ('buyer_discovery_schedules'::regclass, 'buyer_discovery_schedule_occurrences'::regclass)
        AND privilege.grantee = 0
    `
    expect(publicAcl).toEqual([{ count: 0n }])

    const publicFunctionExecute = await admin.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)
      FROM pg_proc AS routine
      CROSS JOIN LATERAL aclexplode(COALESCE(routine.proacl, acldefault('f', routine.proowner))) AS privilege
      WHERE routine.oid = 'app_private.reject_buyer_discovery_schedule_occurrence_mutation()'::regprocedure
        AND privilege.grantee = 0
        AND privilege.privilege_type = 'EXECUTE'
    `
    expect(publicFunctionExecute).toEqual([{ count: 0n }])
  })

  it('creates, canonically replays, conflicts, and rejects missing, inactive, foreign, or inactive-tenant requesters', async () => {
    const owner = await seedTenant()
    const other = await seedTenant()
    const input = createInput(owner.context, randomUUID())

    await expect(transact(owner.context, (tx) => store.create(tx, owner.context, input, CLOCK)))
      .resolves.toMatchObject({ created: true, schedule: { tenantId: owner.context.tenantId, status: 'ACTIVE' } })
    await expect(transact(owner.context, (tx) => store.create(tx, owner.context, structuredClone(input), CLOCK)))
      .resolves.toMatchObject({ created: false, schedule: { id: input.id } })
    await expect(transact(owner.context, (tx) => store.create(tx, owner.context, {
      ...input, definition: { kind: 'DAILY', timeZone: 'Asia/Shanghai', localTime: '10:30' },
    }, CLOCK))).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_CONFLICT' })

    const foreignContext = { ...owner.context, actorId: other.context.actorId, requestId: randomUUID() }
    await expect(transact(foreignContext, (tx) => store.create(
      tx, foreignContext, createInput(foreignContext), CLOCK,
    ))).rejects.toMatchObject({ code: 'REQUESTER_INACTIVE' })
    await admin.membership.update({
      where: { tenantId_userId: { tenantId: owner.context.tenantId, userId: owner.context.actorId } },
      data: { status: 'SUSPENDED' },
    })
    await expect(transact(owner.context, (tx) => store.create(tx, owner.context, createInput(owner.context), CLOCK)))
      .rejects.toMatchObject({ code: 'REQUESTER_INACTIVE' })

    const missing = await seedTenant()
    await admin.membership.delete({
      where: { tenantId_userId: { tenantId: missing.context.tenantId, userId: missing.context.actorId } },
    })
    await expect(transact(missing.context, (tx) => store.create(
      tx, missing.context, createInput(missing.context), CLOCK,
    ))).rejects.toMatchObject({ code: 'REQUESTER_INACTIVE' })

    const inactiveTenant = await seedTenant()
    await admin.tenant.update({ where: { id: inactiveTenant.context.tenantId }, data: { status: 'SUSPENDED' } })
    await expect(transact(inactiveTenant.context, (tx) => store.create(
      tx, inactiveTenant.context, createInput(inactiveTenant.context), CLOCK,
    ))).rejects.toMatchObject({ code: 'REQUESTER_INACTIVE' })
  })

  it.each([
    'SUSPENDED_MEMBERSHIP',
    'REMOVED_MEMBERSHIP',
    'SUSPENDED_USER',
    'SUSPENDED_TENANT',
  ] as const)('hides existing replay and conflict content from a %s requester', async (inactiveState) => {
    const seeded = await seedTenant()
    const input = createInput(seeded.context)
    await create(seeded, input)
    if (inactiveState === 'SUSPENDED_USER') {
      await admin.user.update({ where: { id: seeded.context.actorId }, data: { status: 'SUSPENDED' } })
    } else if (inactiveState === 'SUSPENDED_TENANT') {
      await admin.tenant.update({ where: { id: seeded.context.tenantId }, data: { status: 'SUSPENDED' } })
    } else {
      await admin.membership.update({
        where: { tenantId_userId: {
          tenantId: seeded.context.tenantId,
          userId: seeded.context.actorId,
        } },
        data: { status: inactiveState === 'REMOVED_MEMBERSHIP' ? 'REMOVED' : 'SUSPENDED' },
      })
    }

    const results = await Promise.allSettled([
      transact(seeded.context, (tx) => store.create(tx, seeded.context, structuredClone(input), CLOCK)),
      transact(seeded.context, (tx) => store.create(tx, seeded.context, {
        ...input,
        requestTemplate: {
          ...input.requestTemplate,
          searchStrategy: { version: 'search/changed', fingerprint: 'f'.repeat(64) },
        },
      }, CLOCK)),
    ])

    expect(results.map(stableSettlementCode)).toEqual(['REQUESTER_INACTIVE', 'REQUESTER_INACTIVE'])
  })

  it('makes cross-tenant reads, lifecycle writes, and claims invisible through forced RLS', async () => {
    const owner = await seedTenant()
    const outsider = await seedTenant()
    const created = await create(owner, createInput(owner.context))

    await expect(transact(outsider.context, (tx) => store.findById(tx, {
      tenantId: owner.context.tenantId, scheduleId: created.schedule.id,
    }))).resolves.toBeNull()
    await expect(transact(outsider.context, (tx) => tx.buyerDiscoverySchedule.findUnique({
      where: { id: created.schedule.id }, select: { id: true },
    }))).resolves.toBeNull()
    await expect(transact(outsider.context, (tx) => tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM buyer_discovery_schedules WHERE id = ${created.schedule.id}::uuid
    `)).resolves.toEqual([])
    await expect(transact(outsider.context, (tx) => tx.$executeRaw`
      UPDATE buyer_discovery_schedules SET pause_code = 'RLS_BYPASS'
      WHERE id = ${created.schedule.id}::uuid
    `)).resolves.toBe(0)
    await expect(transact(outsider.context, (tx) => store.pause(tx, {
      tenantId: owner.context.tenantId, scheduleId: created.schedule.id,
    }))).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_NOT_FOUND' })
    await expect(transact(outsider.context, (tx) => store.claimDue(tx, {
      tenantId: owner.context.tenantId, owner: 'outsider', now: new Date('2035-08-12T02:00:00.000Z'),
      leaseMs: 60_000, limit: 10,
    }))).resolves.toEqual([])

    const [claim] = await transact(owner.context, (tx) => store.claimDue(tx, {
      tenantId: owner.context.tenantId, owner: 'owner', now: new Date('2035-08-12T02:00:00.000Z'),
      leaseMs: 60_000, limit: 1,
    }))
    await transact(owner.context, (tx) => store.settlePolicyFailure(
      tx, claim!, 'DISCOVERY_QUOTA_EXCEEDED', new Date('2035-08-12T02:00:00.001Z'),
    ))
    const occurrence = await admin.buyerDiscoveryScheduleOccurrence.findFirstOrThrow({
      where: { tenantId: owner.context.tenantId, scheduleId: created.schedule.id },
    })
    await expect(transact(outsider.context, (tx) => tx.buyerDiscoveryScheduleOccurrence.findUnique({
      where: { id: occurrence.id }, select: { id: true },
    }))).resolves.toBeNull()
    await expect(transact(outsider.context, (tx) => tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM buyer_discovery_schedule_occurrences WHERE id = ${occurrence.id}::uuid
    `)).resolves.toEqual([])
  })

  it('lets one concurrent claimer win and reclaims expiry while fencing the stale token', async () => {
    const seeded = await seedTenant()
    await create(seeded, createInput(seeded.context))
    const due = new Date('2035-08-12T02:00:00.000Z')

    const batches = await Promise.all(['scheduler-a', 'scheduler-b'].map((owner) => transact(seeded.context, (tx) => (
      store.claimDue(tx, { tenantId: seeded.context.tenantId, owner, now: due, leaseMs: 1_000, limit: 10 })
    ))))
    expect(batches.flat()).toHaveLength(1)
    const stale = batches.flat()[0]!
    expect(stale.leaseToken).toMatch(/^[0-9a-f-]{36}$/u)

    const reclaimed = await transact(seeded.context, (tx) => store.claimDue(tx, {
      tenantId: seeded.context.tenantId, owner: 'scheduler-c',
      now: new Date('2035-08-12T02:00:01.001Z'), leaseMs: 60_000, limit: 1,
    }))
    expect(reclaimed).toHaveLength(1)
    expect(reclaimed[0]).toMatchObject({ scheduleId: stale.scheduleId, leaseOwner: 'scheduler-c' })
    expect(reclaimed[0]!.leaseToken).not.toBe(stale.leaseToken)

    await expect(transact(seeded.context, (tx) => store.settlePolicyFailure(
      tx, stale, 'DISCOVERY_QUOTA_EXCEEDED', new Date('2035-08-12T02:00:01.002Z'),
    ))).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_LEASE_LOST' })
    await expect(transact(seeded.context, (tx) => store.settlePolicyFailure(
      tx, reclaimed[0]!, 'DISCOVERY_RATE_LIMITED', new Date('2035-08-12T02:00:01.002Z'),
    ))).resolves.toBe('SKIPPED')
    const occurrence = await admin.buyerDiscoveryScheduleOccurrence.findFirstOrThrow({
      where: { tenantId: seeded.context.tenantId, scheduleId: stale.scheduleId },
    })
    expect(occurrence).toMatchObject({
      id: discoveryScheduleOccurrenceIdentities({
        tenantId: stale.tenantId,
        scheduleId: stale.scheduleId,
        revision: stale.revision,
        scheduledFor: stale.scheduledFor,
      }).occurrenceId,
      outcome: 'SKIPPED_RATE_LIMIT',
      revision: 0,
    })
  })

  it('uses PostgreSQL statement time to reject a lease at its exact expiry boundary', async () => {
    const seeded = await seedTenant()
    await create(seeded, createInput(seeded.context))
    const [claimed] = await transact(seeded.context, (tx) => store.claimDue(tx, {
      tenantId: seeded.context.tenantId, owner: 'boundary-scheduler',
      now: new Date('2035-08-12T02:00:00.000Z'), leaseMs: 60_000, limit: 1,
    }))
    const [boundary] = await admin.$queryRaw<Array<{ leaseUntil: Date }>>`
      UPDATE buyer_discovery_schedules
      SET lease_until = date_trunc('milliseconds', clock_timestamp())
      WHERE tenant_id = ${seeded.context.tenantId}::uuid AND id = ${claimed!.scheduleId}::uuid
      RETURNING lease_until AS "leaseUntil"
    `
    const claim = { ...claimed!, leaseUntil: boundary!.leaseUntil }

    await expect(transact(seeded.context, (tx) => store.settlePolicyFailure(
      tx, claim, 'DISCOVERY_FEATURE_DISABLED', new Date('2000-01-01T00:00:00.000Z'),
    ))).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_LEASE_LOST' })
  })

  it('rejects settlement when its lease expires while waiting for the row lock', async () => {
    const seeded = await seedTenant()
    await create(seeded, createInput(seeded.context))
    const [claimed] = await transact(seeded.context, (tx) => store.claimDue(tx, {
      tenantId: seeded.context.tenantId, owner: 'lock-wait-scheduler',
      now: new Date('2035-08-12T02:00:00.000Z'), leaseMs: 60_000, limit: 1,
    }))
    const [shortLease] = await admin.$queryRaw<Array<{ leaseUntil: Date }>>`
      UPDATE buyer_discovery_schedules
      SET lease_until = date_trunc('milliseconds', clock_timestamp() + interval '2 seconds')
      WHERE tenant_id = ${seeded.context.tenantId}::uuid AND id = ${claimed!.scheduleId}::uuid
      RETURNING lease_until AS "leaseUntil"
    `
    const blockedClaim = { ...claimed!, leaseUntil: shortLease!.leaseUntil }
    await blockerClient.query('BEGIN')
    await blockerClient.query(
      `SELECT id FROM buyer_discovery_schedules
       WHERE tenant_id = $1::uuid AND id = $2::uuid
       FOR UPDATE`,
      [seeded.context.tenantId, claimed!.scheduleId],
    )
    const settlement = transact(seeded.context, (tx) => store.settlePolicyFailure(
      tx, blockedClaim, 'DISCOVERY_FEATURE_DISABLED', new Date('2000-01-01T00:00:00.000Z'),
    ))
    const settlementExpectation = expect(settlement)
      .rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_LEASE_LOST' })
    const release = blockerClient.query('SELECT pg_sleep(2.1)')
      .then(() => blockerClient.query('COMMIT'))
    await waitForScheduleRowLock(observerClient)

    await settlementExpectation
    await release
    await expect(transact(seeded.context, (tx) => store.findById(tx, identity(seeded, claimed!.scheduleId))))
      .resolves.toMatchObject({ status: 'ACTIVE', pauseCode: null, leaseToken: claimed!.leaseToken })
  })

  it('pauses, resumes with active requester, disables terminally, and completes one-time skips exactly', async () => {
    const recurringTenant = await seedTenant()
    const recurring = await create(recurringTenant, createInput(recurringTenant.context))
    const paused = await transact(recurringTenant.context, (tx) => store.pause(tx, identity(recurringTenant, recurring.schedule.id)))
    expect(paused).toMatchObject({ status: 'PAUSED', pauseCode: 'MANUAL', leaseOwner: null, leaseToken: null, leaseUntil: null })

    await admin.user.update({ where: { id: recurringTenant.context.actorId }, data: { status: 'SUSPENDED' } })
    await expect(transact(recurringTenant.context, (tx) => store.resume(
      tx, identity(recurringTenant, recurring.schedule.id), CLOCK,
    ))).rejects.toMatchObject({ code: 'REQUESTER_INACTIVE' })
    await admin.user.update({ where: { id: recurringTenant.context.actorId }, data: { status: 'ACTIVE' } })
    const resumed = await transact(recurringTenant.context, (tx) => store.resume(
      tx, identity(recurringTenant, recurring.schedule.id), new Date('2035-08-13T00:00:00.000Z'),
    ))
    expect(resumed).toMatchObject({ status: 'ACTIVE', pauseCode: null, nextOccurrenceAt: new Date('2035-08-13T01:30:00.000Z') })
    const disabled = await transact(recurringTenant.context, (tx) => store.disable(tx, identity(recurringTenant, recurring.schedule.id)))
    expect(disabled).toMatchObject({ status: 'DISABLED', nextOccurrenceAt: null, leaseOwner: null, leaseToken: null, leaseUntil: null })
    await expect(transact(recurringTenant.context, (tx) => store.resume(
      tx, identity(recurringTenant, recurring.schedule.id), CLOCK,
    ))).rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_NOT_RESUMABLE' })

    const onceTenant = await seedTenant()
    const once = await create(onceTenant, createInput(onceTenant.context, randomUUID(), {
      definition: { kind: 'ONCE', runAt: '2035-08-20T01:00:00.000Z' },
    }))
    const [claim] = await transact(onceTenant.context, (tx) => store.claimDue(tx, {
      tenantId: onceTenant.context.tenantId, owner: 'once-scheduler',
      now: new Date('2035-08-20T01:00:00.000Z'), leaseMs: 60_000, limit: 1,
    }))
    await transact(onceTenant.context, (tx) => store.settlePolicyFailure(
      tx, claim!, 'DISCOVERY_QUOTA_EXCEEDED', new Date('2035-08-20T01:00:00.001Z'),
    ))
    await expect(transact(onceTenant.context, (tx) => store.findById(tx, identity(onceTenant, once.schedule.id))))
      .resolves.toMatchObject({ status: 'COMPLETED', nextOccurrenceAt: null, lastOccurrenceAt: claim!.scheduledFor })
  })

  it('serializes concurrent resume calls into one idempotent active result', async () => {
    const seeded = await seedTenant()
    const created = await create(seeded, createInput(seeded.context))
    await transact(seeded.context, (tx) => store.pause(tx, identity(seeded, created.schedule.id)))
    const resumeAt = new Date('2035-08-13T00:00:00.000Z')

    const results = await Promise.all([
      transact(seeded.context, (tx) => store.resume(tx, identity(seeded, created.schedule.id), resumeAt)),
      transact(seeded.context, (tx) => store.resume(tx, identity(seeded, created.schedule.id), resumeAt)),
    ])

    expect(results).toHaveLength(2)
    expect(results[0]).toMatchObject({ status: 'ACTIVE', nextOccurrenceAt: new Date('2035-08-13T01:30:00.000Z') })
    expect(results[1]).toMatchObject({ status: 'ACTIVE', nextOccurrenceAt: new Date('2035-08-13T01:30:00.000Z') })
  })

  it('records an admitted one-time occurrence with deterministic request and job references', async () => {
    const seeded = await seedTenant()
    const created = await create(seeded, createInput(seeded.context, randomUUID(), {
      definition: { kind: 'ONCE', runAt: '2035-08-20T01:00:00.000Z' },
    }))
    const [claim] = await transact(seeded.context, (tx) => store.claimDue(tx, {
      tenantId: seeded.context.tenantId, owner: 'admitted-scheduler',
      now: new Date('2035-08-20T01:00:00.000Z'), leaseMs: 60_000, limit: 1,
    }))
    const identities = discoveryScheduleOccurrenceIdentities({
      tenantId: claim!.tenantId,
      scheduleId: claim!.scheduleId,
      revision: claim!.revision,
      scheduledFor: claim!.scheduledFor,
    })
    await admin.backgroundJob.create({ data: {
      id: identities.jobId,
      tenantId: seeded.context.tenantId,
      type: 'buyer.discovery.v1',
      businessKey: `buyer-discovery-request:${identities.discoveryRequestId}`,
      requestedById: seeded.context.actorId,
      requestId: seeded.context.requestId,
      input: {},
    } })
    await admin.buyerDiscoveryRequest.create({ data: {
      id: identities.discoveryRequestId,
      tenantId: seeded.context.tenantId,
      backgroundJobId: identities.jobId,
      requestedById: seeded.context.actorId,
      schemaVersion: 'buyer-discovery/request-v1',
      requestFingerprint: 'c'.repeat(64),
      productQualificationProfileVersion: 'profile/1',
      productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'search/1',
      searchStrategyFingerprint: 'b'.repeat(64),
      requestedAt: claim!.scheduledFor,
      providerPlan: [],
    } })

    await transact(seeded.context, (tx) => store.recordAdmitted(
      tx, claim!, identities, new Date('2035-08-20T01:00:00.001Z'),
    ))

    await expect(admin.buyerDiscoveryScheduleOccurrence.findUniqueOrThrow({
      where: { id: identities.occurrenceId },
    })).resolves.toMatchObject({
      tenantId: seeded.context.tenantId,
      scheduleId: created.schedule.id,
      outcome: 'ADMITTED',
      admittedDiscoveryRequestId: identities.discoveryRequestId,
      admittedBackgroundJobId: identities.jobId,
    })
    await expect(transact(seeded.context, (tx) => store.findById(tx, identity(seeded, created.schedule.id))))
      .resolves.toMatchObject({ status: 'COMPLETED', nextOccurrenceAt: null, lastOccurrenceAt: claim!.scheduledFor })
  })

  it.each(['occurrenceId', 'discoveryRequestId', 'jobId'] as const)(
    'rejects a PostgreSQL admission whose %s is valid but belongs to another identity',
    async (field) => {
      const seeded = await seedTenant()
      await create(seeded, createInput(seeded.context))
      const [claim] = await transact(seeded.context, (tx) => store.claimDue(tx, {
        tenantId: seeded.context.tenantId, owner: `identity-${field}`,
        now: new Date('2035-08-12T02:00:00.000Z'), leaseMs: 60_000, limit: 1,
      }))
      const expected = discoveryScheduleOccurrenceIdentities({
        tenantId: claim!.tenantId,
        scheduleId: claim!.scheduleId,
        revision: claim!.revision,
        scheduledFor: claim!.scheduledFor,
      })
      const alternate = {
        occurrenceId: randomUUID(),
        discoveryRequestId: randomUUID(),
        jobId: randomUUID(),
      }
      await seedAdmittedPair(seeded, expected)
      await seedAdmittedPair(seeded, alternate)

      await expect(transact(seeded.context, (tx) => store.recordAdmitted(tx, claim!, {
        ...expected,
        [field]: alternate[field],
      }, new Date('2035-08-12T02:00:00.001Z'))))
        .rejects.toMatchObject({ code: 'DISCOVERY_SCHEDULE_INVALID_INPUT' })
      await expect(admin.buyerDiscoveryScheduleOccurrence.count({
        where: { tenantId: seeded.context.tenantId, scheduleId: claim!.scheduleId },
      })).resolves.toBe(0)
      await expect(transact(seeded.context, (tx) => store.findById(tx, identity(seeded, claim!.scheduleId))))
        .resolves.toMatchObject({ status: 'ACTIVE', leaseOwner: claim!.leaseOwner, leaseToken: claim!.leaseToken })
    },
  )

  it('enforces immutable occurrence history and admitted/skip reference combinations', async () => {
    const seeded = await seedTenant()
    await create(seeded, createInput(seeded.context))
    const [claim] = await transact(seeded.context, (tx) => store.claimDue(tx, {
      tenantId: seeded.context.tenantId, owner: 'history-scheduler',
      now: new Date('2035-08-12T02:00:00.000Z'), leaseMs: 60_000, limit: 1,
    }))
    await transact(seeded.context, (tx) => store.settlePolicyFailure(
      tx, claim!, 'DISCOVERY_QUOTA_EXCEEDED', new Date('2035-08-12T02:00:00.001Z'),
    ))
    const occurrence = await admin.buyerDiscoveryScheduleOccurrence.findFirstOrThrow({
      where: { tenantId: seeded.context.tenantId, scheduleId: claim!.scheduleId },
    })

    await expect(admin.$executeRaw`UPDATE buyer_discovery_schedule_occurrences
      SET outcome = 'SKIPPED_RATE_LIMIT' WHERE id = ${occurrence.id}::uuid`).rejects.toThrow(/immutable/i)
    await expect(admin.$executeRaw`DELETE FROM buyer_discovery_schedule_occurrences
      WHERE id = ${occurrence.id}::uuid`).rejects.toThrow(/immutable/i)
    await expect(admin.$executeRaw`
      INSERT INTO buyer_discovery_schedule_occurrences (
        id, tenant_id, schedule_id, revision, scheduled_for, outcome,
        admitted_discovery_request_id, admitted_background_job_id,
        definition_fingerprint, request_template_fingerprint
      ) VALUES (
        ${randomUUID()}::uuid, ${seeded.context.tenantId}::uuid, ${claim!.scheduleId}::uuid, 0,
        ${new Date('2035-08-13T02:00:00.000Z')}, 'ADMITTED', NULL, NULL, ${'a'.repeat(64)}, ${'b'.repeat(64)}
      )
    `).rejects.toThrow(/outcome_references_valid/i)

    const admittedJobId = randomUUID()
    const admittedRequestId = randomUUID()
    await admin.backgroundJob.create({ data: {
      id: admittedJobId,
      tenantId: seeded.context.tenantId,
      type: 'buyer.discovery.v1',
      businessKey: `schedule-test:${admittedRequestId}`,
      requestedById: seeded.context.actorId,
      requestId: seeded.context.requestId,
      input: {},
    } })
    await admin.buyerDiscoveryRequest.create({ data: {
      id: admittedRequestId,
      tenantId: seeded.context.tenantId,
      backgroundJobId: admittedJobId,
      requestedById: seeded.context.actorId,
      schemaVersion: 'buyer-discovery/request-v1',
      requestFingerprint: 'c'.repeat(64),
      productQualificationProfileVersion: 'profile/1',
      productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'search/1',
      searchStrategyFingerprint: 'b'.repeat(64),
      requestedAt: new Date('2035-08-13T02:00:00.000Z'),
      providerPlan: [],
    } })
    await expect(admin.$executeRaw`
      INSERT INTO buyer_discovery_schedule_occurrences (
        id, tenant_id, schedule_id, revision, scheduled_for, outcome,
        admitted_discovery_request_id, admitted_background_job_id,
        definition_fingerprint, request_template_fingerprint
      ) VALUES (
        ${randomUUID()}::uuid, ${seeded.context.tenantId}::uuid, ${claim!.scheduleId}::uuid, 0,
        ${new Date('2035-08-13T03:00:00.000Z')}, 'SKIPPED_CAPACITY',
        ${admittedRequestId}::uuid, ${admittedJobId}::uuid, ${'a'.repeat(64)}, ${'b'.repeat(64)}
      )
    `).rejects.toThrow(/outcome_references_valid/i)

    await expect(worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${seeded.context.tenantId}, true)`
      return tx.$executeRaw`UPDATE buyer_discovery_schedules SET pause_code = 'FORBIDDEN'
        WHERE id = ${claim!.scheduleId}::uuid`
    })).rejects.toThrow(/permission denied/i)
  })

  async function seedTenant(): Promise<{ context: TenantTransactionContext }> {
    const suffix = randomUUID()
    const actor = await admin.user.create({ data: {
      emailNormalized: `schedule-${suffix}@aivoya.local`, displayName: 'Schedule author',
    } })
    const tenant = await admin.tenant.create({ data: {
      slug: `schedule-${suffix}`, name: 'Schedule tenant', createdById: actor.id,
    } })
    await admin.membership.create({ data: { tenantId: tenant.id, userId: actor.id } })
    return { context: { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() } }
  }

  async function seedAdmittedPair(
    seeded: { context: TenantTransactionContext },
    identities: Readonly<{ discoveryRequestId: string; jobId: string }>,
  ): Promise<void> {
    await admin.backgroundJob.create({ data: {
      id: identities.jobId,
      tenantId: seeded.context.tenantId,
      type: 'buyer.discovery.v1',
      businessKey: `buyer-discovery-request:${identities.discoveryRequestId}`,
      requestedById: seeded.context.actorId,
      requestId: seeded.context.requestId,
      input: {},
    } })
    await admin.buyerDiscoveryRequest.create({ data: {
      id: identities.discoveryRequestId,
      tenantId: seeded.context.tenantId,
      backgroundJobId: identities.jobId,
      requestedById: seeded.context.actorId,
      schemaVersion: 'buyer-discovery/request-v1',
      requestFingerprint: 'c'.repeat(64),
      productQualificationProfileVersion: 'profile/1',
      productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'search/1',
      searchStrategyFingerprint: 'b'.repeat(64),
      requestedAt: new Date('2035-08-12T01:30:00.000Z'),
      providerPlan: [],
    } })
  }

  function transact<T>(context: TenantTransactionContext, callback: Parameters<typeof withTenantTransaction<T>>[1]) {
    return withTenantTransaction(context, callback)
  }

  function create(seeded: { context: TenantTransactionContext }, input: ReturnType<typeof createInput>) {
    return transact(seeded.context, (tx) => store.create(tx, seeded.context, input, CLOCK))
  }
})

function identity(seeded: { context: TenantTransactionContext }, scheduleId: string) {
  return { tenantId: seeded.context.tenantId, scheduleId }
}

function createInput(
  context: TenantTransactionContext,
  id = randomUUID(),
  overrides: Readonly<Record<string, unknown>> = {},
) {
  return {
    id,
    tenantId: context.tenantId,
    createdById: context.actorId,
    definition: { kind: 'DAILY' as const, timeZone: 'Asia/Shanghai', localTime: '09:30' },
    requestTemplate: {
      schemaVersion: 'buyer-discovery/request-v1' as const,
      tenantId: context.tenantId,
      productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
      searchStrategy: { version: 'search/1', fingerprint: 'b'.repeat(64) },
      providerRequests: [{
        providerId: 'outscraper', providerRequestId: 'template-1', requestFingerprint: 'c'.repeat(64),
        sourceConfidence: 0.8, request: { query: 'bearing distributors' },
      }],
    },
    maxAttempts: 5,
    ...overrides,
  }
}

function stableSettlementCode(result: PromiseSettledResult<unknown>): string {
  if (result.status === 'fulfilled') return 'FULFILLED'
  if (result.reason !== null && typeof result.reason === 'object' && 'code' in result.reason
    && typeof result.reason.code === 'string') return result.reason.code
  return 'UNKNOWN_REJECTION'
}

async function waitForScheduleRowLock(observer: PgClient): Promise<void> {
  const deadline = Date.now() + 2_000
  while (Date.now() < deadline) {
    const result = await observer.query<{ count: number }>(`
      SELECT count(*)::int AS count
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND state = 'active'
        AND wait_event_type = 'Lock'
        AND query ILIKE '%buyer_discovery_schedules%'
        AND query ILIKE '%FOR UPDATE%'
    `)
    if (result.rows[0]!.count > 0) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('scheduled settlement did not wait on the row lock')
}
