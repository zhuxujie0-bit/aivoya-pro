import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { CREDIT_KEYS } from '@aivoya/contracts'

/**
 * Monthly quota reset: for every ACTIVE tenant subscription, (re)builds the tenant's
 * current-month plan QuotaBuckets from the plan's PlanEntitlement limits, resetting
 * used/reserved back to zero. Non-expiring paid top-ups live in `period_key = 'wallet'`
 * buckets and are never touched — only the current-month plan bucket is reset.
 *
 * Records one AuditEvent per tenant. Uses one transaction per subscription and sets
 * `app.tenant_id` per tenant so writes satisfy RLS.
 *
 * IMPORTANT: `tenants` and quota tables enforce FORCE ROW LEVEL SECURITY keyed on
 * `app.tenant_id`, and `aivoya_owner` is NOT a BYPASSRLS role. The cross-tenant read of
 * ACTIVE subscriptions therefore requires a privileged (BYPASSRLS) database connection —
 * locally the dev superuser; in production a dedicated `aivoya_admin` role. This mirrors
 * the billing-admin cross-tenant convention (no `SET ROLE`).
 */

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

export type ResetMonthlyQuotasInput = Readonly<{
  /** ISO timestamp; drives the monthly period key ('YYYY-MM'). */
  now: string
  /** Optional idempotency/trace id. */
  requestId?: string
}>

export type ResetMonthlyQuotasResult = Readonly<{
  subscriptionsProcessed: number
  bucketsReset: number
}>

export class ResetMonthlyQuotasError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'ResetMonthlyQuotasError'
  }
}

type ActiveSubscription = Readonly<{
  subscriptionId: string
  tenantId: string
  planId: string
  planVersion: number
}>

export async function resetMonthlyQuotas(
  databaseUrl: string,
  input: ResetMonthlyQuotasInput,
): Promise<ResetMonthlyQuotasResult> {
  if (!databaseUrl) throw new ResetMonthlyQuotasError('DATABASE_URL_REQUIRED')
  const requestId = input.requestId ?? randomUUID()
  const periodKey = new Date(input.now).toISOString().slice(0, 7)

  const client = new Client({ connectionString: databaseUrl })
  let subscriptionsProcessed = 0
  let bucketsReset = 0
  try {
    await client.connect()

    // Cross-tenant read: no SET ROLE (requires BYPASSRLS connection, see file header).
    const subscriptions = await readActiveSubscriptions(client)

    for (const subscription of subscriptions) {
      const reset = await resetSubscription(client, subscription, periodKey, requestId, input.now)
      subscriptionsProcessed += 1
      bucketsReset += reset
    }

    return { subscriptionsProcessed, bucketsReset }
  } catch (error) {
    if (error instanceof ResetMonthlyQuotasError) throw error
    console.error('resetMonthlyQuotas underlying error:', error)
    throw new ResetMonthlyQuotasError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}

async function readActiveSubscriptions(client: Client): Promise<ActiveSubscription[]> {
  const rows = await client.query<{
    id: string
    tenant_id: string
    plan_id: string
    plan_version: number
  }>(
    `SELECT ts.id, ts.tenant_id, ts.plan_id, ts.plan_version
     FROM public.tenant_subscriptions ts
     JOIN public.tenants t ON t.id = ts.tenant_id
     WHERE ts.status = 'ACTIVE' AND t.status = 'ACTIVE'
     ORDER BY ts.tenant_id`,
  )
  return rows.rows.map((row) => ({
    subscriptionId: row.id,
    tenantId: row.tenant_id,
    planId: row.plan_id,
    planVersion: row.plan_version,
  }))
}

async function resetSubscription(
  client: Client,
  subscription: ActiveSubscription,
  periodKey: string,
  requestId: string,
  now: string,
): Promise<number> {
  let started = false
  try {
    await client.query('BEGIN')
    started = true
    // No SET ROLE: cross-tenant admin runs on a BYPASSRLS connection. Set app.tenant_id so
    // writes satisfy RLS (and populate the audit context) under either connection type.
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
      [subscription.tenantId, SYSTEM_ACTOR_ID, requestId],
    )

    const entitlements = await client.query<{ entitlement_key: string; limit_value: string | null }>(
      'SELECT entitlement_key, limit_value::text FROM public.plan_entitlements WHERE plan_id = $1 AND plan_version = $2 AND enabled = TRUE',
      [subscription.planId, subscription.planVersion],
    )

    let bucketsReset = 0
    for (const entitlement of entitlements.rows) {
      // Only the six customer-facing credit meters get a monthly plan bucket.
      if (!(CREDIT_KEYS as readonly string[]).includes(entitlement.entitlement_key)) continue
      if (entitlement.limit_value === null) continue

      const existing = await client.query<{ id: string }>(
        `SELECT id FROM public.quota_buckets
         WHERE tenant_id = $1 AND entitlement_key = $2 AND period_key = $3 FOR UPDATE`,
        [subscription.tenantId, entitlement.entitlement_key, periodKey],
      )
      if (existing.rows.length === 0) {
        await client.query(
          `INSERT INTO public.quota_buckets
             (tenant_id, subscription_id, entitlement_key, period_key, limit_value, used_value, reserved_value, updated_at)
           VALUES ($1, $2, $3, $4, $5::bigint, 0, 0, $6::timestamptz)`,
          [subscription.tenantId, subscription.subscriptionId, entitlement.entitlement_key, periodKey, entitlement.limit_value, now],
        )
      } else {
        // Reset the current-month plan bucket to the plan limit with zero usage/reservations.
        // The period_key predicate keeps this from ever matching a 'wallet' bucket.
        await client.query(
          `UPDATE public.quota_buckets
           SET limit_value = $2::bigint, used_value = 0, reserved_value = 0,
               subscription_id = $3, updated_at = $4::timestamptz
           WHERE id = $1 AND period_key = $5`,
          [existing.rows[0]!.id, entitlement.limit_value, subscription.subscriptionId, now, periodKey],
        )
      }
      bucketsReset += 1
    }

    await client.query(
      `INSERT INTO public.audit_events
         (tenant_id, actor_id, request_id, action, resource_type, resource_id, outcome, metadata)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'MONTHLY_QUOTA_RESET', 'tenant', $4, 'SUCCESS', $5::jsonb)`,
      [
        subscription.tenantId,
        SYSTEM_ACTOR_ID,
        requestId,
        subscription.tenantId,
        JSON.stringify({ periodKey, subscriptionId: subscription.subscriptionId, bucketsReset }),
      ],
    )

    await client.query('COMMIT')
    started = false
    return bucketsReset
  } catch (error) {
    if (started) await client.query('ROLLBACK').catch(() => undefined)
    throw error
  }
}
