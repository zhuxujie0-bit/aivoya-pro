import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withAgentMemoryTransaction } from './memory-transaction.js'
import { AgentMemoryEventProjectionStore } from './memory-event-projection-store.js'

describe('AgentMemoryEventProjectionStore', () => {
  let admin: DatabaseClient
  let worker: DatabaseClient
  let actorId: string
  let tenantId: string
  const store = new AgentMemoryEventProjectionStore()

  beforeAll(async () => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    worker = createDatabaseClient(fixture.urls.worker)
    const actor = await admin.user.create({ data: {
      emailNormalized: `memory-projection-${randomUUID()}@aivoya.local`,
      displayName: 'Memory Projector',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `memory-projection-${randomUUID()}`,
      name: 'Memory Projection',
      createdById: actorId,
    } })).id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('claims one Event per Agent, retries failure, and completes idempotently', async () => {
    const eventId = randomUUID()
    const now = new Date('2026-08-12T06:00:00.000Z')
    const context = () => ({ tenantId, agentId: 'xiwei', actorId, requestId: randomUUID() })

    const first = await withAgentMemoryTransaction(context(), (tx) => store.claim(tx, {
      tenantId, sourceEventId: eventId, agentId: 'xiwei', leaseOwner: 'worker-a', now,
    }))
    const duplicate = await withAgentMemoryTransaction(context(), (tx) => store.claim(tx, {
      tenantId, sourceEventId: eventId, agentId: 'xiwei', leaseOwner: 'worker-b', now,
    }))
    expect(first).toEqual({ status: 'CLAIMED' })
    expect(duplicate).toEqual({ status: 'BUSY' })

    await withAgentMemoryTransaction(context(), (tx) => store.fail(tx, {
      sourceEventId: eventId, agentId: 'xiwei', failureCode: 'MEMORY_WRITE_FAILED',
    }))
    await expect(withAgentMemoryTransaction(context(), (tx) => store.claim(tx, {
      tenantId, sourceEventId: eventId, agentId: 'xiwei', leaseOwner: 'worker-b',
      now: new Date('2026-08-12T06:01:00.000Z'),
    }))).resolves.toEqual({ status: 'CLAIMED' })

    const memoryRecordId = randomUUID()
    await withAgentMemoryTransaction(context(), (tx) => store.complete(tx, {
      sourceEventId: eventId, agentId: 'xiwei', memoryRecordId,
    }))
    await expect(withAgentMemoryTransaction(context(), (tx) => store.claim(tx, {
      tenantId, sourceEventId: eventId, agentId: 'xiwei', leaseOwner: 'worker-c',
      now: new Date('2026-08-12T06:02:00.000Z'),
    }))).resolves.toEqual({ status: 'COMPLETED', memoryId: memoryRecordId })

    await expect(admin.agentMemoryEventProjection.findMany({ where: { tenantId, sourceEventId: eventId } }))
      .resolves.toEqual([expect.objectContaining({
        tenantId, sourceEventId: eventId, agentId: 'xiwei', status: 'COMPLETED', attempts: 2,
        memoryRecordId,
      })])
  })
})
