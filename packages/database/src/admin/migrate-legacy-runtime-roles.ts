import { migrateLegacyRuntimeRoles } from './bootstrap-runtime-roles.js'
import { loadLocalEnvironment } from './load-local-environment.js'

loadLocalEnvironment()

const legacyDatabaseUrl = process.env.LEGACY_DATABASE_URL
const bootstrapDatabaseUrl = process.env.DATABASE_BOOTSTRAP_URL
const bootstrapPassword = process.env.AIVOYA_BOOTSTRAP_PASSWORD
const migratorPassword = process.env.AIVOYA_MIGRATOR_PASSWORD
const appPassword = process.env.AIVOYA_APP_PASSWORD
const workerPassword = process.env.AIVOYA_WORKER_PASSWORD

if (!legacyDatabaseUrl || !bootstrapDatabaseUrl || !bootstrapPassword || !migratorPassword || !appPassword || !workerPassword) {
  throw new Error('LEGACY_DATABASE_URL, DATABASE_BOOTSTRAP_URL, AIVOYA_BOOTSTRAP_PASSWORD, AIVOYA_MIGRATOR_PASSWORD, AIVOYA_APP_PASSWORD, and AIVOYA_WORKER_PASSWORD are required')
}

await migrateLegacyRuntimeRoles({
  environment: process.env.APP_ENV,
  legacyDatabaseUrl,
  bootstrapDatabaseUrl,
  bootstrapPassword,
  migratorPassword,
  appPassword,
  workerPassword,
})
