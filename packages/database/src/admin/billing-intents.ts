import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import type { BillingIntentView, CreateBillingIntentRequest } from '@aivoya/contracts'

/**
 * 购买/升级「意向」(billing intent) 的读写。
 *
 * - 客户在自己的租户内创建意向（createBillingIntent）：以 aivoya_app 身份连接，设置
 *   app.tenant_id/app.actor_id/app.request_id，RLS 的 WITH CHECK (tenant_id = current) 通过。
 *   不做 SET ROLE。
 * - 运营跨租户列出 / 处置意向（listBillingIntents / resolveBillingIntent）：以 BYPASSRLS 的
 *   管理连接调用，不做 SET ROLE（对齐 billing-admin.ts 的跨租户读约定）。
 *
 * `CreateBillingIntentRequest` 从 @aivoya/contracts 引入以确保入参口径与契约同源。
 */

export class BillingIntentError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
    this.name = 'BillingIntentError'
  }
}

// ---- customer: create an intent in their own tenant ----

export type CreateBillingIntentInput = Readonly<{
  tenantId: string
  actorId: string
  kind: CreateBillingIntentRequest['kind']
  packId?: string | null
  targetPlanKey?: string | null
  quantity: number
  note?: string | null
  /** ISO timestamp (reserved for callers needing a fixed clock). */
  now: string
  requestId?: string
}>

export type CreateBillingIntentResult = Readonly<{
  id: string
  status: 'pending'
}>

export async function createBillingIntent(
  databaseUrl: string,
  input: CreateBillingIntentInput,
): Promise<CreateBillingIntentResult> {
  if (!databaseUrl) throw new BillingIntentError('DATABASE_URL_REQUIRED')
  const requestId = input.requestId ?? randomUUID()
  const client = new Client({ connectionString: databaseUrl })
  let started = false
  try {
    await client.connect()
    await client.query('BEGIN')
    started = true
    // No SET ROLE: the caller connects as aivoya_app (has INSERT + RLS). Setting app.tenant_id
    // makes the RLS WITH CHECK (tenant_id = app_private.current_tenant_id()) pass on INSERT.
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
      [input.tenantId, input.actorId, requestId],
    )
    const inserted = await client.query<{ id: string; status: string }>(
      `INSERT INTO public.billing_intents
         (tenant_id, kind, pack_id, target_plan_key, quantity, note, status, created_by_id)
       VALUES ($1::uuid, $2, $3, $4, $5::bigint, $6, 'pending', $7::uuid)
       RETURNING id, status`,
      [
        input.tenantId,
        input.kind,
        input.packId ?? null,
        input.targetPlanKey ?? null,
        input.quantity,
        input.note ?? null,
        input.actorId,
      ],
    )
    await client.query('COMMIT')
    started = false
    return { id: inserted.rows[0]!.id, status: 'pending' }
  } catch (error) {
    if (started) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof BillingIntentError) throw error
    console.error('createBillingIntent underlying error:', error)
    throw new BillingIntentError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}

// ---- operator: cross-tenant list (BYPASSRLS connection) ----

export type ListBillingIntentsOptions = Readonly<{
  pendingOnly?: boolean
}>

export async function listBillingIntents(
  databaseUrl: string,
  opts?: ListBillingIntentsOptions,
): Promise<BillingIntentView[]> {
  if (!databaseUrl) throw new BillingIntentError('DATABASE_URL_REQUIRED')
  const client = new Client({ connectionString: databaseUrl })
  try {
    await client.connect()
    // No SET ROLE: cross-tenant read requires a BYPASSRLS-capable connection (see header).
    const where = opts?.pendingOnly ? "WHERE i.status = 'pending'" : ''
    const rows = await client.query<{
      id: string
      tenant_id: string
      tenant_name: string
      tenant_slug: string
      kind: 'topup' | 'upgrade'
      pack_id: string | null
      target_plan_key: string | null
      quantity: string
      note: string | null
      status: 'pending' | 'approved' | 'rejected'
      created_at: Date
    }>(
      `SELECT i.id, i.tenant_id, t.name AS tenant_name, t.slug AS tenant_slug,
              i.kind, i.pack_id, i.target_plan_key, i.quantity::text, i.note, i.status, i.created_at
       FROM public.billing_intents i
       JOIN public.tenants t ON t.id = i.tenant_id
       ${where}
       ORDER BY i.created_at DESC`,
    )
    return rows.rows.map((row) => ({
      id: row.id,
      tenantId: row.tenant_id,
      tenantName: row.tenant_name,
      tenantSlug: row.tenant_slug,
      kind: row.kind,
      packId: row.pack_id,
      targetPlanKey: row.target_plan_key,
      quantity: Number(row.quantity),
      note: row.note,
      status: row.status,
      createdAt: row.created_at.toISOString(),
    }))
  } catch (error) {
    if (error instanceof BillingIntentError) throw error
    console.error('listBillingIntents underlying error:', error)
    throw new BillingIntentError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}

// ---- operator: resolve (approve/reject) an intent (BYPASSRLS connection) ----

export type ResolveBillingIntentInput = Readonly<{
  intentId: string
  status: 'approved' | 'rejected'
  resolvedById: string
  /** ISO timestamp. */
  now: string
}>

export type ResolveBillingIntentResult = Readonly<{
  id: string
  tenantId: string
  kind: 'topup' | 'upgrade'
  packId: string | null
  targetPlanKey: string | null
  quantity: number
}>

export async function resolveBillingIntent(
  databaseUrl: string,
  input: ResolveBillingIntentInput,
): Promise<ResolveBillingIntentResult> {
  if (!databaseUrl) throw new BillingIntentError('DATABASE_URL_REQUIRED')
  const client = new Client({ connectionString: databaseUrl })
  try {
    await client.connect()
    // No SET ROLE: cross-tenant write requires a BYPASSRLS-capable connection (see header).
    const updated = await client.query<{
      id: string
      tenant_id: string
      kind: 'topup' | 'upgrade'
      pack_id: string | null
      target_plan_key: string | null
      quantity: string
    }>(
      `UPDATE public.billing_intents
       SET status = $2, resolved_by_id = $3::uuid, resolved_at = $4::timestamptz
       WHERE id = $1::uuid AND status = 'pending'
       RETURNING id, tenant_id, kind, pack_id, target_plan_key, quantity::text`,
      [input.intentId, input.status, input.resolvedById, input.now],
    )
    if (updated.rows.length === 0) {
      throw new BillingIntentError('INTENT_NOT_FOUND_OR_RESOLVED')
    }
    const row = updated.rows[0]!
    return {
      id: row.id,
      tenantId: row.tenant_id,
      kind: row.kind,
      packId: row.pack_id,
      targetPlanKey: row.target_plan_key,
      quantity: Number(row.quantity),
    }
  } catch (error) {
    if (error instanceof BillingIntentError) throw error
    console.error('resolveBillingIntent underlying error:', error)
    throw new BillingIntentError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}
