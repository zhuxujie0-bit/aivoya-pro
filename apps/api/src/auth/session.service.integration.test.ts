import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { requestContextStore } from '@aivoya/observability'
import { SessionRepository } from './session.repository.js'
import { SessionService } from './session.service.js'

describe('SessionService logout security event', () => {
  let admin: ReturnType<typeof createDatabaseClient>

  beforeAll(() => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
  })

  afterAll(async () => {
    await admin?.$disconnect()
  })

  it('appends one SESSION_REVOKED event using the trusted request context', async () => {
    const requestId = randomUUID()
    const actorId = randomUUID()
    const tenantId = randomUUID()

    await requestContextStore.run({
      requestId,
      traceId: requestId,
      source: 'api',
      actorId,
      tenantId,
      membershipId: null,
      sessionId: null,
      permissions: [],
    }, () => new SessionService(new SessionRepository()).logout(randomUUID()))

    await expect(admin.securityEvent.findMany({ where: { requestId } }))
      .resolves.toEqual([expect.objectContaining({
        type: 'SESSION_REVOKED',
        outcome: 'SUCCESS',
        actorUserId: actorId,
        tenantHint: tenantId,
        details: { reason: 'LOGOUT' },
      })])
  })
})
