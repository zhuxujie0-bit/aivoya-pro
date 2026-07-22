import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'
import {
  configurePrismaClientForTesting,
  getPrismaClient,
  resetPrismaClientForTesting,
} from '../client.js'
import { bootstrapRuntimeRoles } from '../admin/bootstrap-runtime-roles.js'
import { getPostgres16Fixture } from '../index.js'
import { startPostgres16Fixture, type StartedPostgres16Fixture } from './postgres16-fixture.js'

let fixture: StartedPostgres16Fixture | undefined

afterEach(async () => {
  await resetPrismaClientForTesting()
  await fixture?.stop()
  fixture = undefined
  configurePrismaClientForTesting(getPostgres16Fixture().urls.app)
})

test('exposes the global fixture through an explicit helper', async () => {
  const globalFixture = getPostgres16Fixture()

  assert.ok(globalFixture.port > 0)
  assert.notEqual(globalFixture.urls.admin, globalFixture.urls.migrator)
  assert.notEqual(globalFixture.urls.migrator, globalFixture.urls.app)
  const runtimeUser = await getPrismaClient().$queryRawUnsafe<Array<{ current_user: string }>>('SELECT current_user')
  assert.equal(runtimeUser[0]?.current_user, 'aivoya_app')
})

test('starts an isolated PostgreSQL 16 fixture with explicit runtime URLs', async () => {
  fixture = await startPostgres16Fixture()

  assert.ok(fixture.port > 0)
  assert.match(fixture.urls.admin, new RegExp(`:${fixture.port}/`))
  assert.notEqual(fixture.urls.admin, fixture.urls.migrator)
  assert.notEqual(fixture.urls.migrator, fixture.urls.app)

  const admin = fixture.createAdminClient()
  const version = await admin.$queryRawUnsafe<Array<{ server_version: string }>>('SHOW server_version')
  assert.match(version[0]?.server_version ?? '', /^16\./)

  await fixture.generatePrismaClient()
  await fixture.deployMigrations()
  await admin.$executeRawUnsafe('CREATE TABLE task0_fixture_data (id integer primary key)')

  configurePrismaClientForTesting(fixture.urls.app)
  const app = getPrismaClient()
  const runtimeUser = await app.$queryRawUnsafe<Array<{ current_user: string }>>('SELECT current_user')
  assert.equal(runtimeUser[0]?.current_user, 'aivoya_app')

  await admin.$disconnect()
})

test('starts a clean database for a subsequent fixture invocation', async () => {
  fixture = await startPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const table = await admin.$queryRawUnsafe<Array<{ table_name: string | null }>>(
    "SELECT to_regclass('public.task0_fixture_data')::text AS table_name",
  )

  assert.equal(table[0]?.table_name, null)
  await admin.$disconnect()
})

test('reconciles runtime role login and bypass-RLS properties on repeated bootstrap', async () => {
  fixture = await startPostgres16Fixture()
  await bootstrapRuntimeRoles({
    databaseUrl: fixture.urls.admin,
    migratorPassword: 'migrator-password',
    appPassword: 'application-password',
    workerPassword: 'worker-password',
  })

  const admin = fixture.createAdminClient()
  const roles = await admin.$queryRawUnsafe<Array<{
    rolname: string
    rolcanlogin: boolean
    rolsuper: boolean
    rolbypassrls: boolean
  }>>(`
    SELECT rolname, rolcanlogin, rolsuper, rolbypassrls
    FROM pg_roles
    WHERE rolname = ANY(ARRAY['aivoya_owner', 'aivoya_auth_definer', 'aivoya_migrator', 'aivoya_app', 'aivoya_worker'])
    ORDER BY rolname
  `)

  assert.deepEqual(roles, [
    { rolname: 'aivoya_app', rolcanlogin: true, rolsuper: false, rolbypassrls: false },
    { rolname: 'aivoya_auth_definer', rolcanlogin: false, rolsuper: false, rolbypassrls: true },
    { rolname: 'aivoya_migrator', rolcanlogin: true, rolsuper: false, rolbypassrls: false },
    { rolname: 'aivoya_owner', rolcanlogin: false, rolsuper: false, rolbypassrls: false },
    { rolname: 'aivoya_worker', rolcanlogin: true, rolsuper: false, rolbypassrls: false },
  ])
  const ownerCanCreate = await admin.$queryRawUnsafe<Array<{ can_create: boolean }>>(
    "SELECT has_schema_privilege('aivoya_owner', 'public', 'CREATE') AS can_create",
  )
  assert.equal(ownerCanCreate[0]?.can_create, true)
  await admin.$disconnect()
})
