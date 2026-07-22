import { type INestApplication, RequestMethod } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import cookieParser from 'cookie-parser'
import { loadNodeConfig } from '@aivoya/config'
import { AppModule } from './app.module.js'

export interface BootstrapApiOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly listen?: boolean
}

export async function bootstrapApi(options: BootstrapApiOptions = {}): Promise<INestApplication> {
  const config = loadNodeConfig(options.env ?? process.env, 'api')
  const app = await NestFactory.create(AppModule, { logger: false })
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
