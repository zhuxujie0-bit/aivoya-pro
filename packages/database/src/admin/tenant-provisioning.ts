import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { PERMISSION_KEYS, SYSTEM_ROLE_KEYS, type PermissionKey } from '@aivoya/contracts'

/**
 * Provisions a brand-new tenant with its three system roles (tenant_admin, sales, reviewer)
 * and their default permission grants — the DB half of company/team onboarding. Runs in a
 * single `aivoya_owner` transaction with app.tenant_id/app.actor_id/app.request_id set so the
 * inserts satisfy FORCE ROW LEVEL SECURITY, and records one AuditEvent.
 *
 * Does NOT create any user, membership, or subscription; those are provisioned separately
 * (e.g. invite acceptance, plan assignment). Mirrors the role/permission wiring in
 * `prisma/seed.ts` and the owner-transaction + audit style in `billing-admin.ts` /
 * `plan-provisioning.ts`.
 */

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

// Default permission grants per system role. Kept in lockstep with prisma/seed.ts.
// system.admin is an internal-staff, cross-tenant permission (operator console) and must
// NEVER be granted to a tenant role — hence tenant_admin gets everything EXCEPT it.
const grants: Record<(typeof SYSTEM_ROLE_KEYS)[number], readonly PermissionKey[]> = {
  tenant_admin: PERMISSION_KEYS.filter((key) => key !== 'system.admin'),
  sales: [
    'tenant.read',
    'product.read',
    'product.manage',
    'content.read',
    'content.manage',
    'lead.read',
    'lead.manage',
    'campaign.read',
    'campaign.manage',
    'inbox.read',
    'inbox.manage',
    'job.create',
    'job.read',
  ],
  reviewer: ['product.read', 'content.read', 'campaign.read', 'audit.read', 'job.read'],
}

const roleDisplayNames: Record<(typeof SYSTEM_ROLE_KEYS)[number], string> = {
  tenant_admin: 'Tenant Admin',
  sales: 'Sales',
  reviewer: 'Reviewer',
}

export type CreateTenantWithRolesInput = Readonly<{
  tenantName: string
  tenantSlug: string
  /** ISO timestamp; drives created/updated timestamps and the audit event. */
  now: string
  /** Optional idempotency/trace id. */
  requestId?: string
}>

export type CreateTenantWithRolesResult = Readonly<{
  tenantId: string
  slug: string
}>

export class TenantProvisionError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'TenantProvisionError'
  }
}

export async function createTenantWithRoles(
  databaseUrl: string,
  input: CreateTenantWithRolesInput,
): Promise<CreateTenantWithRolesResult> {
  if (!databaseUrl) throw new TenantProvisionError('DATABASE_URL_REQUIRED')
  if (!input.tenantName?.trim()) throw new TenantProvisionError('TENANT_NAME_REQUIRED')
  if (!input.tenantSlug?.trim()) throw new TenantProvisionError('TENANT_SLUG_REQUIRED')

  const requestId = input.requestId ?? randomUUID()
  const tenantId = randomUUID()
  const client = new Client({ connectionString: databaseUrl })
  let started = false
  try {
    await client.connect()
    await client.query('BEGIN')
    started = true
    await client.query('SET LOCAL ROLE aivoya_owner')
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
      [tenantId, SYSTEM_ACTOR_ID, requestId],
    )

    // Tenant.
    await client.query(
      `INSERT INTO public.tenants (id, slug, name, status, created_by_id, updated_at)
       VALUES ($1::uuid, $2, $3, 'ACTIVE', $4::uuid, $5::timestamptz)`,
      [tenantId, input.tenantSlug, input.tenantName, SYSTEM_ACTOR_ID, input.now],
    )

    // Ensure every permission row exists (idempotent across tenants).
    for (const permissionKey of PERMISSION_KEYS) {
      await client.query(
        `INSERT INTO public.permissions (key, description)
         VALUES ($1, $1)
         ON CONFLICT (key) DO NOTHING`,
        [permissionKey],
      )
    }

    // Three system roles + their permission grants.
    for (const roleKey of SYSTEM_ROLE_KEYS) {
      const role = await client.query<{ id: string }>(
        `INSERT INTO public.roles (id, tenant_id, key, name, system_managed, updated_at)
         VALUES (gen_random_uuid(), $1::uuid, $2, $3, TRUE, $4::timestamptz)
         RETURNING id`,
        [tenantId, roleKey, roleDisplayNames[roleKey], input.now],
      )
      const roleId = role.rows[0]!.id
      for (const permissionKey of grants[roleKey]) {
        await client.query(
          `INSERT INTO public.role_permissions (tenant_id, role_id, permission_key)
           VALUES ($1::uuid, $2::uuid, $3)`,
          [tenantId, roleId, permissionKey],
        )
      }
    }

    // Audit trail.
    await client.query(
      `INSERT INTO public.audit_events
         (tenant_id, actor_id, request_id, action, resource_type, resource_id, outcome, metadata)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'TENANT_PROVISIONED', 'tenant', $4, 'SUCCESS', $5::jsonb)`,
      [tenantId, SYSTEM_ACTOR_ID, requestId, tenantId, JSON.stringify({ slug: input.tenantSlug, name: input.tenantName })],
    )

    await client.query('COMMIT')
    started = false
    return { tenantId, slug: input.tenantSlug }
  } catch (error) {
    if (started) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof TenantProvisionError) throw error
    // Unique violation on tenants.slug -> SLUG_IN_USE.
    if (typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505') {
      const detail = (error as { constraint?: string }).constraint ?? ''
      if (detail.includes('slug')) throw new TenantProvisionError('SLUG_IN_USE')
      throw new TenantProvisionError('SLUG_IN_USE')
    }
    console.error('createTenantWithRoles underlying error:', error)
    throw new TenantProvisionError('OPERATION_FAILED')
  } finally {
    await client.end().catch(() => undefined)
  }
}
