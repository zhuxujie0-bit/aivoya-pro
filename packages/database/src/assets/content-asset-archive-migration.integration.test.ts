import { randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { Client } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { createDatabaseClient } from '../client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { executePrismaCommand } from '../testing/postgres16-fixture.js'

// This exercises the one migration this lane owns
// (20260901120000_content_asset_archive_restore_lifecycle) against two scenarios,
// reusing the already-running global Postgres 16 fixture (see
// packages/database/src/testing/postgres16-fixture.ts) rather than spinning
// up a second container:
//
// 1. "applies cleanly to an empty database" is already proven by every other
//    integration test in this package: vitest-global-setup.ts deploys the
//    *entire* migrations directory (including this one) onto a brand-new
//    database before any test runs, and that global fixture is what
//    `getPostgres16Fixture()` below returns. If that deploy had failed, no
//    integration test file would run at all.
// 2. "applies cleanly as an upgrade from the current schema" needs its own
//    database that starts on the schema as of the *previous* migration, with
//    a legacy-shaped ARCHIVED row already in it, and then has just this
//    migration applied on top. That is what this file builds, using the same
//    "extra database on the shared Postgres server, granted to
//    aivoya_migrator/aivoya_owner" technique the fixture itself uses for
//    Prisma's shadow databases.
const MIGRATION_DIR_NAME = '20260901120000_content_asset_archive_restore_lifecycle'
const databaseRoot = fileURLToPath(new URL('../../', import.meta.url))
const realMigrationsPath = fileURLToPath(new URL('../../prisma/migrations', import.meta.url))
const realSchemaPath = fileURLToPath(new URL('../../prisma/schema.prisma', import.meta.url))
const prismaConfigModule = pathToFileURL(
  fileURLToPath(new URL('../../../../node_modules/prisma/config.js', import.meta.url)),
).href

describe('content asset archive lifecycle migration (upgrade path)', () => {
  const fixture = getPostgres16Fixture()
  let databaseName: string | undefined
  let workspaceDirectory: string | undefined

  afterAll(async () => {
    if (databaseName) {
      const admin = new Client({ connectionString: fixture.urls.admin })
      await admin.connect()
      try {
        await admin.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(databaseName)} WITH (FORCE)`)
      } finally {
        await admin.end()
      }
    }
    if (workspaceDirectory) await rm(workspaceDirectory, { recursive: true, force: true })
  })

  it('backfills a pre-existing ARCHIVED row and enforces the archive-shape CHECK when upgraded', async () => {
    databaseName = `aivoya_migration_upgrade_${randomUUID().replaceAll('-', '')}`
    // Mirrors Fixture.createShadowDatabase() in postgres16-fixture.ts: a raw
    // pg.Client (not Prisma) creates and grants the extra database, since
    // that is the already-proven working path for this kind of
    // cluster-level DDL against the shared fixture server.
    const admin = new Client({ connectionString: fixture.urls.admin })
    await admin.connect()
    try {
      await admin.query(`CREATE DATABASE ${quoteIdentifier(databaseName)}`)
      await admin.query(`GRANT CONNECT, TEMPORARY ON DATABASE ${quoteIdentifier(databaseName)} TO aivoya_migrator`)
      await admin.query(`GRANT CREATE ON DATABASE ${quoteIdentifier(databaseName)} TO aivoya_owner`)
    } finally {
      await admin.end()
    }
    const scopedAdmin = new Client({ connectionString: withDatabaseName(fixture.urls.admin, databaseName) })
    await scopedAdmin.connect()
    try {
      await scopedAdmin.query('ALTER SCHEMA public OWNER TO aivoya_owner')
      await scopedAdmin.query('GRANT USAGE, CREATE ON SCHEMA public TO aivoya_migrator')
    } finally {
      await scopedAdmin.end()
    }

    const migratorUrl = withDatabaseName(fixture.urls.migrator, databaseName)
    workspaceDirectory = await mkdtemp(join(tmpdir(), 'aivoya-content-asset-archive-migration-'))
    const workspaceMigrationsPath = join(workspaceDirectory, 'migrations')
    const configPath = join(workspaceDirectory, 'prisma.config.ts')
    await writeFile(
      configPath,
      `import { defineConfig } from ${JSON.stringify(prismaConfigModule)}\n\n` +
        `export default defineConfig({\n` +
        `  schema: ${JSON.stringify(realSchemaPath)},\n` +
        `  migrations: { path: ${JSON.stringify(workspaceMigrationsPath)} },\n` +
        `  datasource: { url: process.env.DATABASE_URL },\n` +
        `})\n`,
    )

    // Phase 1: everything except this lane's migration = "the schema as it
    // existed immediately before this migration".
    await cp(realMigrationsPath, workspaceMigrationsPath, { recursive: true })
    await rm(join(workspaceMigrationsPath, MIGRATION_DIR_NAME), { recursive: true, force: true })
    await deploy(migratorUrl, configPath)

    // Seed a legacy-shaped row: ARCHIVED with no restore metadata, exactly as
    // it would exist in a database that has not run this migration yet.
    const scoped = createDatabaseClient(withDatabaseName(fixture.urls.admin, databaseName))
    const user = await scoped.user.create({
      data: { emailNormalized: `migration-upgrade-${randomUUID()}@aivoya.local`, displayName: 'Legacy actor' },
    })
    const tenant = await scoped.tenant.create({
      data: { slug: `migration-upgrade-${randomUUID()}`, name: 'Legacy tenant', createdById: user.id },
    })
    // Phase 1's table does not have the archived_* columns yet, so the
    // Prisma client generated from the *current* schema.prisma (which does
    // declare them, and therefore RETURNs them by default from `.create()`)
    // cannot be used to seed these rows. Insert with raw SQL instead,
    // matching the pre-migration column set exactly (id and updated_at have
    // no DB-level default: both are Prisma-managed, so raw SQL must supply
    // them explicitly).
    const assetId = randomUUID()
    const now = new Date()
    await scoped.$executeRaw`
      INSERT INTO content_assets
        (id, tenant_id, kind, status, current_version_number, created_by_id, updated_by_id, created_at, updated_at)
      VALUES
        (${assetId}::uuid, ${tenant.id}::uuid, 'COPY'::"AssetKind", 'ARCHIVED'::"AssetStatus", 1,
         ${user.id}::uuid, ${user.id}::uuid, ${now}, ${now})
    `
    await scoped.contentAssetVersion.create({ data: {
      tenantId: tenant.id, assetId, versionNumber: 1,
      title: 'Legacy archived asset', body: 'Legacy body', createdById: user.id,
    } })
    const nonArchivedId = randomUUID()
    await scoped.$executeRaw`
      INSERT INTO content_assets
        (id, tenant_id, kind, status, current_version_number, created_by_id, updated_by_id, created_at, updated_at)
      VALUES
        (${nonArchivedId}::uuid, ${tenant.id}::uuid, 'COPY'::"AssetKind", 'DRAFT'::"AssetStatus", 1,
         ${user.id}::uuid, ${user.id}::uuid, ${now}, ${now})
    `

    // Phase 2: bring in just this lane's migration and deploy again. Prisma
    // tracks already-applied migrations in _prisma_migrations, so this only
    // runs the one new migration against the now-populated database.
    await mkdir(join(workspaceMigrationsPath, MIGRATION_DIR_NAME), { recursive: true })
    await cp(
      join(realMigrationsPath, MIGRATION_DIR_NAME, 'migration.sql'),
      join(workspaceMigrationsPath, MIGRATION_DIR_NAME, 'migration.sql'),
    )
    await deploy(migratorUrl, configPath)

    const [archivedRow] = await scoped.$queryRaw<Array<{
      status: string
      archivedFromStatus: string | null
      archivedAt: Date | null
      archivedById: string | null
      updatedAt: Date
    }>>`
      SELECT status::text AS "status", archived_from_status::text AS "archivedFromStatus",
             archived_at AS "archivedAt", archived_by_id AS "archivedById", updated_at AS "updatedAt"
      FROM content_assets WHERE id = ${assetId}::uuid
    `
    expect(archivedRow).toMatchObject({ status: 'ARCHIVED', archivedFromStatus: null, archivedById: user.id })
    expect(archivedRow!.archivedAt?.toISOString()).toBe(archivedRow!.updatedAt.toISOString())

    const [nonArchivedRow] = await scoped.$queryRaw<Array<{
      archivedFromStatus: string | null
      archivedAt: Date | null
      archivedById: string | null
    }>>`
      SELECT archived_from_status::text AS "archivedFromStatus", archived_at AS "archivedAt", archived_by_id AS "archivedById"
      FROM content_assets WHERE id = ${nonArchivedId}::uuid
    `
    expect(nonArchivedRow).toEqual({ archivedFromStatus: null, archivedAt: null, archivedById: null })

    const [{ relforcerowsecurity }] = await scoped.$queryRaw<Array<{ relforcerowsecurity: boolean }>>`
      SELECT relforcerowsecurity FROM pg_class WHERE oid = 'content_assets'::regclass
    `
    expect(relforcerowsecurity).toBe(true)

    // The CHECK constraint permits unknown legacy prior status, but rejects missing archive evidence...
    await expect(scoped.$executeRawUnsafe(
      `UPDATE content_assets SET archived_at = NULL WHERE id = '${assetId}'`,
    )).rejects.toThrow()
    // ...and rejects a restorable prior status of ARCHIVED itself.
    await expect(scoped.$executeRawUnsafe(
      `UPDATE content_assets SET status = 'DRAFT', archived_at = NULL, archived_by_id = NULL, archived_from_status = 'ARCHIVED' WHERE id = '${nonArchivedId}'`,
    )).rejects.toThrow()

    await scoped.$disconnect()
  }, 180_000)

  async function deploy(databaseUrl: string, configPath: string): Promise<void> {
    await executePrismaCommand({
      args: ['migrate', 'deploy', '--config', configPath],
      cwd: databaseRoot,
      env: { DATABASE_URL: databaseUrl, PATH: process.env.PATH ?? '' },
    })
  }
})

function withDatabaseName(databaseUrl: string, name: string): string {
  const url = new URL(databaseUrl)
  url.pathname = `/${name}`
  return url.toString()
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`
}
