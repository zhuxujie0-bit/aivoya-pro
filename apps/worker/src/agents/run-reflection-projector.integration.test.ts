import { randomUUID } from 'node:crypto'

import {
  AgentReflectionStore,
  AgentRunJournalStore,
  AgentRunSummaryStore,
  agentRunContentHash,
  createDatabaseClient,
  EventStore,
  type Prisma,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import type { MemoryGateway } from '@aivoya/memory'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { AgentMemoryEventProjector } from './agent-memory-event-projector.js'
import { AgentMemoryRegistry } from './memory-profile-registry.js'
import {
  PrismaAgentMemoryEventSource,
  PrismaAgentMemoryReceipts,
  PrismaRunReflectionMemoryData,
} from './prisma-agent-memory-infrastructure.js'
import { RunJournalEvidenceAuthority } from './run-journal-evidence-authority.js'
import { createXiweiMemoryRegistration } from './xiwei-memory-registration.js'

describe('Run Reflection -> Generic Projector', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  let actorId: string
  let tenantId: string

  beforeAll(async () => {
    actorId = (await admin.user.create({ data: {
      emailNormalized: `reflection-projector-${randomUUID()}@aivoya.local`, displayName: 'Actor',
    } })).id
    tenantId = (await admin.tenant.create({ data: {
      slug: `reflection-projector-${randomUUID()}`, name: 'Tenant', createdById: actorId,
    } })).id
  })
  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('projects only the staged Candidate through Profile admission and Summary authority', async () => {
    const reflectionId = randomUUID()
    const summaryId = randomUUID()
    const candidate = {
      candidateKey: 'evidence-grounding', admissionRuleId: 'xiwei-run-reflection',
      scope: 'AGENT' as const, reason: 'IMPORTANT_FAILURE' as const,
      transferableGuidance: 'When extraction evidence is insufficient, stop and verify the current product Evidence.',
      importance: 92, entity: { type: 'product-category', id: 'precision-component' },
      outcome: 'FAILURE' as const, evidenceRefs: [`run-summary:${summaryId}`],
      metadata: { runId: 'pending' },
    }
    await seedReflection({ reflectionId, summaryId, candidate })
    const event = await transaction((tx) => new EventStore().append(tx, {
      tenantId, visibility: 'TENANT', name: 'agent.reflection.completed', schemaVersion: 1,
      aggregateType: 'agent_reflection', aggregateId: reflectionId, resourceVersion: 1,
      publicPayload: { reflectionId, summaryId, candidateCount: 1, agentId: 'xiwei' },
      requestId: randomUUID(), actorId, occurredAt: new Date(),
    }))
    const data = new PrismaRunReflectionMemoryData('xiwei', worker)
    const registration = new AgentMemoryRegistry([
      createXiweiMemoryRegistration({ loadCorrection: async () => null }, data),
    ], ['knowledge-evidence', 'run-journal-evidence']).get('xiwei')
    const source = new PrismaAgentMemoryEventSource(worker)
    const selected = await source.listEvents({
      tenantId, agentId: 'xiwei', adapterId: 'run-reflection', adapterVersion: '1.0.0',
      eventName: 'agent.reflection.completed', aggregateType: 'agent_reflection', limit: 10,
    })
    const gateway = { record_experience: vi.fn(async () => ({
      id: randomUUID(), state: 'ACTIVE' as const, deduplicated: false,
    })) } as unknown as MemoryGateway
    const receipts = new PrismaAgentMemoryReceipts(`reflection-test-${randomUUID()}`, worker)
    const projector = new AgentMemoryEventProjector({
      ...receipts.projectorDependencies(), gateway,
      authorities: { get: () => new RunJournalEvidenceAuthority('xiwei', data) },
      onTelemetry: vi.fn(),
    })

    expect(selected).toHaveLength(1)
    await expect(projector.project(registration, registration.eventAdapters[1]!, selected[0]!))
      .resolves.toEqual({ enumerated: 1, completed: 1, ignored: 0, failed: 0 })
    expect(gateway.record_experience).toHaveBeenCalledWith(expect.objectContaining({
      tenantId, agentId: 'xiwei',
    }), expect.objectContaining({
      sourceEventId: event.eventId, evidenceRefs: [`run-summary:${summaryId}`],
      metadata: expect.objectContaining({
        memoryProfileVersion: registration.profile.profileVersion,
        memoryTuningVersion: registration.tuning.tuningVersion,
        memoryAdapterVersion: '1.0.0', memoryAdmissionRuleId: 'xiwei-run-reflection',
        memoryCandidateKey: 'evidence-grounding', memoryEvidenceAuthorityId: 'run-journal-evidence',
      }),
    }))
  })

  async function seedReflection(input: { reflectionId: string; summaryId: string; candidate: Record<string, unknown> }) {
    return transaction(async (tx) => {
      const run = await new AgentRunJournalStore().createRun(tx, {
        id: randomUUID(), tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED', chainId: randomUUID(),
        runKey: `manual:${randomUUID()}`, goal: 'Parse product.', profileVersion: '2.0.0',
        profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0', runtimeVersion: 'journal-v1', startedAt: new Date(),
      })
      const summaryBody = { status: 'FAILED' }
      const summaryHash = agentRunContentHash(summaryBody)
      await new AgentRunSummaryStore().record(tx, {
        id: input.summaryId, tenantId, runId: run.run.id, kind: 'FINAL', summaryKey: 'final',
        summaryVersion: '1.0.0', summary: { ...summaryBody, contentHash: summaryHash }, contentHash: summaryHash,
        sourceManifestHash: 'c'.repeat(64), fromSequence: 1, toSequence: 1, majorEvent: false, generatedAt: new Date(),
      })
      await new AgentReflectionStore().recordCompleted(tx, {
        id: input.reflectionId, tenantId, runId: run.run.id, summaryId: input.summaryId,
        reflectionKey: 'final', eligibilityCode: 'IMPORTANT_FAILURE', generatorVersion: '1.0.0',
        profileVersion: '2.0.0', tuningVersion: '1.0.0', generatedAt: new Date(),
        candidates: [{ id: randomUUID(), candidateKey: 'evidence-grounding',
          candidate: input.candidate, contentHash: agentRunContentHash(input.candidate) }],
      })
      return run.run.id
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
})
