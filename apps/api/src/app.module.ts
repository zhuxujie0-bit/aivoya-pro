import {
  type DynamicModule,
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common'
import { APP_INTERCEPTOR } from '@nestjs/core'
import type { NodeConfig } from '@aivoya/config'
import { createLogger, type Logger } from '@aivoya/observability'
import { HealthController } from './health/health.controller.js'
import { HealthService } from './health/health.service.js'
import { RequestContextMiddleware } from './common/request-context.middleware.js'
import { APP_LOGGER, HttpLoggingInterceptor } from './common/http-logging.interceptor.js'
import { buildAuthImports } from './auth/auth-module.factory.js'

@Module({
  controllers: [HealthController],
  providers: [HealthService],
})
export class AppModule implements NestModule {
  static register(
    config: NodeConfig,
    logger: Logger = createLogger({
      service: config.serviceName,
      environment: config.appEnv,
      version: config.appVersion,
      level: config.logLevel,
    }),
  ): DynamicModule {
    return {
      module: AppModule,
      imports: buildAuthImports(config),
      providers: [
        { provide: APP_LOGGER, useValue: logger },
        HttpLoggingInterceptor,
        { provide: APP_INTERCEPTOR, useExisting: HttpLoggingInterceptor },
      ],
    }
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*')
  }
}
