import { ForbiddenException } from '@nestjs/common'
import type { Prisma } from '@aivoya/database'
import { PLAN_KEYS, PLANS, UNLIMITED, type PlanKey } from '@aivoya/contracts/pricing/catalog'

/**
 * Seat cap enforcement (member cap by plan, with an optional per-tenant override).
 *
 * The effective cap is `tenant.seatLimitOverride ?? PLANS[planKey].seats`: an operator can
 * manually add seats (the override) without changing the plan. Occupied seats = active
 * memberships + live pending invites.
 *
 * Fail-open philosophy (mirrors the quota gate): if there's neither an override nor a mappable
 * active-subscription plan, do NOT block. UNLIMITED (-1) = no cap.
 *
 * Runs inside the caller's existing transaction so it reuses the same connection (with
 * app.tenant_id set); scopes every query by tenantId explicitly (the runtime role may bypass RLS).
 */

export interface SeatUsage {
  used: number
  /** Effective seat cap: a positive number, UNLIMITED (-1), or null when uncapped (fail-open). */
  limit: number | null
  /** Active subscription plan key, or null when none/unmappable. */
  planKey: string | null
  /** Plan's default seat count (null when no mappable active plan). */
  planDefault: number | null
  /** Per-tenant manual override (null when unset). */
  override: number | null
}

interface SeatContext {
  planKey: string | null
  planDefault: number | null
  override: number | null
  used: number
}

async function loadSeatContext(
  tx: Prisma.TransactionClient,
  tenantId: string,
  now: Date,
): Promise<SeatContext> {
  const [subscription, tenant] = await Promise.all([
    tx.tenantSubscription.findFirst({
      where: {
        tenantId,
        status: 'ACTIVE',
        startsAt: { lte: now },
        OR: [{ endsAt: null }, { endsAt: { gt: now } }],
      },
      orderBy: { startsAt: 'desc' },
      include: { plan: { select: { key: true } } },
    }),
    tx.tenant.findUnique({ where: { id: tenantId }, select: { seatLimitOverride: true } }),
  ])

  const rawKey = subscription?.plan.key ?? null
  const planKey =
    rawKey && (PLAN_KEYS as readonly string[]).includes(rawKey) ? rawKey : null
  const planDefault = planKey ? PLANS[planKey as PlanKey].seats : null
  const override = tenant?.seatLimitOverride ?? null

  const [activeMembers, pendingInvites] = await Promise.all([
    tx.membership.count({ where: { tenantId, status: { not: 'REMOVED' } } }),
    tx.invite.count({
      where: { tenantId, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
    }),
  ])

  return { planKey, planDefault, override, used: activeMembers + pendingInvites }
}

/** Effective cap: the override wins when set, else the plan default (null = uncapped). */
function effectiveLimit(planDefault: number | null, override: number | null): number | null {
  return override ?? planDefault
}

/** Read-only seat usage for display (operator console). Never throws. */
export async function computeSeatUsage(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<SeatUsage> {
  const { planKey, planDefault, override, used } = await loadSeatContext(tx, tenantId, new Date())
  return { used, limit: effectiveLimit(planDefault, override), planKey, planDefault, override }
}

/** Throws SEAT_LIMIT_EXCEEDED when adding one more member would exceed the effective cap. */
export async function assertSeatAvailable(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<void> {
  const { planDefault, override, used } = await loadSeatContext(tx, tenantId, new Date())
  const limit = effectiveLimit(planDefault, override)
  if (limit === null) return // no plan and no override → fail open
  if (limit === UNLIMITED) return // unlimited → no cap
  if (used >= limit) {
    throw new ForbiddenException({ code: 'SEAT_LIMIT_EXCEEDED' })
  }
}
