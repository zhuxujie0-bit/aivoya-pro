import argon2 from 'argon2'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createDatabaseClient,
  decommissionPresetAccounts,
  provisionPresetAccounts,
  rotatePresetAccountPassword,
  SYSTEM_ACTOR_ID,
  type PrismaClient,
} from '../index.js'
import { getPostgres16Fixture, type Postgres16Fixture } from '../testing/index.js'

describe('preset account single-writer lifecycle', () => {
  let fixture: Postgres16Fixture
  let admin: PrismaClient
  let tenantId: string
  let tenantSlug: string
  let actorUserId: string
  let provisionRequestId: string
  let accounts: Array<{
    kind: 'SHARED_ADMIN' | 'EXPERIENCE_PRESET'
    userId: string
    membershipId: string
    email: string
    displayName: string
    password: string
  }>

  beforeAll(async () => {
    fixture = getPostgres16Fixture()
    admin = createDatabaseClient(fixture.urls.admin)
  })

  beforeEach(async () => {
    const suffix = randomUUID()
    actorUserId = SYSTEM_ACTOR_ID
    tenantSlug = `preset-${suffix}`
    tenantId = (await admin.tenant.create({ data: { slug: tenantSlug, name: 'Preset tenant', createdById: SYSTEM_ACTOR_ID } })).id
    await admin.role.createMany({ data: [
      { tenantId, key: 'tenant_admin', name: 'Tenant admin', systemManaged: true },
      { tenantId, key: 'sales', name: 'Sales', systemManaged: true },
    ] })
    accounts = [
      { kind: 'SHARED_ADMIN', userId: randomUUID(), membershipId: randomUUID(), email: `preset-admin-${suffix}@example.invalid`, displayName: 'Preset admin', password: 'preset-admin-password-with-more-than-20-chars' },
      ...Array.from({ length: 10 }, (_, index) => ({ kind: 'EXPERIENCE_PRESET' as const, userId: randomUUID(), membershipId: randomUUID(), email: `preset-experience-${index}-${suffix}@example.invalid`, displayName: `Preset experience ${index}`, password: `preset-experience-password-${index}-more-than-20-chars` })),
    ]
    provisionRequestId = randomUUID()
    await provisionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: provisionRequestId, accounts })
  })

  afterAll(async () => {
    await admin?.$disconnect()
  })

  it('provisions exactly 1+10 with existing roles and no business rows, then idempotently replays', async () => {
    const requestId = randomUUID()
    const input = { tenantId, tenantSlug, actorUserId, requestId, accounts }
    const mismatchInput = { ...input, requestId: randomUUID(), accounts: accounts.map((account, index) => index === 1 ? { ...account, password: 'synthetic-mismatched-password-more-than-20' } : account) }
    await expect(provisionPresetAccounts(fixture.urls.migrator, mismatchInput)).rejects.toMatchObject({ code: 'CREDENTIAL_MISMATCH' })
    const beforeReplayCredentials = await admin.passwordCredential.findMany({ where: { userId: { in: accounts.map((account) => account.userId) } }, select: { userId: true, passwordHash: true, version: true } })
    const beforeReplayAudits = await admin.auditEvent.count({ where: { tenantId } })
    await expect(provisionPresetAccounts(fixture.urls.migrator, input)).resolves.toMatchObject({ status: 'NOOP', accountCount: 11, createdCount: 0 })
    await expect(admin.passwordCredential.findMany({ where: { userId: { in: accounts.map((account) => account.userId) } }, select: { userId: true, passwordHash: true, version: true } })).resolves.toEqual(beforeReplayCredentials)
    await expect(admin.auditEvent.count({ where: { tenantId } })).resolves.toBe(beforeReplayAudits)
    await expect(admin.membership.count({ where: { tenantId } })).resolves.toBe(11)
    await expect(admin.membershipRole.count({ where: { tenantId } })).resolves.toBe(11)
    await expect(admin.passwordCredential.count({ where: { userId: { in: accounts.map((account) => account.userId) } } })).resolves.toBe(11)
    await expect(admin.auditEvent.count({ where: { tenantId, action: 'PRESET_ACCOUNT_PROVISIONED' } })).resolves.toBe(11)
    await expect(admin.auditEvent.findFirst({ where: { tenantId, action: 'PRESET_ACCOUNT_PROVISIONED', requestId: provisionRequestId } })).resolves.toMatchObject({ tenantId, actorId: actorUserId, requestId: provisionRequestId })
    const auditJson = JSON.stringify(await admin.auditEvent.findMany({ where: { tenantId, action: { startsWith: 'PRESET_' } } }))
    expect(auditJson).not.toMatch(/@example\.invalid|password|hash|token/i)
    await expect(admin.product.count({ where: { tenantId } })).resolves.toBe(0)
    await expect(admin.tenantSubscription.count({ where: { tenantId } })).resolves.toBe(0)
    const memberships = await admin.membership.findMany({ where: { tenantId }, select: { presetAccountRegistration: { select: { kind: true } }, membershipRoles: { select: { role: { select: { key: true } } } } } })
    expect(memberships).toEqual(expect.arrayContaining([
      { presetAccountRegistration: { kind: 'SHARED_ADMIN' }, membershipRoles: [{ role: { key: 'tenant_admin' } }] },
      ...Array.from({ length: 10 }, () => ({ presetAccountRegistration: { kind: 'EXPERIENCE_PRESET' }, membershipRoles: [{ role: { key: 'sales' } }] })),
    ]))
  })

  it('rotates one preset credential and revokes its sessions', async () => {
    const account = accounts[1]!
    const membership = await admin.membership.findUniqueOrThrow({ where: { id: account.membershipId } })
    const now = new Date(Date.now() + 60_000)
    await admin.session.create({ data: { tokenHash: Buffer.from(randomUUID()), userId: account.userId, tenantId, membershipId: membership.id, idleExpiresAt: now, expiresAt: now } })
    await expect(rotatePresetAccountPassword(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID(), userId: account.userId, expectedCredentialVersion: 1, newPassword: 'preset-rotated-password-with-more-than-20-chars' })).resolves.toMatchObject({ status: 'ROTATED', credentialVersion: 2, revokedSessionCount: 1 })
    await expect(rotatePresetAccountPassword(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID(), userId: account.userId, expectedCredentialVersion: 1, newPassword: 'preset-stale-rotation-password-more-than-20' })).rejects.toMatchObject({ code: 'CREDENTIAL_VERSION_CONFLICT' })
    const credential = await admin.passwordCredential.findUniqueOrThrow({ where: { userId: account.userId } })
    await expect(argon2.verify(credential.passwordHash, 'preset-rotated-password-with-more-than-20-chars')).resolves.toBe(true)
    await expect(admin.session.count({ where: { userId: account.userId, revokedReason: 'ROTATED' } })).resolves.toBe(1)
    await expect(admin.auditEvent.count({ where: { tenantId, action: 'PRESET_ACCOUNT_PASSWORD_ROTATED', resourceId: account.userId } })).resolves.toBe(1)
  })

  it('rotates the shared admin credential and rejects password reuse', async () => {
    const account = accounts[0]!
    const now = new Date(Date.now() + 60_000)
    const membership = await admin.membership.findUniqueOrThrow({ where: { id: account.membershipId } })
    await admin.session.create({ data: { tokenHash: Buffer.from(randomUUID()), userId: account.userId, tenantId, membershipId: membership.id, idleExpiresAt: now, expiresAt: now } })
    await expect(rotatePresetAccountPassword(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId: account.userId, requestId: randomUUID(), userId: account.userId, expectedCredentialVersion: 1, newPassword: 'preset-shared-admin-rotated-password-more-than-20' })).resolves.toMatchObject({ status: 'ROTATED', credentialVersion: 2, revokedSessionCount: 1 })
    await expect(rotatePresetAccountPassword(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId: account.userId, requestId: randomUUID(), userId: account.userId, expectedCredentialVersion: 2, newPassword: 'preset-shared-admin-rotated-password-more-than-20' })).rejects.toMatchObject({ code: 'PASSWORD_REUSE' })
  })

  it('rejects stable membership and email drift without changing the cohort', async () => {
    const membershipDrift = { tenantId, tenantSlug, actorUserId, requestId: randomUUID(), accounts: accounts.map((account, index) => index === 1 ? { ...account, membershipId: randomUUID() } : account) }
    await expect(provisionPresetAccounts(fixture.urls.migrator, membershipDrift)).rejects.toMatchObject({ code: 'COHORT_INVALID' })
    const conflictingUser = await admin.user.create({ data: { emailNormalized: `preset-email-conflict-${randomUUID()}@example.invalid`, displayName: 'Conflict user' } })
    const emailDrift = { tenantId, tenantSlug, actorUserId, requestId: randomUUID(), accounts: accounts.map((account, index) => index === 1 ? { ...account, email: conflictingUser.emailNormalized } : account) }
    await expect(provisionPresetAccounts(fixture.urls.migrator, emailDrift)).rejects.toMatchObject({ code: 'EMAIL_CONFLICT' })
    await admin.user.delete({ where: { id: conflictingUser.id } })
  })

  it('rejects rotation when the dedicated user has a membership in another tenant', async () => {
    const account = accounts[1]!
    const otherTenant = await admin.tenant.create({ data: { slug: `preset-rotate-other-${randomUUID()}`, name: 'Rotate other tenant', createdById: SYSTEM_ACTOR_ID } })
    await admin.membership.create({ data: { tenantId: otherTenant.id, userId: account.userId, status: 'SUSPENDED' } })
    await expect(rotatePresetAccountPassword(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID(), userId: account.userId, expectedCredentialVersion: 1, newPassword: 'preset-rotate-rejected-password-more-than-20' })).rejects.toMatchObject({ code: 'OTHER_MEMBERSHIP_EXISTS' })
    await admin.membership.deleteMany({ where: { tenantId: otherTenant.id, userId: account.userId } })
    await admin.tenant.delete({ where: { id: otherTenant.id } })
  })

  it('allows cross-tenant membership discovery but not cross-tenant owner writes', async () => {
    const otherTenant = await admin.tenant.create({ data: { slug: `preset-rls-${randomUUID()}`, name: 'RLS tenant', createdById: SYSTEM_ACTOR_ID } })
    const otherUser = await admin.user.create({ data: { emailNormalized: `preset-rls-${randomUUID()}@example.invalid`, displayName: 'RLS user' } })
    const otherMembership = await admin.membership.create({ data: { tenantId: otherTenant.id, userId: otherUser.id } })
    await admin.presetAccountRegistration.create({ data: { tenantId: otherTenant.id, membershipId: otherMembership.id, userId: otherUser.id, kind: 'EXPERIENCE_PRESET' } })
    const otherRole = await admin.role.create({ data: { tenantId: otherTenant.id, key: 'rls-role', name: 'RLS role' } })
    await admin.membershipRole.create({ data: { tenantId: otherTenant.id, membershipId: otherMembership.id, roleId: otherRole.id } })
    const replacementUser = await admin.user.create({ data: { emailNormalized: `preset-rls-replacement-${randomUUID()}@example.invalid`, displayName: 'Replacement user' } })
    const client = new Client({ connectionString: fixture.urls.migrator })
    await client.connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL ROLE aivoya_owner')
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      const visible = await client.query('SELECT id FROM public.memberships WHERE id = $1', [otherMembership.id])
      expect(visible.rowCount).toBe(1)
      const updated = await client.query("UPDATE public.memberships SET status = 'REMOVED' WHERE id = $1", [otherMembership.id])
      const deleted = await client.query('DELETE FROM public.membership_roles WHERE membership_id = $1', [otherMembership.id])
      expect(updated.rowCount).toBe(0)
      expect(deleted.rowCount).toBe(0)
      expect((await client.query('SELECT membership_id FROM public.preset_account_registrations WHERE tenant_id = $1', [otherTenant.id])).rowCount).toBe(0)
      expect((await client.query('UPDATE public.preset_account_registrations SET kind = \'SHARED_ADMIN\' WHERE tenant_id = $1 AND membership_id = $2', [otherTenant.id, otherMembership.id])).rowCount).toBe(0)
      expect((await client.query('DELETE FROM public.preset_account_registrations WHERE tenant_id = $1 AND membership_id = $2', [otherTenant.id, otherMembership.id])).rowCount).toBe(0)
      await client.query('ROLLBACK')
    } finally {
      await client.end()
    }
    await expect(admin.membership.findUnique({ where: { id: otherMembership.id } })).resolves.toMatchObject({ status: 'ACTIVE' })
    for (const runtimeUrl of [fixture.urls.app, fixture.urls.worker]) {
      const runtime = new Client({ connectionString: runtimeUrl })
      await runtime.connect()
      try {
        const privileges = await runtime.query<{ can_select: boolean; can_insert: boolean; can_update: boolean; can_delete: boolean }>(
          `SELECT has_table_privilege(current_user, 'public.preset_account_registrations', 'SELECT') AS can_select,
                  has_table_privilege(current_user, 'public.preset_account_registrations', 'INSERT') AS can_insert,
                  has_table_privilege(current_user, 'public.preset_account_registrations', 'UPDATE') AS can_update,
                  has_table_privilege(current_user, 'public.preset_account_registrations', 'DELETE') AS can_delete`,
        )
        expect(privileges.rows[0]).toEqual({ can_select: false, can_insert: false, can_update: false, can_delete: false })
        await expect(runtime.query('SELECT 1 FROM public.preset_account_registrations')).rejects.toThrow()
        await expect(runtime.query('INSERT INTO public.preset_account_registrations (tenant_id, membership_id, user_id, kind) VALUES ($1, $2, $3, \'EXPERIENCE_PRESET\')', [tenantId, otherMembership.id, otherUser.id])).rejects.toThrow()
        await runtime.query('BEGIN')
        await runtime.query("SELECT set_config('app.tenant_id', $1, true)", [otherTenant.id])
        await expect(runtime.query('UPDATE public.memberships SET user_id = $1 WHERE tenant_id = $2 AND id = $3', [replacementUser.id, otherTenant.id, otherMembership.id])).rejects.toMatchObject({ code: '23503' })
        await runtime.query('ROLLBACK')
      } finally {
        await runtime.end()
      }
    }
    await admin.presetAccountRegistration.delete({ where: { tenantId_membershipId: { tenantId: otherTenant.id, membershipId: otherMembership.id } } })
    await admin.membershipRole.delete({ where: { tenantId_membershipId_roleId: { tenantId: otherTenant.id, membershipId: otherMembership.id, roleId: otherRole.id } } })
    await admin.role.delete({ where: { id: otherRole.id } })
    await admin.membership.delete({ where: { id: otherMembership.id } })
    await admin.user.delete({ where: { id: otherUser.id } })
    await admin.user.delete({ where: { id: replacementUser.id } })
    await admin.tenant.delete({ where: { id: otherTenant.id } })
  })

  it('locks the User row strongly enough to block concurrent membership insertion', async () => {
    const account = accounts[1]!
    const otherTenant = await admin.tenant.create({ data: { slug: `preset-lock-${randomUUID()}`, name: 'Lock tenant', createdById: SYSTEM_ACTOR_ID } })
    const locker = new Client({ connectionString: fixture.urls.migrator })
    const inserter = new Client({ connectionString: fixture.urls.admin })
    await Promise.all([locker.connect(), inserter.connect()])
    try {
      await locker.query('BEGIN')
      await locker.query('SET LOCAL ROLE aivoya_owner')
      await locker.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      await locker.query('SELECT id FROM public.users WHERE id = $1 FOR UPDATE', [account.userId])
      await inserter.query('BEGIN')
      await inserter.query("SET LOCAL statement_timeout = '200ms'")
      await expect(inserter.query(
        'INSERT INTO public.memberships (tenant_id, user_id, status, updated_at) VALUES ($1, $2, \'ACTIVE\', CURRENT_TIMESTAMP)',
        [otherTenant.id, account.userId],
      )).rejects.toSatisfy((error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '57014')
      await inserter.query('ROLLBACK')
      await locker.query('ROLLBACK')
    } finally {
      await Promise.all([locker.end(), inserter.end()])
    }
    await admin.tenant.delete({ where: { id: otherTenant.id } })
  })

  it('rejects decommission when a preset user has another active membership and leaves the cohort unchanged', async () => {
    const account = accounts[2]!
    const secondTenant = await admin.tenant.create({ data: { slug: `preset-other-${randomUUID()}`, name: 'Other tenant', createdById: actorUserId } })
    await admin.membership.create({ data: { tenantId: secondTenant.id, userId: account.userId, status: 'SUSPENDED' } })
    const beforeCredential = await admin.passwordCredential.findUniqueOrThrow({ where: { userId: account.userId }, select: { passwordHash: true, version: true } })
    const beforeAudits = await admin.auditEvent.count({ where: { tenantId } })
    await expect(provisionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID(), accounts })).rejects.toMatchObject({ code: 'OTHER_MEMBERSHIP_EXISTS' })
    await expect(admin.passwordCredential.findUniqueOrThrow({ where: { userId: account.userId }, select: { passwordHash: true, version: true } })).resolves.toEqual(beforeCredential)
    await expect(admin.auditEvent.count({ where: { tenantId } })).resolves.toBe(beforeAudits)
    await expect(decommissionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID() })).rejects.toMatchObject({ code: 'OTHER_MEMBERSHIP_EXISTS' })
    await expect(admin.membership.count({ where: { tenantId, status: 'ACTIVE', presetAccountRegistration: { kind: 'EXPERIENCE_PRESET' } } })).resolves.toBe(10)
    await admin.membership.delete({ where: { tenantId_id: { tenantId: secondTenant.id, id: (await admin.membership.findFirstOrThrow({ where: { tenantId: secondTenant.id, userId: account.userId } })).id } } })
    await admin.tenant.delete({ where: { id: secondTenant.id } })
  })

  it('locks removed users and rejects a terminal cohort with another membership', async () => {
    await expect(decommissionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID() })).resolves.toMatchObject({ status: 'DECOMMISSIONED' })
    const secondTenant = await admin.tenant.create({ data: { slug: `preset-terminal-other-${randomUUID()}`, name: 'Terminal other tenant', createdById: SYSTEM_ACTOR_ID } })
    await admin.membership.create({ data: { tenantId: secondTenant.id, userId: accounts[1]!.userId, status: 'REMOVED', removedAt: new Date() } })
    await expect(decommissionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID() })).rejects.toMatchObject({ code: 'OTHER_MEMBERSHIP_EXISTS' })
    await expect(admin.membership.count({ where: { tenantId, status: 'REMOVED', presetAccountRegistration: { kind: 'EXPERIENCE_PRESET' } } })).resolves.toBe(10)
  })

  it('rejects a pre-disabled preset user before changing any membership', async () => {
    await admin.user.update({ where: { id: accounts[1]!.userId }, data: { status: 'DISABLED' } })
    await expect(decommissionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID() })).rejects.toMatchObject({ code: 'ACCOUNT_STATE_CONFLICT' })
    await expect(admin.membership.count({ where: { tenantId, status: 'ACTIVE', presetAccountRegistration: { kind: 'EXPERIENCE_PRESET' } } })).resolves.toBe(10)
  })

  it('rejects a terminal cohort missing decommission audits', async () => {
    for (const account of accounts.slice(1)) {
      await admin.membership.update({ where: { id: account.membershipId }, data: { status: 'REMOVED', removedAt: new Date() } })
      await admin.presetAccountRegistration.update({ where: { tenantId_membershipId: { tenantId, membershipId: account.membershipId } }, data: { decommissionedAt: new Date() } })
      await admin.membershipRole.deleteMany({ where: { tenantId, membershipId: account.membershipId } })
      await admin.passwordCredential.delete({ where: { userId: account.userId } })
      await admin.user.update({ where: { id: account.userId }, data: { status: 'DISABLED' } })
    }
    await expect(decommissionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID() })).rejects.toMatchObject({ code: 'ACCOUNT_STATE_CONFLICT' })
  })

  it('decommissions only the ten experience presets and safely replays', async () => {
    const adminAccount = accounts[0]!
    await expect(decommissionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID() })).resolves.toMatchObject({ status: 'DECOMMISSIONED', decommissionedCount: 10 })
    await expect(admin.membership.count({ where: { tenantId, status: 'REMOVED', presetAccountRegistration: { kind: 'EXPERIENCE_PRESET' } } })).resolves.toBe(10)
    await expect(admin.presetAccountRegistration.count({ where: { tenantId, kind: 'EXPERIENCE_PRESET', decommissionedAt: { not: null } } })).resolves.toBe(10)
    await expect(admin.membership.count({ where: { tenantId, status: 'ACTIVE', presetAccountRegistration: { kind: 'SHARED_ADMIN' } } })).resolves.toBe(1)
    await expect(admin.passwordCredential.count({ where: { userId: { in: accounts.slice(1).map((account) => account.userId) } } })).resolves.toBe(0)
    await expect(admin.membershipRole.count({ where: { tenantId, membership: { presetAccountRegistration: { kind: 'EXPERIENCE_PRESET' } } } })).resolves.toBe(0)
    await expect(admin.user.count({ where: { id: { in: accounts.slice(1).map((account) => account.userId) }, status: 'DISABLED' } })).resolves.toBe(10)
    await expect(admin.user.findUnique({ where: { id: adminAccount.userId } })).resolves.toMatchObject({ status: 'ACTIVE' })
    const beforeRotationAudits = await admin.auditEvent.count({ where: { tenantId, action: 'PRESET_ACCOUNT_PASSWORD_ROTATED' } })
    await expect(rotatePresetAccountPassword(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID(), userId: accounts[1]!.userId, expectedCredentialVersion: 1, newPassword: 'preset-post-decommission-rotation-password' })).rejects.toMatchObject({ code: 'NOT_PRESET_ACCOUNT' })
    await expect(admin.passwordCredential.count({ where: { userId: accounts[1]!.userId } })).resolves.toBe(0)
    await expect(admin.auditEvent.count({ where: { tenantId, action: 'PRESET_ACCOUNT_PASSWORD_ROTATED' } })).resolves.toBe(beforeRotationAudits)
    await expect(admin.session.count({ where: { userId: accounts[1]!.userId } })).resolves.toBe(0)
    const beforeReplayAudits = await admin.auditEvent.count({ where: { tenantId } })
    const drifted = accounts[1]!
    await admin.passwordCredential.create({ data: { userId: drifted.userId, passwordHash: await argon2.hash('synthetic-recovered-password-more-than-20', { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 }) } })
    await expect(decommissionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID() })).rejects.toMatchObject({ code: 'ACCOUNT_STATE_CONFLICT' })
    await admin.passwordCredential.delete({ where: { userId: drifted.userId } })
    await expect(decommissionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId, requestId: randomUUID() })).resolves.toMatchObject({ status: 'NOOP', decommissionedCount: 10 })
    await expect(admin.auditEvent.count({ where: { tenantId } })).resolves.toBe(beforeReplayAudits)
  })

  it('rejects an active user without system or tenant-admin provenance', async () => {
    const ordinary = await admin.user.create({ data: { emailNormalized: `preset-ordinary-${randomUUID()}@example.invalid`, displayName: 'Ordinary actor' } })
    await expect(decommissionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId: ordinary.id, requestId: randomUUID() })).rejects.toMatchObject({ code: 'ACTOR_NOT_AUTHORIZED' })
    await admin.user.delete({ where: { id: ordinary.id } })
  })

  it('rejects a tenant-admin actor from another tenant', async () => {
    const otherTenant = await admin.tenant.create({ data: { slug: `preset-cross-actor-${randomUUID()}`, name: 'Cross actor tenant', createdById: SYSTEM_ACTOR_ID } })
    const otherActor = await admin.user.create({ data: { emailNormalized: `preset-cross-actor-${randomUUID()}@example.invalid`, displayName: 'Cross tenant admin' } })
    const otherMembership = await admin.membership.create({ data: { tenantId: otherTenant.id, userId: otherActor.id } })
    const otherRole = await admin.role.create({ data: { tenantId: otherTenant.id, key: 'tenant_admin', name: 'Tenant admin' } })
    await admin.membershipRole.create({ data: { tenantId: otherTenant.id, membershipId: otherMembership.id, roleId: otherRole.id } })
    await expect(decommissionPresetAccounts(fixture.urls.migrator, { tenantId, tenantSlug, actorUserId: otherActor.id, requestId: randomUUID() })).rejects.toMatchObject({ code: 'ACTOR_NOT_AUTHORIZED' })
  })

  it('rolls back the entire first provision when the last stable user id conflicts', async () => {
    const suffix = randomUUID()
    const freshTenant = await admin.tenant.create({ data: { slug: `preset-rollback-${suffix}`, name: 'Rollback tenant', createdById: SYSTEM_ACTOR_ID } })
    await admin.role.createMany({ data: [
      { tenantId: freshTenant.id, key: 'tenant_admin', name: 'Tenant admin', systemManaged: true },
      { tenantId: freshTenant.id, key: 'sales', name: 'Sales', systemManaged: true },
    ] })
    const freshAccounts = [
      { kind: 'SHARED_ADMIN' as const, userId: randomUUID(), membershipId: randomUUID(), email: `preset-rollback-admin-${suffix}@example.invalid`, displayName: 'Rollback admin', password: 'preset-rollback-admin-password-more-than-20' },
      ...Array.from({ length: 10 }, (_, index) => ({ kind: 'EXPERIENCE_PRESET' as const, userId: randomUUID(), membershipId: randomUUID(), email: `preset-rollback-experience-${index}-${suffix}@example.invalid`, displayName: `Rollback experience ${index}`, password: `preset-rollback-experience-${index}-password-more-than-20` })),
    ]
    await admin.user.create({ data: { id: freshAccounts[10]!.userId, emailNormalized: `preset-preexisting-${suffix}@example.invalid`, displayName: 'Preexisting user' } })
    await expect(provisionPresetAccounts(fixture.urls.migrator, { tenantId: freshTenant.id, tenantSlug: freshTenant.slug, actorUserId: SYSTEM_ACTOR_ID, requestId: randomUUID(), accounts: freshAccounts })).rejects.toMatchObject({ code: 'ACCOUNT_STATE_CONFLICT' })
    await expect(admin.membership.count({ where: { tenantId: freshTenant.id } })).resolves.toBe(0)
    await expect(admin.presetAccountRegistration.count({ where: { tenantId: freshTenant.id } })).resolves.toBe(0)
    await expect(admin.passwordCredential.count({ where: { userId: { in: freshAccounts.map((account) => account.userId) } } })).resolves.toBe(0)
    await expect(admin.auditEvent.count({ where: { tenantId: freshTenant.id } })).resolves.toBe(0)
    await expect(admin.user.count({ where: { id: { in: freshAccounts.slice(0, 10).map((account) => account.userId) } } })).resolves.toBe(0)
    await expect(admin.user.findUnique({ where: { id: freshAccounts[10]!.userId } })).resolves.toMatchObject({ id: freshAccounts[10]!.userId, emailNormalized: `preset-preexisting-${suffix}@example.invalid` })
  })
})
