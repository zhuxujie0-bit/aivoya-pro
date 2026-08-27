import type { ServiceName } from '@aivoya/contracts'
import { z } from 'zod'

const EnvironmentSchema = z.enum(['development', 'test', 'production'])
export type AppEnvironment = z.infer<typeof EnvironmentSchema>

/**
 * SMTP_HOST defaults to loopback on purpose: an unconfigured deployment can only reach a
 * mail server on its own machine, never a real recipient.
 */
const SmtpInputShape = {
  SMTP_HOST: z.string().trim().min(1).default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
  SMTP_SECURE: z.stringbool().default(false),
}
const SmtpInputSchema = z.object(SmtpInputShape)

export interface SmtpSettings {
  readonly host: string
  readonly port: number
  readonly secure: boolean
}

export interface AuthLoginAbuseConfig {
  readonly keyPrefix: string
  readonly hmacSecret: string | undefined
  readonly globalMaxAttempts: number
  readonly globalWindowSeconds: number
  readonly ipShortMaxAttempts: number
  readonly ipShortWindowSeconds: number
  readonly ipLongMaxAttempts: number
  readonly ipLongWindowSeconds: number
  readonly identityMaxFailures: number
  readonly identityWindowSeconds: number
  readonly identityChallengeFailures: number
  readonly ipChallengeFailures: number
  readonly ipFailureWindowSeconds: number
  readonly localArgon2MaxActive: number
  readonly localArgon2MaxWaiting: number
  readonly localArgon2MaxWaitMs: number
  readonly globalArgon2MaxActive: number
  readonly globalArgon2LeaseSeconds: number
}

export function loadSmtpSettings(env: NodeJS.ProcessEnv): SmtpSettings {
  const parsed = SmtpInputSchema.parse(env)
  return { host: parsed.SMTP_HOST, port: parsed.SMTP_PORT, secure: parsed.SMTP_SECURE }
}

export interface NodeConfig {
  readonly nodeEnv: AppEnvironment
  readonly appEnv: AppEnvironment
  readonly serviceName: ServiceName
  readonly port: number | undefined
  readonly appVersion: string
  readonly databaseUrl: string
  readonly redisUrl: string
  readonly webOrigin: string
  readonly devLoginEnabled: boolean
  readonly trustProxy: boolean
  readonly logLevel: string
  readonly readinessRedisRequired: boolean
  readonly s3HealthUrl: string | undefined
  readonly mailpitHealthUrl: string | undefined
  readonly smtp: SmtpSettings
  readonly authLoginAbuse: AuthLoginAbuseConfig
  readonly storage: Readonly<{
    enabled: boolean
    endpoint: string | undefined
    publicEndpoint: string | undefined
    region: string | undefined
    accessKeyId: string | undefined
    secretAccessKey: string | undefined
    bucket: string | undefined
    forcePathStyle: boolean
    signedUrlTtlSeconds: number
    uploadTtlSeconds: number
    maxBytes: number
    partSizeBytes: number
    maintenanceIntervalMs: number
    maintenanceBatchSize: number
  }>
  readonly llm: Readonly<{
    enabled: boolean
    baseUrl: string | undefined
    apiKey: string | undefined
    model: string | undefined
    timeoutMs: number
    maxInputCharacters: number
    maxOutputTokens: number
  }>
  readonly memory: Readonly<{
    enabled: boolean
    hindsightBaseUrl: string | undefined
    hindsightApiToken: string | undefined
    timeoutMs: number
    consolidatorEnabled: boolean
    consolidationIntervalMs: number
    globalBankSeed: string
  }>
  readonly sentry: Readonly<{
    dsn: string | undefined
    environment: string
    release: string
    tracesSampleRate: number
  }>
  readonly reliability: Readonly<{
    bullmqPrefix: string; workerRoles: readonly ('processors' | 'outbox' | 'reconciler')[];
    workerConcurrency: number; workerGlobalConcurrency: number; jobAttempts: number;
    jobTimeoutMs: number; jobLockMs: number; jobHeartbeatMs: number;
    outboxBatchSize: number; outboxPollMs: number; outboxLeaseMs: number;
    outboxMaxAttempts: number; outboxMaxAgeHours: number; outboxMaxDelayMs: number;
    reconcileIntervalMs: number; jobStaleAfterMs: number; idempotencyTtlHours: number;
    idempotencyResponseMaxBytes: number; idempotencyWaitMs: number; eventRetentionDays: number;
    eventBatchSize: number; eventMaxReplay: number; sseHeartbeatMs: number;
    sseMaxLifetimeMs: number; sseUserLimit: number; sseTenantLimit: number;
    sseInstanceLimit: number; sseSessionRevalidateMs: number; sseSlowClientMs: number;
    sseMaxBufferedFrames: number; sseMaxBufferedBytes: number; sseIdlePollMs: number;
    faultPoint: string | undefined;
  }>
}

const EnvironmentInputSchema = z.object({
  NODE_ENV: EnvironmentSchema.default('development'),
  APP_ENV: EnvironmentSchema.default('development'),
  PORT: z.coerce.number().int().positive().optional(),
  APP_VERSION: z.string().min(1).default('0.0.0'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  WEB_ORIGIN: z.string().url(),
  DEV_LOGIN_ENABLED: z.stringbool().default(false),
  TRUST_PROXY: z.stringbool().default(false),
  AUTH_LOGIN_HMAC_SECRET: z.string().min(32).optional(),
  AUTH_LOGIN_GLOBAL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100_000).default(600),
  AUTH_LOGIN_GLOBAL_WINDOW_SECONDS: z.coerce.number().int().min(1).max(86_400).default(300),
  AUTH_LOGIN_IP_SHORT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10_000).default(20),
  AUTH_LOGIN_IP_SHORT_WINDOW_SECONDS: z.coerce.number().int().min(1).max(86_400).default(60),
  AUTH_LOGIN_IP_LONG_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100_000).default(100),
  AUTH_LOGIN_IP_LONG_WINDOW_SECONDS: z.coerce.number().int().min(1).max(604_800).default(900),
  AUTH_LOGIN_IDENTITY_MAX_FAILURES: z.coerce.number().int().min(1).max(10_000).default(8),
  AUTH_LOGIN_IDENTITY_WINDOW_SECONDS: z.coerce.number().int().min(1).max(604_800).default(900),
  // 人机验证的触发阈值。与上面的硬限流分开：硬限流决定「拒绝」，这里决定「要不要先证明是人」。
  // 此前这两个阈值硬编码在服务里（identity >= 2、IP 取硬限流的一半），演示或展会撞上时只能改代码。
  AUTH_LOGIN_IDENTITY_CHALLENGE_FAILURES: z.coerce.number().int().min(1).max(10_000).default(2),
  // 按 IP 统计的「失败」次数，不是尝试次数。计尝试会让同一出口 IP 下正常登录的人互相拖累。
  AUTH_LOGIN_IP_CHALLENGE_FAILURES: z.coerce.number().int().min(1).max(10_000).default(5),
  AUTH_LOGIN_IP_FAILURE_WINDOW_SECONDS: z.coerce.number().int().min(1).max(604_800).default(900),
  AUTH_LOGIN_LOCAL_ARGON2_MAX_ACTIVE: z.coerce.number().int().min(1).max(64).default(2),
  AUTH_LOGIN_LOCAL_ARGON2_MAX_WAITING: z.coerce.number().int().min(1).max(256).default(8),
  AUTH_LOGIN_LOCAL_ARGON2_MAX_WAIT_MS: z.coerce.number().int().min(1).max(60_000).default(1_000),
  AUTH_LOGIN_GLOBAL_ARGON2_MAX_ACTIVE: z.coerce.number().int().min(1).max(128).default(4),
  AUTH_LOGIN_GLOBAL_ARGON2_LEASE_SECONDS: z.coerce.number().int().min(1).max(300).default(30),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  SENTRY_DSN: z.string().url().optional(),
  SENTRY_ENVIRONMENT: z.string().min(1).optional(),
  SENTRY_RELEASE: z.string().min(1).optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional(),
  READINESS_REDIS_REQUIRED: z.stringbool().default(false),
  PHASE_ONE_ENABLED: z.stringbool().default(false),
  S3_ENDPOINT: z.string().url().optional(),
  // Public/browser-facing S3 endpoint used ONLY for presigned URLs (upload PUT / download GET).
  // Server-side ops keep using S3_ENDPOINT (internal). Needed when MinIO is fronted by a reverse
  // proxy: the internal endpoint (e.g. http://127.0.0.1:9100) is unreachable + mixed-content-blocked
  // from an https browser, so presigned URLs must carry the public host instead.
  S3_PUBLIC_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_BUCKET: z.string().min(3).max(63).optional(),
  S3_FORCE_PATH_STYLE: z.stringbool().default(false),
  S3_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().max(900).default(600),
  UPLOAD_TTL_SECONDS: z.coerce.number().int().positive().max(86_400).default(86_400),
  UPLOAD_MAX_BYTES: z.coerce.number().int().positive().max(5_497_558_138_880).default(1_073_741_824),
  UPLOAD_PART_SIZE_BYTES: z.coerce.number().int().min(5_242_880).max(5_368_709_120).default(8_388_608),
  UPLOAD_MAINTENANCE_INTERVAL_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(60_000),
  UPLOAD_MAINTENANCE_BATCH_SIZE: z.coerce.number().int().positive().max(1_000).default(100),
  LLM_BASE_URL: z.string().url().optional(),
  LLM_API_KEY: z.string().min(1).optional(),
  LLM_MODEL: z.string().min(1).optional(),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().max(120_000).default(30_000),
  LLM_MAX_INPUT_CHARACTERS: z.coerce.number().int().positive().max(1_000_000).default(200_000),
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().max(32_768).default(4_096),
  MEMORY_ENABLED: z.stringbool().default(false),
  HINDSIGHT_BASE_URL: z.string().url().optional(),
  HINDSIGHT_API_TOKEN: z.string().min(1).optional(),
  HINDSIGHT_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(30_000),
  MEMORY_CONSOLIDATOR_ENABLED: z.stringbool().default(false),
  MEMORY_CONSOLIDATION_INTERVAL_MS: z.coerce.number().int().min(10_000).max(86_400_000).default(300_000),
  MEMORY_GLOBAL_BANK_SEED: z.string().min(8).max(160).default('aivoya-platform-global-v1'),
  MAILPIT_HEALTH_URL: z.string().url().optional(),
  ...SmtpInputShape,
  BULLMQ_PREFIX: z.string().min(1).optional(),
  WORKER_ROLES: z.string().default('processors,outbox,reconciler'),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),
  WORKER_GLOBAL_CONCURRENCY: z.coerce.number().int().positive().default(16),
  JOB_ATTEMPTS: z.coerce.number().int().positive().default(5),
  JOB_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  JOB_LOCK_MS: z.coerce.number().int().positive().default(60_000),
  JOB_HEARTBEAT_MS: z.coerce.number().int().positive().default(10_000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().positive().default(100),
  OUTBOX_POLL_MS: z.coerce.number().int().positive().default(500),
  OUTBOX_LEASE_MS: z.coerce.number().int().positive().default(30_000),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().positive().default(20),
  OUTBOX_MAX_AGE_HOURS: z.coerce.number().int().positive().default(24),
  OUTBOX_MAX_DELAY_MS: z.coerce.number().int().positive().default(300_000),
  RECONCILE_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
  JOB_STALE_AFTER_MS: z.coerce.number().int().positive().default(120_000),
  IDEMPOTENCY_TTL_HOURS: z.coerce.number().int().positive().default(168),
  IDEMPOTENCY_RESPONSE_MAX_BYTES: z.coerce.number().int().positive().max(65_536).default(65_536),
  IDEMPOTENCY_WAIT_MS: z.coerce.number().int().positive().default(5_000),
  EVENT_RETENTION_DAYS: z.coerce.number().int().positive().default(7),
  EVENT_BATCH_SIZE: z.coerce.number().int().positive().default(100),
  EVENT_MAX_REPLAY: z.coerce.number().int().positive().default(10_000),
  SSE_HEARTBEAT_MS: z.coerce.number().int().positive().default(15_000),
  SSE_MAX_LIFETIME_MS: z.coerce.number().int().positive().default(3_300_000),
  SSE_USER_LIMIT: z.coerce.number().int().positive().default(5),
  SSE_TENANT_LIMIT: z.coerce.number().int().positive().default(100),
  SSE_INSTANCE_LIMIT: z.coerce.number().int().positive().default(500),
  SSE_SESSION_REVALIDATE_MS: z.coerce.number().int().positive().default(60_000),
  SSE_SLOW_CLIENT_MS: z.coerce.number().int().positive().default(10_000),
  SSE_MAX_BUFFERED_FRAMES: z.coerce.number().int().positive().default(256),
  SSE_MAX_BUFFERED_BYTES: z.coerce.number().int().positive().default(1_048_576),
  SSE_IDLE_POLL_MS: z.coerce.number().int().positive().default(1_000),
  AIVOYA_FAULT_POINT: z.string().min(1).optional(),
}).passthrough()

export function loadNodeConfig(env: NodeJS.ProcessEnv, serviceName: ServiceName): NodeConfig {
  const parsed = EnvironmentInputSchema.parse(env)
  const port = serviceName === 'api' ? (parsed.PORT ?? 3355) : undefined
  if (serviceName === 'api' && port !== 3355) throw new Error('Aivoya API PORT must be 3355')
  if (parsed.APP_ENV === 'production' && parsed.DEV_LOGIN_ENABLED) {
    throw new Error('DEV_LOGIN_ENABLED must be false in production')
  }
  const allowedRoles = new Set(['processors', 'outbox', 'reconciler'] as const)
  const workerRoles = parsed.WORKER_ROLES.split(',').map((role) => role.trim()).filter(Boolean)
  if (workerRoles.some((role) => !allowedRoles.has(role as never))) throw new Error('WORKER_ROLES contains an unsupported role')
  if (parsed.APP_ENV === 'production' && parsed.AIVOYA_FAULT_POINT) throw new Error('AIVOYA_FAULT_POINT is forbidden in production')
  if (parsed.PHASE_ONE_ENABLED) {
    const requiredStorageSettings = [
      ['S3_ENDPOINT', parsed.S3_ENDPOINT],
      ['S3_REGION', parsed.S3_REGION],
      ['S3_ACCESS_KEY_ID', parsed.S3_ACCESS_KEY_ID],
      ['S3_SECRET_ACCESS_KEY', parsed.S3_SECRET_ACCESS_KEY],
      ['S3_BUCKET', parsed.S3_BUCKET],
    ] as const
    const missing = requiredStorageSettings
      .filter(([, value]) => !value)
      .map(([name]) => name)
    if (missing.length > 0) throw new Error(`${missing.join(', ')} required when PHASE_ONE_ENABLED=true`)
  }
  const requiredLlmSettings = [
    ['LLM_BASE_URL', parsed.LLM_BASE_URL],
    ['LLM_API_KEY', parsed.LLM_API_KEY],
    ['LLM_MODEL', parsed.LLM_MODEL],
  ] as const
  const missingLlmSettings = requiredLlmSettings.filter(([, value]) => !value).map(([name]) => name)
  const hasAnyLlmSetting = requiredLlmSettings.some(([, value]) => Boolean(value))
  if ((hasAnyLlmSetting || (parsed.APP_ENV === 'production' && parsed.PHASE_ONE_ENABLED))
    && missingLlmSettings.length > 0) {
    throw new Error(`${missingLlmSettings.join(', ')} required for LLM configuration`)
  }
  if (Math.ceil(parsed.UPLOAD_MAX_BYTES / parsed.UPLOAD_PART_SIZE_BYTES) > 10_000) {
    throw new Error('UPLOAD_MAX_BYTES requires more than 10,000 multipart parts')
  }
  if (parsed.MEMORY_ENABLED && !parsed.HINDSIGHT_BASE_URL) {
    throw new Error('HINDSIGHT_BASE_URL required when MEMORY_ENABLED=true')
  }
  if (parsed.MEMORY_CONSOLIDATOR_ENABLED && !parsed.MEMORY_ENABLED) {
    throw new Error('MEMORY_ENABLED must be true when MEMORY_CONSOLIDATOR_ENABLED=true')
  }
  if (parsed.APP_ENV === 'production' && parsed.MEMORY_ENABLED && !parsed.HINDSIGHT_API_TOKEN) {
    throw new Error('HINDSIGHT_API_TOKEN required for production memory')
  }
  if (parsed.NODE_ENV === 'production' && parsed.APP_ENV === 'production' && !parsed.AUTH_LOGIN_HMAC_SECRET) {
    throw new Error('AUTH_LOGIN_HMAC_SECRET required in production')
  }

  const reliability: NodeConfig['reliability'] = {
    bullmqPrefix: parsed.BULLMQ_PREFIX ?? `aivoya:${parsed.APP_ENV}`,
    workerRoles: workerRoles as NodeConfig['reliability']['workerRoles'],
    workerConcurrency: parsed.WORKER_CONCURRENCY,
    workerGlobalConcurrency: parsed.WORKER_GLOBAL_CONCURRENCY,
    jobAttempts: parsed.JOB_ATTEMPTS,
    jobTimeoutMs: parsed.JOB_TIMEOUT_MS,
    jobLockMs: parsed.JOB_LOCK_MS,
    jobHeartbeatMs: parsed.JOB_HEARTBEAT_MS,
    outboxBatchSize: parsed.OUTBOX_BATCH_SIZE,
    outboxPollMs: parsed.OUTBOX_POLL_MS,
    outboxLeaseMs: parsed.OUTBOX_LEASE_MS,
    outboxMaxAttempts: parsed.OUTBOX_MAX_ATTEMPTS,
    outboxMaxAgeHours: parsed.OUTBOX_MAX_AGE_HOURS,
    outboxMaxDelayMs: parsed.OUTBOX_MAX_DELAY_MS,
    reconcileIntervalMs: parsed.RECONCILE_INTERVAL_MS,
    jobStaleAfterMs: parsed.JOB_STALE_AFTER_MS,
    idempotencyTtlHours: parsed.IDEMPOTENCY_TTL_HOURS,
    idempotencyResponseMaxBytes: parsed.IDEMPOTENCY_RESPONSE_MAX_BYTES,
    idempotencyWaitMs: parsed.IDEMPOTENCY_WAIT_MS,
    eventRetentionDays: parsed.EVENT_RETENTION_DAYS,
    eventBatchSize: parsed.EVENT_BATCH_SIZE,
    eventMaxReplay: parsed.EVENT_MAX_REPLAY,
    sseHeartbeatMs: parsed.SSE_HEARTBEAT_MS,
    sseMaxLifetimeMs: parsed.SSE_MAX_LIFETIME_MS,
    sseUserLimit: parsed.SSE_USER_LIMIT,
    sseTenantLimit: parsed.SSE_TENANT_LIMIT,
    sseInstanceLimit: parsed.SSE_INSTANCE_LIMIT,
    sseSessionRevalidateMs: parsed.SSE_SESSION_REVALIDATE_MS,
    sseSlowClientMs: parsed.SSE_SLOW_CLIENT_MS,
    sseMaxBufferedFrames: parsed.SSE_MAX_BUFFERED_FRAMES,
    sseMaxBufferedBytes: parsed.SSE_MAX_BUFFERED_BYTES,
    sseIdlePollMs: parsed.SSE_IDLE_POLL_MS,
    faultPoint: parsed.AIVOYA_FAULT_POINT,
  }
  return {
    nodeEnv: parsed.NODE_ENV,
    appEnv: parsed.APP_ENV,
    serviceName,
    port,
    appVersion: parsed.APP_VERSION,
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    webOrigin: parsed.WEB_ORIGIN,
    devLoginEnabled: parsed.DEV_LOGIN_ENABLED,
    trustProxy: parsed.TRUST_PROXY,
    logLevel: parsed.LOG_LEVEL,
    readinessRedisRequired: parsed.READINESS_REDIS_REQUIRED,
    s3HealthUrl: parsed.S3_ENDPOINT ? new URL('/minio/health/live', parsed.S3_ENDPOINT).toString() : undefined,
    mailpitHealthUrl: parsed.MAILPIT_HEALTH_URL,
    smtp: { host: parsed.SMTP_HOST, port: parsed.SMTP_PORT, secure: parsed.SMTP_SECURE },
    authLoginAbuse: {
      keyPrefix: `aivoya:${parsed.APP_ENV}:auth-login:v1`,
      hmacSecret: parsed.AUTH_LOGIN_HMAC_SECRET,
      globalMaxAttempts: parsed.AUTH_LOGIN_GLOBAL_MAX_ATTEMPTS,
      globalWindowSeconds: parsed.AUTH_LOGIN_GLOBAL_WINDOW_SECONDS,
      ipShortMaxAttempts: parsed.AUTH_LOGIN_IP_SHORT_MAX_ATTEMPTS,
      ipShortWindowSeconds: parsed.AUTH_LOGIN_IP_SHORT_WINDOW_SECONDS,
      ipLongMaxAttempts: parsed.AUTH_LOGIN_IP_LONG_MAX_ATTEMPTS,
      ipLongWindowSeconds: parsed.AUTH_LOGIN_IP_LONG_WINDOW_SECONDS,
      identityMaxFailures: parsed.AUTH_LOGIN_IDENTITY_MAX_FAILURES,
      identityChallengeFailures: parsed.AUTH_LOGIN_IDENTITY_CHALLENGE_FAILURES,
      ipChallengeFailures: parsed.AUTH_LOGIN_IP_CHALLENGE_FAILURES,
      ipFailureWindowSeconds: parsed.AUTH_LOGIN_IP_FAILURE_WINDOW_SECONDS,
      identityWindowSeconds: parsed.AUTH_LOGIN_IDENTITY_WINDOW_SECONDS,
      localArgon2MaxActive: parsed.AUTH_LOGIN_LOCAL_ARGON2_MAX_ACTIVE,
      localArgon2MaxWaiting: parsed.AUTH_LOGIN_LOCAL_ARGON2_MAX_WAITING,
      localArgon2MaxWaitMs: parsed.AUTH_LOGIN_LOCAL_ARGON2_MAX_WAIT_MS,
      globalArgon2MaxActive: parsed.AUTH_LOGIN_GLOBAL_ARGON2_MAX_ACTIVE,
      globalArgon2LeaseSeconds: parsed.AUTH_LOGIN_GLOBAL_ARGON2_LEASE_SECONDS,
    },
    storage: {
      enabled: parsed.PHASE_ONE_ENABLED,
      endpoint: parsed.S3_ENDPOINT,
      publicEndpoint: parsed.S3_PUBLIC_ENDPOINT,
      region: parsed.S3_REGION,
      accessKeyId: parsed.S3_ACCESS_KEY_ID,
      secretAccessKey: parsed.S3_SECRET_ACCESS_KEY,
      bucket: parsed.S3_BUCKET,
      forcePathStyle: parsed.S3_FORCE_PATH_STYLE,
      signedUrlTtlSeconds: parsed.S3_SIGNED_URL_TTL_SECONDS,
      uploadTtlSeconds: parsed.UPLOAD_TTL_SECONDS,
      maxBytes: parsed.UPLOAD_MAX_BYTES,
      partSizeBytes: parsed.UPLOAD_PART_SIZE_BYTES,
      maintenanceIntervalMs: parsed.UPLOAD_MAINTENANCE_INTERVAL_MS,
      maintenanceBatchSize: parsed.UPLOAD_MAINTENANCE_BATCH_SIZE,
    },
    llm: {
      enabled: missingLlmSettings.length === 0,
      baseUrl: parsed.LLM_BASE_URL,
      apiKey: parsed.LLM_API_KEY,
      model: parsed.LLM_MODEL,
      timeoutMs: parsed.LLM_TIMEOUT_MS,
      maxInputCharacters: parsed.LLM_MAX_INPUT_CHARACTERS,
      maxOutputTokens: parsed.LLM_MAX_OUTPUT_TOKENS,
    },
    memory: {
      enabled: parsed.MEMORY_ENABLED,
      hindsightBaseUrl: parsed.HINDSIGHT_BASE_URL,
      hindsightApiToken: parsed.HINDSIGHT_API_TOKEN,
      timeoutMs: parsed.HINDSIGHT_TIMEOUT_MS,
      consolidatorEnabled: parsed.MEMORY_CONSOLIDATOR_ENABLED,
      consolidationIntervalMs: parsed.MEMORY_CONSOLIDATION_INTERVAL_MS,
      globalBankSeed: parsed.MEMORY_GLOBAL_BANK_SEED,
    },
    sentry: {
      dsn: parsed.SENTRY_DSN,
      environment: parsed.SENTRY_ENVIRONMENT ?? parsed.APP_ENV,
      release: parsed.SENTRY_RELEASE ?? parsed.APP_VERSION,
      tracesSampleRate: parsed.SENTRY_TRACES_SAMPLE_RATE ?? (parsed.APP_ENV === 'production' ? 0.05 : 0),
    },
    reliability,
  }
}
