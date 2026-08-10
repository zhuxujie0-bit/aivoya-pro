import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'
import {
  configurePrismaClientForTesting,
  createDatabaseClient,
  getPrismaClient,
  resetPrismaClientForTesting,
} from '../client.js'
import { bootstrapRuntimeRoles, migrateLegacyRuntimeRoles } from '../admin/bootstrap-runtime-roles.js'
import { getPostgres16Fixture } from './index.js'
import {
  executePrismaCommand,
  startPostgres16Fixture,
  type PrismaCommandInvocation,
  type StartedPostgres16Fixture,
} from './postgres16-fixture.js'

let fixture: StartedPostgres16Fixture | undefined
const externalPostgresConfigured = Boolean(process.env.AIVOYA_TEST_POSTGRES16_ADMIN_URL?.trim())
const containerTest = test.skipIf(externalPostgresConfigured)

afterEach(async () => {
  await resetPrismaClientForTesting()
  await fixture?.stop()
  fixture = undefined
  configurePrismaClientForTesting(getPostgres16Fixture().urls.app)
})

test('exposes the global fixture through an explicit helper', async () => {
  const globalFixture = getPostgres16Fixture()

  assert.ok(globalFixture.port > 0)
  if (!externalPostgresConfigured) {
    assert.notEqual(globalFixture.port, 5432)
    assert.match(process.env.TESTCONTAINERS_RYUK_PORT ?? '', /^\d+$/)
  }
  assert.notEqual(globalFixture.urls.admin, globalFixture.urls.migrator)
  assert.notEqual(globalFixture.urls.migrator, globalFixture.urls.app)
  assert.notEqual(globalFixture.urls.app, globalFixture.urls.worker)
  const runtimeUser = await getPrismaClient().$queryRawUnsafe<Array<{ current_user: string }>>('SELECT current_user')
  assert.equal(runtimeUser[0]?.current_user, 'aivoya_app')
  const worker = createDatabaseClient(globalFixture.urls.worker)
  const workerUser = await worker.$queryRawUnsafe<Array<{ current_user: string }>>('SELECT current_user')
  assert.equal(workerUser[0]?.current_user, 'aivoya_worker')
  await worker.$disconnect()
})

containerTest('starts an isolated PostgreSQL 16 fixture with explicit runtime URLs', async () => {
  fixture = await startPostgres16Fixture()

  assert.ok(fixture.port > 0)
  assert.notEqual(fixture.port, 5432)
  assert.match(fixture.urls.admin, new RegExp(`:${fixture.port}/`))
  assert.notEqual(fixture.urls.admin, fixture.urls.migrator)
  assert.notEqual(fixture.urls.migrator, fixture.urls.app)
  assert.notEqual(fixture.urls.app, fixture.urls.worker)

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

containerTest('starts a clean database for a subsequent fixture invocation', async () => {
  const previous = await startPostgres16Fixture()
  await previous.stop()

  fixture = await startPostgres16Fixture()
  assert.notEqual(fixture.port, 5432)
  assert.match(fixture.urls.admin, new RegExp(`:${fixture.port}/`))
  const admin = fixture.createAdminClient()
  const table = await admin.$queryRawUnsafe<Array<{ table_name: string | null }>>(
    "SELECT to_regclass('public.task0_fixture_data')::text AS table_name",
  )

  assert.equal(table[0]?.table_name, null)
  await admin.$disconnect()
})

containerTest('reconciles runtime role login and bypass-RLS properties on repeated bootstrap', async () => {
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

containerTest('runs the Compose-like bootstrap administrator route idempotently', async () => {
  fixture = await startPostgres16Fixture({ initialize: false, adminUsername: 'aivoya_bootstrap' })
  const bootstrap = {
    databaseUrl: fixture.urls.admin,
    migratorPassword: 'migrator-password',
    appPassword: 'application-password',
    workerPassword: 'worker-password',
  }

  await bootstrapRuntimeRoles(bootstrap)
  await bootstrapRuntimeRoles(bootstrap)

  const admin = fixture.createAdminClient()
  const roles = await admin.$queryRawUnsafe<Array<{ rolname: string; rolsuper: boolean }>>(`
    SELECT rolname, rolsuper FROM pg_roles WHERE rolname = 'aivoya_migrator'
  `)
  assert.deepEqual(roles, [{ rolname: 'aivoya_migrator', rolsuper: false }])
  await admin.$disconnect()
})

containerTest('migrates a legacy superuser migrator volume and reruns through the bootstrap route', async () => {
  fixture = await startPostgres16Fixture({ initialize: false, adminUsername: 'aivoya_migrator' })
  const bootstrapPassword = 'bootstrap-password'
  const bootstrapUrl = withCredentials(fixture.urls.admin, 'aivoya_bootstrap', bootstrapPassword)
  const options = {
    environment: 'development',
    legacyDatabaseUrl: fixture.urls.admin,
    bootstrapDatabaseUrl: bootstrapUrl,
    bootstrapPassword,
    migratorPassword: 'migrator-password',
    appPassword: 'application-password',
    workerPassword: 'worker-password',
  } as const

  await migrateLegacyRuntimeRoles(options)
  await migrateLegacyRuntimeRoles(options)

  const bootstrap = createDatabaseClient(bootstrapUrl)
  const roles = await bootstrap.$queryRawUnsafe<Array<{ rolname: string; rolsuper: boolean }>>(`
    SELECT rolname, rolsuper FROM pg_roles WHERE rolname = ANY(ARRAY['aivoya_bootstrap', 'aivoya_migrator']) ORDER BY rolname
  `)
  assert.deepEqual(roles, [
    { rolname: 'aivoya_bootstrap', rolsuper: true },
    { rolname: 'aivoya_migrator', rolsuper: false },
  ])
  const superusers = await bootstrap.$queryRawUnsafe<Array<{ rolname: string }>>(
    'SELECT rolname FROM pg_roles WHERE rolsuper ORDER BY rolname',
  )
  assert.deepEqual(superusers, [{ rolname: 'aivoya_bootstrap' }])
  await bootstrap.$disconnect()
})

containerTest('migrateDev gives its child runner only the fixture migrator URL', async () => {
  const invocations: PrismaCommandInvocation[] = []
  fixture = await startPostgres16Fixture({
    runPrisma: async (invocation) => {
      invocations.push(invocation)
      await executePrismaCommand(invocation)
    },
  })

  await fixture.verifyMigrateDevInTemporaryWorkspace('task0-url-proof')

  const invocation = invocations.find((candidate) => candidate.args[0] === 'migrate' && candidate.args[1] === 'dev')
  assert.deepEqual(invocation?.args.slice(0, 4), ['migrate', 'dev', '--name', 'task0-url-proof'])
  assert.equal(invocation?.env.DATABASE_URL, fixture.urls.migrator)
  assert.deepEqual(Object.keys(invocation?.env ?? {}).sort(), ['DATABASE_URL', 'PATH', 'SHADOW_DATABASE_URL'])
  assert.notEqual(invocation?.env.DATABASE_URL, fixture.urls.admin)
  assert.notEqual(invocation?.env.DATABASE_URL, fixture.urls.app)
  assert.equal(new URL(invocation?.env.SHADOW_DATABASE_URL ?? '').username, 'aivoya_migrator')
  assert.match(invocation?.args.at(-1) ?? '', /(?:^|\/)aivoya-prisma-migrate-dev-/)
})

function withCredentials(databaseUrl: string, username: string, password: string): string {
  const url = new URL(databaseUrl)
  url.username = username
  url.password = password
  return url.toString()
}
