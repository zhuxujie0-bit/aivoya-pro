import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { AgentMemoryEventEvaluationStore } from './memory-event-evaluation-store.js'
import { withAgentMemoryTransaction } from './memory-transaction.js'

describe('AgentMemoryEventEvaluationStore', () => {
  let admin: DatabaseClient
  let worker: DatabaseClient
  let tenantId: string
  let actorId: string
  const store = new AgentMemoryEventEvaluationStore()

  beforeAll(async () => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    worker = createDatabaseClient(fixture.urls.worker)
    const actor = await admin.user.create({ data: {
      emailNormalized: `memory-evaluation-${randomUUID()}@aivoya.local`, displayName: 'Evaluation Test',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `memory-evaluation-${randomUUID()}`, name: 'Evaluation Test', createdById: actorId,
    } })).id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('leases enumeration, retries failure, and preserves the completed manifest', async () => {
    const sourceEventId = randomUUID()
    const key = { tenantId, sourceEventId, agentId: 'analysis-agent', adapterId: 'correction', adapterVersion: '1.0.0' }
    const now = new Date('2026-08-12T08:00:00.000Z')
    expect(await transaction((tx) => store.claim(tx, { ...key, leaseOwner: 'worker-a', now })))
      .toEqual({ status: 'CLAIMED' })
    expect(await transaction((tx) => store.claim(tx, { ...key, leaseOwner: 'worker-b', now })))
      .toEqual({ status: 'BUSY' })
    await transaction((tx) => store.fail(tx, { ...key, failureCode: 'ADAPTER_LOAD_FAILED' }))
    expect(await transaction((tx) => store.claim(tx, {
      ...key, leaseOwner: 'worker-b', now: new Date('2026-08-12T08:01:00.000Z'),
    }))).toEqual({ status: 'CLAIMED' })
    await transaction((tx) => store.enumerated(tx, { ...key, candidateCount: 2, candidateManifestHash: 'a'.repeat(64) }))

    expect(await transaction((tx) => store.claim(tx, {
      ...key, leaseOwner: 'worker-c', now: new Date('2026-08-12T08:02:00.000Z'),
    }))).toEqual({ status: 'ENUMERATED', candidateCount: 2, candidateManifestHash: 'a'.repeat(64) })
  })

  function transaction<T>(callback: Parameters<typeof withAgentMemoryTransaction<T>>[1]) {
    return withAgentMemoryTransaction({ tenantId, agentId: 'analysis-agent', actorId, requestId: randomUUID() }, callback)
  }
})
