import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { SessionRepository } from './session.repository.js'

describe('SessionRepository revoke', () => {
  let admin: ReturnType<typeof createDatabaseClient>
  const repository = new SessionRepository()

  beforeAll(() => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
  })

  afterAll(async () => {
    await admin?.$disconnect()
  })

  it('returns the trusted principal only for the first successful revocation', async () => {
    const suffix = randomUUID()
    const user = await admin.user.create({
      data: { emailNormalized: `revoke-${suffix}@aivoya.local`, displayName: 'Revoke' },
    })
    const tenant = await admin.tenant.create({
      data: { slug: `revoke-${suffix}`, name: 'Revoke', createdById: user.id },
    })
    const membership = await admin.membership.create({
      data: { userId: user.id, tenantId: tenant.id },
    })
    const issued = await repository.issue({
      userId: user.id, tenantId: tenant.id, membershipId: membership.id, remember: false,
    })

    await expect(repository.revoke(issued.token, 'LOGOUT')).resolves.toMatchObject({
      userId: user.id,
      tenantId: tenant.id,
      membershipId: membership.id,
    })
    await expect(repository.revoke(issued.token, 'LOGOUT')).resolves.toBeNull()
    await expect(repository.revoke(randomUUID(), 'LOGOUT')).resolves.toBeNull()
  })
})
