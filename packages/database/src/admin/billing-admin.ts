import { randomUUID } from 'node:crypto'
import { Client } from 'pg'

/**
 * Cross-tenant billing administration for the operator console. Records AuditEvents and
 * reuses the immutable UsageLedger. Two entry points: read all tenants' billing state,
 * and adjust a tenant's credit (grant/deduct or top-up-wallet). Plan changes live in
 * `plan-provisioning.assignPlanToTenant`.
 *
 * IMPORTANT: `tenants` and quota tables enforce FORCE ROW LEVEL SECURITY keyed on
 * `app.tenant_id`, and `aivoya_owner` is NOT a BYPASSRLS role. The cross-tenant read
 * therefore requires a privileged (BYPASSRLS) database connection — locally the dev
 * superuser; in production a dedicated `aivoya_admin` role. Single-tenant writes still
 * set `app.tenant_id` so they satisfy RLS under either connection.
 */

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

export class BillingAdminError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'BillingAdminError'
  }
}

// ---- list all tenants with their billing state ----

export type TenantBucketView = Readonly<{
  entitlementKey: string
  periodKey: string
  limit: string
  used: string
  reserved: string
}>

export type TenantBillingView = Readonly<{
  tenantId: string
  slug: string
  name: string
  status: string
  planKey: string | null
  planName: string | null
  subscriptionEndsAt: string | null
  /** Active (non-removed) membership count — for the operator console at-a-glance. */
  memberCount: number
  /** Per-tenant manual seat override (null = use the plan default). */
  seatLimitOverride: number | null
  buckets: TenantBucketView[]
}>

export async function listTenantsWithBilling(databaseUrl: string): Promise<TenantBillingView[]> {
  return withOwner(databaseUrl, async (client) => {
    const tenants = await client.query<{
      id: string; slug: string; name: string; status: string
      plan_key: string | null; plan_name: string | null; ends_at: Date | null
      seat_limit_override: number | null; member_count: string
    }>(
      `SELECT t.id, t.slug, t.name, t.status, t.seat_limit_override,
              p.key AS plan_key, p.name AS plan_name, s.ends_at,
              (SELECT count(*) FROM public.memberships m
                 WHERE m.tenant_id = t.id AND m.status <> 'REMOVED') AS member_count
       FROM public.tenants t
       LEFT JOIN public.tenant_subscriptions s
         ON s.tenant_id = t.id AND s.status = 'ACTIVE'
       LEFT JOIN public.plans p
         ON p.id = s.plan_id AND p.version = s.plan_version
       ORDER BY t.slug`,
    )
    const buckets = await client.query<{
      tenant_id: string; entitlement_key: string; period_key: string
      limit_value: string; used_value: string; reserved_value: string
    }>(
      `SELECT tenant_id, entitlement_key, period_key,
              limit_value::text, used_value::text, reserved_value::text
       FROM public.quota_buckets ORDER BY tenant_id, entitlement_key, period_key`,
    )
    const byTenant = new Map<string, TenantBucketView[]>()
    for (const b of buckets.rows) {
      const list = byTenant.get(b.tenant_id) ?? []
      list.push({
        entitlementKey: b.entitlement_key,
        periodKey: b.period_key,
        limit: b.limit_value,
        used: b.used_value,
        reserved: b.reserved_value,
      })
      byTenant.set(b.tenant_id, list)
    }
    return tenants.rows.map((t) => ({
      tenantId: t.id,
      slug: t.slug,
      name: t.name,
      status: t.status,
      planKey: t.plan_key,
      planName: t.plan_name,
      subscriptionEndsAt: t.ends_at ? t.ends_at.toISOString() : null,
      memberCount: Number(t.member_count),
      seatLimitOverride: t.seat_limit_override,
      buckets: byTenant.get(t.id) ?? [],
    }))
  })
}

// ---- adjust one tenant's credit (grant/deduct, or top-up wallet) ----

export type AdjustCreditInput = Readonly<{
  tenantId: string
  entitlementKey: string
  /** Monthly period ('YYYY-MM') for plan credits, or 'wallet' for non-expiring top-ups. */
  periodKey: string
  /** Signed: positive grants/top-ups, negative deducts. */
  delta: number
  reason: string
  /** ISO timestamp. */
  now: string
  requestId?: string
}>

export type AdjustCreditResult = Readonly<{
  status: 'ADJUSTED'
  entitlementKey: string
  periodKey: string
  limit: string
  used: string
  reserved: string
  created: boolean
}>

export async function adjustTenantCredit(
  databaseUrl: string,
  input: AdjustCreditInput,
): Promise<AdjustCreditResult> {
  if (!Number.isInteger(input.delta) || input.delta === 0) throw new BillingAdminError('INVALID_DELTA')
  const requestId = input.requestId ?? randomUUID()
  return withOwner(databaseUrl, async (client) => {
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
      [input.tenantId, SYSTEM_ACTOR_ID, requestId],
    )
    const delta = BigInt(input.delta)

    const existing = await client.query<{
      id: string; subscription_id: string; limit_value: string; used_value: string; reserved_value: string
    }>(
      `SELECT id, subscription_id, limit_value::text, used_value::text, reserved_value::text
       FROM public.quota_buckets
       WHERE tenant_id = $1 AND entitlement_key = $2 AND period_key = $3 FOR UPDATE`,
      [input.tenantId, input.entitlementKey, input.periodKey],
    )

    let bucketId: string
    let created = false
    let newLimit: bigint
    let used = 0n
    let reserved = 0n

    if (existing.rows.length === 0) {
      if (delta <= 0n) throw new BillingAdminError('BUCKET_NOT_FOUND')
      const sub = await client.query<{ id: string }>(
        "SELECT id FROM public.tenant_subscriptions WHERE tenant_id = $1 AND status = 'ACTIVE' ORDER BY starts_at DESC LIMIT 1",
        [input.tenantId],
      )
      if (sub.rows.length !== 1) throw new BillingAdminError('NO_ACTIVE_SUBSCRIPTION')
      newLimit = delta
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO public.quota_buckets
           (tenant_id, subscription_id, entitlement_key, period_key, limit_value, used_value, reserved_value, updated_at)
         VALUES ($1, $2, $3, $4, $5::bigint, 0, 0, $6::timestamptz) RETURNING id`,
        [input.tenantId, sub.rows[0]!.id, input.entitlementKey, input.periodKey, newLimit.toString(), input.now],
      )
      bucketId = inserted.rows[0]!.id
      created = true
    } else {
      const row = existing.rows[0]!
      bucketId = row.id
      used = BigInt(row.used_value)
      reserved = BigInt(row.reserved_value)
      newLimit = BigInt(row.limit_value) + delta
      if (newLimit < used + reserved) throw new BillingAdminError('ADJUST_BELOW_USAGE')
      await client.query(
        'UPDATE public.quota_buckets SET limit_value = $2::bigint, updated_at = $3::timestamptz WHERE id = $1',
        [bucketId, newLimit.toString(), input.now],
      )
    }

    // Immutable ledger entry (ADJUST is exempt from the positive-amount CHECK).
    await client.query(
      `INSERT INTO public.usage_ledger
         (tenant_id, bucket_id, action, operation_key, amount, balance_after_used, balance_after_reserved, actor_id, request_id, reason)
       VALUES ($1::uuid, $2::uuid, 'ADJUST'::public."UsageAction", $3, $4::bigint, $5::bigint, $6::bigint, $7::uuid, $8::uuid, $9)`,
      [input.tenantId, bucketId, `admin-adjust:${requestId}`, delta.toString(), used.toString(), reserved.toString(), SYSTEM_ACTOR_ID, requestId, input.reason],
    )
    await client.query(
      `INSERT INTO public.audit_events
         (tenant_id, actor_id, request_id, action, resource_type, resource_id, outcome, metadata)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'CREDIT_ADJUSTED', 'quota_bucket', $4, 'SUCCESS', $5::jsonb)`,
      [input.tenantId, SYSTEM_ACTOR_ID, requestId, bucketId, JSON.stringify({ entitlementKey: input.entitlementKey, periodKey: input.periodKey, delta: input.delta, reason: input.reason })],
    )

    return {
      status: 'ADJUSTED',
      entitlementKey: input.entitlementKey,
      periodKey: input.periodKey,
      limit: newLimit.toString(),
      used: used.toString(),
      reserved: reserved.toString(),
      created,
    }
  })
}

// ---- revenue / orders (operator revenue dashboard) ----

/** One purchase order row for the revenue dashboard. Amounts are whole RMB. */
export type PaymentOrderRow = Readonly<{
  id: string
  tenantName: string
  tenantSlug: string
  /** 'plan' (subscription) | 'topup' (credit pack). */
  kind: string
  planKey: string | null
  /** 'monthly' | 'yearly' for plan orders. */
  cycle: string | null
  packId: string | null
  quantity: number
  /** 'alipay' | 'wechat'. */
  method: string
  amountRmb: number
  /** 'pending' | 'paid' | 'failed' | 'expired'. */
  status: string
  createdAt: string
  paidAt: string | null
}>

/** Cross-tenant purchase orders in the half-open window [from, to). Newest first. */
export async function getPaymentOrders(
  databaseUrl: string,
  input: Readonly<{ from: string; to: string }>,
): Promise<PaymentOrderRow[]> {
  return withOwner(databaseUrl, async (client) => {
    const res = await client.query<{
      id: string; tenant_name: string; tenant_slug: string
      kind: string; plan_key: string | null; cycle: string | null; pack_id: string | null
      quantity: number; method: string; amount_rmb: number; status: string
      created_at: Date; paid_at: Date | null
    }>(
      `SELECT p.id, t.name AS tenant_name, t.slug AS tenant_slug,
              p.kind, p.plan_key, p.cycle, p.pack_id, p.quantity,
              p.method, p.amount_rmb, p.status, p.created_at, p.paid_at
         FROM public.payments p
         JOIN public.tenants t ON t.id = p.tenant_id
        WHERE p.created_at >= $1::timestamptz AND p.created_at < $2::timestamptz
        ORDER BY p.created_at DESC`,
      [input.from, input.to],
    )
    return res.rows.map((r) => ({
      id: r.id,
      tenantName: r.tenant_name,
      tenantSlug: r.tenant_slug,
      kind: r.kind,
      planKey: r.plan_key,
      cycle: r.cycle,
      packId: r.pack_id,
      quantity: Number(r.quantity),
      method: r.method,
      amountRmb: Number(r.amount_rmb),
      status: r.status,
      createdAt: r.created_at.toISOString(),
      paidAt: r.paid_at ? r.paid_at.toISOString() : null,
    }))
  })
}

// ---- shared owner-transaction wrapper ----

async function withOwner<T>(databaseUrl: string, fn: (client: Client) => Promise<T>): Promise<T> {
  if (!databaseUrl) throw new BillingAdminError('DATABASE_URL_REQUIRED')
  const client = new Client({ connectionString: databaseUrl })
  let started = false
  try {
    await client.connect()
    await client.query('BEGIN')
    started = true
    // No SET ROLE: admin ops require a BYPASSRLS-capable connection for cross-tenant reads
    // (see file header). Single-tenant writes additionally set app.tenant_id.
    const result = await fn(client)
    await client.query('COMMIT')
    started = false
    return result
  } catch (error) {
    if (started) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof BillingAdminError) throw error
    console.error('billing-admin underlying error:', error)
    throw new BillingAdminError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}
