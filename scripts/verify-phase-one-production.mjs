import { access } from 'node:fs/promises'
import { Socket } from 'node:net'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const STORAGE_KEYS = [
  'S3_ENDPOINT',
  'S3_REGION',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'S3_BUCKET',
]
const LLM_KEYS = ['LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL']
const CONTENT_PROVIDER_KEYS = ['OPENAI_API_KEY']
const DIGITAL_HUMAN_KEYS = [
  'DIGITAL_HUMAN_LLM_PROFILE_VERSION',
  'HEYGEN_API_KEY',
  'HEYGEN_VOICE_ID',
  'HEYGEN_AVATAR_IMAGE_URL',
  'HEYGEN_CDN_HOST_ALLOWLIST',
]
const FACTORY_TOUR_KEYS = [
  'AIVO_API_BASE_URL',
  'AIVO_SERVICE_TOKEN',
  'S3_PUBLIC_ENDPOINT',
  'AIVO_PUBLIC_MEDIA_INPUT_HOSTS',
  'AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS',
]
const SUBJECT_PATHS = {
  config: 'packages/config/dist/index.js',
  registry: 'apps/worker/dist/processors/processor-registry.js',
  bootstrap: 'apps/api/dist/bootstrap.js',
  observability: 'packages/observability/dist/index.js',
  providers: 'packages/provider-sdk/dist/index.js',
}

function invariant(condition, label) {
  if (!condition) throw new Error(label)
}

export function createProductionEnv(overrides = {}) {
  return {
    NODE_ENV: 'production',
    APP_ENV: 'production',
    APP_VERSION: 'phase-one-production-verifier',
    DATABASE_URL: 'postgresql://fixture_user:fixture_password@postgres.example.invalid:5432/aivoya',
    REDIS_URL: 'redis://redis.example.invalid:6379/0',
    WEB_ORIGIN: 'https://web.example.invalid',
    PHASE_ONE_ENABLED: 'true',
    S3_ENDPOINT: 'https://storage.example.invalid',
    // `.invalid` hosts are rejected for S3_PUBLIC_ENDPOINT in production (browser-facing URL
    // must be public); example.com is IANA-reserved and never resolves to a real service.
    S3_PUBLIC_ENDPOINT: 'https://media.example.com',
    S3_REGION: 'fixture-region-1',
    S3_ACCESS_KEY_ID: 'fixture-access-key-not-a-credential',
    S3_SECRET_ACCESS_KEY: 'fixture-secret-key-not-a-credential',
    S3_BUCKET: 'fixture-phase-one-bucket',
    S3_FORCE_PATH_STYLE: 'false',
    LLM_BASE_URL: 'https://llm.example.invalid',
    LLM_API_KEY: 'fixture-llm-key-not-a-credential',
    LLM_MODEL: 'gpt-5.6-luna',
    OPENAI_API_KEY: 'fixture-openai-key-not-a-credential',
    DIGITAL_HUMAN_LLM_PROFILE_VERSION: 'digital-human-script/en-grounded/2',
    HEYGEN_API_KEY: 'fixture-heygen-key-not-a-credential',
    HEYGEN_VOICE_ID: 'fixture-voice-01',
    HEYGEN_AVATAR_IMAGE_URL: 'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-01.png',
    HEYGEN_CDN_HOST_ALLOWLIST: 'videos.example.invalid',
    AIVO_API_BASE_URL: 'https://aivo.example.invalid',
    AIVO_SERVICE_TOKEN: 'fixture-aivo-token-not-a-credential',
    AIVO_PUBLIC_MEDIA_INPUT_HOSTS: 'media.example.com',
    AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS: 'videos.example.invalid',
    AUTH_LOGIN_HMAC_SECRET: 'fixture-auth-login-hmac-secret-not-a-credential-32',
    DEV_LOGIN_ENABLED: 'false',
    LOG_LEVEL: 'error',
    ...overrides,
  }
}

function assertMissingKeyRejected(loadNodeConfig, key, serviceName) {
  const env = createProductionEnv()
  delete env[key]
  let error
  try {
    loadNodeConfig(env, serviceName)
  } catch (caught) {
    error = caught
  }
  invariant(error, `PRODUCTION_CONFIG_ACCEPTED_MISSING_${key}`)
  invariant(
    error instanceof Error && error.message.includes(key),
    `PRODUCTION_CONFIG_MISSING_KEY_NOT_IDENTIFIED_${key}`,
  )
}

function assertConfigShape(config, serviceName) {
  invariant(config?.appEnv === 'production', 'PRODUCTION_CONFIG_ENV_INVALID')
  invariant(config?.serviceName === serviceName, 'PRODUCTION_CONFIG_SERVICE_INVALID')
  invariant(config?.storage?.enabled === true, 'PRODUCTION_STORAGE_DISABLED')
  invariant(config?.llm?.enabled === true, 'PRODUCTION_LLM_DISABLED')
  if (serviceName === 'api') {
    invariant(config.port === 3355, 'PRODUCTION_API_PORT_INVALID')
  } else {
    invariant(config.port === undefined, 'PRODUCTION_WORKER_PORT_INVALID')
    invariant(config?.contentAssets?.requireProvider === true, 'PRODUCTION_CONTENT_PROVIDER_GATE_DISABLED')
    invariant(config?.digitalHuman?.enabled === true, 'PRODUCTION_DIGITAL_HUMAN_DISABLED')
    invariant(config?.aivoMedia?.baseUrl, 'PRODUCTION_FACTORY_TOUR_DISABLED')
    invariant(config?.aivoMedia?.serviceToken, 'PRODUCTION_FACTORY_TOUR_DISABLED')
    invariant(config?.aivoMedia?.publicInputHosts?.length > 0, 'PRODUCTION_FACTORY_TOUR_DISABLED')
    invariant(config?.aivoMedia?.publicOutputHosts?.length > 0, 'PRODUCTION_FACTORY_TOUR_DISABLED')
  }
}

function assertOptionalProviderIsolation(config) {
  invariant(config?.appEnv === 'production', 'PRODUCTION_CONFIG_ENV_INVALID')
  invariant(config?.serviceName === 'worker', 'PRODUCTION_CONFIG_SERVICE_INVALID')
  invariant(config?.storage?.enabled === true, 'PRODUCTION_STORAGE_DISABLED')
  invariant(config?.llm?.enabled === true, 'PRODUCTION_LLM_DISABLED')
  invariant(config?.contentAssets?.requireProvider === true, 'PRODUCTION_CONTENT_PROVIDER_GATE_DISABLED')
  invariant(config?.digitalHuman?.enabled === false, 'PRODUCTION_DIGITAL_HUMAN_NOT_ISOLATED')
  invariant(!config?.aivoMedia?.baseUrl, 'PRODUCTION_FACTORY_TOUR_NOT_ISOLATED')
  invariant(!config?.aivoMedia?.serviceToken, 'PRODUCTION_FACTORY_TOUR_NOT_ISOLATED')
  invariant(config?.aivoMedia?.publicInputHosts?.length === 0, 'PRODUCTION_FACTORY_TOUR_NOT_ISOLATED')
  invariant(config?.aivoMedia?.publicOutputHosts?.length === 0, 'PRODUCTION_FACTORY_TOUR_NOT_ISOLATED')
}

export function assertProductionConfig(loadNodeConfig) {
  for (const key of [...STORAGE_KEYS, ...LLM_KEYS]) {
    assertMissingKeyRejected(loadNodeConfig, key, 'api')
    assertMissingKeyRejected(loadNodeConfig, key, 'worker')
  }
  for (const key of CONTENT_PROVIDER_KEYS) {
    assertMissingKeyRejected(loadNodeConfig, key, 'worker')
  }
  const env = createProductionEnv()
  const api = loadNodeConfig(env, 'api')
  const worker = loadNodeConfig(env, 'worker')
  assertConfigShape(api, 'api')
  assertConfigShape(worker, 'worker')
  const coreWorkerEnv = createProductionEnv()
  for (const key of [...DIGITAL_HUMAN_KEYS, ...FACTORY_TOUR_KEYS]) delete coreWorkerEnv[key]
  const coreWorker = loadNodeConfig(coreWorkerEnv, 'worker')
  assertOptionalProviderIsolation(coreWorker)
  return { api, worker, coreWorker }
}

export function assertProductionRegistry(createProcessorRegistry, processors = {}) {
  const productParse = processors.productParse ?? Object.freeze({ kind: 'product-parse-sentinel' })
  const productEvidence = processors.productEvidence ?? Object.freeze({ kind: 'product-evidence-sentinel' })
  const textGeneration = processors.textGeneration ?? Object.freeze({ kind: 'text-generation-sentinel' })
  const registry = createProcessorRegistry('production', { productParse, productEvidence, textGeneration })
  invariant(registry instanceof Map, 'PRODUCTION_REGISTRY_INVALID')
  invariant(registry.size === 3, 'PRODUCTION_REGISTRY_INVALID')
  invariant(registry.get('product.parse.v1') === productParse, 'PRODUCTION_REGISTRY_INVALID')
  invariant(
    registry.get('product.prepare-evidence.v2') === productEvidence,
    'PRODUCTION_REGISTRY_INVALID',
  )
  invariant(
    registry.get('content.generate-text.v1') === textGeneration,
    'PRODUCTION_REGISTRY_INVALID',
  )
  invariant(!registry.has('system.test.echo.v1'), 'PRODUCTION_REGISTRY_INVALID')
  return registry
}

async function importCompiledSubject(rootDir, relativePath) {
  const absolutePath = path.resolve(rootDir, relativePath)
  const relative = path.relative(path.resolve(rootDir), absolutePath).replaceAll('\\', '/')
  invariant(relative === relativePath && !relative.startsWith('../'), `PRODUCTION_SUBJECT_PATH_INVALID ${relativePath}`)
  try {
    await access(absolutePath)
  } catch {
    throw new Error(`PRODUCTION_SUBJECTS_NOT_BUILT ${relativePath}`)
  }
  try {
    return await import(pathToFileURL(absolutePath).href)
  } catch (error) {
    if (error instanceof Error && error.message.includes('NETWORK_FORBIDDEN_DURING_PRODUCTION_PROBE')) {
      throw error
    }
    throw new Error(`PRODUCTION_SUBJECTS_NOT_BUILT ${relativePath}`)
  }
}

export async function loadProductionSubjects(rootDir) {
  const config = await importCompiledSubject(rootDir, SUBJECT_PATHS.config)
  const registry = await importCompiledSubject(rootDir, SUBJECT_PATHS.registry)
  const bootstrap = await importCompiledSubject(rootDir, SUBJECT_PATHS.bootstrap)
  const observability = await importCompiledSubject(rootDir, SUBJECT_PATHS.observability)
  const providers = await importCompiledSubject(rootDir, SUBJECT_PATHS.providers)
  invariant(typeof config.loadNodeConfig === 'function', 'PRODUCTION_SUBJECT_EXPORT_INVALID')
  invariant(typeof registry.createProcessorRegistry === 'function', 'PRODUCTION_SUBJECT_EXPORT_INVALID')
  invariant(typeof bootstrap.bootstrapApi === 'function', 'PRODUCTION_SUBJECT_EXPORT_INVALID')
  invariant(typeof observability.NoopErrorReporter === 'function', 'PRODUCTION_SUBJECT_EXPORT_INVALID')
  invariant(typeof providers.S3ObjectStorageProvider === 'function', 'PRODUCTION_SUBJECT_EXPORT_INVALID')
  return {
    loadNodeConfig: config.loadNodeConfig,
    createProcessorRegistry: registry.createProcessorRegistry,
    bootstrapApi: bootstrap.bootstrapApi,
    NoopErrorReporter: observability.NoopErrorReporter,
    S3ObjectStorageProvider: providers.S3ObjectStorageProvider,
  }
}

export async function runWithProductionNetworkGuard(operation) {
  const originalFetch = globalThis.fetch
  const originalConnect = Socket.prototype.connect
  let attempts = 0
  const forbidden = function NETWORK_FORBIDDEN_DURING_PRODUCTION_PROBE() {
    attempts += 1
    throw new Error('NETWORK_FORBIDDEN_DURING_PRODUCTION_PROBE')
  }
  globalThis.fetch = forbidden
  Socket.prototype.connect = forbidden
  try {
    const value = await operation()
    invariant(attempts === 0, 'NETWORK_FORBIDDEN_DURING_PRODUCTION_PROBE')
    return value
  } finally {
    globalThis.fetch = originalFetch
    Socket.prototype.connect = originalConnect
  }
}

async function defaultRequest(app, method, route, body) {
  const { default: supertest } = await import('supertest')
  let operation = supertest(app.getHttpServer())[method.toLowerCase()](route)
  if (body !== undefined) operation = operation.send(body)
  const response = await operation
  return response.status
}

async function assertProductionRoutes(app, request) {
  const routeChecks = [
    ['POST', '/api/v1/dev/login', undefined, 404, 'PRODUCTION_DEV_ROUTE_EXPOSED'],
    ['POST', '/api/v1/dev/test-jobs', undefined, 404, 'PRODUCTION_DEV_ROUTE_EXPOSED'],
    [
      'GET',
      '/api/v1/dev/test-jobs/00000000-0000-4000-8000-000000000001',
      undefined,
      404,
      'PRODUCTION_DEV_ROUTE_EXPOSED',
    ],
    ['GET', '/api/v1/products', undefined, 401, 'PRODUCTION_PHASE_ONE_ROUTE_MISSING'],
    ['POST', '/api/v1/uploads', {}, 401, 'PRODUCTION_PHASE_ONE_ROUTE_MISSING'],
    ['GET', '/api/v1/assets', undefined, 401, 'PRODUCTION_PHASE_ONE_ROUTE_MISSING'],
    [
      'POST',
      '/api/v1/content/generate-text',
      {},
      401,
      'PRODUCTION_PHASE_ONE_ROUTE_MISSING',
    ],
  ]
  for (const [method, route, body, expected, label] of routeChecks) {
    const result = await request(app, method, route, body)
    const status = typeof result === 'number' ? result : result?.status
    invariant(status === expected, label)
  }
  return routeChecks.length
}

export async function verifyPhaseOneProduction({
  rootDir = process.cwd(),
  loadSubjects = loadProductionSubjects,
  request = defaultRequest,
  networkGuard = runWithProductionNetworkGuard,
} = {}) {
  let app
  let subjects
  try {
    await networkGuard(async () => {
      subjects = await loadSubjects(rootDir)
      const { api } = assertProductionConfig(subjects.loadNodeConfig)
      assertProductionRegistry(subjects.createProcessorRegistry)
      app = await subjects.bootstrapApi({
        config: api,
        listen: false,
        errorReporter: new subjects.NoopErrorReporter(),
        healthDependencies: [],
        closeHealthResources: async () => undefined,
      })
      const storage = app.get(Symbol.for('aivoya.object-storage-provider'), { strict: false })
      invariant(
        storage instanceof subjects.S3ObjectStorageProvider,
        'PRODUCTION_STORAGE_PROVIDER_INVALID',
      )
    })
    const routeCount = await assertProductionRoutes(app, request)
    return { routeCount }
  } finally {
    if (app && typeof app.close === 'function') await app.close()
  }
}

export function formatProductionFailure(error) {
  const message = error instanceof Error ? error.message : ''
  const match = /^(NETWORK_FORBIDDEN_DURING_PRODUCTION_PROBE|PRODUCTION_[A-Z0-9_]+)(?: ([A-Za-z0-9_./-]+))?$/u.exec(message)
  if (match) return `[phase-one-production] ${match[0]}`
  const summary = message
    .replaceAll(/https?:\/\/[^\s)]+/gu, '<redacted-url>')
    .replaceAll(/(?:access|secret|llm|api)(?:[-_]?(?:key|token|password))?\s*[=:]\s*[^\s,;]+/giu, '<redacted-secret>')
    .replaceAll(/\s+/gu, ' ')
    .trim()
    .slice(0, 240)
  return `[phase-one-production] PRODUCTION_VERIFICATION_FAILED${summary ? `: ${summary}` : ''}`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await verifyPhaseOneProduction()
    process.stdout.write(
      '[phase-one-production] configuration, providers, routes, and offline bootstrap passed\n',
    )
  } catch (error) {
    process.stderr.write(`${formatProductionFailure(error)}\n`)
    process.exitCode = 1
  }
}
