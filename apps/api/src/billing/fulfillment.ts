import { adjustTenantCredit, assignPlanToTenant } from '@aivoya/database'
import { PACKS } from '@aivoya/contracts/pricing/catalog'

/**
 * Provision a paid purchase — the single place that turns a completed purchase into entitlements.
 * Mirrors the mapping the operator's approve path uses (billing-admin.service.approveBillingIntent):
 *   - topup → adjustTenantCredit on the non-expiring 'wallet' bucket, delta = pack.quantity * quantity
 *   - plan  → assignPlanToTenant (rebuilds the monthly quota buckets)
 * Runs against the admin (BYPASSRLS / owner-capable) connection, same as the operator flow.
 */
export interface FulfillInput {
  tenantId: string
  kind: 'plan' | 'topup'
  planKey?: string | null
  packId?: string | null
  quantity: number
  reason: string
}

export async function fulfillPurchase(databaseUrl: string, input: FulfillInput): Promise<void> {
  const now = new Date().toISOString()
  if (input.kind === 'topup') {
    const pack = PACKS.find((p) => p.id === input.packId)
    if (!pack) return
    await adjustTenantCredit(databaseUrl, {
      tenantId: input.tenantId,
      entitlementKey: pack.creditKey,
      periodKey: 'wallet',
      delta: pack.quantity * input.quantity,
      reason: input.reason,
      now,
    })
  } else if (input.kind === 'plan' && input.planKey) {
    await assignPlanToTenant(databaseUrl, { tenantId: input.tenantId, planKey: input.planKey, now })
  }
}
