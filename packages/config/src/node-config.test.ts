import { describe, expect, it } from 'vitest'
import { loadNodeConfig } from './node-config.js'

const base = {
  NODE_ENV: 'development',
  APP_ENV: 'development',
  DATABASE_URL: 'postgresql://aivoya_app:dev-only@127.0.0.1:5432/aivoya',
  REDIS_URL: 'redis://127.0.0.1:6379',
  WEB_ORIGIN: 'http://127.0.0.1:3344',
}

const digitalHumanEnv = {
  LLM_BASE_URL: 'https://luna.example/v1',
  LLM_API_KEY: 'luna-worker-secret',
  LLM_MODEL: 'gpt-5.6-luna',
  DIGITAL_HUMAN_LLM_PROFILE_VERSION: 'digital-human-script/en-grounded/2',
  HEYGEN_BASE_URL: 'https://api.heygen.test',
  HEYGEN_API_KEY: 'heygen-worker-secret',
  HEYGEN_VOICE_ID: 'voice-01',
  HEYGEN_AVATAR_IMAGE_URL: 'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-01.png',
  HEYGEN_CDN_HOST_ALLOWLIST: 'files.heygen.test,cdn.heygen.test',
} as const

describe('loadNodeConfig', () => {
  it('selects fixed service ports', () => {
    expect(loadNodeConfig(base, 'api').port).toBe(3355)
    expect(loadNodeConfig(base, 'worker').port).toBeUndefined()
  })

  it('refuses an API port other than 3355', () => {
    expect(() => loadNodeConfig({ ...base, PORT: '3344' }, 'api')).toThrow(/3355/)
  })

  it('refuses dangerous production development login', () => {
    expect(() => loadNodeConfig({ ...base, NODE_ENV: 'production', APP_ENV: 'production', DEV_LOGIN_ENABLED: 'true' }, 'api')).toThrow(/DEV_LOGIN_ENABLED/)
  })

  it('provides privacy-safe proxy and Sentry defaults', () => {
    const config = loadNodeConfig(base, 'api')
    expect(config.trustProxy).toBe(false)
    expect(config.sentry).toEqual({ dsn: undefined, environment: 'development', release: '0.0.0', tracesSampleRate: 0 })
  })

  it('provides the bounded login abuse defaults without requiring a test secret', () => {
    const config = loadNodeConfig(base, 'api')
    expect(config.authLoginAbuse).toEqual({
      keyPrefix: 'aivoya:development:auth-login:v1',
      hmacSecret: undefined,
      globalMaxAttempts: 600,
      globalWindowSeconds: 300,
      ipShortMaxAttempts: 20,
      ipShortWindowSeconds: 60,
      ipLongMaxAttempts: 100,
      ipLongWindowSeconds: 900,
      identityMaxFailures: 8,
      identityWindowSeconds: 900,
      identityChallengeFailures: 2,
      ipChallengeFailures: 5,
      ipFailureWindowSeconds: 900,
      localArgon2MaxActive: 2,
      localArgon2MaxWaiting: 8,
      localArgon2MaxWaitMs: 1_000,
      globalArgon2MaxActive: 4,
      globalArgon2LeaseSeconds: 30,
    })
  })

  it('applies bounded login abuse overrides', () => {
    const config = loadNodeConfig({
      ...base,
      AUTH_LOGIN_GLOBAL_MAX_ATTEMPTS: '700',
      AUTH_LOGIN_GLOBAL_WINDOW_SECONDS: '301',
      AUTH_LOGIN_IP_SHORT_MAX_ATTEMPTS: '21',
      AUTH_LOGIN_IP_SHORT_WINDOW_SECONDS: '61',
      AUTH_LOGIN_IP_LONG_MAX_ATTEMPTS: '101',
      AUTH_LOGIN_IP_LONG_WINDOW_SECONDS: '901',
      AUTH_LOGIN_IDENTITY_MAX_FAILURES: '9',
      AUTH_LOGIN_IDENTITY_WINDOW_SECONDS: '901',
      AUTH_LOGIN_IDENTITY_CHALLENGE_FAILURES: '3',
      AUTH_LOGIN_IP_CHALLENGE_FAILURES: '6',
      AUTH_LOGIN_IP_FAILURE_WINDOW_SECONDS: '902',
      AUTH_LOGIN_LOCAL_ARGON2_MAX_ACTIVE: '3',
      AUTH_LOGIN_LOCAL_ARGON2_MAX_WAITING: '9',
      AUTH_LOGIN_LOCAL_ARGON2_MAX_WAIT_MS: '1001',
      AUTH_LOGIN_GLOBAL_ARGON2_MAX_ACTIVE: '5',
      AUTH_LOGIN_GLOBAL_ARGON2_LEASE_SECONDS: '31',
    }, 'api')
    expect(config.authLoginAbuse).toMatchObject({
      globalMaxAttempts: 700, globalWindowSeconds: 301,
      ipShortMaxAttempts: 21, ipShortWindowSeconds: 61,
      ipLongMaxAttempts: 101, ipLongWindowSeconds: 901,
      identityMaxFailures: 9, identityWindowSeconds: 901,
      identityChallengeFailures: 3, ipChallengeFailures: 6, ipFailureWindowSeconds: 902,
      localArgon2MaxActive: 3, localArgon2MaxWaiting: 9, localArgon2MaxWaitMs: 1001,
      globalArgon2MaxActive: 5, globalArgon2LeaseSeconds: 31,
    })
  })

  it.each([
    ['AUTH_LOGIN_GLOBAL_MAX_ATTEMPTS', '0'],
    ['AUTH_LOGIN_GLOBAL_WINDOW_SECONDS', '-1'],
    ['AUTH_LOGIN_IP_SHORT_MAX_ATTEMPTS', '1.5'],
    ['AUTH_LOGIN_IP_LONG_WINDOW_SECONDS', '604801'],
    ['AUTH_LOGIN_IDENTITY_MAX_FAILURES', '10001'],
    ['AUTH_LOGIN_LOCAL_ARGON2_MAX_ACTIVE', '65'],
    ['AUTH_LOGIN_LOCAL_ARGON2_MAX_WAITING', '257'],
    ['AUTH_LOGIN_LOCAL_ARGON2_MAX_WAIT_MS', '60001'],
    ['AUTH_LOGIN_GLOBAL_ARGON2_MAX_ACTIVE', '129'],
    ['AUTH_LOGIN_GLOBAL_ARGON2_LEASE_SECONDS', '301'],
  ])('rejects unsafe login abuse override %s=%s', (name, value) => {
    expect(() => loadNodeConfig({ ...base, [name]: value }, 'api')).toThrow()
  })

  it('requires a server-only HMAC secret in production', () => {
    const production = { ...base, NODE_ENV: 'production', APP_ENV: 'production' }
    expect(() => loadNodeConfig(production, 'api')).toThrow(/AUTH_LOGIN_HMAC_SECRET/)
    expect(() => loadNodeConfig({ ...production, AUTH_LOGIN_HMAC_SECRET: 'too-short' }, 'api')).toThrow(/AUTH_LOGIN_HMAC_SECRET/)

    const hmacSecret = 'a'.repeat(32)
    expect(loadNodeConfig({ ...production, AUTH_LOGIN_HMAC_SECRET: hmacSecret }, 'api').authLoginAbuse).toMatchObject({
      keyPrefix: 'aivoya:production:auth-login:v1',
      hmacSecret,
    })
  })

  it('applies the approved reliability defaults', () => {
    const config = loadNodeConfig(base, 'worker').reliability
    expect(config).toMatchObject({
      workerRoles: ['processors', 'outbox', 'reconciler'], workerConcurrency: 4,
      workerGlobalConcurrency: 16, jobAttempts: 5, jobTimeoutMs: 30_000,
      jobHeartbeatMs: 10_000, outboxBatchSize: 100, outboxLeaseMs: 30_000,
      outboxMaxAttempts: 20, outboxMaxDelayMs: 300_000,
      reconcileIntervalMs: 60_000, jobStaleAfterMs: 120_000,
      idempotencyTtlHours: 168, eventRetentionDays: 7, eventBatchSize: 100,
      eventMaxReplay: 10_000, sseHeartbeatMs: 15_000,
      sseMaxLifetimeMs: 3_300_000, sseUserLimit: 5, sseTenantLimit: 100,
      sseInstanceLimit: 500, sseSessionRevalidateMs: 60_000,
      sseSlowClientMs: 10_000, sseMaxBufferedFrames: 256,
      sseMaxBufferedBytes: 1_048_576, sseIdlePollMs: 1_000,
    })
  })

  it('honors reliability overrides instead of retaining defaults', () => {
    const config = loadNodeConfig({
      ...base,
      JOB_ATTEMPTS: '2', JOB_TIMEOUT_MS: '75', JOB_HEARTBEAT_MS: '20',
      OUTBOX_BATCH_SIZE: '3', OUTBOX_POLL_MS: '9', OUTBOX_LEASE_MS: '40',
      OUTBOX_MAX_ATTEMPTS: '4', OUTBOX_MAX_AGE_HOURS: '2', OUTBOX_MAX_DELAY_MS: '80',
      RECONCILE_INTERVAL_MS: '11', JOB_STALE_AFTER_MS: '90',
      EVENT_BATCH_SIZE: '7', EVENT_MAX_REPLAY: '21', SSE_HEARTBEAT_MS: '12',
      SSE_MAX_LIFETIME_MS: '120', SSE_USER_LIMIT: '1', SSE_TENANT_LIMIT: '2',
      SSE_INSTANCE_LIMIT: '3', SSE_SESSION_REVALIDATE_MS: '13', SSE_SLOW_CLIENT_MS: '14',
      SSE_MAX_BUFFERED_FRAMES: '4', SSE_MAX_BUFFERED_BYTES: '512', SSE_IDLE_POLL_MS: '15',
    }, 'worker').reliability
    expect(config).toMatchObject({
      jobAttempts: 2, jobTimeoutMs: 75, jobHeartbeatMs: 20,
      outboxBatchSize: 3, outboxPollMs: 9, outboxLeaseMs: 40,
      outboxMaxAttempts: 4, outboxMaxAgeHours: 2, outboxMaxDelayMs: 80,
      reconcileIntervalMs: 11, jobStaleAfterMs: 90,
      eventBatchSize: 7, eventMaxReplay: 21, sseHeartbeatMs: 12,
      sseMaxLifetimeMs: 120, sseUserLimit: 1, sseTenantLimit: 2,
      sseInstanceLimit: 3, sseSessionRevalidateMs: 13, sseSlowClientMs: 14,
      sseMaxBufferedFrames: 4, sseMaxBufferedBytes: 512, sseIdlePollMs: 15,
    })
  })

  it('rejects production fault injection', () => {
    expect(() => loadNodeConfig({ ...base, APP_ENV: 'production', NODE_ENV: 'production', AIVOYA_FAULT_POINT: 'pause_after_queue_add' }, 'worker'))
      .toThrow(/AIVOYA_FAULT_POINT/)
  })

  it('rejects an idempotency response limit above the database storage cap', () => {
    expect(() => loadNodeConfig({
      ...base,
      IDEMPOTENCY_RESPONSE_MAX_BYTES: '65537',
    }, 'api')).toThrow()
  })

  it('fails closed when phase-one storage is enabled without credentials', () => {
    expect(() => loadNodeConfig({
      ...base,
      PHASE_ONE_ENABLED: 'true',
      S3_BUCKET: 'aivoya',
    }, 'api')).toThrow(/S3_/)
  })

  it('loads a dedicated bounded Luna product-vision provider without reusing the text model', () => {
    const config = loadNodeConfig({
      ...base,
      PRODUCT_VISION_BASE_URL: 'https://api.openai.com/v1',
      PRODUCT_VISION_API_KEY: 'vision-secret',
      PRODUCT_VISION_MODEL: 'gpt-5.6-luna',
      PRODUCT_VISION_PROFILE_VERSION: 'product-image-evidence/2',
      PRODUCT_VISION_MAX_TRANSPORT_BYTES: '4096',
      PRODUCT_VISION_MAX_DIMENSION: '512',
      PRODUCT_VISION_JPEG_QUALITY: '75',
    }, 'worker').productVision

    expect(config).toEqual({
      enabled: true, baseUrl: 'https://api.openai.com/v1', apiKey: 'vision-secret', model: 'gpt-5.6-luna',
      profileVersion: 'product-image-evidence/2', maxTransportBytes: 4096,
      maxDimension: 512, jpegQuality: 75, timeoutMs: 60_000, maxOutputTokens: 4_096,
    })
    expect(() => loadNodeConfig({ ...base, PRODUCT_VISION_MODEL: 'arbitrary-text-model' }, 'worker'))
      .toThrow(/PRODUCT_VISION/)
  })

  it('reuses a complete Luna LLM configuration for product vision when no dedicated settings exist', () => {
    const config = loadNodeConfig({
      ...base,
      LLM_BASE_URL: 'https://luna.example/v1',
      LLM_API_KEY: 'luna-secret',
      LLM_MODEL: 'gpt-5.6-LUNA',
      PRODUCT_VISION_PROFILE_VERSION: 'product-image-evidence/3',
      PRODUCT_VISION_MAX_TRANSPORT_BYTES: '8192',
      PRODUCT_VISION_MAX_DIMENSION: '768',
      PRODUCT_VISION_JPEG_QUALITY: '78',
    }, 'worker').productVision

    expect(config).toEqual({
      enabled: true, baseUrl: 'https://luna.example/v1', apiKey: 'luna-secret', model: 'gpt-5.6-LUNA',
      profileVersion: 'product-image-evidence/3', maxTransportBytes: 8192,
      maxDimension: 768, jpegQuality: 78, timeoutMs: 60_000, maxOutputTokens: 4_096,
    })
  })

  it('keeps dedicated product vision settings preferred over the Luna LLM fallback', () => {
    const config = loadNodeConfig({
      ...base,
      LLM_BASE_URL: 'https://luna.example/v1',
      LLM_API_KEY: 'llm-secret',
      LLM_MODEL: 'gpt-5.6-luna',
      PRODUCT_VISION_BASE_URL: 'https://vision.example/v1',
      PRODUCT_VISION_API_KEY: 'vision-secret',
      PRODUCT_VISION_MODEL: 'vision-luna',
    }, 'worker').productVision

    expect(config).toMatchObject({
      enabled: true, baseUrl: 'https://vision.example/v1', apiKey: 'vision-secret', model: 'vision-luna',
    })
  })

  it('rejects partial dedicated product vision settings instead of mixing them with Luna LLM settings', () => {
    expect(() => loadNodeConfig({
      ...base,
      LLM_BASE_URL: 'https://luna.example/v1',
      LLM_API_KEY: 'llm-secret',
      LLM_MODEL: 'gpt-5.6-luna',
      PRODUCT_VISION_API_KEY: 'partial-vision-secret',
    }, 'worker')).toThrow(/PRODUCT_VISION_BASE_URL, PRODUCT_VISION_MODEL required for PRODUCT_VISION configuration/)
  })

  it('loads bounded phase-one storage settings without exposing them in health URLs', () => {
    const config = loadNodeConfig({
      ...base,
      PHASE_ONE_ENABLED: 'true',
      S3_ENDPOINT: 'http://127.0.0.1:9000',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'access-key',
      S3_SECRET_ACCESS_KEY: 'secret-key',
      S3_BUCKET: 'aivoya',
      S3_FORCE_PATH_STYLE: 'true',
    }, 'api')

    expect(config.storage).toMatchObject({
      enabled: true,
      endpoint: 'http://127.0.0.1:9000',
      region: 'us-east-1',
      bucket: 'aivoya',
      forcePathStyle: true,
      signedUrlTtlSeconds: 600,
      uploadTtlSeconds: 86_400,
      maxBytes: 1_073_741_824,
      partSizeBytes: 8_388_608,
      maintenanceIntervalMs: 60_000,
      maintenanceBatchSize: 100,
    })
    expect(config.s3HealthUrl).not.toContain('access-key')
    expect(config.s3HealthUrl).not.toContain('secret-key')
  })

  it('bounds signed URL and multipart settings', () => {
    const storage = {
      ...base,
      PHASE_ONE_ENABLED: 'true',
      S3_ENDPOINT: 'http://127.0.0.1:9000',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'access-key',
      S3_SECRET_ACCESS_KEY: 'secret-key',
      S3_BUCKET: 'aivoya',
    }

    expect(() => loadNodeConfig({ ...storage, S3_SIGNED_URL_TTL_SECONDS: '3600' }, 'api')).toThrow()
    expect(() => loadNodeConfig({ ...storage, UPLOAD_TTL_SECONDS: '86401' }, 'api')).toThrow()
    expect(() => loadNodeConfig({ ...storage, UPLOAD_PART_SIZE_BYTES: '5242879' }, 'api')).toThrow()
    expect(() => loadNodeConfig({ ...storage, UPLOAD_MAINTENANCE_INTERVAL_MS: '999' }, 'worker')).toThrow()
    expect(() => loadNodeConfig({ ...storage, UPLOAD_MAINTENANCE_INTERVAL_MS: '86400001' }, 'worker')).toThrow()
    expect(() => loadNodeConfig({ ...storage, UPLOAD_MAINTENANCE_BATCH_SIZE: '1001' }, 'worker')).toThrow()
    expect(() => loadNodeConfig({
      ...storage,
      UPLOAD_MAX_BYTES: String(5_242_880 * 10_001),
      UPLOAD_PART_SIZE_BYTES: '5242880',
    }, 'api')).toThrow(/10,000/)
  })

  it('validates the browser-facing object-storage endpoint without exposing its value', () => {
    expect(loadNodeConfig({ ...base, S3_PUBLIC_ENDPOINT: 'https://media.example.com' }, 'api').storage.publicEndpoint)
      .toBe('https://media.example.com')
    expect(loadNodeConfig({ ...base, S3_PUBLIC_ENDPOINT: 'http://127.0.0.1:9000' }, 'api').storage.publicEndpoint)
      .toBe('http://127.0.0.1:9000')

    expect(() => loadNodeConfig({ ...base, S3_PUBLIC_ENDPOINT: 'http://storage.example.com' }, 'api'))
      .toThrow('S3_PUBLIC_ENDPOINT')
    expect(() => loadNodeConfig({ ...base, S3_PUBLIC_ENDPOINT: 'ftp://storage.example.com' }, 'api'))
      .toThrow('S3_PUBLIC_ENDPOINT')
  })

  it.each([
    'http://127.0.0.1:9000',
    'https://localhost:9000',
    'https://localhost.',
    'https://storage.local',
    'https://storage.invalid',
    'https://assets.example.localhost',
  ])('rejects a non-public S3_PUBLIC_ENDPOINT in production without echoing the value: %s', (publicEndpoint) => {
    let error: unknown
    try {
      loadNodeConfig({
        ...base,
        NODE_ENV: 'production',
        APP_ENV: 'development',
        S3_PUBLIC_ENDPOINT: publicEndpoint,
      }, 'api')
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('S3_PUBLIC_ENDPOINT')
    expect((error as Error).message).not.toContain(publicEndpoint)
  })

  it('loads the bounded product parse queue-stall threshold', () => {
    expect(loadNodeConfig(base, 'api').storage.parseQueueStalledAfterMs).toBe(90_000)
    expect(loadNodeConfig({ ...base, PRODUCT_PARSE_QUEUE_STALLED_MS: '45000' }, 'api').storage.parseQueueStalledAfterMs)
      .toBe(45_000)
    expect(() => loadNodeConfig({ ...base, PRODUCT_PARSE_QUEUE_STALLED_MS: '999' }, 'api')).toThrow()
  })

  it('loads bounded upload maintenance overrides for the Worker runtime', () => {
    const config = loadNodeConfig({
      ...base,
      PHASE_ONE_ENABLED: 'true',
      S3_ENDPOINT: 'http://127.0.0.1:9000',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'access-key',
      S3_SECRET_ACCESS_KEY: 'secret-key',
      S3_BUCKET: 'aivoya',
      UPLOAD_MAINTENANCE_INTERVAL_MS: '5000',
      UPLOAD_MAINTENANCE_BATCH_SIZE: '17',
    }, 'worker')

    expect(config.storage).toMatchObject({
      maintenanceIntervalMs: 5_000,
      maintenanceBatchSize: 17,
    })
  })

  it('loads bounded server-only LLM configuration', () => {
    const config = loadNodeConfig({
      ...base,
      LLM_BASE_URL: 'https://llm.example/v1',
      LLM_API_KEY: 'llm-secret',
      LLM_MODEL: 'structured-model',
      LLM_TIMEOUT_MS: '45000',
      LLM_MAX_INPUT_CHARACTERS: '120000',
      LLM_MAX_OUTPUT_TOKENS: '2048',
    }, 'worker')

    expect(config.llm).toEqual({
      enabled: true,
      baseUrl: 'https://llm.example/v1',
      apiKey: 'llm-secret',
      model: 'structured-model',
      timeoutMs: 45_000,
      maxInputCharacters: 120_000,
      maxOutputTokens: 2_048,
    })
  })

  it('keeps Aivo FACTORY_TOUR unconfigured by default so the live module fails closed', () => {
    expect(loadNodeConfig(base, 'worker').aivoMedia).toEqual({
      provider: 'mock',
      baseUrl: undefined,
      serviceToken: undefined,
      publicInputHosts: [],
      publicOutputHosts: [],
      pollIntervalMs: 3_000,
      maxPollAttempts: 600,
      maxDownloadBytes: 262_144_000,
    })
  })

  it('loads bounded server-only Aivo video configuration and normalizes the input allowlist', () => {
    expect(loadNodeConfig({
      ...base,
      AIVO_API_BASE_URL: 'https://aivo.example.com/',
      AIVO_SERVICE_TOKEN: 'aivo-secret',
      AIVO_PUBLIC_MEDIA_INPUT_HOSTS: ' media.example.com, CDN.EXAMPLE.COM,media.example.com ',
      AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS: ' fal.media ',
      AIVO_MEDIA_POLL_INTERVAL_MS: '2500',
      AIVO_MEDIA_MAX_POLL_ATTEMPTS: '500',
      AIVO_MEDIA_MAX_DOWNLOAD_BYTES: '104857600',
    }, 'worker').aivoMedia).toEqual({
      provider: 'mock',
      baseUrl: 'https://aivo.example.com/',
      serviceToken: 'aivo-secret',
      publicInputHosts: ['media.example.com', 'cdn.example.com'],
      publicOutputHosts: ['fal.media'],
      pollIntervalMs: 2_500,
      maxPollAttempts: 500,
      maxDownloadBytes: 104_857_600,
    })
  })

  it.each([
    ['AIVO_PUBLIC_MEDIA_INPUT_HOSTS', 'https://media.example.com'],
    ['AIVO_PUBLIC_MEDIA_INPUT_HOSTS', 'media.example.com/path'],
    ['AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS', '*.fal.media'],
    ['AIVO_MEDIA_POLL_INTERVAL_MS', '-1'],
    ['AIVO_MEDIA_MAX_POLL_ATTEMPTS', '0'],
    ['AIVO_MEDIA_MAX_DOWNLOAD_BYTES', '23'],
  ])('rejects unsafe Aivo media configuration %s=%s', (name, value) => {
    expect(() => loadNodeConfig({ ...base, [name]: value }, 'worker')).toThrow()
  })

  it('keeps digital-human live generation disabled without complete worker-only configuration', () => {
    expect(loadNodeConfig(base, 'worker').digitalHuman).toEqual({ enabled: false })
  })

  it('loads the exact Luna + HeyGen profile and bounded worker budgets', () => {
    const config = loadNodeConfig({
      ...base,
      ...digitalHumanEnv,
      DIGITAL_HUMAN_LLM_TIMEOUT_MS: '45000',
      HEYGEN_REQUEST_TIMEOUT_MS: '12000',
      DIGITAL_HUMAN_DOWNLOAD_TIMEOUT_MS: '25000',
      DIGITAL_HUMAN_DOWNLOAD_MAX_BYTES: '104857600',
      DIGITAL_HUMAN_DOWNLOAD_MAX_REDIRECTS: '2',
      DIGITAL_HUMAN_MAX_POLL_ATTEMPTS: '40',
      DIGITAL_HUMAN_POLL_INTERVAL_MS: '12000',
    }, 'worker')

    expect(config.digitalHuman).toEqual({
      enabled: true,
      llm: {
        baseUrl: 'https://luna.example/v1', apiKey: 'luna-worker-secret',
        model: 'gpt-5.6-luna', profileVersion: 'digital-human-script/en-grounded/2',
      },
      heyGen: {
        baseUrl: 'https://api.heygen.test', apiKey: 'heygen-worker-secret', voiceId: 'voice-01',
        avatarImageUrl: 'https://engintel-assets.oss-cn-beijing.aliyuncs.com/avatars/preset-01.png',
        cdnAllowedHosts: ['files.heygen.test', 'cdn.heygen.test'],
      },
      budgets: {
        llmTimeoutMs: 45_000, requestTimeoutMs: 12_000, downloadTimeoutMs: 25_000,
        downloadMaxBytes: 104_857_600, downloadMaxRedirects: 2,
        maxPollAttempts: 40, pollIntervalMs: 12_000,
      },
    })
  })

  it('uses module-specific Luna settings while the global worker LLM remains Qwen', () => {
    const config = loadNodeConfig({
      ...base,
      ...digitalHumanEnv,
      LLM_BASE_URL: 'https://qwen.example/v1',
      LLM_API_KEY: 'global-qwen-secret',
      LLM_MODEL: 'qwen-plus',
      DIGITAL_HUMAN_LLM_BASE_URL: 'https://luna.example/v1',
      DIGITAL_HUMAN_LLM_API_KEY: 'digital-human-luna-secret',
      DIGITAL_HUMAN_LLM_MODEL: 'gpt-5.6-luna',
    }, 'worker')

    expect(config.llm).toMatchObject({ model: 'qwen-plus', apiKey: 'global-qwen-secret' })
    expect(config.digitalHuman).toMatchObject({
      enabled: true,
      llm: {
        baseUrl: 'https://luna.example/v1',
        apiKey: 'digital-human-luna-secret',
        model: 'gpt-5.6-luna',
        profileVersion: 'digital-human-script/en-grounded/2',
      },
    })
    expect(config.digitalHumanAvailability).toEqual({ ready: true })
  })

  it('never exposes digital-human provider keys through the API NodeConfig', () => {
    const api = loadNodeConfig({ ...base, ...digitalHumanEnv }, 'api')
    expect(api.digitalHuman).toEqual({ enabled: false })
    expect(api.digitalHumanAvailability).toEqual({ ready: true })
    expect(JSON.stringify(api)).not.toContain('heygen-worker-secret')
  })

  it.each([
    ['HEYGEN_VOICE_ID', 'DIGITAL_HUMAN_VOICE_NOT_CONFIGURED'],
    ['HEYGEN_CDN_HOST_ALLOWLIST', 'DIGITAL_HUMAN_CDN_HOST_ALLOWLIST_NOT_CONFIGURED'],
  ] as const)('exposes a safe API preflight code when %s is missing', (field, errorCode) => {
    const api = loadNodeConfig({ ...base, ...digitalHumanEnv, [field]: undefined }, 'api')

    expect(api.digitalHuman).toEqual({ enabled: false })
    expect(api.digitalHumanAvailability).toEqual({ ready: false, errorCode })
    expect(JSON.stringify(api)).not.toContain('heygen-worker-secret')
  })

  it('rejects partial or unauthorized digital-human worker configuration', () => {
    expect(() => loadNodeConfig({ ...base, HEYGEN_API_KEY: 'partial' }, 'worker'))
      .toThrow(/DIGITAL_HUMAN_LLM_NOT_CONFIGURED/)
    expect(() => loadNodeConfig({ ...base, ...digitalHumanEnv, LLM_MODEL: 'gpt-4o' }, 'worker'))
      .toThrow(/gpt-5\.6-luna/)
    expect(() => loadNodeConfig({
      ...base, ...digitalHumanEnv, HEYGEN_CDN_HOST_ALLOWLIST: '*.heygen.test',
    }, 'worker')).toThrow(/HEYGEN_CDN_HOST_ALLOWLIST/)
    expect(() => loadNodeConfig({
      ...base, ...digitalHumanEnv, HEYGEN_VOICE_ID: 'voice-01\nheader',
    }, 'worker')).toThrow(/HEYGEN_VOICE_ID/)
  })

  it('keeps production parsing available when optional video providers are wholly unconfigured', () => {
    const config = loadNodeConfig({
      ...base,
      NODE_ENV: 'production', APP_ENV: 'production', AUTH_LOGIN_HMAC_SECRET: 'a'.repeat(32),
      PHASE_ONE_ENABLED: 'true', S3_ENDPOINT: 'https://storage.example', S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'access-key', S3_SECRET_ACCESS_KEY: 'secret-key', S3_BUCKET: 'aivoya-prod',
      LLM_BASE_URL: digitalHumanEnv.LLM_BASE_URL, LLM_API_KEY: digitalHumanEnv.LLM_API_KEY,
      LLM_MODEL: digitalHumanEnv.LLM_MODEL,
      OPENAI_API_KEY: 'openai-provider-key',
    }, 'worker')

    expect(config.digitalHuman).toEqual({ enabled: false })
    expect(config.aivoMedia).toMatchObject({
      baseUrl: undefined,
      serviceToken: undefined,
      publicInputHosts: [],
      publicOutputHosts: [],
    })
    expect(config.contentAssets.requireProvider).toBe(true)
    expect(config.productVision.enabled).toBe(true)
  })

  it('does not require or expose provider keys on an outbox-only worker', () => {
    const config = loadNodeConfig({
      ...base,
      NODE_ENV: 'production', APP_ENV: 'production', AUTH_LOGIN_HMAC_SECRET: 'a'.repeat(32),
      WORKER_ROLES: 'outbox', PHASE_ONE_ENABLED: 'true',
      S3_ENDPOINT: 'https://storage.example', S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'access-key', S3_SECRET_ACCESS_KEY: 'secret-key', S3_BUCKET: 'aivoya-prod',
      LLM_BASE_URL: 'https://llm.example/v1', LLM_API_KEY: 'generic-server-secret',
      LLM_MODEL: 'generic-model',
    }, 'worker')

    expect(config.digitalHuman).toEqual({ enabled: false })
  })

  it('keeps agent memory disabled without any Hindsight dependency by default', () => {
    expect(loadNodeConfig(base, 'worker').memory).toEqual({
      enabled: false,
      hindsightBaseUrl: undefined,
      hindsightApiToken: undefined,
      timeoutMs: 30_000,
      consolidatorEnabled: false,
      consolidationIntervalMs: 300_000,
      globalBankSeed: 'aivoya-platform-global-v1',
    })
  })

  it('requires a complete and bounded Hindsight configuration when memory is enabled', () => {
    expect(() => loadNodeConfig({ ...base, MEMORY_ENABLED: 'true' }, 'worker'))
      .toThrow(/HINDSIGHT_BASE_URL/)
    expect(() => loadNodeConfig({
      ...base,
      MEMORY_ENABLED: 'false',
      MEMORY_CONSOLIDATOR_ENABLED: 'true',
      HINDSIGHT_BASE_URL: 'http://127.0.0.1:8888',
    }, 'worker')).toThrow(/MEMORY_ENABLED/)
    expect(() => loadNodeConfig({
      ...base,
      MEMORY_ENABLED: 'true',
      HINDSIGHT_BASE_URL: 'http://127.0.0.1:8888',
      HINDSIGHT_TIMEOUT_MS: '120001',
    }, 'worker')).toThrow()
  })

  it('loads server-only Hindsight and consolidator settings without exposing the token elsewhere', () => {
    expect(loadNodeConfig({
      ...base,
      MEMORY_ENABLED: 'true',
      HINDSIGHT_BASE_URL: 'http://127.0.0.1:8888',
      HINDSIGHT_API_TOKEN: 'memory-secret',
      HINDSIGHT_TIMEOUT_MS: '45000',
      MEMORY_CONSOLIDATOR_ENABLED: 'true',
      MEMORY_CONSOLIDATION_INTERVAL_MS: '60000',
      MEMORY_GLOBAL_BANK_SEED: 'global-bank-v1',
    }, 'worker').memory).toEqual({
      enabled: true,
      hindsightBaseUrl: 'http://127.0.0.1:8888',
      hindsightApiToken: 'memory-secret',
      timeoutMs: 45_000,
      consolidatorEnabled: true,
      consolidationIntervalMs: 60_000,
      globalBankSeed: 'global-bank-v1',
    })
  })

  it('requires complete LLM configuration in production Phase 1', () => {
    expect(() => loadNodeConfig({
      ...base,
      NODE_ENV: 'production',
      APP_ENV: 'production',
      PHASE_ONE_ENABLED: 'true',
      S3_ENDPOINT: 'https://storage.example',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'access-key',
      S3_SECRET_ACCESS_KEY: 'secret-key',
      S3_BUCKET: 'aivoya-prod',
    }, 'worker')).toThrow(/LLM_BASE_URL.*LLM_API_KEY.*LLM_MODEL/)
  })

  it('forces real content providers for production Phase 1 processor workers regardless of the flag', () => {
    const productionProcessor = {
      ...base,
      NODE_ENV: 'production',
      APP_ENV: 'production',
      AUTH_LOGIN_HMAC_SECRET: 'a'.repeat(32),
      PHASE_ONE_ENABLED: 'true',
      S3_ENDPOINT: 'https://storage.example',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'access-key',
      S3_SECRET_ACCESS_KEY: 'secret-key',
      S3_BUCKET: 'aivoya-prod',
      LLM_BASE_URL: 'https://llm.example/v1',
      LLM_API_KEY: 'llm-secret',
      LLM_MODEL: 'structured-model',
      ...digitalHumanEnv,
      AIVO_API_BASE_URL: 'https://aivo.example',
      AIVO_SERVICE_TOKEN: 'aivo-token',
      S3_PUBLIC_ENDPOINT: 'https://media.example',
      AIVO_PUBLIC_MEDIA_INPUT_HOSTS: 'media.example',
      AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS: 'videos.example',
      OPENAI_API_KEY: 'openai-provider-key',
    }

    expect(loadNodeConfig({ ...productionProcessor }, 'worker').contentAssets.requireProvider).toBe(true)
    expect(loadNodeConfig({ ...productionProcessor, CONTENT_ASSET_REQUIRE_PROVIDER: 'false' }, 'worker').contentAssets.requireProvider).toBe(true)
    expect(loadNodeConfig({ ...productionProcessor, CONTENT_ASSET_REQUIRE_PROVIDER: 'true' }, 'worker').contentAssets.requireProvider).toBe(true)
  })

  it('still requires an OpenAI key for production Phase 1 processor workers', () => {
    const productionProcessor = {
      ...base,
      NODE_ENV: 'production',
      APP_ENV: 'production',
      AUTH_LOGIN_HMAC_SECRET: 'a'.repeat(32),
      PHASE_ONE_ENABLED: 'true',
      S3_ENDPOINT: 'https://storage.example',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'access-key',
      S3_SECRET_ACCESS_KEY: 'secret-key',
      S3_BUCKET: 'aivoya-prod',
      LLM_BASE_URL: 'https://llm.example/v1',
      LLM_API_KEY: 'llm-secret',
      LLM_MODEL: 'structured-model',
      ...digitalHumanEnv,
      AIVO_API_BASE_URL: 'https://aivo.example',
      AIVO_SERVICE_TOKEN: 'aivo-token',
      S3_PUBLIC_ENDPOINT: 'https://media.example',
      AIVO_PUBLIC_MEDIA_INPUT_HOSTS: 'media.example',
      AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS: 'videos.example',
    }

    expect(() => loadNodeConfig({ ...productionProcessor }, 'worker')).toThrow(/OPENAI_API_KEY/)
  })

  it('fails closed for production processor workers without dedicated vision or a Luna LLM fallback', () => {
    const productionProcessor = {
      ...base,
      NODE_ENV: 'production',
      APP_ENV: 'production',
      AUTH_LOGIN_HMAC_SECRET: 'a'.repeat(32),
      PHASE_ONE_ENABLED: 'true',
      S3_ENDPOINT: 'https://storage.example',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'access-key',
      S3_SECRET_ACCESS_KEY: 'secret-key',
      S3_BUCKET: 'aivoya-prod',
      ...digitalHumanEnv,
      LLM_BASE_URL: 'https://llm.example/v1',
      LLM_API_KEY: 'llm-secret',
      LLM_MODEL: 'structured-model',
      AIVO_API_BASE_URL: 'https://aivo.example',
      AIVO_SERVICE_TOKEN: 'aivo-token',
      S3_PUBLIC_ENDPOINT: 'https://media.example',
      AIVO_PUBLIC_MEDIA_INPUT_HOSTS: 'media.example',
      AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS: 'videos.example',
      OPENAI_API_KEY: 'openai-provider-key',
    }

    expect(() => loadNodeConfig(productionProcessor, 'worker'))
      .toThrow('PRODUCT_VISION configuration requires a complete dedicated provider or a Luna LLM fallback')
  })

  it('does not apply the content provider production gate to API, outbox-only, development, or test runtimes', () => {
    const storage = {
      PHASE_ONE_ENABLED: 'true',
      S3_ENDPOINT: 'https://storage.example',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'access-key',
      S3_SECRET_ACCESS_KEY: 'secret-key',
      S3_BUCKET: 'aivoya-prod',
    }
    const api = loadNodeConfig({
      ...base,
      ...storage,
      NODE_ENV: 'production', APP_ENV: 'production', AUTH_LOGIN_HMAC_SECRET: 'a'.repeat(32),
      LLM_BASE_URL: 'https://llm.example/v1', LLM_API_KEY: 'llm-secret', LLM_MODEL: 'structured-model',
      CONTENT_ASSET_REQUIRE_PROVIDER: 'true',
    }, 'api')
    expect(api.contentAssets.requireProvider).toBe(true)
    const outbox = loadNodeConfig({
      ...base,
      ...storage,
      NODE_ENV: 'production', APP_ENV: 'production', AUTH_LOGIN_HMAC_SECRET: 'a'.repeat(32),
      WORKER_ROLES: 'outbox',
      LLM_BASE_URL: 'https://llm.example/v1', LLM_API_KEY: 'llm-secret', LLM_MODEL: 'structured-model',
      CONTENT_ASSET_REQUIRE_PROVIDER: 'true',
    }, 'worker')
    expect(outbox.contentAssets.requireProvider).toBe(true)
    const development = loadNodeConfig({ ...base, ...storage, NODE_ENV: 'development', APP_ENV: 'development' }, 'worker')
    expect(development.contentAssets.requireProvider).toBe(false)
    const test = loadNodeConfig({ ...base, ...storage, NODE_ENV: 'test', APP_ENV: 'test' }, 'worker')
    expect(test.contentAssets.requireProvider).toBe(false)
  })
})
