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
import {
  DefaultMemoryGateway,
  MemoryBankRouter,
  PrismaBusinessFactSource,
  PrismaMemoryRepository,
  type EngineRecallItem,
  type MemoryBank,
  type MemoryEngine,
} from '@aivoya/memory'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { AgentMemoryEventProjector } from './agent-memory-event-projector.js'
import { AgentMemoryRuntime } from './agent-memory-runtime.js'
import { AgentRunReflectionCoordinator } from './agent-run-reflection.js'
import { buildDeterministicRunSummary } from './agent-run-summary.js'
import { AgentMemoryRegistry } from './memory-profile-registry.js'
import {
  PrismaAgentMemoryEventSource,
  PrismaAgentMemoryReceipts,
  PrismaRunReflectionMemoryData,
} from './prisma-agent-memory-infrastructure.js'
import { ProfileScopedMemoryBankRouter } from './profile-scoped-memory-router.js'
import { RunJournalEvidenceAuthority } from './run-journal-evidence-authority.js'
import { createXiweiMemoryRegistration } from './xiwei-memory-registration.js'

describe('Xiwei Run Reflection Memory E2E', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  const engine = new InMemoryEngine()
  let actorId: string
  let tenantId: string

  beforeAll(async () => {
    actorId = (await admin.user.create({ data: {
      emailNormalized: `xiwei-reflection-${randomUUID()}@aivoya.local`, displayName: 'Reflection E2E',
    } })).id
    tenantId = (await admin.tenant.create({ data: {
      slug: `xiwei-reflection-${randomUUID()}`, name: 'Reflection E2E', createdById: actorId,
    } })).id
  })
  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('flows failure Journal -> FINAL Summary -> Reflection -> Experience -> next Context and decision path', async () => {
    const journals = new AgentRunJournalStore()
    const summaries = new AgentRunSummaryStore()
    const reflections = new AgentReflectionStore()
    const runId = randomUUID()
    const summaryId = randomUUID()
    const reflectionId = randomUUID()
    const event = await transaction(async (tx) => {
      await journals.createRun(tx, {
        id: runId, tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED', chainId: randomUUID(),
        runKey: `job:${randomUUID()}:0:1`, goal: 'Extract current product knowledge.',
        profileVersion: '2.0.0', profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0',
        runtimeVersion: 'journal-v1', startedAt: new Date(),
      })
      await journals.append(tx, {
        id: randomUUID(), tenantId, runId, kind: 'RUN_STARTED', dedupeKey: 'started', refs: [],
        safePayload: {}, occurredAt: new Date(),
      })
      await journals.append(tx, {
        id: randomUUID(), tenantId, runId, kind: 'RUN_TERMINATED', dedupeKey: 'terminated', refs: [],
        safePayload: { errorCode: 'PARSE_INVALID_EVIDENCE' }, occurredAt: new Date(),
      })
      const terminal = await journals.finishRun(tx, {
        runId, status: 'FAILED', businessOutcome: 'FAILURE', finishedAt: new Date(),
        safeErrorCode: 'PARSE_INVALID_EVIDENCE', safeErrorMessage: 'Current Evidence was invalid.',
      })
      const entries = await journals.listEntries(tx, runId)
      const built = buildDeterministicRunSummary({ kind: 'FINAL', run: terminal, entries, generatedAt: new Date() })
      await summaries.record(tx, {
        id: summaryId, tenantId, runId, kind: 'FINAL', summaryKey: 'final', summaryVersion: built.summaryVersion,
        summary: built, contentHash: built.contentHash, sourceManifestHash: built.sourceJournal.manifestHash,
        fromSequence: built.sourceJournal.fromSequence, toSequence: built.sourceJournal.toSequence,
        majorEvent: false, generatedAt: new Date(),
      })
      const reflected = await new AgentRunReflectionCoordinator({ generate: async () => [{
        candidateKey: 'invalid-evidence-check', admissionRuleId: 'xiwei-run-reflection', scope: 'AGENT',
        reason: 'IMPORTANT_FAILURE',
        transferableGuidance: 'When product extraction evidence is invalid, stop and verify every value against current product Evidence before committing knowledge.',
        importance: 95, entity: { type: 'product-category', id: 'product-analysis' }, outcome: 'FAILURE',
        evidenceRefs: [`run-summary:${summaryId}`], metadata: { sourceRunId: runId },
      }] }).reflect({
        run: { id: runId, status: 'FAILED', businessOutcome: 'FAILURE' },
        summary: { id: summaryId, kind: 'FINAL', majorEvent: false, contentHash: built.contentHash }, signals: {},
      })
      if (reflected.status !== 'COMPLETED') throw new Error('reflection should be eligible')
      await reflections.recordCompleted(tx, {
        id: reflectionId, tenantId, runId, summaryId, reflectionKey: 'final',
        eligibilityCode: reflected.eligibilityCode, generatorVersion: '1.0.0',
        profileVersion: '2.0.0', tuningVersion: '1.0.0', generatedAt: new Date(),
        candidates: reflected.candidates.map((candidate) => ({
          id: randomUUID(), candidateKey: candidate.candidateKey, candidate,
          contentHash: agentRunContentHash(candidate),
        })),
      })
      return new EventStore().append(tx, {
        tenantId, visibility: 'TENANT', name: 'agent.reflection.completed', schemaVersion: 1,
        aggregateType: 'agent_reflection', aggregateId: reflectionId, resourceVersion: 1,
        publicPayload: { reflectionId, summaryId, candidateCount: 1, agentId: 'xiwei' },
        requestId: randomUUID(), actorId, occurredAt: new Date(),
      })
    })

    const data = new PrismaRunReflectionMemoryData('xiwei', worker)
    const registration = new AgentMemoryRegistry([
      createXiweiMemoryRegistration({ loadCorrection: async () => null }, data),
    ], ['knowledge-evidence', 'run-journal-evidence']).get('xiwei')
    const gateway = new DefaultMemoryGateway({ repository: new PrismaMemoryRepository(), engine,
      router: new MemoryBankRouter(), businessFacts: new PrismaBusinessFactSource() })
    const selected = await new PrismaAgentMemoryEventSource(worker).listEvents({
      tenantId, agentId: 'xiwei', adapterId: 'run-reflection', adapterVersion: '1.0.0',
      eventName: 'agent.reflection.completed', aggregateType: 'agent_reflection', limit: 10,
    })
    await new AgentMemoryEventProjector({
      ...new PrismaAgentMemoryReceipts(`xiwei-reflection-${randomUUID()}`, worker).projectorDependencies(),
      gateway, authorities: { get: () => new RunJournalEvidenceAuthority('xiwei', data) }, onTelemetry: vi.fn(),
    }).project(registration, registration.eventAdapters[1]!, selected.find(({ eventId }) => eventId === event.eventId)!)

    const runtime = new AgentMemoryRuntime({
      registry: new AgentMemoryRegistry([
        createXiweiMemoryRegistration({ loadCorrection: async () => null }, data),
      ], ['knowledge-evidence', 'run-journal-evidence']),
      gatewayFor: () => ({ gateway, router: new ProfileScopedMemoryBankRouter(registration.profile) }),
      onError: vi.fn(), onTelemetry: vi.fn(),
    })
    const pack = await runtime.prepare({
      tenantId, agentId: 'xiwei', actorId, requestId: randomUUID(), taskId: randomUUID(),
      entity: { type: 'product', id: randomUUID() }, goal: 'Extract current product knowledge.',
      query: 'current product evidence extraction',
    })
    expect(pack.memories).toEqual([expect.objectContaining({
      sourceEventId: event.eventId, evidenceRefs: [`run-summary:${summaryId}`],
      text: expect.stringContaining('verify every value against current product Evidence'),
    })])
    const decision = pack.memories.length > 0
      ? { path: 'VERIFY_CURRENT_EVIDENCE', citedEvidence: 'new-product-evidence-1' }
      : { path: 'DEFAULT_EXTRACTION', citedEvidence: null }
    expect(decision).toEqual({ path: 'VERIFY_CURRENT_EVIDENCE', citedEvidence: 'new-product-evidence-1' })
  })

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

class InMemoryEngine implements MemoryEngine {
  private readonly values = new Map<string, EngineRecallItem[]>()
  async ensureBank() {}
  async retainExperience(input: { bank: MemoryBank; documentId: string; content: string }) {
    const id = `retained-${input.documentId}`
    this.values.set(input.bank.bankId, [{ id, text: input.content, type: 'experience', sourceFactIds: [], score: 0.99 }])
    return { externalMemoryIds: [id] }
  }
  async recall(input: { bank: MemoryBank }) { return this.values.get(input.bank.bankId) ?? [] }
  async invalidate() {}
  async consolidate() {}
}
