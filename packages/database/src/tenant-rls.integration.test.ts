import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createDatabaseClient,
  getPrismaClient,
  type PrismaClient,
} from './index.js'
import { getPostgres16Fixture, type Postgres16Fixture } from './testing/index.js'
import { withTenantTransaction } from './tenant-transaction.js'

describe('tenant FORCE RLS', () => {
  let fixture: Postgres16Fixture
  let fixtureAdmin: PrismaClient
  let fixtureMigrator: PrismaClient
  let actorId: string
  let firstTenantId: string
  let secondTenantId: string

  beforeAll(async () => {
    fixture = getPostgres16Fixture()
    fixtureAdmin = createDatabaseClient(fixture.urls.admin)
    fixtureMigrator = createDatabaseClient(fixture.urls.migrator)
    const suffix = randomUUID()
    const actor = await fixtureAdmin.user.create({
      data: { emailNormalized: `rls-${suffix}@aivoya.local`, displayName: 'RLS Actor' },
    })
    actorId = actor.id
    firstTenantId = (
      await fixtureAdmin.tenant.create({ data: { slug: `rls-a-${suffix}`, name: 'RLS A', createdById: actorId } })
    ).id
    secondTenantId = (
      await fixtureAdmin.tenant.create({ data: { slug: `rls-b-${suffix}`, name: 'RLS B', createdById: actorId } })
    ).id
    await fixtureAdmin.membership.createMany({
      data: [
        { tenantId: firstTenantId, userId: actorId },
        { tenantId: secondTenantId, userId: actorId },
      ],
    })
  })

  afterAll(async () => {
    await fixtureAdmin.$disconnect()
    await fixtureMigrator.$disconnect()
  })

  it('returns only the active tenant through ORM, relation, aggregate, and parameterized raw SQL', async () => {
    await expect(
      withTenantTransaction(
        { tenantId: firstTenantId, actorId, requestId: randomUUID() },
        async (tx) => ({
          rows: await tx.membership.findMany(),
          tenant: await tx.tenant.findUnique({
            where: { id: firstTenantId },
            include: { memberships: true },
          }),
          count: await tx.membership.count(),
          raw: await tx.$queryRaw<Array<{ tenant_id: string }>>`
            SELECT tenant_id FROM memberships WHERE tenant_id = ${firstTenantId}::uuid
          `,
        }),
      ),
    ).resolves.toMatchObject({
      rows: [{ tenantId: firstTenantId }],
      tenant: { id: firstTenantId, memberships: [{ tenantId: firstTenantId }] },
      count: 1,
      raw: [{ tenant_id: firstTenantId }],
    })
  })

  it('does not leak tenant context through a reused pool connection and exposes no rows outside a transaction', async () => {
    const first = await withTenantTransaction(
      { tenantId: firstTenantId, actorId, requestId: randomUUID() },
      (tx) => tx.membership.count(),
    )
    const second = await withTenantTransaction(
      { tenantId: secondTenantId, actorId, requestId: randomUUID() },
      (tx) => tx.membership.count(),
    )
    const outside = await getPrismaClient().membership.count()

    expect(first).toBe(1)
    expect(second).toBe(1)
    expect(outside).toBe(0)
  })

  it('rejects an app-role write to another tenant', async () => {
    await expect(
      withTenantTransaction(
        { tenantId: firstTenantId, actorId, requestId: randomUUID() },
        (tx) => tx.role.create({
          data: {
            tenantId: secondTenantId,
            key: `forbidden-${randomUUID()}`,
            name: 'Forbidden',
          },
        }),
      ),
    ).rejects.toThrow()
  })

  it('uses non-bypass runtime roles and makes the owner own every application table', async () => {
    const roles = await fixtureMigrator.$queryRawUnsafe<Array<{
      rolname: string
      rolcanlogin: boolean
      rolsuper: boolean
      rolbypassrls: boolean
    }>>(`
      SELECT rolname, rolcanlogin, rolsuper, rolbypassrls
      FROM pg_roles
      WHERE rolname = ANY(ARRAY['aivoya_app', 'aivoya_worker', 'aivoya_auth_definer'])
      ORDER BY rolname
    `)
    const tables = await fixtureMigrator.$queryRawUnsafe<Array<{ tablename: string; tableowner: string }>>(`
      SELECT tablename, tableowner
      FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
      ORDER BY tablename
    `)
    const schemas = await fixtureMigrator.$queryRawUnsafe<Array<{ owner: string }>>(`
      SELECT nspowner::regrole::text AS owner
      FROM pg_namespace
      WHERE nspname = 'public'
    `)

    expect(roles).toEqual([
      { rolname: 'aivoya_app', rolcanlogin: true, rolsuper: false, rolbypassrls: false },
      { rolname: 'aivoya_auth_definer', rolcanlogin: false, rolsuper: false, rolbypassrls: true },
      { rolname: 'aivoya_worker', rolcanlogin: true, rolsuper: false, rolbypassrls: false },
    ])
    expect(tables).not.toEqual([])
    expect(tables.every(({ tableowner }) => tableowner === 'aivoya_owner')).toBe(true)
    expect(schemas).toEqual([{ owner: 'aivoya_owner' }])
  })
})
