import { Inject, Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from '@nestjs/common'
import { requestContextStore } from '@aivoya/observability'
import type { Request } from 'express'
import { authContextFromPrincipal } from './auth-context.js'
import { extractAuthCredential } from './auth-credential.extractor.js'
import { DesktopAccessTokenRepository } from './desktop/desktop-access-token.repository.js'
import { SessionService } from './session.service.js'

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(DesktopAccessTokenRepository) private readonly desktopAccess: DesktopAccessTokenRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>()
    const credential = extractAuthCredential(request)
    const principal = credential?.kind === 'cookie_session'
      ? await this.sessions.authenticate(credential.token)
      : credential?.kind === 'desktop_access'
        ? await this.desktopAccess.resolve(credential.token)
        : null
    if (!credential || !principal) throw new UnauthorizedException({ code: 'AUTH_REQUIRED' })

    request.principal = principal
    request.auth = authContextFromPrincipal(principal)
    request.requestId = requestContextStore.require().requestId
    request.sessionToken = credential.token
    return true
  }
}
