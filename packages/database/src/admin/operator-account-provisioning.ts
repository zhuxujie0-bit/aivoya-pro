import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import argon2 from 'argon2'
import { PERMISSION_KEYS } from '@aivoya/contracts'

/**
 * Provisions an internal Aivoya operator account for the cross-tenant operator console.
 *
 * An operator = a user in a dedicated internal tenant, holding a system-managed `operator`
 * role that carries EVERY permission (including `system.admin`, the cross-tenant key that must
 * never be granted to a customer tenant role). This is the reproducible replacement for the
 * one-off local script that created admin@szyqai.com — safe to run against any environment
 * (dev or production) and idempotent, so re-running only rotates the password / re-grants.
 *
 * Runs in a single `aivoya_owner` transaction with app.tenant_id/app.actor_id/app.request_id
 * set to satisfy FORCE ROW LEVEL SECURITY. Uses a FIXED reserved tenant id to sidestep the RLS
 * chicken-and-egg (you can't SELECT a tenant by slug until app.tenant_id already equals its id).
 * Mirrors the owner-transaction + audit style of `tenant-provisioning.ts` / `plan-provisioning.ts`.
 */

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'
/** Fixed reserved tenant that holds internal operator memberships. */
const OPERATOR_TENANT_ID = '00000000-0000-4000-8000-0000000000ff'
const OPERATOR_ROLE_KEY = 'operator'

export type CreateOperatorAccountInput = Readonly<{
  email: string
  displayName: string
  /** Plaintext password; hashed with argon2id before it ever touches the DB. Min 12 chars. */
  password: string
  /** ISO timestamp; drives created/updated timestamps and the audit event. */
  now: string
  requestId?: string
  /** Internal tenant slug/name (defaults 'aivoya-internal' / 'Aivoya 内部运营'). */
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
      [OPERATOR_TENANT_ID, SYSTEM_ACTOR_ID, requestId],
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

    // 3. Internal tenant (fixed id → no RLS lookup needed).
    await client.query(
      `INSERT INTO public.tenants (id, slug, name, status, created_by_id, updated_at)
       VALUES ($1::uuid, $2, $3, 'ACTIVE', $4::uuid, $5::timestamptz)
       ON CONFLICT (id) DO UPDATE
         SET name = EXCLUDED.name, status = 'ACTIVE', updated_at = EXCLUDED.updated_at`,
      [OPERATOR_TENANT_ID, tenantSlug, tenantName, userId, input.now],
    )

    // 4. Ensure every permission row exists.
    for (const permissionKey of PERMISSION_KEYS) {
      await client.query(
        `INSERT INTO public.permissions (key, description) VALUES ($1, $1) ON CONFLICT (key) DO NOTHING`,
        [permissionKey],
      )
    }

    // 5. Operator role carrying ALL permissions (including system.admin).
    const roleRes = await client.query<{ id: string }>(
      `INSERT INTO public.roles (tenant_id, key, name, system_managed, updated_at)
       VALUES ($1::uuid, $2, 'Operator', TRUE, $3::timestamptz)
       ON CONFLICT (tenant_id, key) DO UPDATE
         SET name = 'Operator', system_managed = TRUE, updated_at = EXCLUDED.updated_at
       RETURNING id`,
      [OPERATOR_TENANT_ID, OPERATOR_ROLE_KEY, input.now],
    )
    const roleId = roleRes.rows[0]!.id
    await client.query(`DELETE FROM public.role_permissions WHERE tenant_id = $1::uuid AND role_id = $2::uuid`, [
      OPERATOR_TENANT_ID,
      roleId,
    ])
    for (const permissionKey of PERMISSION_KEYS) {
      await client.query(
        `INSERT INTO public.role_permissions (tenant_id, role_id, permission_key) VALUES ($1::uuid, $2::uuid, $3)`,
        [OPERATOR_TENANT_ID, roleId, permissionKey],
      )
    }

    // 6. Membership in the internal tenant.
    const memRes = await client.query<{ id: string }>(
      `INSERT INTO public.memberships (tenant_id, user_id, status, updated_at)
       VALUES ($1::uuid, $2::uuid, 'ACTIVE', $3::timestamptz)
       ON CONFLICT (tenant_id, user_id) DO UPDATE
         SET status = 'ACTIVE', suspended_at = NULL, removed_at = NULL, updated_at = EXCLUDED.updated_at
       RETURNING id`,
      [OPERATOR_TENANT_ID, userId, input.now],
    )
    const membershipId = memRes.rows[0]!.id

    // 7. Attach the operator role.
    await client.query(
      `DELETE FROM public.membership_roles WHERE tenant_id = $1::uuid AND membership_id = $2::uuid`,
      [OPERATOR_TENANT_ID, membershipId],
    )
    await client.query(
      `INSERT INTO public.membership_roles (tenant_id, membership_id, role_id) VALUES ($1::uuid, $2::uuid, $3::uuid)`,
      [OPERATOR_TENANT_ID, membershipId, roleId],
    )

    // 8. Audit trail.
    await client.query(
      `INSERT INTO public.audit_events
         (tenant_id, actor_id, request_id, action, resource_type, resource_id, outcome, metadata)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'OPERATOR_ACCOUNT_PROVISIONED', 'user', $4::uuid, 'SUCCESS', $5::jsonb)`,
      [OPERATOR_TENANT_ID, SYSTEM_ACTOR_ID, requestId, userId, JSON.stringify({ email, tenantSlug })],
    )

    await client.query('COMMIT')
    started = false
    return { userId, tenantId: OPERATOR_TENANT_ID, email }
  } catch (error) {
    if (started) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof OperatorAccountError) throw error
    console.error('createOperatorAccount underlying error:', error)
    throw new OperatorAccountError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}
