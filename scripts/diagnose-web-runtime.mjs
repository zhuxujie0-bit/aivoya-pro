import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'

// Keep aligned with diagnose-worker-runtime.mjs: both diagnose the deployed current release.
export const CURRENT_RELEASE_PATH = '/opt/aivoya/current'
export const WEB_SYSTEMD_UNIT = 'aivoya-web-runtime.service'
export const WEB_BASELINE_TABLE = 'SearchJob'

const COMMAND_TIMEOUT_MS = 5000
const COMMAND_MAX_BUFFER_BYTES = 64 * 1024
const DEFAULT_POSTGRES_PORT = '5432'
const SAFE_DATABASE_NAME_RE = /^[A-Za-z0-9_.$-]+$/u
const SAFE_MIGRATION_NAME_RE = /^[0-9]{14}_[A-Za-z0-9][A-Za-z0-9_-]*$/u
const SAFE_ROLE_RE = /^[A-Za-z0-9_.$-]+$/u

export class WebRuntimeDiagnosisError extends Error {
  constructor(code) {
    super(code)
    this.name = 'WebRuntimeDiagnosisError'
    this.code = code
  }
}

function fail(code) {
  throw new WebRuntimeDiagnosisError(code)
}

function commandOptions() {
  return {
    encoding: 'utf8',
    maxBuffer: COMMAND_MAX_BUFFER_BYTES,
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: COMMAND_TIMEOUT_MS,
  }
}

function isValidDatabaseName(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 63
    && SAFE_DATABASE_NAME_RE.test(value)
}

function isValidMigrationName(value) {
  return typeof value === 'string'
    && value.length <= 200
    && SAFE_MIGRATION_NAME_RE.test(value)
}

function safeRole(value) {
  return typeof value === 'string' && SAFE_ROLE_RE.test(value) ? value : 'UNKNOWN'
}

function safeMigration(value) {
  return isValidMigrationName(value) ? value : null
}

function parseNonNegativeInteger(value) {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isSafeInteger(number) && number >= 0 ? number : null
}

function parseBoolean(value) {
  if (value === true || value === false) return value
  if (value === 't' || value === 'true' || value === 1 || value === '1') return true
  if (value === 'f' || value === 'false' || value === 0 || value === '0') return false
  return null
}

export function parseWebProcessEnvironment(value) {
  const source = Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '')
  for (const entry of source.split('\0')) {
    const separator = entry.indexOf('=')
    if (separator <= 0 || entry.slice(0, separator) !== 'DATABASE_URL') continue
    return { DATABASE_URL: entry.slice(separator + 1) }
  }
  return {}
}

export function buildWebTargetFingerprint({ hostHash, port, databaseName }) {
  if (!/^[a-f0-9]{64}$/u.test(hostHash) || !/^\d{1,5}$/u.test(String(port))) return null
  if (!isValidDatabaseName(databaseName)) return null
  return `host-sha256:${hostHash};port=${port};database=${databaseName}`
}

function normalizeWebTargetHost(hostname) {
  const normalized = hostname.toLowerCase()
  const loopbackCandidate = normalized
    .replace(/\.+$/u, '')
    .replace(/^\[(.*)\]$/u, '$1')
  if (new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0']).has(loopbackCandidate)) {
    return '127.0.0.1'
  }
  return normalized
}

export function parseWebTargetUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'postgresql:') return null
    if (url.hostname === '') return null
    const databaseName = decodeURIComponent(url.pathname.replace(/^\//u, ''))
    if (!isValidDatabaseName(databaseName)) return null
    const port = url.port || DEFAULT_POSTGRES_PORT
    if (!/^\d{1,5}$/u.test(port) || Number(port) < 1 || Number(port) > 65535) return null
    const hostHash = createHash('sha256')
      .update(normalizeWebTargetHost(url.hostname), 'utf8')
      .digest('hex')
    const targetFingerprint = buildWebTargetFingerprint({ hostHash, port, databaseName })
    if (targetFingerprint === null) return null
    return { databaseName, port, hostHash, targetFingerprint }
  } catch {
    return null
  }
}

export function readWebServiceActive(execFileSyncImpl = execFileSync) {
  try {
    execFileSyncImpl('systemctl', ['is-active', '--quiet', WEB_SYSTEMD_UNIT], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function readWebMainPid(execFileSyncImpl) {
  try {
    const output = execFileSyncImpl(
      'systemctl',
      ['show', '--property', 'MainPID', '--value', WEB_SYSTEMD_UNIT],
      commandOptions(),
    )
    const candidate = String(output).trim()
    if (!/^[1-9][0-9]*$/u.test(candidate)) fail('MAIN_PID_INVALID')
    return candidate
  } catch (error) {
    if (error instanceof WebRuntimeDiagnosisError) throw error
    fail('MAIN_PID_INVALID')
  }
}

function readStrictReleaseCommit(readFileSyncImpl, releasePath) {
  try {
    const marker = String(readFileSyncImpl(join(releasePath, '.release-commit'), 'utf8')).trim()
    if (/^[0-9a-f]{40}$/u.test(marker)) return marker
  } catch {
    // A missing or malformed marker is a failed identity check.
  }
  fail('RELEASE_MARKER_INVALID')
}

function readExpectedWebMigrations(readdirSyncImpl, releasePath) {
  try {
    const entries = readdirSyncImpl(join(releasePath, 'apps/web/prisma/migrations'), { withFileTypes: true })
    const names = entries
      .filter((entry) => entry?.isDirectory?.())
      .map((entry) => entry.name)
      .filter(isValidMigrationName)
      .sort()
    if (names.length === 0) fail('WEB_MIGRATIONS_UNAVAILABLE')
    return names
  } catch (error) {
    if (error instanceof WebRuntimeDiagnosisError) throw error
    fail('WEB_MIGRATIONS_UNAVAILABLE')
  }
}

function isPathWithinRelease(releasePath, candidatePath) {
  const relativePath = relative(releasePath, candidatePath)
  return relativePath === '' || (!relativePath.startsWith('..') && !isAbsolute(relativePath))
}

function defaultClientFactory(connectionString) {
  const requireFromRelease = createRequire(join(CURRENT_RELEASE_PATH, 'package.json'))
  const { Client } = requireFromRelease('pg')
  return new Client({ connectionString })
}

const IDENTITY_SQL = 'SELECT current_database() AS "databaseName", current_user AS "runtimeRole"'
const BASELINE_SQL = `SELECT EXISTS (
  SELECT 1
  FROM information_schema.tables
  WHERE table_schema = 'public' AND table_name = $1
) AS "webBaselinePresent"`
const MIGRATION_STATUS_SQL = `WITH expected_migrations(migration_name) AS (
  SELECT unnest($1::text[])
), migration_rows AS (
  SELECT migration_name,
    finished_at,
    finished_at IS NOT NULL AND rolled_back_at IS NULL AS applied,
    finished_at IS NULL AND rolled_back_at IS NULL AND logs IS NOT NULL AS failed
  FROM public._prisma_migrations
), migration_state AS (
  SELECT migration_name,
    bool_or(applied) AS applied,
    max(finished_at) FILTER (WHERE applied) AS last_applied_at
  FROM migration_rows
  GROUP BY migration_name
)
SELECT
  (SELECT migration_name
   FROM migration_state
   WHERE applied
   ORDER BY last_applied_at DESC, migration_name DESC
   LIMIT 1) AS "lastAppliedMigration",
  (SELECT COUNT(*)::int
   FROM expected_migrations expected
   LEFT JOIN migration_state state USING (migration_name)
   WHERE state.migration_name IS NULL OR NOT state.applied)
    AS "pendingMigrationCount",
  (SELECT COUNT(*)::int FROM migration_rows WHERE failed) AS "failedMigrationCount"`

export async function readWebMigrationStatusWithClient(client, expectedMigrations) {
  if (client === null || typeof client?.query !== 'function'
    || !Array.isArray(expectedMigrations)
    || !expectedMigrations.every(isValidMigrationName)) {
    fail('MIGRATION_STATUS_INPUT_INVALID')
  }

  const migrationResult = await client.query(MIGRATION_STATUS_SQL, [expectedMigrations])
  const migrationStatus = migrationResult.rows?.[0]
  const pendingMigrationCount = parseNonNegativeInteger(migrationStatus?.pendingMigrationCount)
  const failedMigrationCount = parseNonNegativeInteger(migrationStatus?.failedMigrationCount)
  if (pendingMigrationCount === null || failedMigrationCount === null) {
    fail('MIGRATION_STATUS_INVALID')
  }
  return {
    lastAppliedMigration: safeMigration(migrationStatus?.lastAppliedMigration),
    pendingMigrationCount,
    failedMigrationCount,
  }
}

export async function diagnoseWebDatabaseWithClient(client, {
  databaseUrl,
  target,
  releaseCommit,
  expectedMigrations,
}) {
  if (typeof databaseUrl !== 'string' || target === null || !Array.isArray(expectedMigrations)) {
    fail('DIAGNOSTIC_INPUT_INVALID')
  }

  let connected = false
  let transactionStarted = false
  try {
    await client.connect()
    connected = true
    await client.query('BEGIN READ ONLY')
    transactionStarted = true

    const identityResult = await client.query(IDENTITY_SQL)
    const identity = identityResult.rows?.[0]
    const databaseName = identity?.databaseName
    if (!isValidDatabaseName(databaseName) || databaseName !== target.databaseName) {
      fail('DATABASE_TARGET_MISMATCH')
    }

    const baselineResult = await client.query(BASELINE_SQL, [WEB_BASELINE_TABLE])
    const webBaselinePresent = parseBoolean(baselineResult.rows?.[0]?.webBaselinePresent)
    if (webBaselinePresent !== true) fail('WEB_BASELINE_MISSING')

    const { lastAppliedMigration, pendingMigrationCount, failedMigrationCount } = await readWebMigrationStatusWithClient(
      client,
      expectedMigrations,
    )

    return {
      serviceActive: true,
      releaseCommit,
      targetFingerprint: target.targetFingerprint,
      databaseName,
      runtimeRole: safeRole(identity?.runtimeRole),
      webBaselinePresent,
      lastAppliedMigration,
      pendingMigrationCount,
      failedMigrationCount,
    }
  } catch (error) {
    if (error instanceof WebRuntimeDiagnosisError) throw error
    fail(connected ? 'DATABASE_QUERY_FAILED' : 'DATABASE_UNAVAILABLE')
  } finally {
    if (transactionStarted) await client.query('ROLLBACK').catch(() => undefined)
    if (connected) await client.end().catch(() => undefined)
  }
}

export async function collectWebRuntimeDiagnosis({
  execFileSyncImpl = execFileSync,
  readFileSyncImpl = readFileSync,
  readdirSyncImpl = readdirSync,
  realpathSyncImpl = realpathSync,
  clientFactory = defaultClientFactory,
} = {}) {
  if (!readWebServiceActive(execFileSyncImpl)) fail('SERVICE_INACTIVE')

  const pid = readWebMainPid(execFileSyncImpl)
  let processEnv
  try {
    processEnv = parseWebProcessEnvironment(readFileSyncImpl(`/proc/${pid}/environ`))
  } catch {
    fail('PROCESS_ENV_UNAVAILABLE')
  }

  const databaseUrl = processEnv.DATABASE_URL
  const target = parseWebTargetUrl(databaseUrl)
  if (target === null) {
    if (typeof databaseUrl === 'string' && databaseUrl.trim() !== '' && !databaseUrl.startsWith('postgresql:')) {
      fail('DATABASE_URL_NOT_POSTGRESQL')
    }
    fail('DATABASE_URL_INVALID')
  }

  let currentReleasePath
  try {
    currentReleasePath = realpathSyncImpl(CURRENT_RELEASE_PATH)
  } catch {
    fail('RELEASE_MARKER_INVALID')
  }
  const releaseCommit = readStrictReleaseCommit(readFileSyncImpl, currentReleasePath)
  const expectedMigrations = readExpectedWebMigrations(readdirSyncImpl, currentReleasePath)

  let processCwd = null
  try {
    processCwd = realpathSyncImpl(`/proc/${pid}/cwd`)
  } catch {
    // The process may exit while being diagnosed; cwd identity is informational.
  }

  let client
  try {
    client = clientFactory(databaseUrl)
  } catch {
    fail('DATABASE_UNAVAILABLE')
  }
  const diagnosis = await diagnoseWebDatabaseWithClient(client, {
    databaseUrl,
    target,
    releaseCommit,
    expectedMigrations,
  })
  return {
    ...diagnosis,
    processCwdMatchesCurrentRelease: processCwd !== null
      && isPathWithinRelease(currentReleasePath, processCwd),
  }
}

export async function main() {
  try {
    const diagnosis = await collectWebRuntimeDiagnosis()
    process.stdout.write(`${JSON.stringify(diagnosis)}\n`)
  } catch (error) {
    const errorCode = error instanceof WebRuntimeDiagnosisError ? error.code : 'DIAGNOSTIC_FAILED'
    process.stderr.write(`${JSON.stringify({ errorCode })}\n`)
    process.exitCode = 1
  }
}

if (import.meta.main) {
  await main()
}
