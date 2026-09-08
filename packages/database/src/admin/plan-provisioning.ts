import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { CREDIT_KEYS } from '@aivoya/contracts'

/**
 * Puts a tenant onto a plan (initial provisioning) or switches its plan (upgrade/downgrade).
 * Expires any current ACTIVE subscription, opens a new one, and (re)builds the tenant's
 * monthly QuotaBuckets from the plan's PlanEntitlement limits. Idempotent-ish: re-running
 * with the same plan converges the buckets to the plan limits while preserving used/reserved.
 *
 * Backs the operator console "改套餐" and new-tenant onboarding. Runs as `aivoya_owner`
 * (cross-tenant) and records an AuditEvent.
 */

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

export type AssignPlanInput = Readonly<{
  tenantId: string
  planKey: string
  /** ISO timestamp; drives the monthly period key and subscription start. */
  now: string
  /** Optional idempotency/trace id. */
  requestId?: string
}>

export type AssignPlanResult = Readonly<{
  status: 'ASSIGNED'
  tenantId: string
  planKey: string
  planVersion: number
  subscriptionId: string
  periodKey: string
  buckets: ReadonlyArray<{ entitlementKey: string; limit: string }>
}>

export class AssignPlanError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'AssignPlanError'
  }
}

export async function assignPlanToTenant(
  databaseUrl: string,
  input: AssignPlanInput,
): Promise<AssignPlanResult> {
  if (!databaseUrl) throw new AssignPlanError('DATABASE_URL_REQUIRED')
  const requestId = input.requestId ?? randomUUID()
  const client = new Client({ connectionString: databaseUrl })
  let started = false
  try {
    await client.connect()
    await client.query('BEGIN')
    started = true
    await client.query('SET LOCAL ROLE aivoya_owner')
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
      [input.tenantId, SYSTEM_ACTOR_ID, requestId],
    )
    const result = await performAssign(client, input, requestId)
    await client.query('COMMIT')
    started = false
    return result
  } catch (error) {
    if (started) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof AssignPlanError) throw error
    console.error('assignPlanToTenant underlying error:', error)
    throw new AssignPlanError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}

async function performAssign(
  client: Client,
  input: AssignPlanInput,
  requestId: string,
): Promise<AssignPlanResult> {
  const periodKey = new Date(input.now).toISOString().slice(0, 7)
  // Backdate the subscription start to the first of the billing month. The subscription window
  // is compared against `now` on read; the pg connection's non-UTC session timezone can shift a
  // just-created starts_at into the apparent future, which would hide the plan from /me. Anchoring
  // to the month start (always safely in the past) makes the plan visible immediately and aligns
  // with the monthly quota periodKey.
  const subscriptionStartsAt = `${periodKey}-01T00:00:00.000Z`

  const tenants = await client.query<{ id: string; status: string }>(
    'SELECT id, status FROM public.tenants WHERE id = $1 FOR UPDATE',
    [input.tenantId],
  )
  if (tenants.rows.length !== 1) throw new AssignPlanError('TENANT_NOT_FOUND')
  if (tenants.rows[0]!.status !== 'ACTIVE') throw new AssignPlanError('TENANT_NOT_ACTIVE')

  const plans = await client.query<{ id: string; version: number }>(
    `SELECT id, version FROM public.plans
     WHERE key = $1 AND published_at IS NOT NULL
     ORDER BY version DESC LIMIT 1`,
    [input.planKey],
  )
  if (plans.rows.length !== 1) throw new AssignPlanError('PLAN_NOT_FOUND')
  const plan = plans.rows[0]!

  // Expire any current active subscription, then open a fresh one.
  await client.query(
    "UPDATE public.tenant_subscriptions SET status = 'EXPIRED', ends_at = $2::timestamptz WHERE tenant_id = $1 AND status = 'ACTIVE'",
    [input.tenantId, input.now],
  )
  const subscription = await client.query<{ id: string }>(
    `INSERT INTO public.tenant_subscriptions (id, tenant_id, plan_id, plan_version, status, starts_at)
     VALUES (gen_random_uuid(), $1, $2, $3, 'ACTIVE', $4::timestamptz)
     RETURNING id`,
    [input.tenantId, plan.id, plan.version, subscriptionStartsAt],
  )
  const subscriptionId = subscription.rows[0]!.id

  const entitlements = await client.query<{ entitlement_key: string; limit_value: string }>(
    'SELECT entitlement_key, limit_value::text FROM public.plan_entitlements WHERE plan_id = $1 AND plan_version = $2 AND enabled = TRUE',
    [plan.id, plan.version],
  )

  const buckets: Array<{ entitlementKey: string; limit: string }> = []
  for (const entitlement of entitlements.rows) {
    // Only provision buckets for known customer-facing credits (skip stray keys).
    if (!(CREDIT_KEYS as readonly string[]).includes(entitlement.entitlement_key)) continue
    const existing = await client.query<{ id: string; used_value: string; reserved_value: string }>(
      `SELECT id, used_value::text, reserved_value::text FROM public.quota_buckets
       WHERE tenant_id = $1 AND entitlement_key = $2 AND period_key = $3 FOR UPDATE`,
      [input.tenantId, entitlement.entitlement_key, periodKey],
    )
    if (existing.rows.length === 0) {
      await client.query(
        `INSERT INTO public.quota_buckets
           (tenant_id, subscription_id, entitlement_key, period_key, limit_value, used_value, reserved_value, updated_at)
         VALUES ($1, $2, $3, $4, $5::bigint, 0, 0, $6::timestamptz)`,
        [input.tenantId, subscriptionId, entitlement.entitlement_key, periodKey, entitlement.limit_value, input.now],
      )
      buckets.push({ entitlementKey: entitlement.entitlement_key, limit: entitlement.limit_value })
      continue
    }
    // Preserve usage; clamp the new limit so it never drops below used+reserved.
    const row = existing.rows[0]!
    const floor = BigInt(row.used_value) + BigInt(row.reserved_value)
    const target = BigInt(entitlement.limit_value)
    const limit = target < floor ? floor : target
    await client.query(
      'UPDATE public.quota_buckets SET limit_value = $2::bigint, subscription_id = $3, updated_at = $4::timestamptz WHERE id = $1',
      [row.id, limit.toString(), subscriptionId, input.now],
    )
    buckets.push({ entitlementKey: entitlement.entitlement_key, limit: limit.toString() })
  }

  await client.query(
    `INSERT INTO public.audit_events
       (tenant_id, actor_id, request_id, action, resource_type, resource_id, outcome, metadata)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'PLAN_ASSIGNED', 'tenant', $4, 'SUCCESS', $5::jsonb)`,
    [input.tenantId, SYSTEM_ACTOR_ID, requestId, input.tenantId, JSON.stringify({ planKey: input.planKey, planVersion: plan.version, periodKey })],
  )

  return {
    status: 'ASSIGNED',
    tenantId: input.tenantId,
    planKey: input.planKey,
    planVersion: plan.version,
    subscriptionId,
    periodKey,
    buckets,
  }
}
