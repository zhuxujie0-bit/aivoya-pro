import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'
import { basename, join, resolve } from 'node:path'

const WORKER_ROLE_NAMES = ['processors', 'outbox', 'reconciler']
export const SHARED_PROVIDER_CONFIG_PATH = '/opt/aivoya/shared/.env'
export const CURRENT_RELEASE_PATH = '/opt/aivoya/current'
const WORKER_ENV_NAMES = [
  'DATABASE_URL',
  'REDIS_URL',
  'WORKER_ROLES',
  'BULLMQ_PREFIX',
  'AIVOYA_WORKER_PASSWORD',
  'CONTENT_ASSET_REQUIRE_PROVIDER',
  'OPENAI_API_KEY',
  'PRODUCT_VISION_API_KEY',
  'PRODUCT_VISION_MODEL',
]
const STRINGBOOL_TRUTHY_VALUES = new Set(['true', '1', 'yes', 'on', 'y', 'enabled'])
const DEFAULT_TARGET_PORTS = new Map([
  ['postgresql:', '5432'],
  ['redis:', '6379'],
  ['rediss:', '6379'],
])
const EMPTY_RUNTIME_PROBES = {
  databaseTargetMatchesShared: false,
  redisTargetMatchesShared: false,
  bullmqPrefixMatchesShared: false,
  processCwdMatchesCurrentRelease: false,
  processReleaseMatchesCurrentRelease: false,
  commandTargetsCanonicalWorker: false,
}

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

function withRuntimeProbes(diagnosis, probes = EMPTY_RUNTIME_PROBES) {
  return { ...diagnosis, ...probes }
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

function canonicalTargetUrl(value) {
  if (!isConfigured(value)) return null
  try {
    const url = new URL(value)
    const effectivePort = url.port || DEFAULT_TARGET_PORTS.get(url.protocol) || ''
    const query = [...url.searchParams.entries()]
      .sort(([leftKey, leftValue], [rightKey, rightValue]) => (
        leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue)
      ))
    return JSON.stringify([
      url.protocol,
      url.hostname.toLowerCase(),
      effectivePort,
      url.pathname,
      query,
    ])
  } catch {
    return null
  }
}

export function parseWorkerTargetUrl(activeValue, sharedValue) {
  const active = canonicalTargetUrl(activeValue)
  const shared = canonicalTargetUrl(sharedValue)
  return active !== null && shared !== null && active === shared
}

function hasWorkerWorkspaceArgs(args, index) {
  return (args.length === index + 2 && args[index] === '--workspace'
    && args[index + 1] === '@aivoya/worker')
    || (args.length === index + 1 && args[index] === '--workspace=@aivoya/worker')
}

export function parseCanonicalWorkerCommand(value) {
  const source = Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '')
  const args = source.endsWith('\0') ? source.slice(0, -1).split('\0') : source.split('\0')
  if (args.length < 2) return false
  if (args.some((arg) => arg.length === 0)) return false

  const executable = basename(args[0])
  if (executable === 'node') {
    if (args.length === 2
      && (args[1] === 'dist/main.js' || args[1].endsWith('/apps/worker/dist/main.js'))) return true
    if (args[1] !== 'npm-cli.js' && !args[1].endsWith('/npm-cli.js')) return false
    return (args[2] === 'start' && hasWorkerWorkspaceArgs(args, 3))
      || (args[2] === 'run' && args[3] === 'start' && hasWorkerWorkspaceArgs(args, 4))
  }
  if (executable !== 'npm') return false
  return (args[1] === 'start' && hasWorkerWorkspaceArgs(args, 2))
    || (args[1] === 'run' && args[2] === 'start' && hasWorkerWorkspaceArgs(args, 3))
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

export function parseSharedWorkerEnvironment(value) {
  const source = Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '')
  return parseEnv(source)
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
  return withRuntimeProbes(buildWorkerRuntimeDiagnosis({ serviceActive, env: {} }))
}

function readStrictReleaseCommit(readFileSyncImpl, releasePath) {
  const marker = String(readFileSyncImpl(join(releasePath, '.release-commit'), 'utf8')).trim()
  return /^[0-9a-f]{40}$/u.test(marker) ? marker : null
}

function collectRuntimeProbes({ pid, processEnv, sharedEnv, readFileSyncImpl, realpathSyncImpl }) {
  const processCwd = realpathSyncImpl(`/proc/${pid}/cwd`)
  const currentRelease = realpathSyncImpl(CURRENT_RELEASE_PATH)
  const processReleaseCommit = readStrictReleaseCommit(readFileSyncImpl, processCwd)
  const currentReleaseCommit = readStrictReleaseCommit(readFileSyncImpl, currentRelease)

  return {
    databaseTargetMatchesShared: parseWorkerTargetUrl(processEnv.DATABASE_URL, sharedEnv.DATABASE_URL),
    redisTargetMatchesShared: parseWorkerTargetUrl(processEnv.REDIS_URL, sharedEnv.REDIS_URL),
    bullmqPrefixMatchesShared: isConfigured(processEnv.BULLMQ_PREFIX)
      && isConfigured(sharedEnv.BULLMQ_PREFIX)
      && processEnv.BULLMQ_PREFIX === sharedEnv.BULLMQ_PREFIX,
    processCwdMatchesCurrentRelease: processCwd === currentRelease,
    processReleaseMatchesCurrentRelease: processReleaseCommit !== null
      && processReleaseCommit === currentReleaseCommit,
    commandTargetsCanonicalWorker: parseCanonicalWorkerCommand(
      readFileSyncImpl(`/proc/${pid}/cmdline`),
    ),
  }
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
  realpathSyncImpl = realpathSync,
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

  let processEnv
  try {
    processEnv = parseWorkerProcessEnvironment(readFileSyncImpl(`/proc/${pid}/environ`))
  } catch {
    return emptyWorkerRuntimeDiagnosis(true)
  }

  const diagnosis = buildWorkerRuntimeDiagnosis({ serviceActive: true, env: processEnv })
  try {
    const sharedEnv = parseSharedWorkerEnvironment(
      readFileSyncImpl(SHARED_PROVIDER_CONFIG_PATH, 'utf8'),
    )
    const probes = collectRuntimeProbes({
      pid,
      processEnv,
      sharedEnv,
      readFileSyncImpl,
      realpathSyncImpl,
    })
    return withRuntimeProbes(diagnosis, probes)
  } catch {
    return withRuntimeProbes(diagnosis)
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
