import { Injectable, UnauthorizedException } from '@nestjs/common'
import type { MeResponse } from '@aivoya/contracts'
import { withTenantTransaction } from '@aivoya/database'
import { requestContextStore } from '@aivoya/observability'
import type { SessionPrincipal } from './session-principal.js'

@Injectable()
export class MeService {
  async getCurrentUser(principal: SessionPrincipal): Promise<MeResponse> {
    const context = requestContextStore.assign({
      actorId: principal.userId,
      tenantId: principal.tenantId,
      membershipId: principal.membershipId,
      sessionId: principal.sessionId,
      permissions: principal.permissions,
    })
    const current = await withTenantTransaction(
      { tenantId: principal.tenantId, actorId: principal.userId, requestId: context.requestId },
      async (tx) => tx.membership.findFirst({
        where: {
          id: principal.membershipId,
          tenantId: principal.tenantId,
          userId: principal.userId,
          status: 'ACTIVE',
          tenant: { status: 'ACTIVE' },
        },
        include: { tenant: true },
      }),
    )
    if (!current) throw new UnauthorizedException({ code: 'AUTH_REQUIRED' })

    return {
      user: { id: principal.userId, email: principal.email, displayName: principal.displayName, locale: principal.locale },
      tenant: {
        id: current.tenant.id,
        slug: current.tenant.slug,
        name: current.tenant.name,
        timezone: current.tenant.timezone,
        locale: current.tenant.locale,
      },
      membership: { id: current.id, roles: [...principal.roles] },
      permissions: [...principal.permissions],
      entitlements: [],
      sessionExpiresAt: principal.expiresAt.toISOString(),
    }
  }
}
