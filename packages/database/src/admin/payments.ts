import { randomUUID } from 'node:crypto'
import { Client } from 'pg'

/**
 * Payments (self-serve checkout) read/write.
 *
 * - Customer creates a pending payment in their own tenant (createPayment / getPaymentStatus):
 *   connect as aivoya_app, set app.tenant_id/actor_id/request_id so RLS WITH CHECK passes. No SET ROLE.
 * - Webhook / operator mark a payment paid and list cross-tenant (markPaymentPaid* / listPayments):
 *   BYPASSRLS admin connection, no SET ROLE (mirrors billing-intents.ts operator convention).
 *
 * markPaymentPaid* only flips a `pending` row to `paid` (idempotent: a second call returns null),
 * and returns exactly the fields a fulfillment step needs to provision the plan or credits.
 */

export class PaymentError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
    this.name = 'PaymentError'
  }
}

export type PaymentKind = 'plan' | 'topup'
export type PaymentMethod = 'alipay' | 'wechat'
export type PaymentCycle = 'monthly' | 'yearly'
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'expired'

// ---- customer: create a pending payment in their own tenant (aivoya_app) ----

export type CreatePaymentInput = Readonly<{
  tenantId: string
  actorId: string
  kind: PaymentKind
  planKey?: string | null
  cycle?: PaymentCycle | null
  packId?: string | null
  quantity: number
  method: PaymentMethod
  amountRmb: number
  providerRef?: string | null
  qrContent?: string | null
  requestId?: string
}>

export async function createPayment(
  databaseUrl: string,
  input: CreatePaymentInput,
): Promise<{ id: string }> {
  if (!databaseUrl) throw new PaymentError('DATABASE_URL_REQUIRED')
  const requestId = input.requestId ?? randomUUID()
  const client = new Client({ connectionString: databaseUrl })
  let started = false
  try {
    await client.connect()
    await client.query('BEGIN')
    started = true
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
      [input.tenantId, input.actorId, requestId],
    )
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO public.payments
         (tenant_id, kind, plan_key, cycle, pack_id, quantity, method, amount_rmb, status, provider_ref, qr_content, created_by_id)
       VALUES ($1::uuid, $2, $3, $4, $5, $6::int, $7, $8::int, 'pending', $9, $10, $11::uuid)
       RETURNING id`,
      [
        input.tenantId,
        input.kind,
        input.planKey ?? null,
        input.cycle ?? null,
        input.packId ?? null,
        input.quantity,
        input.method,
        input.amountRmb,
        input.providerRef ?? null,
        input.qrContent ?? null,
        input.actorId,
      ],
    )
    await client.query('COMMIT')
    started = false
    return { id: inserted.rows[0]!.id }
  } catch (error) {
    if (started) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof PaymentError) throw error
    console.error('createPayment underlying error:', error)
    throw new PaymentError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}

/** Attach the provider reference + QR content after the provider charge is created (aivoya_app). */
export async function attachProviderRef(
  databaseUrl: string,
  input: { tenantId: string; actorId: string; paymentId: string; providerRef: string; qrContent: string; requestId?: string },
): Promise<void> {
  if (!databaseUrl) throw new PaymentError('DATABASE_URL_REQUIRED')
  const requestId = input.requestId ?? randomUUID()
  const client = new Client({ connectionString: databaseUrl })
  try {
    await client.connect()
    // Wrap in a transaction so set_config(..., true) (transaction-local) stays in scope for the UPDATE.
    await client.query('BEGIN')
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
      [input.tenantId, input.actorId, requestId],
    )
    await client.query(
      `UPDATE public.payments SET provider_ref = $2, qr_content = $3 WHERE id = $1::uuid`,
      [input.paymentId, input.providerRef, input.qrContent],
    )
    await client.query('COMMIT')
  } catch (error) {
    if (error instanceof PaymentError) throw error
    console.error('attachProviderRef underlying error:', error)
    throw new PaymentError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}

// ---- customer: poll one payment's status (aivoya_app, own tenant) ----

export async function getPaymentStatus(
  databaseUrl: string,
  input: { tenantId: string; actorId: string; paymentId: string; requestId?: string },
): Promise<{ status: PaymentStatus } | null> {
  if (!databaseUrl) throw new PaymentError('DATABASE_URL_REQUIRED')
  const requestId = input.requestId ?? randomUUID()
  const client = new Client({ connectionString: databaseUrl })
  try {
    await client.connect()
    // Transaction so set_config(..., true) stays in scope for the SELECT (else RLS hides the row).
    await client.query('BEGIN')
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
      [input.tenantId, input.actorId, requestId],
    )
    const rows = await client.query<{ status: PaymentStatus }>(
      `SELECT status FROM public.payments WHERE id = $1::uuid`,
      [input.paymentId],
    )
    await client.query('COMMIT')
    return rows.rows[0] ?? null
  } catch (error) {
    if (error instanceof PaymentError) throw error
    console.error('getPaymentStatus underlying error:', error)
    throw new PaymentError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}

// ---- webhook / operator: mark a pending payment paid (BYPASSRLS) ----

export type PaidPayment = Readonly<{
  id: string
  tenantId: string
  kind: PaymentKind
  planKey: string | null
  cycle: PaymentCycle | null
  packId: string | null
  quantity: number
}>

async function markPaid(
  databaseUrl: string,
  column: 'id' | 'provider_ref',
  value: string,
  now: string,
): Promise<PaidPayment | null> {
  if (!databaseUrl) throw new PaymentError('DATABASE_URL_REQUIRED')
  const client = new Client({ connectionString: databaseUrl })
  try {
    await client.connect()
    // No SET ROLE: cross-tenant write requires a BYPASSRLS-capable connection.
    const cast = column === 'id' ? '::uuid' : ''
    const updated = await client.query<{
      id: string; tenant_id: string; kind: PaymentKind
      plan_key: string | null; cycle: PaymentCycle | null; pack_id: string | null; quantity: string
    }>(
      `UPDATE public.payments
       SET status = 'paid', paid_at = $2::timestamptz
       WHERE ${column} = $1${cast} AND status = 'pending'
       RETURNING id, tenant_id, kind, plan_key, cycle, pack_id, quantity::text`,
      [value, now],
    )
    if (updated.rows.length === 0) return null
    const row = updated.rows[0]!
    return {
      id: row.id,
      tenantId: row.tenant_id,
      kind: row.kind,
      planKey: row.plan_key,
      cycle: row.cycle,
      packId: row.pack_id,
      quantity: Number(row.quantity),
    }
  } catch (error) {
    if (error instanceof PaymentError) throw error
    console.error('markPaid underlying error:', error)
    throw new PaymentError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}

/** Mark paid by internal payment id (simulate/operator). Returns null if not pending. */
export function markPaymentPaidById(databaseUrl: string, paymentId: string, now: string) {
  return markPaid(databaseUrl, 'id', paymentId, now)
}

/** Mark paid by provider reference (real webhook). Returns null if not pending. */
export function markPaymentPaidByRef(databaseUrl: string, providerRef: string, now: string) {
  return markPaid(databaseUrl, 'provider_ref', providerRef, now)
}

// ---- operator: cross-tenant list (BYPASSRLS) ----

export type PaymentView = Readonly<{
  id: string
  tenantId: string
  tenantName: string
  tenantSlug: string
  kind: PaymentKind
  planKey: string | null
  cycle: PaymentCycle | null
  packId: string | null
  quantity: number
  method: PaymentMethod
  amountRmb: number
  status: PaymentStatus
  createdAt: string
  paidAt: string | null
}>

export async function listPayments(
  databaseUrl: string,
  opts?: { pendingOnly?: boolean },
): Promise<PaymentView[]> {
  if (!databaseUrl) throw new PaymentError('DATABASE_URL_REQUIRED')
  const client = new Client({ connectionString: databaseUrl })
  try {
    await client.connect()
    const where = opts?.pendingOnly ? "WHERE p.status = 'pending'" : ''
    const rows = await client.query<{
      id: string; tenant_id: string; tenant_name: string; tenant_slug: string
      kind: PaymentKind; plan_key: string | null; cycle: PaymentCycle | null; pack_id: string | null
      quantity: string; method: PaymentMethod; amount_rmb: number; status: PaymentStatus
      created_at: Date; paid_at: Date | null
    }>(
      `SELECT p.id, p.tenant_id, t.name AS tenant_name, t.slug AS tenant_slug,
              p.kind, p.plan_key, p.cycle, p.pack_id, p.quantity::text, p.method, p.amount_rmb,
              p.status, p.created_at, p.paid_at
       FROM public.payments p
       JOIN public.tenants t ON t.id = p.tenant_id
       ${where}
       ORDER BY p.created_at DESC
       LIMIT 200`,
    )
    return rows.rows.map((row) => ({
      id: row.id,
      tenantId: row.tenant_id,
      tenantName: row.tenant_name,
      tenantSlug: row.tenant_slug,
      kind: row.kind,
      planKey: row.plan_key,
      cycle: row.cycle,
      packId: row.pack_id,
      quantity: Number(row.quantity),
      method: row.method,
      amountRmb: row.amount_rmb,
      status: row.status,
      createdAt: row.created_at.toISOString(),
      paidAt: row.paid_at ? row.paid_at.toISOString() : null,
    }))
  } catch (error) {
    if (error instanceof PaymentError) throw error
    console.error('listPayments underlying error:', error)
    throw new PaymentError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}
