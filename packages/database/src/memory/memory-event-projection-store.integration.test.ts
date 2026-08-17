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

  it('isolates Candidate receipts under one Event and retries only failed Candidates', async () => {
    const eventId = randomUUID()
    const now = new Date('2026-08-12T06:00:00.000Z')
    const context = () => ({ tenantId, agentId: 'xiwei', actorId, requestId: randomUUID() })

    const policy = {
      profileVersion: '1.0.0+sha256.aaaaaaaaaaaa', profileDigest: 'a'.repeat(64),
      tuningVersion: '1.0.0', importanceThreshold: 80, adapterId: 'correction',
      adapterVersion: '1.0.0', evidenceAuthorityId: 'knowledge-evidence',
    }
    const firstKey = { tenantId, sourceEventId: eventId, agentId: 'xiwei', admissionRuleId: 'human-correction', candidateKey: 'field-a' }
    const secondKey = { ...firstKey, candidateKey: 'field-b' }
    const first = await withAgentMemoryTransaction(context(), (tx) => store.claim(tx, {
      ...firstKey, ...policy, leaseOwner: 'worker-a', now,
    }))
    const duplicate = await withAgentMemoryTransaction(context(), (tx) => store.claim(tx, {
      ...firstKey, ...policy, leaseOwner: 'worker-b', now,
    }))
    expect(first).toEqual({ status: 'CLAIMED' })
    expect(duplicate).toEqual({ status: 'BUSY' })

    await withAgentMemoryTransaction(context(), (tx) => store.fail(tx, {
      ...firstKey, failureCode: 'MEMORY_WRITE_FAILED',
    }))
    await withAgentMemoryTransaction(context(), (tx) => store.claim(tx, {
      ...secondKey, ...policy, leaseOwner: 'worker-a', now,
    }))
    await withAgentMemoryTransaction(context(), (tx) => store.ignore(tx, {
      ...secondKey, reason: 'IMPORTANCE_BELOW_THRESHOLD',
    }))
    const retryPolicy = {
      ...policy, profileVersion: '1.1.0+sha256.bbbbbbbbbbbb', profileDigest: 'b'.repeat(64),
      tuningVersion: '1.1.0', importanceThreshold: 90,
    }
    await expect(withAgentMemoryTransaction(context(), (tx) => store.claim(tx, {
      ...firstKey, ...retryPolicy, leaseOwner: 'worker-b',
      now: new Date('2026-08-12T06:01:00.000Z'),
    }))).resolves.toEqual({ status: 'CLAIMED' })

    const memoryRecordId = randomUUID()
    await withAgentMemoryTransaction(context(), (tx) => store.complete(tx, {
      ...firstKey, memoryRecordId,
    }))
    await expect(withAgentMemoryTransaction(context(), (tx) => store.claim(tx, {
      ...firstKey, ...policy, leaseOwner: 'worker-c',
      now: new Date('2026-08-12T06:02:00.000Z'),
    }))).resolves.toEqual({ status: 'COMPLETED', memoryId: memoryRecordId })

    await expect(admin.agentMemoryEventProjection.findMany({ where: { tenantId, sourceEventId: eventId } }))
      .resolves.toEqual(expect.arrayContaining([
        expect.objectContaining({
          ...firstKey, status: 'COMPLETED', attempts: 2, memoryRecordId,
          profileVersion: retryPolicy.profileVersion, profileDigest: retryPolicy.profileDigest,
          tuningVersion: retryPolicy.tuningVersion, importanceThreshold: retryPolicy.importanceThreshold,
        }),
        expect.objectContaining({ ...secondKey, status: 'IGNORED', attempts: 1 }),
      ]))
  })
})
