import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import {
  collectWebRuntimeDiagnosis,
  CURRENT_RELEASE_PATH,
  diagnoseWebDatabaseWithClient,
  parseWebTargetUrl,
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
