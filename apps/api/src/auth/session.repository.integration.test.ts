import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { digestSessionToken } from './session-token.js'
import { SessionRepository } from './session.repository.js'

const minute = 60 * 1000
const hour = 60 * minute

describe('SessionRepository', () => {
  const repository = new SessionRepository()
  let admin: ReturnType<typeof createDatabaseClient> | undefined
  let ids: { userId: string; tenantId: string; membershipId: string }

  const issue = (remember = true) =>
    repository.issue({
      ...ids,
      remember,
      ipAddress: '127.0.0.1',
      userAgent: 'session-repository-test',
    })

  const storedSession = async (token: string) => {
    if (!admin) throw new Error('admin client is not initialized')
    return admin.session.findUniqueOrThrow({
      where: { tokenHash: digestSessionToken(token) },
    })
  }

  beforeAll(async () => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    const suffix = randomUUID()
    const user = await admin.user.create({
      data: {
        emailNormalized: `session-${suffix}@aivoya.local`,
        displayName: 'Session',
      },
    })
    const tenant = await admin.tenant.create({
      data: {
        slug: `session-${suffix}`,
        name: 'Session',
        createdById: user.id,
      },
    })
    const membership = await admin.membership.create({
      data: { userId: user.id, tenantId: tenant.id },
    })
    const [reader, operator] = await Promise.all([
      admin.role.create({
        data: { tenantId: tenant.id, key: 'reader', name: 'Reader' },
      }),
      admin.role.create({
        data: { tenantId: tenant.id, key: 'operator', name: 'Operator' },
      }),
    ])
    await admin.permission.createMany({
      data: [
        { key: 'tenant.read', description: 'Read tenant' },
        { key: 'job.read', description: 'Read jobs' },
      ],
      skipDuplicates: true,
    })
    await admin.rolePermission.createMany({
      data: [
        {
          tenantId: tenant.id,
          roleId: reader.id,
          permissionKey: 'tenant.read',
        },
        {
          tenantId: tenant.id,
          roleId: operator.id,
          permissionKey: 'tenant.read',
        },
        { tenantId: tenant.id, roleId: operator.id, permissionKey: 'job.read' },
      ],
    })
    await admin.membershipRole.createMany({
      data: [
        { tenantId: tenant.id, membershipId: membership.id, roleId: reader.id },
        {
          tenantId: tenant.id,
          membershipId: membership.id,
          roleId: operator.id,
        },
      ],
    })
    ids = { userId: user.id, tenantId: tenant.id, membershipId: membership.id }
  })

  afterAll(async () => {
    await admin?.$disconnect()
  })

  it('keeps resolver ownership and execution grants narrowly scoped', async () => {
    if (!admin) throw new Error('admin client is not initialized')

    const functions = await admin.$queryRawUnsafe<Array<{ name: string; owner: string }>>(
      `
        SELECT p.proname AS name, p.proowner::regrole::text AS owner
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'app_private'
          AND p.proname = ANY(ARRAY[
            'resolve_session_principal',
            'resolve_dev_login_identity',
            'touch_session'
          ])
        ORDER BY p.proname
      `,
    )
    const privileges = await admin.$queryRawUnsafe<Array<{
      appResolver: boolean
      appTouch: boolean
      appDevLogin: boolean
      workerDevLogin: boolean
    }>>(
      `
        SELECT
          has_function_privilege('aivoya_app', 'app_private.resolve_session_principal(bytea)', 'EXECUTE') AS "appResolver",
          has_function_privilege('aivoya_app', 'app_private.touch_session(uuid)', 'EXECUTE') AS "appTouch",
          has_function_privilege('aivoya_app', 'app_private.resolve_dev_login_identity(text)', 'EXECUTE') AS "appDevLogin",
          has_function_privilege('aivoya_worker', 'app_private.resolve_dev_login_identity(text)', 'EXECUTE') AS "workerDevLogin"
      `,
    )

    expect(functions).toEqual([
      { name: 'resolve_dev_login_identity', owner: 'aivoya_auth_definer' },
      { name: 'resolve_session_principal', owner: 'aivoya_auth_definer' },
      { name: 'touch_session', owner: 'aivoya_owner' },
    ])
    expect(privileges).toEqual([
      { appResolver: true, appTouch: true, appDevLogin: true, workerDevLogin: false },
    ])
  })

  it('stores only a 32-byte digest and resolves an active tenant-bound principal', async () => {
    const issued = await issue()
    const stored = await storedSession(issued.token)
    const principal = await repository.resolve(issued.token)

    expect(stored.tokenHash).toHaveLength(32)
    expect(
      Buffer.from(issued.token, 'utf8').equals(Buffer.from(stored.tokenHash)),
    ).toBe(false)
    expect(stored.ipHash).toHaveLength(32)
    expect(stored.userAgentHash).toHaveLength(32)
    expect(
      issued.expiresAt.getTime() - stored.createdAt.getTime(),
    ).toBeGreaterThan(29 * 24 * hour)
    expect(principal).toMatchObject({
      userId: ids.userId,
      tenantId: ids.tenantId,
      membershipId: ids.membershipId,
      roles: expect.arrayContaining(['reader', 'operator']),
      permissions: expect.arrayContaining(['tenant.read', 'job.read']),
    })
    expect(new Set(principal?.permissions).size).toBe(
      principal?.permissions.length,
    )
  })

  it('returns no principal for unknown and revoked tokens, without leaking revocation state', async () => {
    expect(await repository.resolve(randomUUID())).toBeNull()

    const issued = await issue()
    await repository.revoke(issued.token, 'LOGOUT')
    await repository.revoke(issued.token, 'LOGOUT')

    expect(await repository.resolve(issued.token)).toBeNull()
  })

  it('does not resolve when the user, tenant, or membership is suspended', async () => {
    if (!admin) throw new Error('admin client is not initialized')

    const userSession = await issue()
    await admin.user.update({
      where: { id: ids.userId },
      data: { status: 'SUSPENDED' },
    })
    expect(await repository.resolve(userSession.token)).toBeNull()
    await admin.user.update({
      where: { id: ids.userId },
      data: { status: 'ACTIVE' },
    })

    const tenantSession = await issue()
    await admin.tenant.update({
      where: { id: ids.tenantId },
      data: { status: 'SUSPENDED' },
    })
    expect(await repository.resolve(tenantSession.token)).toBeNull()
    await admin.tenant.update({
      where: { id: ids.tenantId },
      data: { status: 'ACTIVE' },
    })

    const membershipSession = await issue()
    await admin.membership.update({
      where: { id: ids.membershipId },
      data: { status: 'SUSPENDED' },
    })
    expect(await repository.resolve(membershipSession.token)).toBeNull()
    await admin.membership.update({
      where: { id: ids.membershipId },
      data: { status: 'ACTIVE' },
    })
  })

  it('throttles activity writes and slides idle expiry without exceeding hard expiry', async () => {
    if (!admin) throw new Error('admin client is not initialized')

    const issued = await issue()
    const before = await storedSession(issued.token)
    await repository.resolve(issued.token)
    const throttled = await storedSession(issued.token)
    expect(throttled.lastSeenAt.getTime()).toBe(before.lastSeenAt.getTime())

    await admin.session.update({
      where: { id: before.id },
      data: {
        lastSeenAt: new Date(Date.now() - 6 * minute),
        idleExpiresAt: new Date(Date.now() + hour),
      },
    })
    await repository.resolve(issued.token)
    const touched = await storedSession(issued.token)

    expect(touched.lastSeenAt.getTime()).toBeGreaterThan(
      before.lastSeenAt.getTime(),
    )
    expect(touched.idleExpiresAt.getTime()).toBeGreaterThan(
      Date.now() + 11 * hour,
    )
    expect(touched.idleExpiresAt.getTime()).toBeLessThanOrEqual(
      touched.expiresAt.getTime(),
    )
  })

  it('keeps non-remembered sessions within a twelve-hour absolute lifetime', async () => {
    const issued = await issue(false)
    const stored = await storedSession(issued.token)

    expect(
      issued.expiresAt.getTime() - stored.createdAt.getTime(),
    ).toBeLessThanOrEqual(12 * hour + minute)
    expect(stored.idleExpiresAt.getTime()).toBeLessThanOrEqual(
      stored.expiresAt.getTime(),
    )
  })
})
