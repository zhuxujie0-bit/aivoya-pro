import {
  type DynamicModule,
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common'
import { APP_FILTER, APP_INTERCEPTOR, HttpAdapterHost } from '@nestjs/core'
import type { NodeConfig } from '@aivoya/config'
import { createLogger, NoopErrorReporter, type ErrorReporter, type Logger } from '@aivoya/observability'
import { HealthController } from './health/health.controller.js'
import { HealthService } from './health/health.service.js'
import { RequestContextMiddleware } from './common/request-context.middleware.js'
import { APP_LOGGER, HttpLoggingInterceptor } from './common/http-logging.interceptor.js'
import { buildAuthImports } from './auth/auth-module.factory.js'
import { ErrorReportingExceptionFilter } from './common/error-reporting-exception.filter.js'
import { SystemTestModule } from './system-test/system-test.module.js'

export const ERROR_REPORTER = Symbol('ERROR_REPORTER')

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
    errorReporter: ErrorReporter = new NoopErrorReporter(),
  ): DynamicModule {
    const environmentImports = config.appEnv === 'development'
      ? [SystemTestModule.register(config)]
      : []
    return {
      module: AppModule,
      imports: [...buildAuthImports(config), ...environmentImports],
      providers: [
        { provide: APP_LOGGER, useValue: logger },
        { provide: ERROR_REPORTER, useValue: errorReporter },
        {
          provide: APP_FILTER,
          useFactory: (reporter: ErrorReporter, adapterHost: HttpAdapterHost) =>
            new ErrorReportingExceptionFilter(reporter, adapterHost.httpAdapter),
          inject: [ERROR_REPORTER, HttpAdapterHost],
        },
        HttpLoggingInterceptor,
        { provide: APP_INTERCEPTOR, useExisting: HttpLoggingInterceptor },
      ],
    }
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*')
  }
}
