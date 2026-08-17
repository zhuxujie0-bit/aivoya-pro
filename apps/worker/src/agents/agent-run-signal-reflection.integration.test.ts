import { randomUUID } from 'node:crypto'

import { createDatabaseClient } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AgentRunPipeline } from './agent-run-pipeline.js'
import { AgentRunSignalReflectionCoordinator } from './agent-run-signal-reflection.js'
import { PrismaAgentRunPipelinePersistence } from './prisma-agent-run-pipeline-persistence.js'
import { createXiweiReflectionGenerator } from './xiwei-reflection-generator.js'

describe('post-terminal authorized signal Reflection', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  let tenantId: string
  let actorId: string

  beforeAll(async () => {
    actorId = (await admin.user.create({ data: {
      emailNormalized: `signal-reflection-${randomUUID()}@aivoya.local`, displayName: 'Actor',
    } })).id
    tenantId = (await admin.tenant.create({ data: {
      slug: `signal-reflection-${randomUUID()}`, name: 'Tenant', createdById: actorId,
    } })).id
  })
  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('re-evaluates an ordinary successful Run under an independent signal Event key', async () => {
    const persistence = new PrismaAgentRunPipelinePersistence(
      'xiwei', worker, undefined, { listActiveTenantIds: async () => [tenantId] } as never,
    )
    const pipeline = new AgentRunPipeline({ persistence, generator: createXiweiReflectionGenerator() })
    const runId = randomUUID()
    const summaryId = randomUUID()
    const product = await admin.product.create({ data: {
      tenantId, name: 'Signal product', createdById: actorId, updatedById: actorId,
    } })
    await admin.agentRun.create({ data: {
      id: runId, tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED', runKey: `signal:${runId}`,
      chainId: randomUUID(), entityType: 'product', entityId: product.id, goal: 'Parse product.',
      status: 'SUCCEEDED', businessOutcome: 'SUCCESS', profileVersion: '2.0.0',
      profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0', runtimeVersion: 'journal-v1',
      startedAt: new Date(), finishedAt: new Date(),
    } })
    await admin.agentRunSummary.create({ data: {
      id: summaryId, tenantId, runId, kind: 'FINAL', summaryKey: 'final', summaryVersion: '1.0.0',
      summary: { status: 'SUCCEEDED' }, contentHash: 'b'.repeat(64), sourceManifestHash: 'c'.repeat(64),
      fromSequence: 1, toSequence: 1, majorEvent: false, generatedAt: new Date(),
    } })
    await admin.agentReflection.create({ data: {
      tenantId, runId, summaryId, reflectionKey: 'final', status: 'NOT_ELIGIBLE',
      eligibilityCode: 'ORDINARY_SUCCESS', profileVersion: '2.0.0', tuningVersion: '1.0.0',
      generatedAt: new Date(),
    } })
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId, productId: product.id, dimension: 'FACTS', currentVersionNumber: 1,
      createdById: actorId, updatedById: actorId,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId, entryId: entry.id, versionNumber: 1, title: 'Human', body: 'Corrected', confidence: 95,
      origin: 'HUMAN_REVISED', sourceAgentRunId: runId, createdById: actorId,
    } })
    const event = await admin.systemEvent.create({ data: {
      tenantId, visibility: 'TENANT', name: 'agent.run.signal_authorized', schemaVersion: 1,
      aggregateType: 'agent_run', aggregateId: runId, resourceVersion: 2,
      publicPayload: { runId, agentId: 'xiwei', authority: 'HUMAN_REVISED_KNOWLEDGE',
        reflectionSignals: ['humanCorrection'], knowledgeEntryId: version.entryId,
        knowledgeVersionId: version.id }, requestId: randomUUID(), actorId, occurredAt: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
    } })
    const coordinator = new AgentRunSignalReflectionCoordinator({
      source: persistence, pipeline, batchSize: 10, intervalMs: 10_000, onError: () => undefined,
    })

    await expect(coordinator.tick()).resolves.toEqual({ completed: 1, failed: 0 })
    await expect(admin.agentReflection.findFirstOrThrow({ where: {
      runId, reflectionKey: `signal:${event.eventId}`,
    } })).resolves.toMatchObject({ status: 'COMPLETED', eligibilityCode: 'HUMAN_CORRECTION' })
    await expect(admin.agentRunSignalReceipt.findUniqueOrThrow({ where: {
      tenantId_eventId_agentId: { tenantId, eventId: event.eventId, agentId: 'xiwei' },
    } })).resolves.toMatchObject({
      status: 'COMPLETED', attempts: 1, failureCode: null,
      eventActorId: actorId, eventPayload: event.publicPayload,
      eventPayloadHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    await expect(coordinator.tick()).resolves.toEqual({ completed: 0, failed: 0 })

    const concurrentEvent = await admin.systemEvent.create({ data: {
      ...event, eventId: randomUUID(), streamId: undefined, streamPosition: undefined,
      requestId: randomUUID(), occurredAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000),
    } })
    const competing = new PrismaAgentRunPipelinePersistence(
      'xiwei', worker, undefined, { listActiveTenantIds: async () => [tenantId] } as never,
    )
    const [firstClaims, secondClaims] = await Promise.all([
      persistence.listAuthorizedSignals(10), competing.listAuthorizedSignals(10),
    ])
    expect([...firstClaims, ...secondClaims].map((claim) => claim.eventId))
      .toEqual([concurrentEvent.eventId])
    const owner = firstClaims.length === 1 ? persistence : competing
    await owner.markSignalCompleted((firstClaims[0] ?? secondClaims[0])!)

    const poisonEvent = await admin.systemEvent.create({ data: {
      ...event, eventId: randomUUID(), streamId: undefined, streamPosition: undefined,
      requestId: randomUUID(), occurredAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000),
    } })
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const [claim] = await persistence.listAuthorizedSignals(10)
      expect(claim?.eventId).toBe(poisonEvent.eventId)
      await persistence.markSignalFailed(claim!)
      await admin.agentRunSignalReceipt.update({ where: {
        tenantId_eventId_agentId: { tenantId, eventId: poisonEvent.eventId, agentId: 'xiwei' },
      }, data: { availableAt: new Date(0) } })
    }
    await expect(admin.agentRunSignalReceipt.findUniqueOrThrow({ where: {
      tenantId_eventId_agentId: { tenantId, eventId: poisonEvent.eventId, agentId: 'xiwei' },
    } })).resolves.toMatchObject({
      status: 'DEAD', attempts: 5, failureCode: 'SIGNAL_REFLECTION_PERMANENT_FAILURE',
    })

    const laterEvent = await admin.systemEvent.create({ data: {
      ...event, eventId: randomUUID(), streamId: undefined, streamPosition: undefined,
      requestId: randomUUID(), occurredAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000),
    } })
    const [laterClaim] = await persistence.listAuthorizedSignals(10)
    expect(laterClaim).toEqual(expect.objectContaining({ eventId: laterEvent.eventId }))
    await persistence.markSignalCompleted(laterClaim!)

    const leaseRecoveryEvent = await admin.systemEvent.create({ data: {
      ...event, eventId: randomUUID(), streamId: undefined, streamPosition: undefined,
      requestId: randomUUID(), occurredAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000),
    } })
    await expect(persistence.listAuthorizedSignals(10)).resolves.toEqual([
      expect.objectContaining({ eventId: leaseRecoveryEvent.eventId }),
    ])
    await admin.agentRunSignalReceipt.update({ where: {
      tenantId_eventId_agentId: {
        tenantId, eventId: leaseRecoveryEvent.eventId, agentId: 'xiwei',
      },
    }, data: { leaseUntil: new Date(0) } })
    const [recoveredLease] = await competing.listAuthorizedSignals(10)
    expect(recoveredLease).toEqual(expect.objectContaining({ eventId: leaseRecoveryEvent.eventId }))
    await competing.markSignalCompleted(recoveredLease!)
  })

  it('rejects a human revision sourced from a different Run', async () => {
    const persistence = new PrismaAgentRunPipelinePersistence('xiwei', worker)
    const product = await admin.product.create({ data: {
      tenantId, name: 'Wrong source product', createdById: actorId, updatedById: actorId,
    } })
    const targetRunId = randomUUID()
    const otherRunId = randomUUID()
    for (const id of [targetRunId, otherRunId]) {
      await admin.agentRun.create({ data: {
        id, tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED', runKey: `source:${id}`,
        chainId: randomUUID(), entityType: 'product', entityId: product.id, goal: 'Parse product.',
        status: 'SUCCEEDED', businessOutcome: 'SUCCESS', profileVersion: '2.1.0',
        profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0', runtimeVersion: 'journal-v1',
        startedAt: new Date(), finishedAt: new Date(),
      } })
    }
    const summary = await admin.agentRunSummary.create({ data: {
      tenantId, runId: targetRunId, kind: 'FINAL', summaryKey: 'final', summaryVersion: '1.0.0',
      summary: { status: 'SUCCEEDED' }, contentHash: 'd'.repeat(64), sourceManifestHash: 'e'.repeat(64),
      fromSequence: 1, toSequence: 1, majorEvent: false, generatedAt: new Date(),
    } })
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId, productId: product.id, dimension: 'FACTS', currentVersionNumber: 1,
      createdById: actorId, updatedById: actorId,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId, entryId: entry.id, versionNumber: 1, title: 'Human', body: 'Corrected', confidence: 95,
      origin: 'HUMAN_REVISED', sourceAgentRunId: otherRunId, createdById: actorId,
    } })
    const event = await admin.systemEvent.create({ data: {
      tenantId, visibility: 'TENANT', name: 'agent.run.signal_authorized', schemaVersion: 1,
      aggregateType: 'agent_run', aggregateId: targetRunId, resourceVersion: 2,
      publicPayload: { runId: targetRunId, agentId: 'xiwei', authority: 'HUMAN_REVISED_KNOWLEDGE',
        reflectionSignals: ['humanCorrection'], knowledgeEntryId: entry.id,
        knowledgeVersionId: version.id }, requestId: randomUUID(), actorId, occurredAt: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
    } })

    await persistence.listAuthorizedSignals(10)

    await expect(persistence.loadAuthorizedSignal({
      id: targetRunId, tenantId, agentId: 'xiwei', actorId,
      profileVersion: '2.1.0', tuningVersion: '1.0.0', summaryId: summary.id,
    }, event.eventId)).rejects.toThrowError('AGENT_RUN_SIGNAL_PROVENANCE_INVALID')
  })

  it('materializes a RUNNING Run signal durably and claims it only after terminal recovery', async () => {
    const persistence = new PrismaAgentRunPipelinePersistence(
      'xiwei', worker, undefined, { listActiveTenantIds: async () => [tenantId] } as never,
    )
    const product = await admin.product.create({ data: {
      tenantId, name: 'Pending signal product', createdById: actorId, updatedById: actorId,
    } })
    const runId = randomUUID()
    await admin.agentRun.create({ data: {
      id: runId, tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED', runKey: `pending:${runId}`,
      chainId: randomUUID(), entityType: 'product', entityId: product.id, goal: 'Parse product.',
      status: 'RUNNING', profileVersion: '2.1.0', profileDigest: 'a'.repeat(64),
      tuningVersion: '1.0.0', runtimeVersion: 'journal-v1', startedAt: new Date(),
    } })
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId, productId: product.id, dimension: 'FACTS', currentVersionNumber: 1,
      createdById: actorId, updatedById: actorId,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId, entryId: entry.id, versionNumber: 1, title: 'Human', body: 'Corrected', confidence: 95,
      origin: 'HUMAN_REVISED', sourceAgentRunId: runId, createdById: actorId,
    } })
    const event = await admin.systemEvent.create({ data: {
      tenantId, visibility: 'TENANT', name: 'agent.run.signal_authorized', schemaVersion: 1,
      aggregateType: 'agent_run', aggregateId: runId, resourceVersion: 1,
      publicPayload: { runId, agentId: 'xiwei', authority: 'HUMAN_REVISED_KNOWLEDGE',
        reflectionSignals: ['humanCorrection'], knowledgeEntryId: entry.id,
        knowledgeVersionId: version.id }, requestId: randomUUID(), actorId,
      occurredAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000),
    } })

    const initialClaims = await persistence.listAuthorizedSignals(10)
    expect(initialClaims.map(({ eventId }) => eventId)).not.toContain(event.eventId)
    await expect(admin.agentRunSignalReceipt.findUniqueOrThrow({ where: {
      tenantId_eventId_agentId: { tenantId, eventId: event.eventId, agentId: 'xiwei' },
    } })).resolves.toMatchObject({ status: 'PENDING', attempts: 0, eventPayload: event.publicPayload })

    await admin.agentRun.update({ where: { id: runId }, data: {
      status: 'SUCCEEDED', businessOutcome: 'SUCCESS', finishedAt: new Date(),
    } })
    const claim = (await persistence.listAuthorizedSignals(10))
      .find(({ eventId }) => eventId === event.eventId)
    expect(claim).toEqual(expect.objectContaining({ eventId: event.eventId }))
    await admin.systemEvent.update({ where: { eventId: event.eventId }, data: { expiresAt: new Date(0) } })
    const summary = await admin.agentRunSummary.create({ data: {
      tenantId, runId, kind: 'FINAL', summaryKey: 'final', summaryVersion: '1.0.0', summary: {},
      contentHash: 'f'.repeat(64), sourceManifestHash: 'e'.repeat(64), fromSequence: 1,
      toSequence: 1, majorEvent: false, generatedAt: new Date(),
    } })
    await expect(persistence.loadAuthorizedSignal({ ...claim!.run, actorId }, event.eventId))
      .resolves.toMatchObject({ summary: { id: summary.id }, signals: { humanCorrection: true } })
  })
})
