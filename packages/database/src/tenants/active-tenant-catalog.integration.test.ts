import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseClient, type PrismaClient } from '../index.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { ActiveTenantCatalog } from './active-tenant-catalog.js'

describe('ActiveTenantCatalog', () => {
  let admin: PrismaClient
  let app: PrismaClient
  let worker: PrismaClient

  beforeAll(() => {
    const fixture = getPostgres16Fixture()
    admin = createDatabaseClient(fixture.urls.admin)
    app = createDatabaseClient(fixture.urls.app)
    worker = createDatabaseClient(fixture.urls.worker)
  })

  afterAll(async () => {
    await Promise.all([admin?.$disconnect(), app?.$disconnect(), worker?.$disconnect()])
  })

  it('reveals only active tenant UUIDs through the restricted worker function', async () => {
    const actor = await admin.user.create({
      data: { emailNormalized: `catalog-${randomUUID()}@aivoya.local`, displayName: 'Catalog actor' },
    })
    const prefix = randomUUID()
    const active = await Promise.all([
      admin.tenant.create({ data: { slug: `active-a-${prefix}`, name: 'Active A', createdById: actor.id } }),
      admin.tenant.create({ data: { slug: `active-b-${prefix}`, name: 'Active B', createdById: actor.id } }),
    ])
    const suspended = await admin.tenant.create({
      data: { slug: `suspended-${prefix}`, name: 'Suspended', status: 'SUSPENDED', createdById: actor.id },
    })

    const rows = await worker.$queryRaw<Array<Record<string, unknown>>>`
      SELECT tenant_id FROM app_private.list_active_tenant_ids()
    `
    const ids = await new ActiveTenantCatalog(worker).listActiveTenantIds()

    expect(rows.every((row) => Object.keys(row).join(',') === 'tenant_id')).toBe(true)
    expect(ids).toEqual(expect.arrayContaining(active.map((tenant) => tenant.id)))
    expect(ids).not.toContain(suspended.id)
    await expect(worker.tenant.findMany({ select: { id: true, name: true } })).resolves.toEqual([])
    await expect(app.$queryRaw`SELECT tenant_id FROM app_private.list_active_tenant_ids()`)
      .rejects.toThrow(/permission denied/i)
  })
})
