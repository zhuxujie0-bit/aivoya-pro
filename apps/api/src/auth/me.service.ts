import { Injectable, UnauthorizedException } from '@nestjs/common'
import type { MeResponse } from '@aivoya/contracts'
import { withTenantTransaction } from '@aivoya/database'
import { requestContextStore } from '@aivoya/observability'
import type { SessionPrincipal } from './session-principal.js'

@Injectable()
export class MeService {
  async getCurrentUser(principal: SessionPrincipal): Promise<MeResponse> {
    const context = requestContextStore.require()
    const now = new Date()
    const current = await withTenantTransaction(
      { tenantId: principal.tenantId, actorId: principal.userId, requestId: context.requestId },
      async (tx) => {
        const membership = await tx.membership.findFirst({
          where: {
            id: principal.membershipId,
            tenantId: principal.tenantId,
            userId: principal.userId,
            status: 'ACTIVE',
            tenant: { status: 'ACTIVE' },
          },
          include: { tenant: true },
        })
        if (!membership) return null

        const subscription = await tx.tenantSubscription.findFirst({
          where: {
            tenantId: principal.tenantId,
            status: 'ACTIVE',
            startsAt: { lte: now },
            OR: [{ endsAt: null }, { endsAt: { gt: now } }],
          },
          orderBy: { startsAt: 'desc' },
          include: {
            plan: {
              include: {
                planEntitlements: {
                  orderBy: { entitlementKey: 'asc' },
                  include: { entitlement: true },
                },
              },
            },
            quotaBuckets: { orderBy: { updatedAt: 'desc' } },
          },
        })
        return { membership, subscription }
      },
    )
    if (!current) throw new UnauthorizedException({ code: 'AUTH_REQUIRED' })

    const buckets = new Map(
      current.subscription?.quotaBuckets.map((bucket) => [bucket.entitlementKey, bucket]) ?? [],
    )
    const entitlements = current.subscription?.plan.planEntitlements.map((entitlement) => {
      if (entitlement.entitlement.kind === 'FEATURE') {
        return { key: entitlement.entitlementKey, kind: 'FEATURE' as const, enabled: entitlement.enabled, limit: null, used: null, reserved: null }
      }
      const bucket = buckets.get(entitlement.entitlementKey)
      return {
        key: entitlement.entitlementKey,
        kind: 'QUOTA' as const,
        enabled: entitlement.enabled,
        limit: bucket?.limitValue.toString() ?? null,
        used: bucket?.usedValue.toString() ?? null,
        reserved: bucket?.reservedValue.toString() ?? null,
      }
    }) ?? []

    return {
      user: { id: principal.userId, email: principal.email, displayName: principal.displayName, locale: principal.locale },
      tenant: {
        id: current.membership.tenant.id,
        slug: current.membership.tenant.slug,
        name: current.membership.tenant.name,
        timezone: current.membership.tenant.timezone,
        locale: current.membership.tenant.locale,
        accountManagerName: current.membership.tenant.accountManagerName,
        accountManagerEmail: current.membership.tenant.accountManagerEmail,
      },
      membership: { id: current.membership.id, roles: [...principal.roles] },
      permissions: [...principal.permissions],
      subscription: current.subscription
        ? { planKey: current.subscription.plan.key, planName: current.subscription.plan.name, endsAt: current.subscription.endsAt?.toISOString() ?? null }
        : null,
      entitlements,
      sessionExpiresAt: principal.expiresAt.toISOString(),
    }
  }
}
