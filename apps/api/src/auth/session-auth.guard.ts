import { Inject, Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from '@nestjs/common'
import { requestContextStore } from '@aivoya/observability'
import type { Request } from 'express'
import { authContextFromPrincipal } from './auth-context.js'
import { extractSessionToken } from './session-cookie.extractor.js'
import { SessionService } from './session.service.js'

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>()
    const token = extractSessionToken(request)
    const principal = token ? await this.sessions.authenticate(token) : null
    if (!token || !principal) throw new UnauthorizedException({ code: 'AUTH_REQUIRED' })

    request.principal = principal
    request.auth = authContextFromPrincipal(principal)
    request.requestId = requestContextStore.require().requestId
    request.sessionToken = token
    return true
  }
}
