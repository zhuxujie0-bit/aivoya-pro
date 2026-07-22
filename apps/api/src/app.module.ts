import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common'
import { HealthController } from './health/health.controller.js'
import { HealthService } from './health/health.service.js'
import { RequestContextMiddleware } from './common/request-context.middleware.js'
import { AuthModule } from './auth/auth.module.js'

@Module({
  imports: [AuthModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*')
  }
}
