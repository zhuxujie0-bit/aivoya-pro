import { ForbiddenException, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common'
import { requestContextStore } from '@aivoya/observability'
import type { Request } from 'express'

@Injectable()
export class AuthenticatedRequestContextGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const auth = context.switchToHttp().getRequest<Request>().auth
    if (!auth) throw new ForbiddenException({ code: 'TENANT_ACCESS_DENIED' })

    requestContextStore.assign({
      actorId: auth.actorId,
      tenantId: auth.tenantId,
      membershipId: auth.membershipId,
      sessionId: auth.sessionId,
      permissions: auth.permissions,
    })
    return true
  }
}
