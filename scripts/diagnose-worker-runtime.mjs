import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const WORKER_ROLE_NAMES = ['processors', 'outbox', 'reconciler']
export const SHARED_PROVIDER_CONFIG_PATH = '/opt/aivoya/shared/.env'
const WORKER_ENV_NAMES = [
  'DATABASE_URL',
  'WORKER_ROLES',
  'BULLMQ_PREFIX',
  'AIVOYA_WORKER_PASSWORD',
  'CONTENT_ASSET_REQUIRE_PROVIDER',
  'OPENAI_API_KEY',
  'PRODUCT_VISION_API_KEY',
  'PRODUCT_VISION_MODEL',
]
const STRINGBOOL_TRUTHY_VALUES = new Set(['true', '1', 'yes', 'on', 'y', 'enabled'])

function parseStringBoolTruthy(value) {
  return typeof value === 'string' && STRINGBOOL_TRUTHY_VALUES.has(value.toLowerCase())
}

function isConfigured(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function defaultLoadEnvFile(path) {
  if (typeof process.loadEnvFile !== 'function') throw new Error('dotenv loader unavailable')
  process.loadEnvFile(path)
}

export function parseDatabaseRole(value) {
  if (typeof value !== 'string' || value.trim() === '') return false
  try {
    const url = new URL(value)
    if (url.protocol !== 'postgresql:') return false
    return decodeURIComponent(url.username) === 'aivoya_worker'
  } catch {
    return false
  }
}

export function parseWorkerRoles(value) {
  const configuredRoles = value === undefined ? WORKER_ROLE_NAMES.join(',') : value
  const selected = new Set(
    (typeof configuredRoles === 'string' ? configuredRoles : '')
      .split(',')
      .map((role) => role.trim())
      .filter(Boolean),
  )
  return Object.fromEntries(WORKER_ROLE_NAMES.map((role) => [role, selected.has(role)]))
}

export function buildWorkerRuntimeDiagnosis({ serviceActive, env = process.env }) {
  return {
    serviceActive: serviceActive === true,
    databaseRoleIsWorker: parseDatabaseRole(env.DATABASE_URL),
    workerPasswordConfigured: typeof env.AIVOYA_WORKER_PASSWORD === 'string'
      && env.AIVOYA_WORKER_PASSWORD.trim().length > 0,
    roles: parseWorkerRoles(env.WORKER_ROLES),
    bullmqPrefixConfigured: isConfigured(env.BULLMQ_PREFIX),
    contentAssetRequireProvider: parseStringBoolTruthy(env.CONTENT_ASSET_REQUIRE_PROVIDER),
    openAiKeyConfigured: isConfigured(env.OPENAI_API_KEY),
    productVisionKeyConfigured: isConfigured(env.PRODUCT_VISION_API_KEY),
    productVisionModelConfigured: isConfigured(env.PRODUCT_VISION_MODEL),
  }
}

export function buildSharedProviderConfigDiagnosis({ env = process.env, loadEnvFile = defaultLoadEnvFile } = {}) {
  loadEnvFile(SHARED_PROVIDER_CONFIG_PATH, env)
  const diagnosis = buildWorkerRuntimeDiagnosis({ serviceActive: false, env })
  return {
    source: 'shared-provider-config',
    contentAssetRequireProvider: diagnosis.contentAssetRequireProvider,
    openAiKeyConfigured: diagnosis.openAiKeyConfigured,
    productVisionKeyConfigured: diagnosis.productVisionKeyConfigured,
    productVisionModelConfigured: diagnosis.productVisionModelConfigured,
  }
}

export function parseWorkerProcessEnvironment(value) {
  const source = Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '')
  const parsed = {}
  for (const entry of source.split('\0')) {
    const separator = entry.indexOf('=')
    if (separator <= 0) continue
    const name = entry.slice(0, separator)
    if (!WORKER_ENV_NAMES.includes(name)) continue
    parsed[name] = entry.slice(separator + 1)
  }
  return parsed
}

function emptyWorkerRuntimeDiagnosis(serviceActive) {
  return buildWorkerRuntimeDiagnosis({ serviceActive, env: {} })
}

export function readWorkerServiceActive(execFileSyncImpl = execFileSync) {
  try {
    execFileSyncImpl('systemctl', ['is-active', '--quiet', 'aivoya-worker.service'], {
      stdio: 'ignore',
    })
    return true
  } catch {
    return false
  }
}

export function collectWorkerRuntimeDiagnosis({
  execFileSyncImpl = execFileSync,
  readFileSyncImpl = readFileSync,
} = {}) {
  const serviceActive = readWorkerServiceActive(execFileSyncImpl)
  if (!serviceActive) return emptyWorkerRuntimeDiagnosis(false)

  let pid
  try {
    const output = execFileSyncImpl(
      'systemctl',
      ['show', '--property', 'MainPID', '--value', 'aivoya-worker.service'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    )
    const candidate = String(output).trim()
    if (!/^[1-9][0-9]*$/.test(candidate)) return emptyWorkerRuntimeDiagnosis(true)
    pid = candidate
  } catch {
    return emptyWorkerRuntimeDiagnosis(true)
  }

  try {
    const processEnv = parseWorkerProcessEnvironment(readFileSyncImpl(`/proc/${pid}/environ`))
    return buildWorkerRuntimeDiagnosis({ serviceActive: true, env: processEnv })
  } catch {
    return emptyWorkerRuntimeDiagnosis(true)
  }
}

export function main() {
  let diagnosis
  if (process.argv[2] === '--shared-provider-config') {
    try {
      diagnosis = buildSharedProviderConfigDiagnosis()
    } catch {
      process.stderr.write('shared-provider-config unavailable\n')
      process.exitCode = 1
      return
    }
  } else {
    diagnosis = collectWorkerRuntimeDiagnosis()
  }
  process.stdout.write(`${JSON.stringify(diagnosis)}\n`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
