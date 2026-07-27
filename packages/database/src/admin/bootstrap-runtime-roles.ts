import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import { loadLocalEnvironment } from './load-local-environment.js'

export interface RuntimeRoleBootstrapOptions {
  readonly databaseUrl: string
  readonly migratorPassword: string
  readonly appPassword: string
  readonly workerPassword: string
}

export interface LegacyRuntimeRoleMigrationOptions {
  readonly environment: string | undefined
  readonly legacyDatabaseUrl: string
  readonly bootstrapDatabaseUrl: string
  readonly bootstrapPassword: string
  readonly migratorPassword: string
  readonly appPassword: string
  readonly workerPassword: string
}

const bootstrapSqlUrl = new URL('../../../../infra/postgres/bootstrap-runtime-roles.sql', import.meta.url)

export async function bootstrapRuntimeRoles(options: RuntimeRoleBootstrapOptions): Promise<void> {
  const client = new Client({ connectionString: options.databaseUrl })
  await client.connect()
  try {
    await client.query("SELECT set_config('aivoya.bootstrap_migrator_password', $1, false)", [options.migratorPassword])
    await client.query("SELECT set_config('aivoya.bootstrap_app_password', $1, false)", [options.appPassword])
    await client.query("SELECT set_config('aivoya.bootstrap_worker_password', $1, false)", [options.workerPassword])
    await client.query(await readFile(bootstrapSqlUrl, 'utf8'))
  } finally {
    await client.end()
  }
}

/**
 * Performs the one-time, local-only transition from the old initdb bootstrap
 * migrator. PostgreSQL requires that original role to remain a superuser, so
 * the transition renames it to aivoya_bootstrap and recreates migrator with
 * the canonical non-superuser attributes.
 */
export async function migrateLegacyRuntimeRoles(options: LegacyRuntimeRoleMigrationOptions): Promise<void> {
  const legacyUrl = assertDevelopmentLoopbackUrl(options.legacyDatabaseUrl, options.environment, 'LEGACY_DATABASE_URL')
  const bootstrapUrl = assertDevelopmentLoopbackUrl(options.bootstrapDatabaseUrl, options.environment, 'DATABASE_BOOTSTRAP_URL')
  if (decodeURIComponent(legacyUrl.username) !== 'aivoya_migrator') {
    throw new Error('LEGACY_DATABASE_URL must authenticate as aivoya_migrator')
  }
  if (decodeURIComponent(bootstrapUrl.username) !== 'aivoya_bootstrap') {
    throw new Error('DATABASE_BOOTSTRAP_URL must authenticate as aivoya_bootstrap')
  }

  const canonicalOptions = {
    databaseUrl: bootstrapUrl.toString(),
    migratorPassword: options.migratorPassword,
    appPassword: options.appPassword,
    workerPassword: options.workerPassword,
  }
  if (await canConnect(bootstrapUrl.toString())) {
    await bootstrapRuntimeRoles(canonicalOptions)
    return
  }

  const legacyClient = new Client({ connectionString: legacyUrl.toString() })
  await legacyClient.connect()
  const transitionRole = `aivoya_legacy_transition_${randomBytes(8).toString('hex')}`
  const transitionPassword = randomBytes(24).toString('base64url')
  try {
    const result = await legacyClient.query<{ current_user: string; rolsuper: boolean }>(`
      SELECT current_user, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS rolsuper
    `)
    const current = result.rows[0]
    if (current?.current_user !== 'aivoya_migrator') {
      throw new Error('LEGACY_DATABASE_URL must resolve to aivoya_migrator')
    }
    if (current.rolsuper) {
      await legacyClient.query(`CREATE ROLE ${quoteIdentifier(transitionRole)} LOGIN SUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD ${quoteLiteral(transitionPassword)}`)
    } else {
      throw new Error('LEGACY_DATABASE_URL is no longer a superuser and DATABASE_BOOTSTRAP_URL could not authenticate')
    }
  } finally {
    await legacyClient.end()
  }

  let renamedBootstrapUser = false
  const transitionUrl = withCredentials(legacyUrl.toString(), transitionRole, transitionPassword)
  const transitionClient = new Client({ connectionString: transitionUrl })
  await transitionClient.connect()
  try {
    await transitionClient.query('ALTER ROLE aivoya_migrator RENAME TO aivoya_bootstrap')
    // This session stays authenticated after NOLOGIN. If canonical bootstrap
    // fails, the temporary superuser cannot be used for a new login.
    await transitionClient.query(`ALTER ROLE ${quoteIdentifier(transitionRole)} NOLOGIN`)
    await transitionClient.query(`ALTER ROLE aivoya_bootstrap LOGIN SUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION INHERIT PASSWORD ${quoteLiteral(options.bootstrapPassword)}`)
    renamedBootstrapUser = true
  } finally {
    await transitionClient.end()
  }

  try {
    await bootstrapRuntimeRoles(canonicalOptions)
  } finally {
    const cleanupUrl = renamedBootstrapUser ? bootstrapUrl.toString() : legacyUrl.toString()
    const cleanupClient = new Client({ connectionString: cleanupUrl })
    await cleanupClient.connect()
    try {
      await cleanupClient.query(`DROP ROLE IF EXISTS ${quoteIdentifier(transitionRole)}`)
    } finally {
      await cleanupClient.end()
    }
  }
}

function withCredentials(databaseUrl: string, username: string, password: string): string {
  const url = new URL(databaseUrl)
  url.username = username
  url.password = password
  return url.toString()
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`
}

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

async function canConnect(databaseUrl: string): Promise<boolean> {
  const client = new Client({ connectionString: databaseUrl })
  try {
    await client.connect()
    return true
  } catch {
    return false
  } finally {
    await client.end().catch(() => undefined)
  }
}

function assertDevelopmentLoopbackUrl(value: string, environment: string | undefined, name: string): URL {
  if (environment !== 'development') {
    throw new Error('Legacy runtime-role migration is restricted to APP_ENV=development')
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${name} must be a valid PostgreSQL URL`)
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Error(`${name} must use the PostgreSQL protocol`)
  }
  if (!new Set(['127.0.0.1', 'localhost', '[::1]']).has(url.hostname)) {
    throw new Error(`${name} must target a loopback host; remote and production databases are forbidden`)
  }
  if (url.pathname !== '/aivoya') {
    throw new Error(`${name} must target the aivoya database`)
  }
  return url
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  loadLocalEnvironment()
  const databaseUrl = process.env.DATABASE_BOOTSTRAP_URL
  const migratorPassword = process.env.AIVOYA_MIGRATOR_PASSWORD
  const appPassword = process.env.AIVOYA_APP_PASSWORD
  const workerPassword = process.env.AIVOYA_WORKER_PASSWORD
  if (!databaseUrl || !migratorPassword || !appPassword || !workerPassword) {
    throw new Error('DATABASE_BOOTSTRAP_URL, AIVOYA_MIGRATOR_PASSWORD, AIVOYA_APP_PASSWORD, and AIVOYA_WORKER_PASSWORD are required; migrate non-empty legacy volumes manually before using this command')
  }
  await bootstrapRuntimeRoles({ databaseUrl, migratorPassword, appPassword, workerPassword })
}
