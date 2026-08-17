import { randomUUID } from 'node:crypto'

import {
  AgentRunJournalStore,
  createDatabaseClient,
  EventStore,
  type Prisma,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { PrismaAgentRunPipelinePersistence } from './prisma-agent-run-pipeline-persistence.js'

describe('Agent Run recovery claims', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  let actorId: string
  let tenantId: string

  beforeAll(async () => {
    actorId = (await admin.user.create({ data: {
      emailNormalized: `run-recovery-${randomUUID()}@aivoya.local`, displayName: 'Actor',
    } })).id
    tenantId = (await admin.tenant.create({ data: {
      slug: `run-recovery-${randomUUID()}`, name: 'Tenant', createdById: actorId,
    } })).id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('leases an incomplete terminal Run to one worker and restores its persisted signals', async () => {
    const runId = randomUUID()
    const provenanceEventId = await appendSignalEvent(runId)
    await seedTerminalRun(runId, provenanceEventId)
    const tenants = { listActiveTenantIds: async () => [tenantId] }
    const first = new PrismaAgentRunPipelinePersistence(
      'xiwei', worker, new EventStore(), tenants as never, 'recovery-worker-a',
    )
    const second = new PrismaAgentRunPipelinePersistence(
      'xiwei', worker, new EventStore(), tenants as never, 'recovery-worker-b',
    )

    const [firstClaims, secondClaims] = await Promise.all([
      first.listRecoverable(1), second.listRecoverable(1),
    ])
    const claims = [...firstClaims, ...secondClaims]

    expect(claims).toHaveLength(1)
    expect(claims[0]).toMatchObject({
      run: { id: runId, tenantId, agentId: 'xiwei' },
      terminal: {
        status: 'SUCCEEDED', outcome: 'SUCCESS',
        signals: { humanCorrection: true, majorEventRef: `system-event:${provenanceEventId}` },
      },
    })
    const owner = firstClaims.length === 1 ? first : second
    await owner.markRecoveryFailed(claims[0]!)
    await expect(first.listRecoverable(1)).resolves.toEqual([])
    await expect(second.listRecoverable(1)).resolves.toEqual([])
    await expect(admin.agentRun.findUniqueOrThrow({ where: { id: runId } })).resolves.toMatchObject({
      recoveryAttempts: 1, recoveryLeaseOwner: null, recoveryLeaseUntil: null,
    })
  })

  it('rejects an explicit eligibility signal whose Event is not bound to this Run and Agent', async () => {
    const runId = randomUUID()
    const unrelatedEventId = (await admin.systemEvent.create({ data: {
      tenantId, visibility: 'TENANT', name: 'knowledge.updated', schemaVersion: 1,
      aggregateType: 'knowledge_revision', aggregateId: randomUUID(), resourceVersion: 1,
      publicPayload: {
        runId: randomUUID(), agentId: 'another-agent', authority: 'HUMAN',
        reflectionSignals: ['humanCorrection'],
      }, requestId: randomUUID(),
      actorId, occurredAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000),
    } })).eventId
    const persistence = new PrismaAgentRunPipelinePersistence('xiwei', worker)
    const handle = await persistence.start({
      id: runId, tenantId, agentId: 'xiwei', actorId, runKey: `invalid-ref:${randomUUID()}`,
      chainId: randomUUID(), goal: 'Parse product.', profileVersion: '2.0.0',
      profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0', runtimeVersion: 'journal-v1',
      startedAt: new Date(),
    })

    await expect(persistence.finishAndLoad({ ...handle, actorId }, {
      status: 'SUCCEEDED', outcome: 'SUCCESS', signals: {
        humanCorrection: true, majorEventRef: `system-event:${unrelatedEventId}`,
      },
    })).rejects.toThrowError('AGENT_RUN_SIGNAL_PROVENANCE_INVALID')
    await expect(admin.agentRun.findUniqueOrThrow({ where: { id: runId } }))
      .resolves.toMatchObject({ status: 'RUNNING' })
  })

  it('rejects an unsupported explicit signal before it can leave the Run in a terminal half-state', async () => {
    const runId = randomUUID()
    const ordinaryEventId = (await admin.systemEvent.create({ data: {
      tenantId, visibility: 'TENANT', name: 'agent.progressed', schemaVersion: 1,
      aggregateType: 'agent_run', aggregateId: runId, resourceVersion: 1,
      publicPayload: { runId, agentId: 'xiwei' }, requestId: randomUUID(), actorId,
      occurredAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000),
    } })).eventId
    const persistence = new PrismaAgentRunPipelinePersistence('xiwei', worker)
    const handle = await persistence.start({
      id: runId, tenantId, agentId: 'xiwei', actorId, runKey: `ordinary-ref:${randomUUID()}`,
      chainId: randomUUID(), goal: 'Parse product.', profileVersion: '2.0.0',
      profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0', runtimeVersion: 'journal-v1',
      startedAt: new Date(),
    })

    await expect(persistence.finishAndLoad({ ...handle, actorId }, {
      status: 'SUCCEEDED', outcome: 'SUCCESS', signals: {
        anomaly: true, majorEventRef: `system-event:${ordinaryEventId}`,
      },
    })).rejects.toThrowError('UNSAFE_AGENT_RUN_JOURNAL_PAYLOAD')
    await expect(admin.agentRun.findUniqueOrThrow({ where: { id: runId } }))
      .resolves.toMatchObject({ status: 'RUNNING' })
  })

  it('reconciles a RUNNING Run after business knowledge and its exact job attempt already succeeded', async () => {
    const jobId = randomUUID()
    const runId = randomUUID()
    const product = await admin.product.create({ data: {
      tenantId, name: 'Reconciled product', createdById: actorId, updatedById: actorId,
    } })
    await admin.backgroundJob.create({ data: {
      id: jobId, tenantId, type: 'product.parse.v1', businessKey: `reconcile:${jobId}`,
      status: 'SUCCEEDED', generation: 0, requestedById: actorId,
      requestId: randomUUID(), input: {}, result: {}, attemptCount: 1,
      startedAt: new Date(), finishedAt: new Date(),
    } })
    await admin.agentRun.create({ data: {
      id: runId, tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED', runKey: `job:${jobId}:0:1`,
      chainId: jobId, jobId, jobGeneration: 0, jobAttemptNumber: 1,
      entityType: 'product', entityId: product.id, goal: 'Extract knowledge.',
      status: 'RUNNING', profileVersion: '2.1.0', profileDigest: 'a'.repeat(64),
      tuningVersion: '1.0.0', runtimeVersion: 'journal-v1', startedAt: new Date(),
    } })
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId, productId: product.id, dimension: 'FACTS', currentVersionNumber: 1,
      createdById: actorId, updatedById: actorId,
    } })
    await admin.knowledgeVersion.create({ data: {
      tenantId, entryId: entry.id, versionNumber: 1, title: 'Committed', body: 'Business fact',
      confidence: 90, origin: 'AI_EXTRACTED', sourceAgentRunId: runId, createdById: actorId,
    } })
    const persistence = new PrismaAgentRunPipelinePersistence(
      'xiwei', worker, undefined, { listActiveTenantIds: async () => [tenantId] } as never,
    )

    await expect(persistence.listRecoverable(1)).resolves.toEqual([
      expect.objectContaining({ run: expect.objectContaining({ id: runId }), terminal: expect.objectContaining({
        status: 'SUCCEEDED', outcome: 'SUCCESS', signals: {},
      }) }),
    ])
    await expect(admin.agentRun.findUniqueOrThrow({ where: { id: runId } })).resolves.toMatchObject({
      status: 'SUCCEEDED', businessOutcome: 'SUCCESS', finishedAt: expect.any(Date),
    })
    await expect(admin.agentRunJournalEntry.findFirstOrThrow({ where: {
      runId, kind: 'RUN_TERMINATED',
    } })).resolves.toMatchObject({
      safePayload: { status: 'SUCCEEDED', outcome: 'SUCCESS' },
      refs: [expect.objectContaining({ kind: 'product', id: product.id, version: product.version })],
    })
  })

  async function seedTerminalRun(runId: string, provenanceEventId: string): Promise<void> {
    return transaction(async (tx) => {
      const store = new AgentRunJournalStore()
      const run = await store.createRun(tx, {
        id: runId, tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED',
        runKey: `recovery:${randomUUID()}`, chainId: randomUUID(), goal: 'Parse product.',
        profileVersion: '2.0.0', profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0',
        runtimeVersion: 'journal-v1', startedAt: new Date(),
      })
      await store.append(tx, {
        id: randomUUID(), tenantId, runId: run.run.id, kind: 'RUN_TERMINATED',
        dedupeKey: 'run-terminated', refs: [{
          kind: 'system-event', id: provenanceEventId, resourceVersion: 1,
          contentHash: 'a'.repeat(64), capturedAt: new Date().toISOString(),
        }], safePayload: {
          status: 'SUCCEEDED', outcome: 'SUCCESS', humanCorrection: true,
          majorEventRef: `system-event:${provenanceEventId}`,
        }, occurredAt: new Date(),
      })
      await store.finishRun(tx, {
        runId: run.run.id, status: 'SUCCEEDED', businessOutcome: 'SUCCESS', finishedAt: new Date(),
      })
    })
  }

  function transaction<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.agent_id', ${'xiwei'}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${randomUUID()}, true)`
      return callback(tx)
    })
  }

  async function appendSignalEvent(runId: string): Promise<string> {
    return transaction(async (tx) => (await new EventStore().append(tx, {
      tenantId, visibility: 'TENANT', name: 'agent.run.signal_authorized', schemaVersion: 1,
      aggregateType: 'agent_run', aggregateId: runId, resourceVersion: 1,
      publicPayload: {
        runId, agentId: 'xiwei', authority: 'HUMAN_REVISED_KNOWLEDGE',
        reflectionSignals: ['humanCorrection'], knowledgeEntryId: randomUUID(),
        knowledgeVersionId: randomUUID(),
      }, requestId: randomUUID(), actorId, occurredAt: new Date(),
    })).eventId)
  }
})
