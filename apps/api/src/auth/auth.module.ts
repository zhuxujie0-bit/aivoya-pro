import { Module } from '@nestjs/common'
import { APP_INTERCEPTOR } from '@nestjs/core'
import { SecurityEventService } from '@aivoya/database'
import { AuthenticatedRequestContextGuard } from './authenticated-request-context.guard.js'
import { AuthenticatedRequestContextInterceptor } from './authenticated-request-context.interceptor.js'
import { AuthController } from './auth.controller.js'
import { DesktopAccessTokenRepository } from './desktop/desktop-access-token.repository.js'
import { DesktopAuthController } from './desktop/desktop-auth.controller.js'
import { DesktopAuthService } from './desktop/desktop-auth.service.js'
import { PasswordLoginRepository } from './desktop/password-login.repository.js'
import { BillingIntentService } from './billing-intent.service.js'
import { MeService } from './me.service.js'
import { PermissionGuard } from './permission.guard.js'
import { SessionRepository } from './session.repository.js'
import { SessionAuthGuard } from './session-auth.guard.js'
import { SessionService } from './session.service.js'
import { TenantGuard } from './tenant.guard.js'
import { DevLoginService } from './dev/dev-login.service.js'
import { PasswordLoginService } from './password-login.service.js'
@Module({
  controllers: [AuthController, DesktopAuthController],
  providers: [
    SessionRepository,
    DesktopAccessTokenRepository,
    PasswordLoginRepository,
    DesktopAuthService,
    SecurityEventService,
    SessionService,
    SessionAuthGuard,
    AuthenticatedRequestContextGuard,
    TenantGuard,
    PermissionGuard,
    AuthenticatedRequestContextInterceptor,
    {
      provide: APP_INTERCEPTOR,
      useExisting: AuthenticatedRequestContextInterceptor,
    },
    MeService,
    BillingIntentService,
    DevLoginService,
    PasswordLoginService,
  ],
  exports: [
    SessionRepository,
    DesktopAccessTokenRepository,
    SecurityEventService,
    SessionService,
    SessionAuthGuard,
    AuthenticatedRequestContextGuard,
    TenantGuard,
    PermissionGuard,
    DevLoginService,
    PasswordLoginService,
  ],
})
export class AuthModule {}
