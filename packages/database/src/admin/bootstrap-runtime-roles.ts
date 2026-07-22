import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'

export interface RuntimeRoleBootstrapOptions {
  readonly databaseUrl: string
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

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const databaseUrl = process.env.DATABASE_BOOTSTRAP_URL
  const migratorPassword = process.env.AIVOYA_MIGRATOR_PASSWORD
  const appPassword = process.env.AIVOYA_APP_PASSWORD
  const workerPassword = process.env.AIVOYA_WORKER_PASSWORD
  if (!databaseUrl || !migratorPassword || !appPassword || !workerPassword) {
    throw new Error('DATABASE_BOOTSTRAP_URL, AIVOYA_MIGRATOR_PASSWORD, AIVOYA_APP_PASSWORD, and AIVOYA_WORKER_PASSWORD are required; migrate non-empty legacy volumes manually before using this command')
  }
  await bootstrapRuntimeRoles({ databaseUrl, migratorPassword, appPassword, workerPassword })
}
