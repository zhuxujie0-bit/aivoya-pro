import type { ServiceName } from '@aivoya/contracts'
import { z } from 'zod'

const EnvironmentSchema = z.enum(['development', 'test', 'production'])
export type AppEnvironment = z.infer<typeof EnvironmentSchema>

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
  readonly sentry: Readonly<{
    dsn: string | undefined
    environment: string
    release: string
    tracesSampleRate: number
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
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  SENTRY_DSN: z.string().url().optional(),
  SENTRY_ENVIRONMENT: z.string().min(1).optional(),
  SENTRY_RELEASE: z.string().min(1).optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional(),
  READINESS_REDIS_REQUIRED: z.stringbool().default(false),
  S3_ENDPOINT: z.string().url().optional(),
  MAILPIT_HEALTH_URL: z.string().url().optional(),
}).passthrough()

export function loadNodeConfig(env: NodeJS.ProcessEnv, serviceName: ServiceName): NodeConfig {
  const parsed = EnvironmentInputSchema.parse(env)
  const port = serviceName === 'api' ? (parsed.PORT ?? 3355) : undefined
  if (serviceName === 'api' && port !== 3355) throw new Error('Aivoya API PORT must be 3355')
  if (parsed.APP_ENV === 'production' && parsed.DEV_LOGIN_ENABLED) {
    throw new Error('DEV_LOGIN_ENABLED must be false in production')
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
    sentry: {
      dsn: parsed.SENTRY_DSN,
      environment: parsed.SENTRY_ENVIRONMENT ?? parsed.APP_ENV,
      release: parsed.SENTRY_RELEASE ?? parsed.APP_VERSION,
      tracesSampleRate: parsed.SENTRY_TRACES_SAMPLE_RATE ?? (parsed.APP_ENV === 'production' ? 0.05 : 0),
    },
  }
}
