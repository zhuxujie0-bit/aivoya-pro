import { Module } from '@nestjs/common'
import { AuthenticatedRequestContextInterceptor } from './authenticated-request-context.interceptor.js'
import { AuthController } from './auth.controller.js'
import { MeService } from './me.service.js'
import { PermissionGuard } from './permission.guard.js'
import { SessionRepository } from './session.repository.js'
import { SessionAuthGuard } from './session-auth.guard.js'
import { SessionService } from './session.service.js'
import { TenantGuard } from './tenant.guard.js'
@Module({
  controllers: [AuthController],
  providers: [
    SessionRepository,
    SessionService,
    SessionAuthGuard,
    TenantGuard,
    PermissionGuard,
    AuthenticatedRequestContextInterceptor,
    MeService,
  ],
  exports: [
    SessionRepository,
    SessionService,
    SessionAuthGuard,
    TenantGuard,
    PermissionGuard,
    AuthenticatedRequestContextInterceptor,
  ],
})
export class AuthModule {}
