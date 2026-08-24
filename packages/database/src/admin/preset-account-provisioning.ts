import argon2 from 'argon2'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { z } from 'zod'

export const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

const UUID = z.string().uuid()
const Password = z.string().min(20).max(256)
const AccountKind = z.enum(['SHARED_ADMIN', 'EXPERIENCE_PRESET'])

const AccountInputSchema = z.object({
  kind: AccountKind,
  userId: UUID,
  membershipId: UUID,
  email: z.string().trim().email().max(320),
  displayName: z.string().trim().min(1).max(160),
  password: Password,
}).strict()

export const PresetAccountProvisionInputSchema = z.object({
  tenantId: UUID,
  tenantSlug: z.string().trim().min(1).max(63),
  actorUserId: UUID,
  requestId: UUID,
  accounts: z.array(AccountInputSchema).length(11),
}).strict().superRefine((input, context) => {
  const admins = input.accounts.filter((account) => account.kind === 'SHARED_ADMIN')
  const experiences = input.accounts.filter((account) => account.kind === 'EXPERIENCE_PRESET')
  if (admins.length !== 1 || experiences.length !== 10) {
    context.addIssue({ code: 'custom', path: ['accounts'], message: 'invalid cohort' })
  }
  const fields = [
    input.accounts.map((account) => account.userId),
    input.accounts.map((account) => account.membershipId),
    input.accounts.map((account) => account.email.trim().toLowerCase()),
    input.accounts.map((account) => account.password),
  ]
  if (fields.some((values) => new Set(values).size !== values.length)) {
    context.addIssue({ code: 'custom', path: ['accounts'], message: 'duplicate account identity' })
  }
})

export type PresetAccountProvisionInput = z.infer<typeof PresetAccountProvisionInputSchema>

const RotateInputSchema = z.object({
  tenantId: UUID,
  tenantSlug: z.string().trim().min(1).max(63),
  actorUserId: UUID,
  requestId: UUID,
  userId: UUID,
  expectedCredentialVersion: z.number().int().positive(),
  newPassword: Password,
}).strict()

export type PresetAccountRotateInput = z.infer<typeof RotateInputSchema>

const DecommissionInputSchema = z.object({
  tenantId: UUID,
  tenantSlug: z.string().trim().min(1).max(63),
  actorUserId: UUID,
  requestId: UUID,
}).strict()

export type PresetAccountDecommissionInput = z.infer<typeof DecommissionInputSchema>

export class PresetAccountError extends Error {
  readonly code: PresetAccountErrorCode

  constructor(code: PresetAccountErrorCode) {
    super(code)
    this.name = 'PresetAccountError'
    this.code = code
  }
}

export type PresetAccountErrorCode =
  | 'INPUT_INVALID'
  | 'DATABASE_DIRECT_URL_REQUIRED'
  | 'TENANT_NOT_FOUND'
  | 'TENANT_NOT_ACTIVE'
  | 'ACTOR_NOT_FOUND'
  | 'ACTOR_NOT_AUTHORIZED'
  | 'ROLE_MISSING'
  | 'ACCOUNT_ID_CONFLICT'
  | 'ACCOUNT_STATE_CONFLICT'
  | 'EMAIL_CONFLICT'
  | 'CREDENTIAL_MISMATCH'
  | 'COHORT_INVALID'
  | 'OTHER_MEMBERSHIP_EXISTS'
  | 'NOT_PRESET_ACCOUNT'
  | 'CREDENTIAL_VERSION_CONFLICT'
  | 'PASSWORD_REUSE'
  | 'DATABASE_CONFLICT'
  | 'OPERATION_FAILED'

export type PresetAccountProvisionResult = Readonly<{
  status: 'PROVISIONED' | 'NOOP'
  accountCount: number
  createdCount: number
}>

export type PresetAccountRotateResult = Readonly<{
  status: 'ROTATED'
  credentialVersion: number
  revokedSessionCount: number
}>

export type PresetAccountDecommissionResult = Readonly<{
  status: 'DECOMMISSIONED' | 'NOOP'
  decommissionedCount: number
  revokedSessionCount: number
}>

export function parsePresetAccountProvisionInput(value: unknown): PresetAccountProvisionInput {
  const result = PresetAccountProvisionInputSchema.safeParse(value)
  if (!result.success) throw new PresetAccountError('INPUT_INVALID')
  return result.data
}

export function parsePresetAccountRotateInput(value: unknown): PresetAccountRotateInput {
  const result = RotateInputSchema.safeParse(value)
  if (!result.success) throw new PresetAccountError('INPUT_INVALID')
  return result.data
}

export function parsePresetAccountDecommissionInput(value: unknown): PresetAccountDecommissionInput {
  const result = DecommissionInputSchema.safeParse(value)
  if (!result.success) throw new PresetAccountError('INPUT_INVALID')
  return result.data
}

export async function provisionPresetAccounts(
  databaseUrl: string,
  input: unknown,
): Promise<PresetAccountProvisionResult> {
  const parsed = parsePresetAccountProvisionInput(input)
  return withOwnerTransaction(databaseUrl, parsed.tenantId, parsed.actorUserId, parsed.requestId, async (client) => {
    await assertTenantAndActor(client, parsed.tenantId, parsed.tenantSlug, parsed.actorUserId)
    const roles = await findRequiredRoles(client, parsed.tenantId)
    await assertPresetCohortShape(client, parsed.tenantId, parsed.accounts)
    let createdCount = 0
    for (const account of parsed.accounts) {
      const existing = await loadAccountState(client, parsed.tenantId, account)
      if (existing.kind === 'absent') {
        await createAccount(client, parsed.tenantId, account, account.kind === 'SHARED_ADMIN' ? roles.adminRoleId : roles.salesRoleId)
        await appendAudit(client, parsed, 'PRESET_ACCOUNT_PROVISIONED', account.userId, {
          kind: account.kind,
          role: account.kind === 'SHARED_ADMIN' ? 'tenant_admin' : 'sales',
          membershipStatus: 'ACTIVE',
          credentialVersion: 1,
        })
        createdCount += 1
        continue
      }
      await assertExistingAccount(client, parsed.tenantId, account, existing, account.kind === 'SHARED_ADMIN' ? roles.adminRoleId : roles.salesRoleId)
    }
    return { status: createdCount === 0 ? 'NOOP' : 'PROVISIONED', accountCount: 11, createdCount }
  })
}

export async function rotatePresetAccountPassword(
  databaseUrl: string,
  input: unknown,
): Promise<PresetAccountRotateResult> {
  const parsed = parsePresetAccountRotateInput(input)
  return withOwnerTransaction(databaseUrl, parsed.tenantId, parsed.actorUserId, parsed.requestId, async (client) => {
    await assertTenantAndActor(client, parsed.tenantId, parsed.tenantSlug, parsed.actorUserId)
    const membership = await loadMembershipForUser(client, parsed.tenantId, parsed.userId)
    if (!membership || !membership.registration || !['SHARED_ADMIN', 'EXPERIENCE_PRESET'].includes(membership.registration.kind) || membership.registration.decommissioned_at !== null || membership.status !== 'ACTIVE') {
      throw new PresetAccountError('NOT_PRESET_ACCOUNT')
    }
    await lockUserAndAssertDedicated(client, parsed.userId, membership.id)
    const credential = await client.query<{ version: number; password_hash: string }>(
      'SELECT version, password_hash FROM public.password_credentials WHERE user_id = $1 FOR UPDATE',
      [parsed.userId],
    )
    const current = credential.rows[0]
    if (!current) throw new PresetAccountError('NOT_PRESET_ACCOUNT')
    if (current.version !== parsed.expectedCredentialVersion) throw new PresetAccountError('CREDENTIAL_VERSION_CONFLICT')
    if (await argon2.verify(current.password_hash, parsed.newPassword)) throw new PresetAccountError('PASSWORD_REUSE')
    const hash = await hashPassword(parsed.newPassword)
    const updated = await client.query<{ version: number }>(
      `UPDATE public.password_credentials
       SET password_hash = $1, version = version + 1, changed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $2 AND version = $3
       RETURNING version`,
      [hash, parsed.userId, parsed.expectedCredentialVersion],
    )
    if (updated.rowCount !== 1) throw new PresetAccountError('CREDENTIAL_VERSION_CONFLICT')
    const revoked = await client.query(
      `UPDATE public.sessions SET revoked_at = CURRENT_TIMESTAMP, revoked_reason = 'ROTATED'
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [parsed.userId],
    )
    const nextVersion = updated.rows[0]!.version
    await appendAudit(client, parsed, 'PRESET_ACCOUNT_PASSWORD_ROTATED', parsed.userId, {
      kind: membership.registration.kind,
      credentialVersion: nextVersion,
      revokedSessionCount: revoked.rowCount,
    })
    return { status: 'ROTATED', credentialVersion: nextVersion, revokedSessionCount: revoked.rowCount ?? 0 }
  })
}

export async function decommissionPresetAccounts(
  databaseUrl: string,
  input: unknown,
): Promise<PresetAccountDecommissionResult> {
  const parsed = parsePresetAccountDecommissionInput(input)
  return withOwnerTransaction(databaseUrl, parsed.tenantId, parsed.actorUserId, parsed.requestId, async (client) => {
    await assertTenantAndActor(client, parsed.tenantId, parsed.tenantSlug, parsed.actorUserId)
    const cohort = await client.query<MembershipRow>(
      `SELECT m.id, m.tenant_id, m.user_id, m.status, m.removed_at, m.version,
              r.user_id AS registration_user_id, r.kind, r.decommissioned_at AS registration_decommissioned_at, r.provisioned_at, r.version AS registration_version
       FROM public.memberships m
       JOIN public.preset_account_registrations r ON r.tenant_id = m.tenant_id AND r.membership_id = m.id AND r.user_id = m.user_id
       WHERE m.tenant_id = $1 AND r.kind = 'EXPERIENCE_PRESET'
       ORDER BY m.id FOR UPDATE OF m, r`,
      [parsed.tenantId],
    )
    if (cohort.rows.length !== 10) throw new PresetAccountError('COHORT_INVALID')
    const active = cohort.rows.filter((row) => row.status === 'ACTIVE')
    const removed = cohort.rows.filter((row) => row.status === 'REMOVED')
    if (removed.length === 10) {
      for (const membership of [...removed].sort((left, right) => left.user_id.localeCompare(right.user_id))) {
        await lockUserAndAssertDedicated(client, membership.user_id, membership.id)
      }
      for (const membership of removed) await assertDecommissionedState(client, membership)
      return { status: 'NOOP', decommissionedCount: 10, revokedSessionCount: 0 }
    }
    if (active.length !== 10) throw new PresetAccountError('COHORT_INVALID')

    const userIds = [...new Set(active.map((membership) => membership.user_id))].sort()
    const lockedUsers = await client.query<{ id: string; status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED' }>('SELECT id, status FROM public.users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [userIds])
    if (lockedUsers.rowCount !== userIds.length || lockedUsers.rows.some((user) => user.status !== 'ACTIVE')) throw new PresetAccountError('ACCOUNT_STATE_CONFLICT')
    for (const membership of active) {
      const other = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM public.memberships
         WHERE user_id = $1 AND id <> $2`,
        [membership.user_id, membership.id],
      )
      if (Number(other.rows[0]!.count) !== 0) throw new PresetAccountError('OTHER_MEMBERSHIP_EXISTS')
    }

    let revokedSessionCount = 0
    for (const membership of active) {
      const updatedMembership = await client.query<{ version: number }>(
        `UPDATE public.memberships SET status = 'REMOVED', removed_at = CURRENT_TIMESTAMP, version = version + 1, updated_at = CURRENT_TIMESTAMP
         WHERE tenant_id = $1 AND id = $2 AND status = 'ACTIVE' RETURNING version`,
        [parsed.tenantId, membership.id],
      )
      if (updatedMembership.rowCount !== 1) throw new PresetAccountError('COHORT_INVALID')
      const updatedRegistration = await client.query<{ version: number }>(
        `UPDATE public.preset_account_registrations
         SET decommissioned_at = CURRENT_TIMESTAMP, version = version + 1
         WHERE tenant_id = $1 AND membership_id = $2 AND user_id = $3 AND decommissioned_at IS NULL
         RETURNING version`,
        [parsed.tenantId, membership.id, membership.user_id],
      )
      if (updatedRegistration.rowCount !== 1) throw new PresetAccountError('COHORT_INVALID')
      await client.query('DELETE FROM public.membership_roles WHERE tenant_id = $1 AND membership_id = $2', [parsed.tenantId, membership.id])
      const revoked = await client.query(
        `UPDATE public.sessions SET revoked_at = CURRENT_TIMESTAMP, revoked_reason = 'ADMIN'
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [membership.user_id],
      )
      revokedSessionCount += revoked.rowCount ?? 0
      const credential = await client.query('DELETE FROM public.password_credentials WHERE user_id = $1', [membership.user_id])
      const user = await client.query<{ version: number }>(
        `UPDATE public.users SET status = 'DISABLED', version = version + 1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND status <> 'DISABLED' RETURNING version`,
        [membership.user_id],
      )
      await appendAudit(client, parsed, 'PRESET_MEMBERSHIP_DECOMMISSIONED', membership.id, {
        kind: membership.kind,
        membershipStatus: 'REMOVED',
        membershipVersion: updatedMembership.rows[0]!.version,
        registrationVersion: updatedRegistration.rows[0]!.version,
        revokedSessionCount: revoked.rowCount,
        credentialDeleted: credential.rowCount === 1,
      })
      if (user.rowCount === 1) {
        await appendAudit(client, parsed, 'PRESET_USER_DISABLED', membership.user_id, {
          kind: 'EXPERIENCE_PRESET',
          userStatus: 'DISABLED',
          userVersion: user.rows[0]!.version,
        })
      }
    }
    return { status: 'DECOMMISSIONED', decommissionedCount: 10, revokedSessionCount }
  })
}

type MembershipRow = {
  id: string
  tenant_id: string
  user_id: string
  status: 'ACTIVE' | 'SUSPENDED' | 'REMOVED'
  version: number
  kind: 'SHARED_ADMIN' | 'EXPERIENCE_PRESET'
  registration_user_id: string
  removed_at: Date | null
  registration_decommissioned_at: Date | null
  provisioned_at: Date
  registration_version: number
}

type MembershipState = MembershipRow & { registration?: { kind: 'SHARED_ADMIN' | 'EXPERIENCE_PRESET'; decommissioned_at: Date | null; version: number } }

type AccountState =
  | { kind: 'absent' }
  | { kind: 'present'; user: UserRow; membership: MembershipState; credential: CredentialRow; roleIds: string[]; auditCount: number }

type UserRow = { id: string; email_normalized: string; display_name: string; status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED' }
type CredentialRow = { user_id: string; password_hash: string; algorithm: 'ARGON2ID'; version: number }

async function loadAccountState(client: Client, tenantId: string, account: PresetAccountProvisionInput['accounts'][number]): Promise<AccountState> {
  const users = await client.query<UserRow>('SELECT id, email_normalized, display_name, status FROM public.users WHERE id = $1 OR email_normalized = $2', [account.userId, account.email.trim().toLowerCase()])
  const membership = await client.query<MembershipState>(
    `SELECT m.id, m.tenant_id, m.user_id, m.status, m.version,
            r.user_id AS registration_user_id, r.kind, r.decommissioned_at AS registration_decommissioned_at, r.provisioned_at, r.version AS registration_version
     FROM public.memberships m
     JOIN public.preset_account_registrations r ON r.tenant_id = m.tenant_id AND r.membership_id = m.id AND r.user_id = m.user_id
     WHERE m.id = $1`,
    [account.membershipId],
  )
  const credentials = await client.query<CredentialRow>('SELECT user_id, password_hash, algorithm, version FROM public.password_credentials WHERE user_id = $1', [account.userId])
  const roleRows = await client.query<{ role_id: string }>('SELECT role_id FROM public.membership_roles WHERE tenant_id = $1 AND membership_id = $2', [tenantId, account.membershipId])
  const audit = await client.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM public.audit_events WHERE tenant_id = $1 AND action = 'PRESET_ACCOUNT_PROVISIONED' AND resource_id = $2", [tenantId, account.userId])
  if (users.rows.length === 0 && membership.rows.length === 0 && credentials.rows.length === 0 && roleRows.rows.length === 0 && Number(audit.rows[0]!.count) === 0) return { kind: 'absent' }
  const user = users.rows.find((row) => row.id === account.userId)
  const member = membership.rows[0]
  const credential = credentials.rows[0]
  if (!user && users.rows.length > 0) throw new PresetAccountError('EMAIL_CONFLICT')
  if (!user || !member || !credential || !member.kind) throw new PresetAccountError('ACCOUNT_STATE_CONFLICT')
  if (users.rows.some((row) => row.id !== account.userId)) throw new PresetAccountError('EMAIL_CONFLICT')
  return { kind: 'present', user, membership: { ...member, registration: { kind: member.kind, decommissioned_at: member.registration_decommissioned_at, version: member.registration_version } }, credential, roleIds: roleRows.rows.map((row) => row.role_id), auditCount: Number(audit.rows[0]!.count) }
}

async function assertPresetCohortShape(client: Client, tenantId: string, accounts: PresetAccountProvisionInput['accounts']): Promise<void> {
  const expectedMembershipIds = new Set(accounts.map((account) => account.membershipId))
  const existing = await client.query<{ id: string; kind: string; registration_user_id: string; membership_user_id: string }>(
    `SELECT r.membership_id AS id, r.kind, r.user_id AS registration_user_id, m.user_id AS membership_user_id
     FROM public.preset_account_registrations r
     JOIN public.memberships m ON m.tenant_id = r.tenant_id AND m.id = r.membership_id
     WHERE r.tenant_id = $1`,
    [tenantId],
  )
  if (existing.rows.some((row) => row.registration_user_id !== row.membership_user_id)) throw new PresetAccountError('ACCOUNT_STATE_CONFLICT')
  if (existing.rows.some((row) => !expectedMembershipIds.has(row.id))) throw new PresetAccountError('COHORT_INVALID')
  const adminCount = existing.rows.filter((row) => row.kind === 'SHARED_ADMIN').length
  const experienceCount = existing.rows.filter((row) => row.kind === 'EXPERIENCE_PRESET').length
  if (adminCount > 1 || experienceCount > 10) throw new PresetAccountError('COHORT_INVALID')
}

async function assertDecommissionedState(client: Client, membership: MembershipRow): Promise<void> {
  const user = await client.query<{ status: string }>('SELECT status FROM public.users WHERE id = $1', [membership.user_id])
  const credential = await client.query('SELECT 1 FROM public.password_credentials WHERE user_id = $1', [membership.user_id])
  const roles = await client.query('SELECT 1 FROM public.membership_roles WHERE tenant_id = $1 AND membership_id = $2', [membership.tenant_id, membership.id])
  const sessions = await client.query('SELECT 1 FROM public.sessions WHERE user_id = $1 AND revoked_at IS NULL LIMIT 1', [membership.user_id])
  const registration = await client.query<{ user_id: string; decommissioned_at: Date | null }>(
    'SELECT user_id, decommissioned_at FROM public.preset_account_registrations WHERE tenant_id = $1 AND membership_id = $2 AND user_id = $3',
    [membership.tenant_id, membership.id, membership.user_id],
  )
  const provisionAudit = await client.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM public.audit_events WHERE tenant_id = $1 AND action = 'PRESET_ACCOUNT_PROVISIONED' AND resource_id = $2", [membership.tenant_id, membership.user_id])
  const decommissionAudit = await client.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM public.audit_events WHERE tenant_id = $1 AND action = 'PRESET_MEMBERSHIP_DECOMMISSIONED' AND resource_id = $2", [membership.tenant_id, membership.id])
  const userAudit = await client.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM public.audit_events WHERE tenant_id = $1 AND action = 'PRESET_USER_DISABLED' AND resource_id = $2", [membership.tenant_id, membership.user_id])
  if (membership.status !== 'REMOVED' || membership.removed_at === null || membership.registration_user_id !== membership.user_id || membership.registration_decommissioned_at === null || registration.rows[0]?.user_id !== membership.user_id || registration.rows[0]?.decommissioned_at === null || user.rows[0]?.status !== 'DISABLED' || credential.rowCount !== 0 || roles.rowCount !== 0 || sessions.rowCount !== 0 || Number(provisionAudit.rows[0]!.count) !== 1 || Number(decommissionAudit.rows[0]!.count) !== 1 || Number(userAudit.rows[0]!.count) !== 1) {
    throw new PresetAccountError('ACCOUNT_STATE_CONFLICT')
  }
}

async function assertExistingAccount(client: Client, tenantId: string, account: PresetAccountProvisionInput['accounts'][number], state: Extract<AccountState, { kind: 'present' }>, expectedRoleId: string): Promise<void> {
  if (state.user.email_normalized !== account.email.trim().toLowerCase() || state.user.display_name !== account.displayName || state.user.status !== 'ACTIVE') throw new PresetAccountError('ACCOUNT_STATE_CONFLICT')
  const registration = state.membership.registration
  if (!registration || state.membership.tenant_id !== tenantId || state.membership.user_id !== account.userId || state.membership.registration_user_id !== account.userId || state.membership.status !== 'ACTIVE' || registration.kind !== account.kind || registration.decommissioned_at !== null) throw new PresetAccountError('ACCOUNT_STATE_CONFLICT')
  await lockUserAndAssertDedicated(client, account.userId, state.membership.id)
  if (state.roleIds.length !== 1 || state.roleIds[0] !== expectedRoleId) throw new PresetAccountError('ACCOUNT_STATE_CONFLICT')
  if (state.credential.algorithm !== 'ARGON2ID' || !(await argon2.verify(state.credential.password_hash, account.password))) throw new PresetAccountError('CREDENTIAL_MISMATCH')
  if (state.auditCount !== 1) throw new PresetAccountError('ACCOUNT_STATE_CONFLICT')
  await client.query('SELECT 1')
}

async function createAccount(client: Client, tenantId: string, account: PresetAccountProvisionInput['accounts'][number], roleId: string): Promise<void> {
  const email = account.email.trim().toLowerCase()
  const hash = await hashPassword(account.password)
  try {
    await client.query('INSERT INTO public.users (id, email_normalized, display_name, status, dev_credential_hash, updated_at) VALUES ($1, $2, $3, \'ACTIVE\', NULL, CURRENT_TIMESTAMP)', [account.userId, email, account.displayName])
    await client.query('INSERT INTO public.memberships (id, tenant_id, user_id, status, updated_at) VALUES ($1, $2, $3, \'ACTIVE\', CURRENT_TIMESTAMP)', [account.membershipId, tenantId, account.userId])
    await client.query('INSERT INTO public.preset_account_registrations (tenant_id, membership_id, user_id, kind) VALUES ($1, $2, $3, $4::public."PresetAccountRegistrationKind")', [tenantId, account.membershipId, account.userId, account.kind])
    await client.query('INSERT INTO public.password_credentials (user_id, password_hash, algorithm, version) VALUES ($1, $2, \'ARGON2ID\', 1)', [account.userId, hash])
    await client.query('INSERT INTO public.membership_roles (tenant_id, membership_id, role_id) VALUES ($1, $2, $3)', [tenantId, account.membershipId, roleId])
  } catch (error: unknown) {
    if (isUniqueViolation(error)) throw new PresetAccountError('ACCOUNT_ID_CONFLICT')
    throw error
  }
}

async function loadMembershipForUser(client: Client, tenantId: string, userId: string): Promise<MembershipState | undefined> {
  const result = await client.query<MembershipState>(
    `SELECT m.id, m.tenant_id, m.user_id, m.status, m.removed_at, m.version,
            r.user_id AS registration_user_id, r.kind, r.decommissioned_at AS registration_decommissioned_at, r.provisioned_at, r.version AS registration_version
     FROM public.memberships m
     JOIN public.preset_account_registrations r ON r.tenant_id = m.tenant_id AND r.membership_id = m.id AND r.user_id = m.user_id
     WHERE m.tenant_id = $1 AND m.user_id = $2 FOR UPDATE OF m, r`,
    [tenantId, userId],
  )
  if (result.rows.length !== 1) return undefined
  const row = result.rows[0]!
  if (!row.kind || row.registration_user_id !== row.user_id) return { ...row }
  return { ...row, registration: { kind: row.kind, decommissioned_at: row.registration_decommissioned_at, version: row.registration_version } }
}

async function lockUserAndAssertDedicated(client: Client, userId: string, targetMembershipId: string): Promise<void> {
  const user = await client.query<{ id: string }>('SELECT id FROM public.users WHERE id = $1 FOR UPDATE', [userId])
  if (user.rowCount !== 1) throw new PresetAccountError('NOT_PRESET_ACCOUNT')
  const memberships = await client.query<{ id: string }>(
    'SELECT id FROM public.memberships WHERE user_id = $1 ORDER BY id',
    [userId],
  )
  if (memberships.rows.some((row) => row.id !== targetMembershipId)) {
    throw new PresetAccountError('OTHER_MEMBERSHIP_EXISTS')
  }
}

async function findRequiredRoles(client: Client, tenantId: string): Promise<{ adminRoleId: string; salesRoleId: string }> {
  const result = await client.query<{ id: string; key: string }>("SELECT id, key FROM public.roles WHERE tenant_id = $1 AND key IN ('tenant_admin', 'sales')", [tenantId])
  const admin = result.rows.find((row) => row.key === 'tenant_admin')
  const sales = result.rows.find((row) => row.key === 'sales')
  if (!admin || !sales || result.rows.length !== 2) throw new PresetAccountError('ROLE_MISSING')
  return { adminRoleId: admin.id, salesRoleId: sales.id }
}

async function assertTenantAndActor(client: Client, tenantId: string, tenantSlug: string, actorUserId: string): Promise<void> {
  const tenant = await client.query<{ id: string; status: string }>('SELECT id, status FROM public.tenants WHERE id = $1 AND slug = $2 FOR UPDATE', [tenantId, tenantSlug])
  if (tenant.rows.length !== 1) throw new PresetAccountError('TENANT_NOT_FOUND')
  if (tenant.rows[0]!.status !== 'ACTIVE') throw new PresetAccountError('TENANT_NOT_ACTIVE')
  const actor = await client.query<{ id: string }>('SELECT id FROM public.users WHERE id = $1 AND status = \'ACTIVE\'', [actorUserId])
  if (actor.rows.length !== 1) throw new PresetAccountError('ACTOR_NOT_FOUND')
  if (actorUserId === SYSTEM_ACTOR_ID) return
  const adminRole = await client.query<{ id: string }>(
    `SELECT m.id FROM public.memberships m
     JOIN public.membership_roles mr ON mr.tenant_id = m.tenant_id AND mr.membership_id = m.id
     JOIN public.roles r ON r.tenant_id = mr.tenant_id AND r.id = mr.role_id
     WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'ACTIVE' AND r.key = 'tenant_admin'`,
    [tenantId, actorUserId],
  )
  if (adminRole.rows.length !== 1) throw new PresetAccountError('ACTOR_NOT_AUTHORIZED')
}

async function appendAudit(client: Client, input: { tenantId: string; actorUserId: string; requestId: string }, action: string, resourceId: string, metadata: Record<string, unknown>): Promise<void> {
  await client.query(
    'INSERT INTO public.audit_events (tenant_id, actor_id, request_id, action, resource_type, resource_id, outcome, metadata) VALUES ($1, $2, $3, $4, $5, $6, \'SUCCESS\', $7::jsonb)',
    [input.tenantId, input.actorUserId, input.requestId, action, 'preset_account', resourceId, JSON.stringify(metadata)],
  )
}

async function withOwnerTransaction<T>(databaseUrl: string, tenantId: string, actorUserId: string, requestId: string, callback: (client: Client) => Promise<T>): Promise<T> {
  if (!databaseUrl) throw new PresetAccountError('DATABASE_DIRECT_URL_REQUIRED')
  const client = new Client({ connectionString: databaseUrl })
  await client.connect()
  try {
    await client.query('BEGIN')
    await client.query('SET LOCAL ROLE aivoya_owner')
    await client.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)", [tenantId, actorUserId, requestId])
    const result = await callback(client)
    await client.query('COMMIT')
    return result
  } catch (error: unknown) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof PresetAccountError) throw error
    if (isUniqueViolation(error)) throw new PresetAccountError('DATABASE_CONFLICT')
    throw error
  } finally {
    await client.end()
  }
}

async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 })
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

export type PresetAccountCommand =
  | { operation: 'provision'; input: PresetAccountProvisionInput }
  | { operation: 'rotate'; input: PresetAccountRotateInput }
  | { operation: 'decommission'; input: PresetAccountDecommissionInput }

export async function runPresetAccountCommand(databaseUrl: string, value: unknown): Promise<PresetAccountProvisionResult | PresetAccountRotateResult | PresetAccountDecommissionResult> {
  if (!value || typeof value !== 'object') throw new PresetAccountError('INPUT_INVALID')
  const command = value as Record<string, unknown>
  if (typeof command.operation !== 'string') throw new PresetAccountError('INPUT_INVALID')
  switch (command.operation) {
    case 'provision': return provisionPresetAccounts(databaseUrl, command.input)
    case 'rotate': return rotatePresetAccountPassword(databaseUrl, command.input)
    case 'decommission': return decommissionPresetAccounts(databaseUrl, command.input)
    default: throw new PresetAccountError('INPUT_INVALID')
  }
}

export function newPresetAccountRequestId(): string {
  return randomUUID()
}
