import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import argon2 from 'argon2'
import { PERMISSION_KEYS } from '@aivoya/contracts'

/**
 * Provisions (or repairs) an internal Aivoya operator account for the cross-tenant operator
 * console. An operator = a user holding a system-managed `operator` role that carries EVERY
 * permission (including `system.admin`, the cross-tenant key that must never be granted to a
 * customer's `tenant_admin` role). Reproducible replacement for the one-off local script that
 * created admin@szyqai.com; safe against any environment and idempotent (re-run rotates the
 * password / re-grants).
 *
 * Two modes, both leaving the user with EXACTLY ONE active membership (so login never trips the
 * "multiple memberships" 409):
 *   - Fresh account (no `tenantId`): creates/uses a fixed internal tenant and a membership there.
 *   - Existing account (`tenantId` given): operates inside that tenant, reusing the user's
 *     membership there (upsert) and repointing its role to `operator`. Use this to turn an
 *     existing tenant_admin into an operator without stranding a second membership. The tenant
 *     id must be supplied (RLS keys reads on app.tenant_id, so a slug lookup isn't possible
 *     from the owner role) — read it once with a privileged/superuser query.
 *
 * Runs in a single `aivoya_owner` transaction with app.tenant_id/app.actor_id/app.request_id set
 * to satisfy FORCE ROW LEVEL SECURITY. Mirrors the owner-transaction + audit style of
 * `tenant-provisioning.ts` / `plan-provisioning.ts`.
 */

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'
/** Fixed reserved tenant for fresh internal operators (avoids an RLS slug lookup). */
const INTERNAL_TENANT_ID = '00000000-0000-4000-8000-0000000000ff'
const OPERATOR_ROLE_KEY = 'operator'

export type CreateOperatorAccountInput = Readonly<{
  email: string
  displayName: string
  /** Plaintext password; hashed with argon2id before it ever touches the DB. Min 12 chars. */
  password: string
  /** ISO timestamp; drives created/updated timestamps and the audit event. */
  now: string
  requestId?: string
  /**
   * Existing tenant to place the operator in (reuses that tenant's membership). Omit for a fresh
   * account, which lands in the fixed internal tenant. Must be a UUID that already exists.
   */
  tenantId?: string
  /** Internal-tenant slug/name for the fresh path (defaults 'aivoya-internal' / 'Aivoya 内部运营'). */
  tenantSlug?: string
  tenantName?: string
}>

export type CreateOperatorAccountResult = Readonly<{
  userId: string
  tenantId: string
  email: string
}>

export class OperatorAccountError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.name = 'OperatorAccountError'
    this.code = code
  }
}

export async function createOperatorAccount(
  databaseUrl: string,
  input: CreateOperatorAccountInput,
): Promise<CreateOperatorAccountResult> {
  if (!databaseUrl) throw new OperatorAccountError('DATABASE_URL_REQUIRED')
  const email = input.email?.trim().toLowerCase()
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) throw new OperatorAccountError('EMAIL_INVALID')
  if (!input.displayName?.trim()) throw new OperatorAccountError('DISPLAY_NAME_REQUIRED')
  if (!input.password || input.password.length < 12) throw new OperatorAccountError('PASSWORD_TOO_SHORT')

  const requestId = input.requestId ?? randomUUID()
  const useInternalTenant = !input.tenantId?.trim()
  const targetTenantId = input.tenantId?.trim() || INTERNAL_TENANT_ID
  const tenantSlug = input.tenantSlug?.trim() || 'aivoya-internal'
  const tenantName = input.tenantName?.trim() || 'Aivoya 内部运营'
  const passwordHash = await argon2.hash(input.password, {
    type: argon2.argon2id,
    memoryCost: 65_536,
    timeCost: 3,
    parallelism: 1,
  })

  const client = new Client({ connectionString: databaseUrl })
  let started = false
  try {
    await client.connect()
    await client.query('BEGIN')
    started = true
    await client.query('SET LOCAL ROLE aivoya_owner')
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
      [targetTenantId, SYSTEM_ACTOR_ID, requestId],
    )

    // 1. User (users has no RLS). Upsert by email; rotate password + dev credential hash.
    const userRes = await client.query<{ id: string }>(
      `INSERT INTO public.users (email_normalized, display_name, status, credential_hash, updated_at)
       VALUES ($1, $2, 'ACTIVE', $3, $4::timestamptz)
       ON CONFLICT (email_normalized) DO UPDATE
         SET display_name = EXCLUDED.display_name, status = 'ACTIVE',
             credential_hash = EXCLUDED.credential_hash, updated_at = EXCLUDED.updated_at
       RETURNING id`,
      [email, input.displayName.trim(), passwordHash, input.now],
    )
    const userId = userRes.rows[0]!.id

    // 2. Formal password credential (POST /auth/login path).
    await client.query(
      `INSERT INTO public.password_credentials (user_id, password_hash, algorithm, changed_at, updated_at)
       VALUES ($1::uuid, $2, 'ARGON2ID', $3::timestamptz, $3::timestamptz)
       ON CONFLICT (user_id) DO UPDATE
         SET password_hash = EXCLUDED.password_hash, algorithm = 'ARGON2ID',
             changed_at = EXCLUDED.changed_at, updated_at = EXCLUDED.updated_at`,
      [userId, passwordHash, input.now],
    )

    // 3. Fresh path only: create/ensure the internal tenant (fixed id → no RLS lookup).
    //    Existing path assumes the given tenant already exists.
    if (useInternalTenant) {
      await client.query(
        `INSERT INTO public.tenants (id, slug, name, status, created_by_id, updated_at)
         VALUES ($1::uuid, $2, $3, 'ACTIVE', $4::uuid, $5::timestamptz)
         ON CONFLICT (id) DO UPDATE
           SET name = EXCLUDED.name, status = 'ACTIVE', updated_at = EXCLUDED.updated_at`,
        [targetTenantId, tenantSlug, tenantName, userId, input.now],
      )
    }

    // 4. Ensure every permission row exists.
    for (const permissionKey of PERMISSION_KEYS) {
      await client.query(
        `INSERT INTO public.permissions (key, description) VALUES ($1, $1) ON CONFLICT (key) DO NOTHING`,
        [permissionKey],
      )
    }

    // 5. Operator role in the target tenant carrying ALL permissions (including system.admin).
    const roleRes = await client.query<{ id: string }>(
      `INSERT INTO public.roles (tenant_id, key, name, system_managed, updated_at)
       VALUES ($1::uuid, $2, 'Operator', TRUE, $3::timestamptz)
       ON CONFLICT (tenant_id, key) DO UPDATE
         SET name = 'Operator', system_managed = TRUE, updated_at = EXCLUDED.updated_at
       RETURNING id`,
      [targetTenantId, OPERATOR_ROLE_KEY, input.now],
    )
    const roleId = roleRes.rows[0]!.id
    await client.query(`DELETE FROM public.role_permissions WHERE tenant_id = $1::uuid AND role_id = $2::uuid`, [
      targetTenantId,
      roleId,
    ])
    for (const permissionKey of PERMISSION_KEYS) {
      await client.query(
        `INSERT INTO public.role_permissions (tenant_id, role_id, permission_key) VALUES ($1::uuid, $2::uuid, $3)`,
        [targetTenantId, roleId, permissionKey],
      )
    }

    // 6. Membership in the target tenant — REUSES the existing one when present (single membership).
    const memRes = await client.query<{ id: string }>(
      `INSERT INTO public.memberships (tenant_id, user_id, status, updated_at)
       VALUES ($1::uuid, $2::uuid, 'ACTIVE', $3::timestamptz)
       ON CONFLICT (tenant_id, user_id) DO UPDATE
         SET status = 'ACTIVE', suspended_at = NULL, removed_at = NULL, updated_at = EXCLUDED.updated_at
       RETURNING id`,
      [targetTenantId, userId, input.now],
    )
    const membershipId = memRes.rows[0]!.id

    // 7. Repoint the membership's roles to operator only (drops a prior tenant_admin link, etc.).
    await client.query(
      `DELETE FROM public.membership_roles WHERE tenant_id = $1::uuid AND membership_id = $2::uuid`,
      [targetTenantId, membershipId],
    )
    await client.query(
      `INSERT INTO public.membership_roles (tenant_id, membership_id, role_id) VALUES ($1::uuid, $2::uuid, $3::uuid)`,
      [targetTenantId, membershipId, roleId],
    )

    // 8. Audit trail.
    await client.query(
      `INSERT INTO public.audit_events
         (tenant_id, actor_id, request_id, action, resource_type, resource_id, outcome, metadata)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'OPERATOR_ACCOUNT_PROVISIONED', 'user', $4::uuid, 'SUCCESS', $5::jsonb)`,
      [targetTenantId, SYSTEM_ACTOR_ID, requestId, userId, JSON.stringify({ email, reused: !useInternalTenant })],
    )

    await client.query('COMMIT')
    started = false
    return { userId, tenantId: targetTenantId, email }
  } catch (error) {
    if (started) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof OperatorAccountError) throw error
    console.error('createOperatorAccount underlying error:', error)
    throw new OperatorAccountError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}
