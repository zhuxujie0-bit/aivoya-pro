import { ForbiddenException } from '@nestjs/common'
import type { Prisma } from '@aivoya/database'
import { PLAN_KEYS, PLANS, UNLIMITED, type PlanKey } from '@aivoya/contracts/pricing/catalog'

/**
 * Seat cap enforcement (member cap by plan).
 *
 * Resolves the tenant's ACTIVE subscription plan key, reads PLANS[planKey].seats from the
 * pricing catalog, counts occupied seats (active memberships + live pending invites), and
 * throws SEAT_LIMIT_EXCEEDED when adding one more would exceed the cap.
 *
 * Fail-open philosophy (mirrors the quota gate): if the tenant has no active subscription,
 * or the plan key can't be mapped to a catalog entry, do NOT block. UNLIMITED (-1) = no cap.
 *
 * Runs inside the caller's existing privileged transaction so it reuses the same connection
 * (with app.tenant_id set); scopes every query by tenantId explicitly (the runtime role may
 * bypass RLS).
 */
export async function assertSeatAvailable(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<void> {
  const now = new Date()

  const subscription = await tx.tenantSubscription.findFirst({
    where: {
      tenantId,
      status: 'ACTIVE',
      startsAt: { lte: now },
      OR: [{ endsAt: null }, { endsAt: { gt: now } }],
    },
    orderBy: { startsAt: 'desc' },
    include: { plan: { select: { key: true } } },
  })
  // No active subscription/plan → fail open.
  if (!subscription) return

  const rawKey = subscription.plan.key
  if (!(PLAN_KEYS as readonly string[]).includes(rawKey)) return // unmappable → fail open
  const seats = PLANS[rawKey as PlanKey].seats
  if (seats === UNLIMITED) return // unlimited → no cap

  const activeMembers = await tx.membership.count({
    where: { tenantId, status: { not: 'REMOVED' } },
  })
  const pendingInvites = await tx.invite.count({
    where: { tenantId, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
  })

  const occupied = activeMembers + pendingInvites
  if (occupied >= seats) {
    throw new ForbiddenException({ code: 'SEAT_LIMIT_EXCEEDED' })
  }
}
