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

    // Quota buckets exist per billing period. The gate charges the current-month bucket
    // (periodKey='YYYY-MM', UTC) first, then the non-expiring 'wallet' top-up bucket — so a
    // credit's real balance is the SUM of exactly those two. Aggregate them per entitlement.
    //
    // The previous code built `new Map(entitlementKey -> bucket)` over ALL periods; with the
    // buckets ordered updatedAt-desc, the Map kept the *last* (oldest-updated) row per key — a
    // prior-month or freshly-reset bucket with used=0 — so `used` always read 0 the moment a
    // tenant had more than one period bucket. That made the billing meters never move.
    const currentPeriod = now.toISOString().slice(0, 7)
    const allBuckets = current.subscription?.quotaBuckets ?? []
    const totals = new Map<string, { limit: bigint; used: bigint; reserved: bigint }>()
    for (const bucket of allBuckets) {
      if (bucket.periodKey !== currentPeriod && bucket.periodKey !== 'wallet') continue
      const sum = totals.get(bucket.entitlementKey) ?? { limit: 0n, used: 0n, reserved: 0n }
      totals.set(bucket.entitlementKey, {
        limit: sum.limit + bucket.limitValue,
        used: sum.used + bucket.usedValue,
        reserved: sum.reserved + bucket.reservedValue,
      })
    }
    // Fallback: if a key has no current-month/wallet bucket yet (e.g. the brief window at month
    // rollover before the monthly-reset job provisions the new period), surface its newest bucket
    // so the limit still renders instead of blanking. allBuckets is updatedAt-desc, so the first
    // hit per key is the newest.
    const newestByKey = new Map<string, (typeof allBuckets)[number]>()
    for (const bucket of allBuckets) {
      if (!newestByKey.has(bucket.entitlementKey)) newestByKey.set(bucket.entitlementKey, bucket)
    }
    const entitlements = current.subscription?.plan.planEntitlements.map((entitlement) => {
      if (entitlement.entitlement.kind === 'FEATURE') {
        return { key: entitlement.entitlementKey, kind: 'FEATURE' as const, enabled: entitlement.enabled, limit: null, used: null, reserved: null }
      }
      const fallback = newestByKey.get(entitlement.entitlementKey)
      const total = totals.get(entitlement.entitlementKey)
        ?? (fallback ? { limit: fallback.limitValue, used: fallback.usedValue, reserved: fallback.reservedValue } : null)
      return {
        key: entitlement.entitlementKey,
        kind: 'QUOTA' as const,
        enabled: entitlement.enabled,
        limit: total?.limit.toString() ?? null,
        used: total?.used.toString() ?? null,
        reserved: total?.reserved.toString() ?? null,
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
