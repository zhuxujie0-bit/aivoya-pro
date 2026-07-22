import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createDatabaseClient,
  type PrismaClient,
} from './index.js'
import { getPostgres16Fixture, type Postgres16Fixture } from './testing/index.js'

describe('identity schema', () => {
  let fixture: Postgres16Fixture
  let db: PrismaClient

  beforeAll(() => {
    fixture = getPostgres16Fixture()
    db = createDatabaseClient(fixture.urls.admin)
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  it('prevents duplicate tenant memberships and cross-tenant role assignment', async () => {
    const suffix = randomUUID()
    const user = await db.user.create({
      data: {
        emailNormalized: `identity-${suffix}@aivoya.local`,
        displayName: 'Identity Test',
      },
    })
    const firstTenant = await db.tenant.create({
      data: { slug: `first-${suffix}`, name: 'First', createdById: user.id },
    })
    const secondTenant = await db.tenant.create({
      data: { slug: `second-${suffix}`, name: 'Second', createdById: user.id },
    })
    const membership = await db.membership.create({
      data: { tenantId: firstTenant.id, userId: user.id },
    })
    const foreignRole = await db.role.create({
      data: {
        tenantId: secondTenant.id,
        key: 'foreign-role',
        name: 'Foreign Role',
      },
    })

    await expect(
      db.membership.create({
        data: { tenantId: firstTenant.id, userId: user.id },
      }),
    ).rejects.toMatchObject({ code: 'P2002' })

    await expect(
      db.membershipRole.create({
        data: {
          tenantId: firstTenant.id,
          membershipId: membership.id,
          roleId: foreignRole.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' })
  })

  it('seeds a non-login system actor without memberships, roles, or sessions', async () => {
    const systemActor = await db.user.findUniqueOrThrow({
      where: { id: '00000000-0000-4000-8000-000000000000' },
      include: { memberships: true, sessions: true },
    })
    const roleAssignments = await db.membershipRole.findMany({
      where: { membership: { userId: systemActor.id } },
    })
    const developmentLoginCandidate = await db.user.findFirst({
      where: {
        id: systemActor.id,
        emailNormalized: { endsWith: '@aivoya.local' },
        devCredentialHash: { not: null },
      },
    })

    expect(systemActor).toMatchObject({
      emailNormalized: 'system@internal.aivoya.invalid',
      devCredentialHash: null,
      memberships: [],
      sessions: [],
    })
    expect(roleAssignments).toEqual([])
    expect(developmentLoginCandidate).toBeNull()
  })
})
