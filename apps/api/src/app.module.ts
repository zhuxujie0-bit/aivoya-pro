import {
  type DynamicModule,
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { HealthController } from './health/health.controller.js'
import { HealthService } from './health/health.service.js'
import { RequestContextMiddleware } from './common/request-context.middleware.js'
import { buildAuthImports } from './auth/auth-module.factory.js'

@Module({
  controllers: [HealthController],
  providers: [HealthService],
})
export class AppModule implements NestModule {
  static register(config: NodeConfig): DynamicModule {
    return {
      module: AppModule,
      imports: buildAuthImports(config),
    }
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*')
  }
}
