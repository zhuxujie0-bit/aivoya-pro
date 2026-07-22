import { ForbiddenException, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common'
import { withTenantTransaction } from '@aivoya/database'
import { requestContextStore } from '@aivoya/observability'
import type { Request } from 'express'

@Injectable()
export class TenantGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>()
    const auth = request.auth
    const current = requestContextStore.require()
    if (!auth
      || auth.actorId !== current.actorId
      || auth.tenantId !== current.tenantId
      || auth.membershipId !== current.membershipId
      || auth.sessionId !== current.sessionId) {
      throw new ForbiddenException({ code: 'TENANT_ACCESS_DENIED' })
    }

    const membership = await withTenantTransaction(
      { tenantId: auth.tenantId, actorId: auth.actorId, requestId: current.requestId },
      async (tx) => tx.membership.findFirst({
        where: {
          id: auth.membershipId,
          tenantId: auth.tenantId,
          userId: auth.actorId,
          status: 'ACTIVE',
          tenant: { status: 'ACTIVE' },
        },
        select: { id: true },
      }),
    )
    if (!membership) throw new ForbiddenException({ code: 'TENANT_ACCESS_DENIED' })
    return true
  }
}
