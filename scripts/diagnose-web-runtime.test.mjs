import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  collectWebRuntimeDiagnosis,
  CURRENT_RELEASE_PATH,
  diagnoseWebDatabaseWithClient,
  parseWebTargetUrl,
  readWebMigrationStatusWithClient,
  WebRuntimeDiagnosisError,
} from './diagnose-web-runtime.mjs'

const DATABASE_URL = 'postgresql://runtime_user:opaque-password@web-db.invalid:5433/web_fixture?sslmode=require'
const RELEASE_COMMIT = 'a'.repeat(40)

function expectDiagnosticError(error, code) {
  assert.ok(error instanceof WebRuntimeDiagnosisError)
  assert.equal(error.code, code)
  assert.doesNotMatch(`${error.message} ${error.stack ?? ''}`, /opaque-password|web-db\.invalid|runtime_user/u)
}

function makeActiveRuntime(overrides = {}) {
  const files = new Map([
    ['/proc/4242/environ', Buffer.from(`DATABASE_URL=${DATABASE_URL}\0OTHER_SECRET=must-not-read\0`)],
    ['/opt/aivoya/current/.release-commit', `${RELEASE_COMMIT}\n`],
  ])
  const defaultClient = {
    async connect() {},
    async end() {},
    async query(sql) {
      if (sql === 'BEGIN READ ONLY') return { rows: [], rowCount: null }
      if (sql.includes('current_database()')) {
        return { rows: [{ databaseName: 'web_fixture', runtimeRole: 'web_runtime' }], rowCount: 1 }
      }
      if (sql.includes('information_schema.tables')) {
        return { rows: [{ webBaselinePresent: true }], rowCount: 1 }
      }
      if (sql.includes('WITH expected_migrations')) {
        return {
          rows: [{
            lastAppliedMigration: '20260824200000_postgresql_baseline',
            pendingMigrationCount: 1,
            failedMigrationCount: 1,
          }],
          rowCount: 1,
        }
      }
      if (sql === 'ROLLBACK') return { rows: [], rowCount: null }
      throw new Error(`unexpected SQL: ${sql}`)
    },
  }
  return {
    execFileSyncImpl(_command, args) {
      if (args[0] === 'is-active') return Buffer.alloc(0)
      if (args[0] === 'show' && args[1] === '--property' && args[2] === 'MainPID') return '4242\n'
      throw new Error(`unexpected command: ${args.join(' ')}`)
    },
    readFileSyncImpl(path) {
      const value = files.get(path)
      if (value === undefined) throw new Error(`unexpected file: ${path}`)
      return value
    },
    realpathSyncImpl(path) {
      if (path === '/proc/4242/cwd') return `${CURRENT_RELEASE_PATH}/apps/web`
      if (path === CURRENT_RELEASE_PATH) return CURRENT_RELEASE_PATH
      throw new Error(`unexpected realpath: ${path}`)
    },
    readdirSyncImpl(path) {
      assert.equal(path, `${CURRENT_RELEASE_PATH}/apps/web/prisma/migrations`)
      return [
        { name: '20260824200000_postgresql_baseline', isDirectory: () => true },
        { name: '20260904000000_pending_fixture', isDirectory: () => true },
        { name: 'migration_lock.toml', isDirectory: () => false },
      ]
    },
    clientFactory() {
      return overrides.client ?? defaultClient
    },
    ...overrides,
  }
}

function migrationStatusFromRows(expectedMigrations, rows) {
  const appliedRows = rows.filter((row) => row.finished_at !== null && row.rolled_back_at === null)
  const failedRows = rows.filter((row) => row.finished_at === null && row.rolled_back_at === null && row.logs !== null)
  const lastAppliedRow = [...appliedRows]
    .sort((left, right) => String(right.finished_at).localeCompare(String(left.finished_at)))
    .at(0)
  const appliedNames = new Set(appliedRows.map((row) => row.migration_name))
  return {
    lastAppliedMigration: lastAppliedRow?.migration_name ?? null,
    pendingMigrationCount: expectedMigrations.filter((name) => !appliedNames.has(name)).length,
    failedMigrationCount: failedRows.length,
  }
}

function makeMigrationStatusClient(rows, onQuery = () => undefined) {
  return {
    async query(sql, parameters) {
      if (!sql.includes('WITH expected_migrations')) throw new Error(`unexpected SQL: ${sql}`)
      onQuery(sql, parameters)
      return { rows: [migrationStatusFromRows(parameters[0], rows)], rowCount: 1 }
    },
  }
}

function assertMigrationStatusSqlIsAggregated(sql) {
  assert.match(sql, /migration_rows/u)
  assert.match(sql, /bool_or\(applied\)/u)
  assert.match(sql, /GROUP BY migration_name/u)
  assert.match(sql, /FROM migration_rows WHERE failed/u)
}

test('service inactive fails closed before reading process files', async () => {
  await assert.rejects(
    collectWebRuntimeDiagnosis({
      execFileSyncImpl(_command, args) {
        if (args[0] === 'is-active') throw new Error('inactive')
        throw new Error('unexpected command')
      },
      readFileSyncImpl() {
        throw new Error('process environment must not be read')
      },
    }),
    (error) => {
      expectDiagnosticError(error, 'SERVICE_INACTIVE')
      return true
    },
  )
})

test('an invalid MainPID fails closed', async () => {
  await assert.rejects(
    collectWebRuntimeDiagnosis({
      execFileSyncImpl(_command, args) {
        if (args[0] === 'is-active') return Buffer.alloc(0)
        if (args[0] === 'show') return '0\n'
        throw new Error('unexpected command')
      },
    }),
    (error) => {
      expectDiagnosticError(error, 'MAIN_PID_INVALID')
      return true
    },
  )
})

test('a non-PostgreSQL process URL fails closed without creating a client', async () => {
  let clientCreated = false
  await assert.rejects(
    collectWebRuntimeDiagnosis({
      ...makeActiveRuntime(),
      readFileSyncImpl(path) {
        if (path === '/proc/4242/environ') return Buffer.from('DATABASE_URL=mysql://runtime_user:opaque-password@web-db.invalid/web_fixture\0')
        return Buffer.from(`${RELEASE_COMMIT}\n`)
      },
      clientFactory() {
        clientCreated = true
        throw new Error('must not create a client')
      },
    }),
    (error) => {
      expectDiagnosticError(error, 'DATABASE_URL_NOT_POSTGRESQL')
      return true
    },
  )
  assert.equal(clientCreated, false)
})

test('normal PostgreSQL URLs produce only a host hash, port, and database', () => {
  const parsed = parseWebTargetUrl(DATABASE_URL)
  assert.deepEqual(parsed, {
    databaseName: 'web_fixture',
    port: '5433',
    hostHash: createHash('sha256').update('web-db.invalid').digest('hex'),
    targetFingerprint: `host-sha256:${createHash('sha256').update('web-db.invalid').digest('hex')};port=5433;database=web_fixture`,
  })
  const serialized = JSON.stringify(parsed)
  assert.doesNotMatch(serialized, /web-db\.invalid|opaque-password|runtime_user|sslmode/u)
})

test('loopback host spellings normalize to one target fingerprint', () => {
  const urls = [
    'postgresql://runtime_user:opaque-password@localhost/web_fixture',
    'postgresql://runtime_user:opaque-password@LOCALHOST./web_fixture',
    'postgresql://runtime_user:opaque-password@127.0.0.1./web_fixture',
    'postgresql://runtime_user:opaque-password@[::1]/web_fixture',
    'postgresql://runtime_user:opaque-password@0.0.0.0/web_fixture',
  ]
  const parsed = urls.map(parseWebTargetUrl)
  assert.ok(parsed.every((target) => target !== null))
  assert.deepEqual(new Set(parsed.map((target) => target.hostHash)).size, 1)
  assert.equal(parsed[0].hostHash, createHash('sha256').update('127.0.0.1').digest('hex'))
  assert.equal(new Set(parsed.map((target) => target.targetFingerprint)).size, 1)
})

test('loopback and non-loopback hosts have different target fingerprints', () => {
  const loopback = parseWebTargetUrl('postgresql://u:p@localhost/web_fixture')
  const nonLoopback = parseWebTargetUrl('postgresql://u:p@web-db.invalid/web_fixture')
  assert.notEqual(loopback?.hostHash, nonLoopback?.hostHash)
})

test('different ports and databases still produce different target fingerprints', () => {
  const baseline = parseWebTargetUrl('postgresql://u:p@localhost/web_fixture')
  const differentPort = parseWebTargetUrl('postgresql://u:p@localhost:5433/web_fixture')
  const differentDatabase = parseWebTargetUrl('postgresql://u:p@localhost/other_fixture')
  assert.notEqual(baseline?.targetFingerprint, differentPort?.targetFingerprint)
  assert.notEqual(baseline?.targetFingerprint, differentDatabase?.targetFingerprint)
})

test('a rolled-back row plus an applied row for one migration name is not pending', async () => {
  const expectedMigrations = ['20260903173000_unibox_actions']
  let capturedSql
  const status = await readWebMigrationStatusWithClient(
    makeMigrationStatusClient([
      {
        migration_name: expectedMigrations[0],
        finished_at: null,
        rolled_back_at: '2026-09-03T18:00:00.000Z',
        logs: 'must be owner of table Conversation',
      },
      {
        migration_name: expectedMigrations[0],
        finished_at: '2026-09-03T18:30:00.000Z',
        rolled_back_at: null,
        logs: null,
      },
    ], (sql) => { capturedSql = sql }),
    expectedMigrations,
  )
  assert.equal(status.pendingMigrationCount, 0)
  assertMigrationStatusSqlIsAggregated(capturedSql)
})

test('a migration name with only rolled-back rows remains pending', async () => {
  const migrationName = '20260903173000_unibox_actions'
  let capturedSql
  const status = await readWebMigrationStatusWithClient(
    makeMigrationStatusClient([
      {
        migration_name: migrationName,
        finished_at: null,
        rolled_back_at: '2026-09-03T18:00:00.000Z',
        logs: 'must be owner of table Conversation',
      },
      {
        migration_name: migrationName,
        finished_at: null,
        rolled_back_at: '2026-09-03T18:10:00.000Z',
        logs: null,
      },
    ], (sql) => { capturedSql = sql }),
    [migrationName],
  )
  assert.equal(status.pendingMigrationCount, 1)
  assertMigrationStatusSqlIsAggregated(capturedSql)
})

test('an expected migration absent from Prisma history is pending', async () => {
  const status = await readWebMigrationStatusWithClient(
    makeMigrationStatusClient([]),
    ['20260903173000_unibox_actions'],
  )
  assert.equal(status.pendingMigrationCount, 1)
})

test('lastAppliedMigration uses the applied row for duplicate migration history', async () => {
  const migrationName = '20260903173000_unibox_actions'
  const status = await readWebMigrationStatusWithClient(
    makeMigrationStatusClient([
      {
        migration_name: migrationName,
        finished_at: '2026-09-03T18:00:00.000Z',
        rolled_back_at: '2026-09-03T18:05:00.000Z',
        logs: null,
      },
      {
        migration_name: migrationName,
        finished_at: '2026-09-03T18:30:00.000Z',
        rolled_back_at: null,
        logs: null,
      },
    ]),
    [migrationName],
  )
  assert.equal(status.lastAppliedMigration, migrationName)
})

test('failedMigrationCount continues to count failed migration rows', async () => {
  const status = await readWebMigrationStatusWithClient(
    makeMigrationStatusClient([
      {
        migration_name: '20260903173000_unibox_actions',
        finished_at: null,
        rolled_back_at: null,
        logs: 'failure one',
      },
      {
        migration_name: '20260903173100_other_actions',
        finished_at: null,
        rolled_back_at: null,
        logs: 'failure two',
      },
      {
        migration_name: '20260903173200_applied_actions',
        finished_at: '2026-09-03T18:30:00.000Z',
        rolled_back_at: null,
        logs: 'historical logs do not make an applied row failed',
      },
    ]),
    [
      '20260903173000_unibox_actions',
      '20260903173100_other_actions',
      '20260903173200_applied_actions',
    ],
  )
  assert.equal(status.failedMigrationCount, 2)
})

test('importing with argv[1] equal to the module path produces no output', () => {
  const modulePath = fileURLToPath(new URL('./diagnose-web-runtime.mjs', import.meta.url))
  const script = `process.argv[1] = ${JSON.stringify(modulePath)}; await import(${JSON.stringify(pathToFileURL(modulePath).href)});`
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr, '')
})

test('missing Web baseline table fails closed and always rolls back', async () => {
  const calls = []
  const client = {
    async connect() { calls.push('connect') },
    async end() { calls.push('end') },
    async query(sql) {
      calls.push(sql)
      if (sql === 'BEGIN READ ONLY') return { rows: [], rowCount: null }
      if (sql.includes('current_database()')) {
        return { rows: [{ databaseName: 'web_fixture', runtimeRole: 'web_runtime' }], rowCount: 1 }
      }
      if (sql.includes('information_schema.tables')) {
        return { rows: [{ webBaselinePresent: false }], rowCount: 1 }
      }
      if (sql === 'ROLLBACK') return { rows: [], rowCount: null }
      throw new Error('migration SQL must not run when baseline is absent')
    },
  }
  await assert.rejects(
    diagnoseWebDatabaseWithClient(client, {
      databaseUrl: DATABASE_URL,
      target: parseWebTargetUrl(DATABASE_URL),
      releaseCommit: RELEASE_COMMIT,
      expectedMigrations: [],
    }),
    (error) => {
      expectDiagnosticError(error, 'WEB_BASELINE_MISSING')
      return true
    },
  )
  assert.equal(calls[0], 'connect')
  assert.equal(calls[1], 'BEGIN READ ONLY')
  assert.equal(calls[2], 'SELECT current_database() AS "databaseName", current_user AS "runtimeRole"')
  assert.match(calls[3], /information_schema\.tables/u)
  assert.deepEqual(calls.slice(-2), ['ROLLBACK', 'end'])
})

test('successful read-only diagnosis reports non-zero pending and failed migrations safely', async () => {
  const diagnosis = await collectWebRuntimeDiagnosis(makeActiveRuntime())
  assert.deepEqual(diagnosis, {
    serviceActive: true,
    releaseCommit: RELEASE_COMMIT,
    processCwdMatchesCurrentRelease: true,
    targetFingerprint: `host-sha256:${createHash('sha256').update('web-db.invalid').digest('hex')};port=5433;database=web_fixture`,
    databaseName: 'web_fixture',
    runtimeRole: 'web_runtime',
    webBaselinePresent: true,
    lastAppliedMigration: '20260824200000_postgresql_baseline',
    pendingMigrationCount: 1,
    failedMigrationCount: 1,
  })
  const serialized = JSON.stringify(diagnosis)
  assert.doesNotMatch(serialized, /web-db\.invalid|opaque-password|runtime_user|sslmode|OTHER_SECRET/u)
})

test('current release marker succeeds when Web cwd is a child directory', async () => {
  const diagnosis = await collectWebRuntimeDiagnosis(makeActiveRuntime())
  assert.equal(diagnosis.releaseCommit, RELEASE_COMMIT)
  assert.equal(diagnosis.processCwdMatchesCurrentRelease, true)
})

test('current release marker succeeds when Web cwd is another release', async () => {
  const diagnosis = await collectWebRuntimeDiagnosis(makeActiveRuntime({
    realpathSyncImpl(path) {
      if (path === '/proc/4242/cwd') return '/opt/aivoya/releases/other/apps/web'
      if (path === CURRENT_RELEASE_PATH) return CURRENT_RELEASE_PATH
      throw new Error(`unexpected realpath: ${path}`)
    },
  }))
  assert.equal(diagnosis.releaseCommit, RELEASE_COMMIT)
  assert.equal(diagnosis.processCwdMatchesCurrentRelease, false)
})

test('missing current release marker fails closed', async () => {
  await assert.rejects(
    collectWebRuntimeDiagnosis(makeActiveRuntime({
      readFileSyncImpl(path) {
        if (path === '/proc/4242/environ') return Buffer.from(`DATABASE_URL=${DATABASE_URL}\0`)
        throw new Error('marker missing')
      },
    })),
    (error) => {
      expectDiagnosticError(error, 'RELEASE_MARKER_INVALID')
      return true
    },
  )
})

test('malformed current release marker fails closed', async () => {
  await assert.rejects(
    collectWebRuntimeDiagnosis(makeActiveRuntime({
      readFileSyncImpl(path) {
        if (path === '/proc/4242/environ') return Buffer.from(`DATABASE_URL=${DATABASE_URL}\0`)
        return 'not-a-commit\n'
      },
    })),
    (error) => {
      expectDiagnosticError(error, 'RELEASE_MARKER_INVALID')
      return true
    },
  )
})

test('unresolvable current release fails closed', async () => {
  await assert.rejects(
    collectWebRuntimeDiagnosis(makeActiveRuntime({
      realpathSyncImpl(path) {
        if (path === CURRENT_RELEASE_PATH) throw new Error('current release unavailable')
        if (path === '/proc/4242/cwd') return `${CURRENT_RELEASE_PATH}/apps/web`
        throw new Error(`unexpected realpath: ${path}`)
      },
    })),
    (error) => {
      expectDiagnosticError(error, 'RELEASE_MARKER_INVALID')
      return true
    },
  )
})

test('expected Web migrations are read from the current release', async () => {
  const migrationPaths = []
  const diagnosis = await collectWebRuntimeDiagnosis(makeActiveRuntime({
    readdirSyncImpl(path) {
      migrationPaths.push(path)
      return [
        { name: '20260824200000_postgresql_baseline', isDirectory: () => true },
      ]
    },
  }))
  assert.equal(diagnosis.processCwdMatchesCurrentRelease, true)
  assert.deepEqual(migrationPaths, [`${CURRENT_RELEASE_PATH}/apps/web/prisma/migrations`])
})

test('database connection failure is a safe diagnostic failure', async () => {
  await assert.rejects(
    collectWebRuntimeDiagnosis(makeActiveRuntime({
      client: {
        async connect() { throw new Error(`connection failed for ${DATABASE_URL}`) },
        async end() {},
        async query() { throw new Error('unreachable') },
      },
    })),
    (error) => {
      expectDiagnosticError(error, 'DATABASE_UNAVAILABLE')
      return true
    },
  )
})
