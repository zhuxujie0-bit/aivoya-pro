import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseClient, type PrismaClient } from '../index.js'
import { getPostgres16Fixture } from '../testing/index.js'

describe('runtime migration readiness visibility', () => {
  let runtime: PrismaClient

  beforeAll(() => {
    runtime = createDatabaseClient(getPostgres16Fixture().urls.app)
  })

  afterAll(async () => {
    await runtime?.$disconnect()
  })

  it('allows the restricted app role to read only the applied migration status fields', async () => {
    const rows = await runtime.$queryRaw<Array<{ migrationName: string }>>`
      SELECT migration_name AS "migrationName"
      FROM app_private.schema_version
      WHERE singleton = true
    `

    expect(rows).toEqual([{ migrationName: '20260721100500_health_migration_probe' }])
    await expect(runtime.$queryRaw`SELECT checksum FROM public._prisma_migrations LIMIT 1`)
      .rejects.toThrow(/permission denied/)
  })
})
