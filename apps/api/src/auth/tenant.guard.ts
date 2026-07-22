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
      || (current.actorId !== null && auth.actorId !== current.actorId)
      || (current.tenantId !== null && auth.tenantId !== current.tenantId)
      || (current.membershipId !== null && auth.membershipId !== current.membershipId)
      || (current.sessionId !== null && auth.sessionId !== current.sessionId)) {
      throw new ForbiddenException({ code: 'TENANT_ACCESS_DENIED' })
    }
    const assigned = requestContextStore.assign({
      actorId: auth.actorId,
      tenantId: auth.tenantId,
      membershipId: auth.membershipId,
      sessionId: auth.sessionId,
      permissions: auth.permissions,
    })

    const membership = await withTenantTransaction(
      { tenantId: auth.tenantId, actorId: auth.actorId, requestId: assigned.requestId },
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
