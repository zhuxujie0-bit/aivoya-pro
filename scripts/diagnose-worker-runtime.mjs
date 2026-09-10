import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'
import { basename, join, resolve } from 'node:path'

const WORKER_ROLE_NAMES = ['processors', 'outbox', 'reconciler']
export const SHARED_PROVIDER_CONFIG_PATH = '/opt/aivoya/shared/.env'
export const CURRENT_RELEASE_PATH = '/opt/aivoya/current'
const WORKER_SYSTEMD_UNIT = 'aivoya-worker.service'
const SYSTEMD_DIAGNOSIS_PROPERTIES = [
  'Restart',
  'NRestarts',
  'Result',
  'ExecMainCode',
  'ExecMainStatus',
]
const SYSTEMD_RESULT_VALUES = new Set([
  'success',
  'protocol',
  'timeout',
  'watchdog',
  'exit-code',
  'signal',
  'core-dump',
  'start-limit-hit',
  'resources',
  'oom-kill',
])
const SYSTEMD_RESTART_VALUES = new Set([
  'always',
  'on-success',
  'on-failure',
  'on-abnormal',
  'on-watchdog',
  'on-abort',
  'debug',
])
const LIFECYCLE_CODES = new Set([
  'PROCESS_UNCAUGHT_EXCEPTION',
  'PROCESS_UNHANDLED_REJECTION',
  'WORKER_STARTUP_FAILURE',
  'WORKER_SHUTDOWN_FAILURE',
  'WORKER_TERMINAL_FAILURE',
  'UPLOAD_MAINTENANCE_FAILURE',
  'WORKER_DEPENDENCIES_UNAVAILABLE',
  'WORKER_DEPENDENCY_TIMEOUT',
  'WORKER_POSTGRES_UNAVAILABLE',
  'WORKER_REDIS_UNAVAILABLE',
  'WORKER_BULLMQ_STARTUP_FAILED',
  'WORKER_ROLES_STARTUP_FAILED',
  'WORKER_WORKLOAD_STARTUP_FAILED',
  'WORKER_CONFIG_INVALID',
])
const COMMAND_TIMEOUT_MS = 5000
const COMMAND_MAX_BUFFER_BYTES = 64 * 1024
const MAX_LIFECYCLE_COUNT = 100
const WORKER_ENV_NAMES = [
  'DATABASE_URL',
  'REDIS_URL',
  'WORKER_ROLES',
  'BULLMQ_PREFIX',
  'AIVOYA_WORKER_PASSWORD',
  'CONTENT_ASSET_REQUIRE_PROVIDER',
  'OPENAI_API_KEY',
  'LLM_BASE_URL',
  'LLM_API_KEY',
  'LLM_MODEL',
  'PRODUCT_VISION_API_KEY',
  'PRODUCT_VISION_MODEL',
  'OPENAI_IMAGE_PROXY_URL',
  'HTTPS_PROXY',
  'HTTP_PROXY',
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

const EMPTY_SYSTEMD_DIAGNOSIS = {
  restartPolicyEnabled: false,
  nRestarts: null,
  result: 'UNKNOWN',
  execMainCode: null,
  execMainStatus: null,
}

function parseStringBoolTruthy(value) {
  return typeof value === 'string' && STRINGBOOL_TRUTHY_VALUES.has(value.toLowerCase())
}

function isConfigured(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function allConfigured(env, names) {
  return names.every((name) => isConfigured(env[name]))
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

function commandTargetsRelease(value, releasePath) {
  const source = Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '')
  const args = source.endsWith('\0') ? source.slice(0, -1).split('\0') : source.split('\0')
  if (!parseCanonicalWorkerCommand(source)) return false
  if (args[0] && basename(args[0]) === 'node') {
    const script = args[1]
    if (script === 'dist/main.js') return true
    if (typeof script === 'string' && script.endsWith('/apps/worker/dist/main.js')) {
      return script === `${CURRENT_RELEASE_PATH}/apps/worker/dist/main.js`
        || script === `${releasePath}/apps/worker/dist/main.js`
    }
  }
  return true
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
    llmBaseUrlConfigured: isConfigured(env.LLM_BASE_URL),
    llmKeyConfigured: isConfigured(env.LLM_API_KEY),
    llmModelIsLuna: isConfigured(env.LLM_MODEL) && /luna/iu.test(env.LLM_MODEL),
    productVisionKeyConfigured: isConfigured(env.PRODUCT_VISION_API_KEY),
    productVisionModelConfigured: isConfigured(env.PRODUCT_VISION_MODEL),
    /*
      出网代理此前完全不在诊断里，于是"云端是直连还是走代理"这个事实没有任何手段能回答。
      它决定的东西不小：Node 内建 fetch 不读代理环境变量，需要代理的部署里
      任何没挂 dispatcher 的调用都会直接 fetch failed，而失败常被吞掉。
      只报是否配置和主机名，不报凭据——代理 URL 里可能带用户名密码。
    */
    outboundProxyConfigured: isConfigured(env.OPENAI_IMAGE_PROXY_URL)
      || isConfigured(env.HTTPS_PROXY)
      || isConfigured(env.HTTP_PROXY),
    outboundProxyHost: proxyHost(env.OPENAI_IMAGE_PROXY_URL || env.HTTPS_PROXY || env.HTTP_PROXY),
  }
}

/** 代理 URL 可能带凭据（http://user:pass@host:port），只取主机和端口。 */
function proxyHost(value) {
  if (!isConfigured(value)) return null
  try {
    const url = new URL(value.trim())
    return url.port ? `${url.hostname}:${url.port}` : url.hostname
  } catch {
    return 'unparseable'
  }
}

export function buildSharedProviderConfigDiagnosis({ env = process.env, loadEnvFile = defaultLoadEnvFile } = {}) {
  loadEnvFile(SHARED_PROVIDER_CONFIG_PATH, env)
  const diagnosis = buildWorkerRuntimeDiagnosis({ serviceActive: false, env })
  return {
    source: 'shared-provider-config',
    appEnvProduction: env.APP_ENV === 'production',
    phaseOneEnabled: parseStringBoolTruthy(env.PHASE_ONE_ENABLED),
    coreRuntimeConfigured: allConfigured(env, ['DATABASE_URL', 'REDIS_URL', 'WEB_ORIGIN']),
    storageConfigured: allConfigured(env, [
      'S3_ENDPOINT', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_BUCKET',
    ]),
    storagePublicEndpointConfigured: isConfigured(env.S3_PUBLIC_ENDPOINT),
    contentAssetRequireProvider: diagnosis.contentAssetRequireProvider,
    openAiKeyConfigured: diagnosis.openAiKeyConfigured,
    llmBaseUrlConfigured: diagnosis.llmBaseUrlConfigured,
    llmKeyConfigured: diagnosis.llmKeyConfigured,
    llmModelIsLuna: diagnosis.llmModelIsLuna,
    productVisionKeyConfigured: diagnosis.productVisionKeyConfigured,
    outboundProxyConfigured: diagnosis.outboundProxyConfigured,
    outboundProxyHost: diagnosis.outboundProxyHost,
    productVisionModelConfigured: diagnosis.productVisionModelConfigured,
    digitalHumanConfigured: diagnosis.llmBaseUrlConfigured
      && diagnosis.llmKeyConfigured
      && diagnosis.llmModelIsLuna
      && allConfigured(env, [
        'DIGITAL_HUMAN_LLM_PROFILE_VERSION', 'HEYGEN_API_KEY', 'HEYGEN_VOICE_ID',
        'HEYGEN_AVATAR_IMAGE_URL', 'HEYGEN_CDN_HOST_ALLOWLIST',
      ]),
    aivoMediaConfigured: allConfigured(env, [
      'AIVO_API_BASE_URL', 'AIVO_SERVICE_TOKEN', 'S3_PUBLIC_ENDPOINT',
      'AIVO_PUBLIC_MEDIA_INPUT_HOSTS', 'AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS',
    ]),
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

function emptySystemdDiagnosis() {
  return { ...EMPTY_SYSTEMD_DIAGNOSIS }
}

function parseSafeInteger(value, { nonNegative = false } = {}) {
  const source = typeof value === 'number' ? String(value) : String(value ?? '').trim()
  const pattern = nonNegative ? /^\+?[0-9]+$/u : /^[+-]?[0-9]+$/u
  if (!pattern.test(source)) return null
  const parsed = Number(source)
  if (!Number.isSafeInteger(parsed) || (nonNegative && parsed < 0)) return null
  return parsed
}

export function parseSystemdServiceProperties(value) {
  const source = Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '')
  const properties = {}
  for (const line of source.split('\n')) {
    const normalizedLine = line.endsWith('\r') ? line.slice(0, -1) : line
    const separator = normalizedLine.indexOf('=')
    if (separator <= 0) continue
    const name = normalizedLine.slice(0, separator)
    if (!SYSTEMD_DIAGNOSIS_PROPERTIES.includes(name)) continue
    properties[name] = normalizedLine.slice(separator + 1).trim()
  }
  return {
    restartPolicyEnabled: SYSTEMD_RESTART_VALUES.has(properties.Restart),
    nRestarts: parseSafeInteger(properties.NRestarts, { nonNegative: true }),
    result: SYSTEMD_RESULT_VALUES.has(properties.Result) ? properties.Result : 'UNKNOWN',
    execMainCode: parseSafeInteger(properties.ExecMainCode),
    execMainStatus: parseSafeInteger(properties.ExecMainStatus),
  }
}

export function parseLifecycleCodes(value) {
  const source = Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '')
  const counts = new Map()
  for (const sourceLine of source.split('\n')) {
    const line = sourceLine.endsWith('\r') ? sourceLine.slice(0, -1) : sourceLine
    const codes = new Set()
    if (line === 'WORKER_STARTUP_FAILURE') {
      codes.add(line)
    } else {
      try {
        const record = JSON.parse(line)
        if (record !== null && typeof record === 'object' && !Array.isArray(record)) {
          for (const property of ['code', 'safeCode']) {
            const code = record[property]
            if (typeof code === 'string' && LIFECYCLE_CODES.has(code)) codes.add(code)
          }
        }
      } catch {
        // Journal lines are untrusted input; malformed records are ignored.
      }
    }
    for (const code of codes) {
      const current = counts.get(code) ?? 0
      if (current < MAX_LIFECYCLE_COUNT) counts.set(code, current + 1)
    }
  }
  return [...counts.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([code, count]) => ({ code, count }))
}

function commandOptions() {
  return {
    encoding: 'utf8',
    maxBuffer: COMMAND_MAX_BUFFER_BYTES,
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: COMMAND_TIMEOUT_MS,
  }
}

function readSystemdServiceDiagnosis(execFileSyncImpl) {
  try {
    const output = execFileSyncImpl(
      'systemctl',
      ['show', '--property', SYSTEMD_DIAGNOSIS_PROPERTIES.join(','), WORKER_SYSTEMD_UNIT],
      commandOptions(),
    )
    return parseSystemdServiceProperties(output)
  } catch {
    return emptySystemdDiagnosis()
  }
}

function readWorkerLifecycleCodes(execFileSyncImpl) {
  try {
    const output = execFileSyncImpl(
      'journalctl',
      ['-u', WORKER_SYSTEMD_UNIT, '-n', '100', '--no-pager', '-o', 'cat'],
      commandOptions(),
    )
    return parseLifecycleCodes(output)
  } catch {
    return []
  }
}

function emptyWorkerRuntimeDiagnosis(serviceActive, evidence = {}) {
  return {
    ...withRuntimeProbes(buildWorkerRuntimeDiagnosis({ serviceActive, env: {} })),
    systemd: evidence.systemd ?? emptySystemdDiagnosis(),
    lifecycleCodes: evidence.lifecycleCodes ?? [],
  }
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
    commandTargetsCanonicalWorker: commandTargetsRelease(
      readFileSyncImpl(`/proc/${pid}/cmdline`),
      currentRelease,
    ),
  }
}

export function readWorkerServiceActive(execFileSyncImpl = execFileSync) {
  try {
    execFileSyncImpl('systemctl', ['is-active', '--quiet', WORKER_SYSTEMD_UNIT], {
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
  const evidence = {
    systemd: readSystemdServiceDiagnosis(execFileSyncImpl),
    lifecycleCodes: readWorkerLifecycleCodes(execFileSyncImpl),
  }
  if (!serviceActive) return emptyWorkerRuntimeDiagnosis(false, evidence)

  let pid
  try {
    const output = execFileSyncImpl(
      'systemctl',
      ['show', '--property', 'MainPID', '--value', WORKER_SYSTEMD_UNIT],
      commandOptions(),
    )
    const candidate = String(output).trim()
    if (!/^[1-9][0-9]*$/.test(candidate)) return emptyWorkerRuntimeDiagnosis(true, evidence)
    pid = candidate
  } catch {
    return emptyWorkerRuntimeDiagnosis(true, evidence)
  }

  let processEnv
  try {
    processEnv = parseWorkerProcessEnvironment(readFileSyncImpl(`/proc/${pid}/environ`))
  } catch {
    return emptyWorkerRuntimeDiagnosis(true, evidence)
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
    return {
      ...withRuntimeProbes(diagnosis, probes),
      systemd: evidence.systemd,
      lifecycleCodes: evidence.lifecycleCodes,
    }
  } catch {
    return {
      ...withRuntimeProbes(diagnosis),
      systemd: evidence.systemd,
      lifecycleCodes: evidence.lifecycleCodes,
    }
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
