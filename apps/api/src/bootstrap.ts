import { type INestApplication, RequestMethod } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import cookieParser from 'cookie-parser'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import { createErrorReporter, createLogger, type ErrorReporter } from '@aivoya/observability'
import { AppModule } from './app.module.js'

export interface BootstrapApiOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly listen?: boolean
  readonly config?: NodeConfig
  readonly errorReporter?: ErrorReporter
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
  const app = await NestFactory.create(AppModule.register(config, logger, errorReporter), { logger: false })
  const expressApp = app.getHttpAdapter().getInstance() as {
    set(setting: string, value: boolean): void
  }
  expressApp.set('trust proxy', config.trustProxy)
  app.use(cookieParser())
  app.enableCors({ origin: config.webOrigin, credentials: true })
  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ],
  })
  await app.init()
  if (options.listen !== false) await app.listen(config.port ?? 3355, '127.0.0.1')
  return app
}
