import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseClient, type PrismaClient } from '../index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { QuotaService } from './quota.service.js'
import { getPostgres16Fixture, type Postgres16Fixture } from '../testing/index.js'

describe('QuotaService', () => {
  let fixture: Postgres16Fixture
  let admin: PrismaClient
  const quotas = new QuotaService()

  beforeAll(() => {
    fixture = getPostgres16Fixture()
    admin = createDatabaseClient(fixture.urls.admin)
  })

  afterAll(async () => {
    await admin.$disconnect()
  })

  it('reserves, commits and releases without changing history', async () => {
    const seeded = await seedBucket({ limit: 10n, used: 2n })
    const reserved = await withTenantTransaction(seeded.context, (tx) => quotas.reserve(tx, seeded.context, {
      entitlementKey: seeded.entitlementKey, periodKey: '2026-07', amount: 3n, operationKey: 'job-1:reserve',
    }))
    expect(reserved).toMatchObject({ limit: 10n, used: 2n, reserved: 3n })

    const replay = await withTenantTransaction(seeded.context, (tx) => quotas.reserve(tx, seeded.context, {
      entitlementKey: seeded.entitlementKey, periodKey: '2026-07', amount: 3n, operationKey: 'job-1:reserve',
    }))
    expect(replay).toEqual(reserved)

    const committed = await withTenantTransaction(seeded.context, (tx) => quotas.commit(tx, seeded.context, {
      operationKey: 'job-1:commit', reserveOperationKey: 'job-1:reserve',
    }))
    expect(committed).toMatchObject({ used: 5n, reserved: 0n })

    await withTenantTransaction(seeded.context, async (tx) => {
      expect(await tx.usageLedger.count()).toBe(2)
      await expect(tx.usageLedger.update({ data: { amount: 4n }, where: { tenantId_operationKey: { tenantId: seeded.context.tenantId, operationKey: 'job-1:reserve' } } })).rejects.toThrow()
      await expect(tx.usageLedger.delete({ where: { tenantId_operationKey: { tenantId: seeded.context.tenantId, operationKey: 'job-1:reserve' } } })).rejects.toThrow()
    })
    const reservationLedger = await admin.usageLedger.findUniqueOrThrow({
      where: { tenantId_operationKey: { tenantId: seeded.context.tenantId, operationKey: 'job-1:reserve' } },
    })
    await expectSqlState(
      admin.usageLedger.update({ data: { amount: 4n }, where: { id: reservationLedger.id } }),
      '55000',
    )
    await expectSqlState(admin.usageLedger.delete({ where: { id: reservationLedger.id } }), '55000')

    const releasedSeed = await seedBucket({ limit: 10n, used: 2n })
    await withTenantTransaction(releasedSeed.context, (tx) => quotas.reserve(tx, releasedSeed.context, {
      entitlementKey: releasedSeed.entitlementKey, periodKey: '2026-07', amount: 3n, operationKey: 'job-2:reserve',
    }))
    await expect(withTenantTransaction(releasedSeed.context, (tx) => quotas.release(tx, releasedSeed.context, {
      operationKey: 'job-2:release', reserveOperationKey: 'job-2:reserve',
    }))).resolves.toMatchObject({ used: 2n, reserved: 0n })
  })

  it('rejects non-positive amounts before it queries SQL', async () => {
    const seeded = await seedBucket({ limit: 10n, used: 0n })
    for (const amount of [0n, -1n]) {
      await expect(withTenantTransaction(seeded.context, (tx) => quotas.reserve(tx, seeded.context, {
        entitlementKey: seeded.entitlementKey, periodKey: '2026-07', amount, operationKey: `invalid-${amount}`,
      }))).rejects.toMatchObject({ code: 'QUOTA_INVALID_AMOUNT' })
    }
  })

  it('detects replay conflicts and rejects missing or already settled reservations', async () => {
    const seeded = await seedBucket({ limit: 10n, used: 0n })
    await withTenantTransaction(seeded.context, (tx) => quotas.reserve(tx, seeded.context, {
      entitlementKey: seeded.entitlementKey, periodKey: '2026-07', amount: 3n, operationKey: 'one:reserve',
    }))
    await expect(withTenantTransaction(seeded.context, (tx) => quotas.reserve(tx, seeded.context, {
      entitlementKey: seeded.entitlementKey, periodKey: '2026-07', amount: 4n, operationKey: 'one:reserve',
    }))).rejects.toMatchObject({ code: 'QUOTA_OPERATION_CONFLICT' })
    await expect(withTenantTransaction(seeded.context, (tx) => quotas.commit(tx, seeded.context, {
      operationKey: 'one:reserve', reserveOperationKey: 'one:reserve',
    }))).rejects.toMatchObject({ code: 'QUOTA_OPERATION_CONFLICT' })
    await withTenantTransaction(seeded.context, async (tx) => {
      expect(await tx.usageLedger.count()).toBe(1)
      expect((await tx.quotaBucket.findUniqueOrThrow({ where: { tenantId_entitlementKey_periodKey: { tenantId: seeded.context.tenantId, entitlementKey: seeded.entitlementKey, periodKey: '2026-07' } } })).reservedValue).toBe(3n)
    })
    await expect(withTenantTransaction(seeded.context, (tx) => quotas.commit(tx, seeded.context, {
      operationKey: 'missing:commit', reserveOperationKey: 'missing:reserve',
    }))).rejects.toMatchObject({ code: 'QUOTA_RESERVATION_NOT_FOUND' })
    await withTenantTransaction(seeded.context, (tx) => quotas.release(tx, seeded.context, {
      operationKey: 'one:release', reserveOperationKey: 'one:reserve',
    }))
    await expect(withTenantTransaction(seeded.context, (tx) => quotas.commit(tx, seeded.context, {
      operationKey: 'one:commit', reserveOperationKey: 'one:reserve',
    }))).rejects.toMatchObject({ code: 'QUOTA_RESERVATION_SETTLED' })
  })

  it('enforces the quota boundary', async () => {
    const seeded = await seedBucket({ limit: 10n, used: 8n })
    await expect(withTenantTransaction(seeded.context, (tx) => quotas.reserve(tx, seeded.context, {
      entitlementKey: seeded.entitlementKey, periodKey: '2026-07', amount: 3n, operationKey: 'over-limit',
    }))).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' })
  })

  it('serializes concurrent reserves and makes repeated operation keys idempotent', async () => {
    const seeded = await seedBucket({ limit: 5n, used: 0n })
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, index) => withTenantTransaction(seeded.context, (tx) => quotas.reserve(tx, seeded.context, {
      entitlementKey: seeded.entitlementKey, periodKey: '2026-07', amount: 1n, operationKey: `concurrent-${index}`,
    }))))
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(5)
    expect(results.filter((result) => result.status === 'rejected' && (result.reason as { code?: string }).code === 'QUOTA_EXCEEDED')).toHaveLength(15)
    await withTenantTransaction(seeded.context, async (tx) => {
      expect(await tx.quotaBucket.findUniqueOrThrow({ where: { tenantId_entitlementKey_periodKey: { tenantId: seeded.context.tenantId, entitlementKey: seeded.entitlementKey, periodKey: '2026-07' } } })).toMatchObject({ reservedValue: 5n })
      expect(await tx.usageLedger.count()).toBe(5)
    })

    const idempotent = await seedBucket({ limit: 5n, used: 0n })
    const replays = await Promise.all(Array.from({ length: 20 }, () => withTenantTransaction(idempotent.context, (tx) => quotas.reserve(tx, idempotent.context, {
      entitlementKey: idempotent.entitlementKey, periodKey: '2026-07', amount: 1n, operationKey: 'same-operation',
    }))))
    expect(replays.every((balance) => balance.reserved === 1n)).toBe(true)
    await withTenantTransaction(idempotent.context, async (tx) => {
      expect(await tx.usageLedger.count()).toBe(1)
      expect((await tx.quotaBucket.findUniqueOrThrow({ where: { tenantId_entitlementKey_periodKey: { tenantId: idempotent.context.tenantId, entitlementKey: idempotent.entitlementKey, periodKey: '2026-07' } } })).reservedValue).toBe(1n)
    })
  })

  it('serializes an operation key across different quota buckets', async () => {
    const seeded = await seedBucket({ limit: 5n, used: 0n })
    const secondEntitlementKey = `phase0.test.second.${randomUUID()}`
    await admin.entitlementDefinition.create({
      data: { key: secondEntitlementKey, kind: 'QUOTA', description: 'Second test quota', unit: 'jobs' },
    })
    await admin.planEntitlement.create({
      data: { planId: seeded.planId, planVersion: 1, entitlementKey: secondEntitlementKey, limitValue: 5n },
    })
    await admin.quotaBucket.create({
      data: {
        tenantId: seeded.context.tenantId,
        subscriptionId: seeded.subscriptionId,
        entitlementKey: secondEntitlementKey,
        periodKey: '2026-07',
        limitValue: 5n,
      },
    })

    const results = await Promise.allSettled([
      withTenantTransaction(seeded.context, (tx) => quotas.reserve(tx, seeded.context, {
        entitlementKey: seeded.entitlementKey, periodKey: '2026-07', amount: 1n, operationKey: 'cross-bucket-operation',
      })),
      withTenantTransaction(seeded.context, (tx) => quotas.reserve(tx, seeded.context, {
        entitlementKey: secondEntitlementKey, periodKey: '2026-07', amount: 1n, operationKey: 'cross-bucket-operation',
      })),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected' && (result.reason as { code?: string }).code === 'QUOTA_OPERATION_CONFLICT')).toHaveLength(1)
    await withTenantTransaction(seeded.context, async (tx) => {
      const buckets = await tx.quotaBucket.findMany({ where: { subscriptionId: seeded.subscriptionId } })
      expect(buckets.reduce((reserved, bucket) => reserved + bucket.reservedValue, 0n)).toBe(1n)
      expect(await tx.usageLedger.count()).toBe(1)
    })
  })

  it('enforces tenant-leading foreign keys and RLS isolation', async () => {
    const first = await seedBucket({ limit: 5n, used: 0n })
    const second = await seedBucket({ limit: 5n, used: 0n })
    await expect(admin.quotaBucket.create({ data: {
      tenantId: second.context.tenantId, subscriptionId: first.subscriptionId, entitlementKey: second.entitlementKey,
      periodKey: 'foreign', limitValue: 1n,
    } })).rejects.toMatchObject({ code: 'P2003' })
    await expect(withTenantTransaction(second.context, (tx) => quotas.reserve(tx, second.context, {
      entitlementKey: first.entitlementKey, periodKey: '2026-07', amount: 1n, operationKey: 'foreign-bucket',
    }))).rejects.toMatchObject({ code: 'QUOTA_BUCKET_NOT_FOUND' })
    await expect(admin.usageLedger.create({ data: {
      tenantId: second.context.tenantId, bucketId: first.bucketId, action: 'RESERVE', operationKey: `foreign-ledger-${randomUUID()}`,
      amount: 1n, balanceAfterUsed: 0n, balanceAfterReserved: 1n, actorId: second.context.actorId, requestId: randomUUID(),
    } })).rejects.toMatchObject({ code: 'P2003' })
    await expect(withTenantTransaction(second.context, (tx) => tx.quotaBucket.findUnique({
      where: { tenantId_id: { tenantId: first.context.tenantId, id: first.bucketId } },
    }))).resolves.toBeNull()
  })

  it('prevents changing published plans or their entitlements', async () => {
    const seeded = await seedBucket({ limit: 5n, used: 0n, published: true })
    await expectSqlState(
      admin.plan.update({ data: { name: 'Changed' }, where: { id: seeded.planId } }),
      '55000',
    )
    await expectSqlState(
      admin.planEntitlement.delete({ where: { planId_planVersion_entitlementKey: { planId: seeded.planId, planVersion: 1, entitlementKey: seeded.entitlementKey } } }),
      '55000',
    )
    await expectSqlState(
      admin.planEntitlement.update({
        data: { enabled: false },
        where: { planId_planVersion_entitlementKey: { planId: seeded.planId, planVersion: 1, entitlementKey: seeded.entitlementKey } },
      }),
      '55000',
    )
    const additionalKey = `phase0.test.extra.${randomUUID()}`
    await admin.entitlementDefinition.create({ data: { key: additionalKey, kind: 'FEATURE', description: 'Extra feature' } })
    await expectSqlState(
      admin.planEntitlement.create({ data: { planId: seeded.planId, planVersion: 1, entitlementKey: additionalKey } }),
      '55000',
    )
  })

  async function seedBucket(options: { limit: bigint; used: bigint; published?: boolean }) {
    const suffix = randomUUID()
    const actor = await admin.user.create({ data: { emailNormalized: `quota-${suffix}@aivoya.local`, displayName: 'Quota Actor' } })
    const tenant = await admin.tenant.create({ data: { slug: `quota-${suffix}`, name: 'Quota Tenant', createdById: actor.id } })
    const entitlementKey = `phase0.test.jobs.${suffix}`
    await admin.entitlementDefinition.create({ data: { key: entitlementKey, kind: 'QUOTA', description: 'Test jobs', unit: 'jobs' } })
    const plan = await admin.plan.create({ data: { key: `plan-${suffix}`, version: 1, name: 'Test plan' } })
    await admin.planEntitlement.create({ data: { planId: plan.id, planVersion: plan.version, entitlementKey, limitValue: options.limit } })
    if (options.published) await admin.plan.update({ data: { publishedAt: new Date() }, where: { id: plan.id } })
    const subscription = await admin.tenantSubscription.create({ data: { tenantId: tenant.id, planId: plan.id, planVersion: plan.version, startsAt: new Date() } })
    await admin.quotaBucket.create({ data: { tenantId: tenant.id, subscriptionId: subscription.id, entitlementKey, periodKey: '2026-07', limitValue: options.limit, usedValue: options.used } })
    return { context: { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() } satisfies TenantTransactionContext, entitlementKey, planId: plan.id, subscriptionId: subscription.id, bucketId: (await admin.quotaBucket.findUniqueOrThrow({ where: { tenantId_entitlementKey_periodKey: { tenantId: tenant.id, entitlementKey, periodKey: '2026-07' } } })).id }
  }
})

async function expectSqlState(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise
    throw new Error(`expected SQLSTATE ${code}`)
  } catch (error) {
    expect(error).toMatchObject({
      meta: { driverAdapterError: { cause: { code } } },
    })
  }
}
