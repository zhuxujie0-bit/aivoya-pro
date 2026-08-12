import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import {
  LIVE_BUYER_DISCOVERY_FEATURE_KEY,
  TenantFeatureFlagStore,
} from './tenant-feature-flag-store.js'

describe('TenantFeatureFlagStore PostgreSQL persistence', () => {
  let admin: DatabaseClient
  let workerClient: DatabaseClient
  let actorId: string
  let tenantA: string
  let tenantB: string
  let inactiveTenant: string
  const store = new TenantFeatureFlagStore()

  beforeAll(async () => {
    admin = getPostgres16Fixture().createAdminClient()
    workerClient = createDatabaseClient(getPostgres16Fixture().urls.worker)
    const suffix = randomUUID()
    actorId = (await admin.user.create({ data: {
      emailNormalized: `tenant-flags-${suffix}@aivoya.local`, displayName: 'Tenant flag administrator',
    } })).id
    const tenants = await Promise.all([
      admin.tenant.create({ data: { slug: `tenant-flags-a-${suffix}`, name: 'Tenant flags A', createdById: actorId } }),
      admin.tenant.create({ data: { slug: `tenant-flags-b-${suffix}`, name: 'Tenant flags B', createdById: actorId } }),
      admin.tenant.create({ data: {
        slug: `tenant-flags-inactive-${suffix}`, name: 'Inactive tenant flags', createdById: actorId, status: 'SUSPENDED',
      } }),
    ])
    tenantA = tenants[0].id
    tenantB = tenants[1].id
    inactiveTenant = tenants[2].id
  })

  afterAll(async () => {
    await Promise.all([admin.$disconnect(), workerClient.$disconnect()])
  })

  it('defaults missing and explicit false flags to disabled', async () => {
    await expect(isEnabled(tenantA, tenantA)).resolves.toBe(false)
    await admin.tenantFeatureFlag.create({ data: {
      tenantId: tenantA, key: LIVE_BUYER_DISCOVERY_FEATURE_KEY, enabled: false,
    } })
    await expect(isEnabled(tenantA, tenantA)).resolves.toBe(false)
  })

  it('allows only an active tenant to read its own enabled rollout flag', async () => {
    await admin.tenantFeatureFlag.upsert({
      where: { tenantId_key: { tenantId: tenantA, key: LIVE_BUYER_DISCOVERY_FEATURE_KEY } },
      create: { tenantId: tenantA, key: LIVE_BUYER_DISCOVERY_FEATURE_KEY, enabled: true },
      update: { enabled: true },
    })
    await admin.tenantFeatureFlag.create({ data: {
      tenantId: inactiveTenant, key: LIVE_BUYER_DISCOVERY_FEATURE_KEY, enabled: true,
    } })

    await expect(isEnabled(tenantA, tenantA)).resolves.toBe(true)
    await expect(isEnabled(tenantA, tenantB)).resolves.toBe(false)
    await expect(isEnabled(tenantB, tenantA)).resolves.toBe(false)
    await expect(isEnabled(inactiveTenant, inactiveTenant)).resolves.toBe(false)
  })

  it('rejects malformed tenant identifiers and feature keys', async () => {
    await expect(withWorkerTenantTransaction(tenantA, (tx) => store.isEnabled(tx, {
      tenantId: 'not-a-uuid', key: LIVE_BUYER_DISCOVERY_FEATURE_KEY,
    }))).rejects.toThrow()
    await expect(withWorkerTenantTransaction(tenantA, (tx) => store.isEnabled(tx, {
      tenantId: tenantA, key: '',
    }))).rejects.toThrow()
    await expect(withWorkerTenantTransaction(tenantA, (tx) => store.isEnabled(tx, {
      tenantId: tenantA, key: 'x'.repeat(97),
    }))).rejects.toThrow()
  })

  it('deploys the complete migration chain with forced RLS and worker-only reads', async () => {
    const fixture = getPostgres16Fixture()
    const app = createDatabaseClient(fixture.urls.app)
    const worker = createDatabaseClient(fixture.urls.worker)
    try {
      await admin.tenantFeatureFlag.upsert({
        where: { tenantId_key: { tenantId: tenantA, key: LIVE_BUYER_DISCOVERY_FEATURE_KEY } },
        create: { tenantId: tenantA, key: LIVE_BUYER_DISCOVERY_FEATURE_KEY, enabled: true },
        update: { enabled: true },
      })
      const expectedMigrations = (await readdir(new URL('../../prisma/migrations/', import.meta.url), { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
      const appliedMigrations = await admin.$queryRaw<Array<{ migrationName: string }>>`
        SELECT migration_name AS "migrationName"
        FROM _prisma_migrations
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
        ORDER BY migration_name
      `
      expect(appliedMigrations.map(({ migrationName }) => migrationName)).toEqual(expectedMigrations)

      const security = await admin.$queryRaw<Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>>`
        SELECT relrowsecurity, relforcerowsecurity
        FROM pg_class
        WHERE oid = 'tenant_feature_flags'::regclass
      `
      expect(security).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }])

      const privileges = await Promise.all([app, worker].map((client) => client.$queryRaw<Array<{
        role: string
        canSelect: boolean
        canInsert: boolean
        canUpdate: boolean
        canDelete: boolean
      }>>`
        SELECT current_user AS role,
          has_table_privilege(current_user, 'tenant_feature_flags', 'SELECT') AS "canSelect",
          has_table_privilege(current_user, 'tenant_feature_flags', 'INSERT') AS "canInsert",
          has_table_privilege(current_user, 'tenant_feature_flags', 'UPDATE') AS "canUpdate",
          has_table_privilege(current_user, 'tenant_feature_flags', 'DELETE') AS "canDelete"
      `))
      expect(privileges).toEqual([
        [{ role: 'aivoya_app', canSelect: false, canInsert: false, canUpdate: false, canDelete: false }],
        [{ role: 'aivoya_worker', canSelect: true, canInsert: false, canUpdate: false, canDelete: false }],
      ])

      await expect(worker.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantA}, true)`
        return tx.$queryRaw<Array<{ enabled: boolean }>>`
          SELECT enabled FROM tenant_feature_flags
          WHERE tenant_id = ${tenantA}::uuid AND key = ${LIVE_BUYER_DISCOVERY_FEATURE_KEY}
        `
      })).resolves.toEqual([{ enabled: true }])
      await expect(worker.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantA}, true)`
        return tx.$executeRaw`
          INSERT INTO tenant_feature_flags (tenant_id, key, enabled)
          VALUES (${tenantA}::uuid, 'another.flag', true)
        `
      })).rejects.toThrow(/permission denied/i)
      await expect(app.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantA}, true)`
        return tx.$queryRaw`SELECT enabled FROM tenant_feature_flags`
      })).rejects.toThrow(/permission denied/i)
    } finally {
      await Promise.all([app.$disconnect(), worker.$disconnect()])
    }
  })

  function isEnabled(transactionTenantId: string, requestedTenantId: string): Promise<boolean> {
    return withWorkerTenantTransaction(transactionTenantId, (tx) => store.isEnabled(tx, {
      tenantId: requestedTenantId,
      key: LIVE_BUYER_DISCOVERY_FEATURE_KEY,
    }))
  }

  function withWorkerTenantTransaction<T>(
    tenantId: string,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return workerClient.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
      return callback(tx)
    })
  }
})
