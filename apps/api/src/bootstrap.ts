import { type INestApplication, RequestMethod } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { json } from 'express'
import cookieParser from 'cookie-parser'
import { Redis } from 'ioredis'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import { createDatabaseClient } from '@aivoya/database'
import { createErrorReporter, createLogger, type ErrorReporter } from '@aivoya/observability'
import { AppModule } from './app.module.js'
import { createApiHealthRuntime, type ApiHealthRuntime } from './health/dependency-probes.js'
import type { HealthDependency } from './health/health.types.js'

export interface BootstrapApiOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly listen?: boolean
  readonly config?: NodeConfig
  readonly errorReporter?: ErrorReporter
  readonly healthDependencies?: readonly HealthDependency[]
  readonly closeHealthResources?: () => Promise<void>
  /** Allows tests to install an Express probe before Nest builds its final handler. */
  readonly configureExpress?: (expressApp: {
    get(path: string, handler: (request: { ip: string; ips: readonly string[] }, response: { json(body: unknown): void }) => void): void
  }) => void
}

function createDefaultHealthRuntime(config: NodeConfig): ApiHealthRuntime {
  const database = createDatabaseClient(config.databaseUrl)
  const redis = new Redis(config.redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  })
  // Health responses deliberately own the failure state; suppress ioredis' connection event output.
  redis.on('error', () => undefined)

  return createApiHealthRuntime({
    config: {
      readinessRedisRequired: config.readinessRedisRequired,
      ...(config.s3HealthUrl ? { s3HealthUrl: config.s3HealthUrl } : {}),
      ...(config.mailpitHealthUrl ? { mailpitHealthUrl: config.mailpitHealthUrl } : {}),
    },
    database: {
      $queryRawUnsafe: (sql) => database.$queryRawUnsafe<readonly Record<string, unknown>[]>(sql),
      $disconnect: () => database.$disconnect(),
    },
    redis,
    fetchUrl: (url) => fetch(url, { signal: AbortSignal.timeout(700) }),
  })
}

export async function bootstrapApi(options: BootstrapApiOptions = {}): Promise<INestApplication> {
  const environment = options.env ?? process.env
  let config = options.config
  if (!config) {
    try {
      config = loadNodeConfig(environment, 'api')
    } catch (error) {
      if (environment.APP_ENV === 'production' && environment.DEV_LOGIN_ENABLED === 'true') {
        throw new Error('DEV_LOGIN_FORBIDDEN_IN_PRODUCTION')
      }
      throw error
    }
  }
  const errorReporter = options.errorReporter ?? await createErrorReporter(config.sentry)
  const logger = createLogger({
    service: config.serviceName,
    environment: config.appEnv,
    version: config.appVersion,
    level: config.logLevel,
  })
  const healthRuntime = options.healthDependencies
    ? {
        dependencies: options.healthDependencies,
        close: options.closeHealthResources ?? (async () => undefined),
      }
    : createDefaultHealthRuntime(config)
  let app: INestApplication
  try {
    app = await NestFactory.create(AppModule.register(
      config,
      logger,
      errorReporter,
      healthRuntime.dependencies,
      healthRuntime.close,
    ), { logger: false })
  } catch (error) {
    await healthRuntime.close()
    throw error
  }
  const expressApp = app.getHttpAdapter().getInstance() as {
    set(setting: string, value: boolean | number): void
    get(path: string, handler: (request: { ip: string; ips: readonly string[] }, response: { json(body: unknown): void }) => void): void
  }
  expressApp.set('trust proxy', config.trustProxy ? 1 : false)
  // 线索导入契约允许单批 500 条候选（LeadImportPreviewRequestSchema.candidates.max(500)），
  // 实测每条含证据后约 20KB，满额约 10MB。而 Express 默认请求体上限是 100kb——
  // 超过就在路由和鉴权之前失败，返回 500 且不留日志（现场表现：桌面端导入 154 条报
  // "Internal server error"，服务端日志里连这条请求都看不到）。
  // 上限同时覆盖 60MiB 的应用层上传契约；大文件本身仍走对象存储分片，
  // 不经过这个 JSON parser。受影响的端点均需登录及显式权限，非匿名可达。
  // Capture the raw body so payment-webhook signature verification (Alipay RSA2 / WeChat Pay V3)
  // can validate the exact bytes the provider signed — the parsed/re-serialized body won't match.
  app.use(
    json({
      limit: '60mb',
      verify: (req, _res, buf) => {
        ;(req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf)
      },
    }),
  )
  app.use(cookieParser())
  app.enableCors({ origin: config.webOrigin, credentials: true })
  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ],
  })
  options.configureExpress?.(expressApp)
  await app.init()
  if (options.listen !== false) await app.listen(config.port ?? 3355, '127.0.0.1')
  return app
}
