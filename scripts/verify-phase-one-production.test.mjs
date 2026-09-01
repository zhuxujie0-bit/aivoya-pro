import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  assertProductionConfig,
  assertProductionRegistry,
  createProductionEnv,
  loadProductionSubjects,
  verifyPhaseOneProduction,
} from './verify-phase-one-production.mjs'

const scriptPath = fileURLToPath(new URL('./verify-phase-one-production.mjs', import.meta.url))
const tempRoots = new Set()
const SHARED_CONFIG_KEYS = [
  'S3_ENDPOINT', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_BUCKET',
  'LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL', 'CONTENT_ASSET_REQUIRE_PROVIDER', 'OPENAI_API_KEY',
]
const DIGITAL_HUMAN_CONFIG_KEYS = [
  'DIGITAL_HUMAN_LLM_PROFILE_VERSION', 'HEYGEN_API_KEY', 'HEYGEN_VOICE_ID',
  'HEYGEN_AVATAR_IMAGE_URL', 'HEYGEN_CDN_HOST_ALLOWLIST',
]
const FACTORY_TOUR_CONFIG_KEYS = [
  'AIVO_API_BASE_URL', 'AIVO_SERVICE_TOKEN', 'S3_PUBLIC_ENDPOINT',
  'AIVO_PUBLIC_MEDIA_INPUT_HOSTS', 'AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS',
]
const WORKER_CONFIG_KEYS = [
  ...SHARED_CONFIG_KEYS,
  ...DIGITAL_HUMAN_CONFIG_KEYS,
  ...FACTORY_TOUR_CONFIG_KEYS,
]

test.afterEach(async () => {
  await Promise.all([...tempRoots].map((root) => rm(root, { recursive: true, force: true })))
  tempRoots.clear()
})

async function makeRoot() {
  const root = await mkdtemp(path.join(tmpdir(), 'aivoya-production-gate-'))
  tempRoots.add(root)
  return root
}

async function put(root, relativePath, content) {
  const absolutePath = path.join(root, relativePath)
  await mkdir(path.dirname(absolutePath), { recursive: true })
  await writeFile(absolutePath, content)
}

async function makeCompiledTree({
  configSource,
  registrySource,
  bootstrapSource,
  observabilitySource,
  providerSource,
} = {}) {
  const root = await makeRoot()
  await put(root, 'package.json', '{"type":"module"}\n')
  await put(root, 'packages/config/dist/index.js', configSource ?? `
    const requiredStorage = ['S3_ENDPOINT','S3_REGION','S3_ACCESS_KEY_ID','S3_SECRET_ACCESS_KEY','S3_BUCKET']
    const requiredLlm = ['LLM_BASE_URL','LLM_API_KEY','LLM_MODEL']
    const requiredContentProvider = ['CONTENT_ASSET_REQUIRE_PROVIDER','OPENAI_API_KEY']
    const requiredDigitalHuman = ['DIGITAL_HUMAN_LLM_PROFILE_VERSION','HEYGEN_API_KEY','HEYGEN_VOICE_ID','HEYGEN_AVATAR_IMAGE_URL','HEYGEN_CDN_HOST_ALLOWLIST']
    const requiredFactoryTour = ['AIVO_API_BASE_URL','AIVO_SERVICE_TOKEN','S3_PUBLIC_ENDPOINT','AIVO_PUBLIC_MEDIA_INPUT_HOSTS','AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS']
    export function loadNodeConfig(env, serviceName) {
      const required = serviceName === 'worker'
        ? [...requiredStorage, ...requiredLlm, ...requiredDigitalHuman, ...requiredFactoryTour, ...requiredContentProvider]
        : [...requiredStorage, ...requiredLlm]
      for (const key of required) {
        if (!env[key]) throw new Error(key + ' missing')
      }
      return {
        appEnv: env.APP_ENV,
        serviceName,
        port: serviceName === 'api' ? Number(env.PORT ?? 3355) : undefined,
        storage: { enabled: env.PHASE_ONE_ENABLED === 'true' },
        llm: { enabled: Boolean(env.LLM_BASE_URL && env.LLM_API_KEY && env.LLM_MODEL) },
        contentAssets: { requireProvider: env.CONTENT_ASSET_REQUIRE_PROVIDER === 'true' },
        digitalHuman: { enabled: serviceName === 'worker' },
        aivoMedia: serviceName === 'worker' ? {
          baseUrl: env.AIVO_API_BASE_URL,
          serviceToken: env.AIVO_SERVICE_TOKEN,
          publicInputHosts: [env.AIVO_PUBLIC_MEDIA_INPUT_HOSTS],
          publicOutputHosts: [env.AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS],
        } : {},
      }
    }
  `)
  await put(root, 'apps/worker/dist/processors/processor-registry.js', registrySource ?? `
    export function createProcessorRegistry(appEnv, processors) {
      const result = new Map()
      if (appEnv !== 'production') result.set('system.test.echo.v1', {})
      result.set('product.parse.v1', processors.productParse)
      result.set('content.generate-text.v1', processors.textGeneration)
      return result
    }
  `)
  await put(root, 'packages/observability/dist/index.js', observabilitySource ?? `
    export class NoopErrorReporter {}
  `)
  await put(root, 'packages/provider-sdk/dist/index.js', providerSource ?? `
    export class S3ObjectStorageProvider {}
  `)
  await put(root, 'apps/api/dist/bootstrap.js', bootstrapSource ?? `
    import { S3ObjectStorageProvider } from '../../../packages/provider-sdk/dist/index.js'
    export async function bootstrapApi(options) {
      if (!options.config || options.listen !== false || options.healthDependencies.length !== 0) {
        throw new Error('bad bootstrap options')
      }
      return {
        closed: false,
        routeStatus(method, route) {
          const statuses = new Map([
            ['POST /api/v1/dev/login', 404],
            ['POST /api/v1/dev/test-jobs', 404],
            ['GET /api/v1/dev/test-jobs/00000000-0000-4000-8000-000000000001', 404],
            ['GET /api/v1/products', 401],
            ['POST /api/v1/uploads', 401],
            ['GET /api/v1/assets', 401],
            ['POST /api/v1/content/generate-text', 401],
          ])
          return statuses.get(method + ' ' + route) ?? 404
        },
        get() { return new S3ObjectStorageProvider() },
        async close() { this.closed = true; globalThis.__phaseOneClosed = true },
      }
    }
  `)
  return root
}

const fixtureRequest = async (app, method, route) => app.routeStatus(method, route)

test('complete compiled synthetic tree passes from explicit rootDir independent of cwd', async () => {
  const root = await makeCompiledTree()
  const previous = process.cwd()
  const elsewhere = await makeRoot()
  process.chdir(elsewhere)
  try {
    const result = await verifyPhaseOneProduction({ rootDir: root, request: fixtureRequest })
    assert.equal(result.routeCount, 7)
  } finally {
    process.chdir(previous)
  }
})

test('missing compiled subject fails closed with its repository-relative path', async () => {
  const root = await makeCompiledTree()
  await rm(path.join(root, 'apps/api/dist/bootstrap.js'))
  await assert.rejects(
    loadProductionSubjects(root),
    /PRODUCTION_SUBJECTS_NOT_BUILT apps\/api\/dist\/bootstrap\.js/u,
  )
})

test('production config must reject every missing storage key', async (t) => {
  for (const key of ['S3_ENDPOINT', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_BUCKET']) {
    await t.test(key, () => {
      assert.throws(
        () => assertProductionConfig((env, service) => {
          const required = service === 'worker'
            ? WORKER_CONFIG_KEYS
            : SHARED_CONFIG_KEYS
          const missing = required.find((requiredKey) => env[requiredKey] === undefined)
          if (missing !== key) throw new Error(`${missing} missing`)
          return {
            appEnv: 'production',
            serviceName: service,
            port: service === 'api' ? 3355 : undefined,
            storage: { enabled: true },
            llm: { enabled: true },
            digitalHuman: { enabled: service === 'worker' },
            aivoMedia: service === 'worker' ? {
              baseUrl: env.AIVO_API_BASE_URL, serviceToken: env.AIVO_SERVICE_TOKEN,
              publicInputHosts: [env.AIVO_PUBLIC_MEDIA_INPUT_HOSTS],
              publicOutputHosts: [env.AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS],
            } : {},
          }
        }),
        new RegExp(`PRODUCTION_CONFIG_ACCEPTED_MISSING_${key}`, 'u'),
      )
    })
  }
})

test('production config must reject every missing LLM key', async (t) => {
  for (const key of ['LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL']) {
    await t.test(key, () => {
      assert.throws(
        () => assertProductionConfig((env, service) => {
          const required = service === 'worker'
            ? WORKER_CONFIG_KEYS
            : SHARED_CONFIG_KEYS
          const missing = required.find((requiredKey) => env[requiredKey] === undefined)
          if (missing !== key) throw new Error(`${missing} missing`)
          return {
            appEnv: 'production',
            serviceName: service,
            port: service === 'api' ? 3355 : undefined,
            storage: { enabled: true },
            llm: { enabled: true },
            digitalHuman: { enabled: service === 'worker' },
            aivoMedia: service === 'worker' ? {
              baseUrl: env.AIVO_API_BASE_URL, serviceToken: env.AIVO_SERVICE_TOKEN,
              publicInputHosts: [env.AIVO_PUBLIC_MEDIA_INPUT_HOSTS],
              publicOutputHosts: [env.AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS],
            } : {},
          }
        }),
        new RegExp(`PRODUCTION_CONFIG_ACCEPTED_MISSING_${key}`, 'u'),
      )
    })
  }
})

test('production Worker rejects every missing DIGITAL_HUMAN provider key', async (t) => {
  for (const key of DIGITAL_HUMAN_CONFIG_KEYS) {
    await t.test(key, () => {
      assert.throws(
        () => assertProductionConfig((env, service) => {
          const required = service === 'worker'
            ? WORKER_CONFIG_KEYS
            : SHARED_CONFIG_KEYS
          const missing = required.find((requiredKey) => env[requiredKey] === undefined)
          if (missing !== key) throw new Error(`${missing} missing`)
          return {
            appEnv: 'production',
            serviceName: service,
            port: service === 'api' ? 3355 : undefined,
            storage: { enabled: true },
            llm: { enabled: true },
            digitalHuman: { enabled: service === 'worker' },
            aivoMedia: service === 'worker' ? {
              baseUrl: env.AIVO_API_BASE_URL, serviceToken: env.AIVO_SERVICE_TOKEN,
              publicInputHosts: [env.AIVO_PUBLIC_MEDIA_INPUT_HOSTS],
              publicOutputHosts: [env.AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS],
            } : {},
          }
        }),
        new RegExp(`PRODUCTION_CONFIG_ACCEPTED_MISSING_${key}`, 'u'),
      )
    })
  }
})

test('production Worker rejects every missing FACTORY_TOUR provider key', async (t) => {
  for (const key of FACTORY_TOUR_CONFIG_KEYS) {
    await t.test(key, () => {
      assert.throws(
        () => assertProductionConfig((env, service) => {
          const required = service === 'worker' ? WORKER_CONFIG_KEYS : SHARED_CONFIG_KEYS
          const missing = required.find((requiredKey) => env[requiredKey] === undefined)
          if (missing !== key) throw new Error(`${missing} missing`)
          return {
            appEnv: 'production', serviceName: service,
            port: service === 'api' ? 3355 : undefined,
            storage: { enabled: true }, llm: { enabled: true },
            digitalHuman: { enabled: service === 'worker' },
            aivoMedia: service === 'worker' ? {
              baseUrl: env.AIVO_API_BASE_URL, serviceToken: env.AIVO_SERVICE_TOKEN,
              publicInputHosts: [env.AIVO_PUBLIC_MEDIA_INPUT_HOSTS],
              publicOutputHosts: [env.AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS],
            } : {},
          }
        }),
        new RegExp(`PRODUCTION_CONFIG_ACCEPTED_MISSING_${key}`, 'u'),
      )
    })
  }
})

// This synthetic loader verifies the verifier's static required-key checklist only. Runtime gate
// behavior is exercised against the real loadNodeConfig in packages/config/src/node-config.test.ts.
test('production verifier rejects missing content provider gate or OpenAI key', async (t) => {
  for (const key of ['CONTENT_ASSET_REQUIRE_PROVIDER', 'OPENAI_API_KEY']) {
    await t.test(key, () => {
      assert.throws(
        () => assertProductionConfig((env, service) => {
          const required = service === 'worker' ? WORKER_CONFIG_KEYS : SHARED_CONFIG_KEYS
          const missing = required.find((requiredKey) => env[requiredKey] === undefined)
          if (missing !== key) throw new Error(`${missing} missing`)
          return {
            appEnv: 'production', serviceName: service,
            port: service === 'api' ? 3355 : undefined,
            storage: { enabled: true }, llm: { enabled: true },
            contentAssets: { requireProvider: true },
            digitalHuman: { enabled: service === 'worker' },
            aivoMedia: service === 'worker' ? {
              baseUrl: env.AIVO_API_BASE_URL, serviceToken: env.AIVO_SERVICE_TOKEN,
              publicInputHosts: [env.AIVO_PUBLIC_MEDIA_INPUT_HOSTS],
              publicOutputHosts: [env.AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS],
            } : {},
          }
        }),
        new RegExp(`PRODUCTION_CONFIG_ACCEPTED_MISSING_${key}`, 'u'),
      )
    })
  }
})

test('complete API and Worker config reports production providers enabled', () => {
  const load = (env, serviceName) => {
    const required = serviceName === 'worker'
      ? WORKER_CONFIG_KEYS
      : SHARED_CONFIG_KEYS
    const missing = required.find((key) => env[key] === undefined)
    if (missing) throw new Error(`${missing} missing`)
    return {
      appEnv: env.APP_ENV,
      serviceName,
      port: serviceName === 'api' ? 3355 : undefined,
      storage: { enabled: true },
      llm: { enabled: true },
      contentAssets: { requireProvider: env.CONTENT_ASSET_REQUIRE_PROVIDER === 'true' },
      digitalHuman: { enabled: serviceName === 'worker' },
      aivoMedia: serviceName === 'worker' ? {
        baseUrl: env.AIVO_API_BASE_URL, serviceToken: env.AIVO_SERVICE_TOKEN,
        publicInputHosts: [env.AIVO_PUBLIC_MEDIA_INPUT_HOSTS],
        publicOutputHosts: [env.AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS],
      } : {},
    }
  }
  const result = assertProductionConfig(load)
  assert.equal(result.api.storage.enabled, true)
  assert.equal(result.worker.llm.enabled, true)
  assert.equal(result.worker.digitalHuman.enabled, true)
})

test('canonical environment is fresh and contains no ambient secrets or optional egress switches', () => {
  process.env.SENTRY_DSN = 'https://ambient.example'
  process.env.AIVOYA_FAULT_POINT = 'ambient'
  const env = createProductionEnv()
  assert.equal(env.APP_ENV, 'production')
  assert.equal(env.PHASE_ONE_ENABLED, 'true')
  assert.equal(env.SENTRY_DSN, undefined)
  assert.equal(env.AIVOYA_FAULT_POINT, undefined)
  assert.equal(env.AUTH_LOGIN_HMAC_SECRET, 'fixture-auth-login-hmac-secret-not-a-credential-32')
  assert.match(env.S3_ENDPOINT, /\.invalid$/u)
  delete process.env.SENTRY_DSN
  delete process.env.AIVOYA_FAULT_POINT
})

test('production registry rejects Echo, missing real processors, and extra job types', async (t) => {
  const productParse = {}
  const textGeneration = {}
  await t.test('Echo', () => {
    assert.throws(
      () => assertProductionRegistry((_env, processors) => new Map([
        ['product.parse.v1', processors.productParse],
        ['content.generate-text.v1', processors.textGeneration],
        ['system.test.echo.v1', {}],
      ])),
      /PRODUCTION_REGISTRY_INVALID/u,
    )
  })
  await t.test('missing product parse', () => {
    assert.throws(
      () => assertProductionRegistry((_env, processors) =>
        new Map([['content.generate-text.v1', processors.textGeneration]])),
      /PRODUCTION_REGISTRY_INVALID/u,
    )
  })
  await t.test('missing text generation', () => {
    assert.throws(
      () => assertProductionRegistry((_env, processors) =>
        new Map([['product.parse.v1', processors.productParse]])),
      /PRODUCTION_REGISTRY_INVALID/u,
    )
  })
  await t.test('identity and exact keys', () => {
    assert.throws(
      () => assertProductionRegistry((_env) => new Map([
        ['product.parse.v1', productParse],
        ['content.generate-text.v1', textGeneration],
        ['another.job.v1', {}],
      ]), { productParse, textGeneration }),
      /PRODUCTION_REGISTRY_INVALID/u,
    )
  })
})

test('production routes reject enabled development and test endpoints', async (t) => {
  for (const [method, route] of [
    ['POST', '/api/v1/dev/login'],
    ['POST', '/api/v1/dev/test-jobs'],
    ['GET', '/api/v1/dev/test-jobs/00000000-0000-4000-8000-000000000001'],
  ]) {
    await t.test(`${method} ${route}`, async () => {
      const root = await makeCompiledTree()
      await assert.rejects(
        verifyPhaseOneProduction({
          rootDir: root,
          request: async (app, actualMethod, actualRoute) =>
            actualMethod === method && actualRoute === route ? 200 : fixtureRequest(app, actualMethod, actualRoute),
        }),
        /PRODUCTION_DEV_ROUTE_EXPOSED/u,
      )
    })
  }
})

test('all-404 API is rejected because protected Phase 1 routes must be registered', async () => {
  const root = await makeCompiledTree()
  await assert.rejects(
    verifyPhaseOneProduction({ rootDir: root, request: async () => 404 }),
    /PRODUCTION_PHASE_ONE_ROUTE_MISSING/u,
  )
})

test('fetch and socket attempts during subject loading/bootstrap are rejected and guards restore', async (t) => {
  for (const primitive of ['fetch', 'socket']) {
    await t.test(primitive, async () => {
      const source = primitive === 'fetch'
        ? `await fetch('https://network.example.invalid')`
        : `await import('node:net').then(({ Socket }) => new Socket().connect(443, 'network.example.invalid'))`
      const root = await makeCompiledTree({
        bootstrapSource: `${source}; export async function bootstrapApi() { throw new Error('unreachable') }`,
      })
      const originalFetch = globalThis.fetch
      const { Socket } = await import('node:net')
      const originalConnect = Socket.prototype.connect
      await assert.rejects(
        verifyPhaseOneProduction({ rootDir: root, request: fixtureRequest }),
        /NETWORK_FORBIDDEN_DURING_PRODUCTION_PROBE/u,
      )
      assert.equal(globalThis.fetch, originalFetch)
      assert.equal(Socket.prototype.connect, originalConnect)
    })
  }
})

test('subject loader runs while network guard is installed', async () => {
  const root = await makeCompiledTree()
  let observed = false
  await verifyPhaseOneProduction({
    rootDir: root,
    request: fixtureRequest,
    loadSubjects: async (candidateRoot) => {
      observed = String(globalThis.fetch).includes('NETWORK_FORBIDDEN_DURING_PRODUCTION_PROBE')
      return loadProductionSubjects(candidateRoot)
    },
  })
  assert.equal(observed, true)
})

test('production graph rejects a storage fake', async () => {
  const root = await makeCompiledTree({
    bootstrapSource: `
      export async function bootstrapApi() {
        return {
          routeStatus() { return 404 },
          get() { return { constructor: { name: 'FakeStorageProvider' } } },
          async close() {},
        }
      }
    `,
  })
  await assert.rejects(
    verifyPhaseOneProduction({ rootDir: root, request: fixtureRequest }),
    /PRODUCTION_STORAGE_PROVIDER_INVALID/u,
  )
})

test('app is closed even when route assertion fails', async () => {
  globalThis.__phaseOneClosed = false
  const root = await makeCompiledTree()
  await assert.rejects(
    verifyPhaseOneProduction({ rootDir: root, request: async () => 500 }),
    /PRODUCTION_/u,
  )
  assert.equal(globalThis.__phaseOneClosed, true)
  delete globalThis.__phaseOneClosed
})

test('CLI failure is stable, redacts credentials, URLs, errors, and stacks', async () => {
  const fragments = ['fixture-access-', 'fixture-secret-', 'fixture-llm-']
  const root = await makeCompiledTree({
    bootstrapSource: `export async function bootstrapApi() { throw new Error(${JSON.stringify(`provider failed at https://example.invalid/api with api_key=${fragments[0]} secret=${fragments[1]} llm_token=${fragments[2]}`)}) }`,
  })
  let stderr = ''
  try {
    execFileSync(process.execPath, [scriptPath], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    assert.fail('CLI unexpectedly passed')
  } catch (error) {
    stderr = String(error.stderr)
  }
  assert.match(stderr, /^\[phase-one-production\] PRODUCTION_VERIFICATION_FAILED: provider failed at <redacted-url> with <redacted-secret> <redacted-secret> <redacted-secret>\n$/u)
  for (const fragment of fragments) assert.doesNotMatch(stderr, new RegExp(fragment, 'u'))
  assert.doesNotMatch(stderr, /Error:|example\.invalid|S3_SECRET|LLM_API/u)
})
