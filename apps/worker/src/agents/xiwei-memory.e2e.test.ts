import { createHash, randomUUID } from 'node:crypto'

import {
  createDatabaseClient,
  KnowledgeStore,
  type DatabaseClient,
  type Prisma,
  type TenantTransactionContext,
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
import type { LlmProvider, ObjectStorageProvider } from '@aivoya/provider-sdk'
import { OpenAiCompatibleLlmProvider } from '@aivoya/provider-sdk'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ProxyAgent, fetch as undiciFetch } from 'undici'

import { DocumentExtractorRegistry } from '../extractors/extractor-registry.js'
import { ProductParseProcessor } from '../processors/product-parse.processor.js'
import { createLiveMemoryGateway } from '../../../../packages/memory/src/testing/live-memory-gateway.js'
import { CORE_AGENTS } from './agent-catalog.js'
import { AgentMemoryEventProjector } from './agent-memory-event-projector.js'
import { AgentMemoryRuntime } from './agent-memory-runtime.js'
import { AgentRunPipeline } from './agent-run-pipeline.js'
import { AgentRunSignalReflectionCoordinator } from './agent-run-signal-reflection.js'
import { KnowledgeEvidenceAuthority } from './knowledge-evidence-authority.js'
import { AgentMemoryRegistry } from './memory-profile-registry.js'
import type { UnifiedSystemEvent } from './memory-profile.js'
import {
  PrismaAgentMemoryReceipts,
  PrismaKnowledgeMemoryData,
  PrismaRunReflectionMemoryData,
} from './prisma-agent-memory-infrastructure.js'
import { PrismaAgentRunPipelinePersistence } from './prisma-agent-run-pipeline-persistence.js'
import { ProfileScopedMemoryBankRouter } from './profile-scoped-memory-router.js'
import { RunJournalEvidenceAuthority } from './run-journal-evidence-authority.js'
import { createXiweiMemoryRegistration } from './xiwei-memory-registration.js'
import { createXiweiReflectionGenerator } from './xiwei-reflection-generator.js'

const encoder = new TextEncoder()
const live = process.env.XIWEI_MEMORY_LIVE_TEST === 'true'
const hindsightLive = process.env.HINDSIGHT_LIVE_TEST === 'true'

describe('Xiwei Memory Integration E2E', () => {
  let admin: DatabaseClient
  let app: DatabaseClient
  let worker: DatabaseClient
  let actorId: string
  let tenantId: string
  const engine = new PersistentMemoryEngine()
  const liveMemoryCleanups: Array<() => Promise<void>> = []

  beforeAll(async () => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    app = createDatabaseClient(fixture.urls.app)
    worker = createDatabaseClient(fixture.urls.worker)
    const actor = await admin.user.create({ data: {
      emailNormalized: `xiwei-memory-e2e-${randomUUID()}@aivoya.local`,
      displayName: 'Xiwei Memory E2E',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `xiwei-memory-e2e-${randomUUID()}`,
      name: 'Xiwei Memory E2E',
      createdById: actorId,
    } })).id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), app.$disconnect(), worker.$disconnect()]))

  afterEach(async () => {
    await Promise.all(liveMemoryCleanups.splice(0).map((cleanup) => cleanup()))
  })

  it('changes Xiwei behavior through correction Experience while grounding the new result in current Evidence', async () => {
    const gateway = memoryGateway()
    const runtime = createMemoryRuntime(gateway)

    const productA = await seedParseTask('Precision recliner gear A', 'Drawing A: controlled tolerance ±0.02 mm.')
    const runPersistence = new PrismaAgentRunPipelinePersistence(
      'xiwei', worker, undefined, { listActiveTenantIds: async () => [tenantId] } as never,
    )
    const runPipeline = new AgentRunPipeline({ persistence: runPersistence, generator: createXiweiReflectionGenerator() })
    const first = processor(runtime, adaptiveLlm(), runPipeline)
    await first.execute({ parseJobId: productA.parseJobId }, processorContext(productA.jobId))
    const aiA = await admin.knowledgeVersion.findFirstOrThrow({
      where: { sourceParseJobId: productA.parseJobId }, include: { evidence: true },
    })
    expect(aiA.body).toBe('Default tolerance applies.')

    const correctionRequestId = randomUUID()
    const correctionContext = transactionContext(correctionRequestId)
    const knowledge = new KnowledgeStore()
    const currentA = await appTransaction(correctionContext, (tx) => knowledge.get(tx, aiA.entryId))
    const revisedA = await appTransaction(correctionContext, (tx) => knowledge.revise(tx, correctionContext, {
      id: aiA.entryId,
      version: currentA!.version,
      title: 'Controlled tolerance',
      body: 'The controlled dimension tolerance is ±0.02 mm.',
      evidenceIds: [aiA.evidence[0]!.id],
    }))
    const correctionEvent = await admin.systemEvent.findFirstOrThrow({ where: {
      tenantId,
      aggregateId: aiA.entryId,
      resourceVersion: revisedA.version,
      name: 'knowledge.updated',
    } })
    const signalEvent = await admin.systemEvent.findFirstOrThrow({ where: {
      tenantId, name: 'agent.run.signal_authorized', aggregateType: 'agent_run',
    } })
    await expect(new AgentRunSignalReflectionCoordinator({
      source: runPersistence, pipeline: runPipeline, batchSize: 10,
      intervalMs: 10_000, onError: (_eventId, error) => { throw error },
    }).tick()).resolves.toEqual({ completed: 1, failed: 0 })
    await expect(admin.agentReflection.findFirstOrThrow({ where: {
      runId: signalEvent.aggregateId, reflectionKey: `signal:${signalEvent.eventId}`,
    } })).resolves.toMatchObject({ status: 'COMPLETED', eligibilityCode: 'HUMAN_CORRECTION' })

    const baseline = await seedParseTask('Precision recliner gear B baseline', 'Drawing B0: controlled tolerance ±0.03 mm.')
    const baselineResult = await processor(runtime, adaptiveLlm()).execute(
      { parseJobId: baseline.parseJobId }, processorContext(baseline.jobId),
    )
    expect(baselineResult.decisionTrace ?? []).toEqual([])
    await expect(admin.knowledgeVersion.findFirstOrThrow({ where: { sourceParseJobId: baseline.parseJobId } }))
      .resolves.toMatchObject({ body: 'Default tolerance applies.' })

    const projected = await projectCorrection(gateway, correctionEvent)
    const productB = await seedParseTask('Precision recliner gear B', 'Drawing B: controlled tolerance ±0.03 mm.')
    const recalled = await runtime.prepare({
      tenantId,
      agentId: CORE_AGENTS.xiwei.id,
      actorId,
      requestId: productB.jobId,
      taskId: productB.jobId,
      entity: { type: 'product', id: productB.productId },
      goal: 'Extract evidence-grounded product knowledge from the current product document.',
      query: 'precision recliner gear tolerance',
    })
    expect(recalled.memories).toEqual([expect.objectContaining({
      sourceRecordId: projected.memoryId,
      sourceEventId: correctionEvent.eventId,
      evidenceRefs: revisedA.currentVersion.evidence.map(({ id }) => `knowledge-evidence:${id}`),
    })])

    const learnedResult = await processor(runtime, adaptiveLlm()).execute(
      { parseJobId: productB.parseJobId }, processorContext(productB.jobId),
    )
    expect(learnedResult.decisionTrace).toEqual([expect.objectContaining({
      kind: 'TOLERANCE_EVIDENCE_CONFIRMATION',
      appliedMemoryIds: [projected.memoryId],
      evidenceSegmentIds: ['segment-000001'],
      outcome: 'CONFIRMED',
    })])
    const learnedVersion = await admin.knowledgeVersion.findFirstOrThrow({
      where: { sourceParseJobId: productB.parseJobId }, include: { evidence: true },
    })
    expect(learnedVersion.body).toBe('The controlled dimension tolerance is ±0.03 mm.')
    expect(learnedVersion.evidence).toEqual([
      expect.objectContaining({ productFileId: productB.productFileId, excerpt: expect.stringContaining('±0.03 mm') }),
    ])
    expect(learnedVersion.evidence.map(({ id }) => id))
      .not.toEqual(expect.arrayContaining(revisedA.currentVersion.evidence.map(({ id }) => id)))

    await gateway.invalidate({
      tenantId,
      agentId: CORE_AGENTS.xiwei.id,
      actorKind: 'LONG_LIVED',
      actorId,
      requestId: randomUUID(),
    }, { memoryId: projected.memoryId, reason: 'E2E counterfactual baseline' })
    const counterfactual = await seedParseTask('Precision recliner gear C', 'Drawing C: controlled tolerance ±0.04 mm.')
    const afterInvalidation = await runtime.prepare({
      tenantId,
      agentId: CORE_AGENTS.xiwei.id,
      actorId,
      requestId: counterfactual.jobId,
      taskId: counterfactual.jobId,
      entity: { type: 'product', id: counterfactual.productId },
      goal: 'Extract evidence-grounded product knowledge from the current product document.',
      query: 'precision recliner gear tolerance',
    })
    expect(afterInvalidation.memories).toEqual([])
    const counterfactualResult = await processor(runtime, adaptiveLlm()).execute(
      { parseJobId: counterfactual.parseJobId }, processorContext(counterfactual.jobId),
    )
    expect(counterfactualResult.decisionTrace ?? []).toEqual([])
    await expect(admin.knowledgeVersion.findFirstOrThrow({ where: { sourceParseJobId: counterfactual.parseJobId } }))
      .resolves.toMatchObject({ body: 'Default tolerance applies.' })
  }, 120_000)

  it('changes Xiwei behavior through the real failed Run Journal and Reflection pipeline', async () => {
    const gateway = memoryGateway()
    const reflectionData = new PrismaRunReflectionMemoryData('xiwei', worker)
    const declared = createXiweiMemoryRegistration({ loadCorrection: async () => null }, reflectionData)
    const registration = new AgentMemoryRegistry([
      declared,
    ], ['knowledge-evidence', 'run-journal-evidence']).get('xiwei')
    const runtime = new AgentMemoryRuntime({
      registry: new AgentMemoryRegistry([
        declared,
      ], ['knowledge-evidence', 'run-journal-evidence']),
      gatewayFor: () => ({ gateway, router: new ProfileScopedMemoryBankRouter(registration.profile) }),
      onError: vi.fn(), onTelemetry: vi.fn(),
    })
    const runPipeline = new AgentRunPipeline({
      persistence: new PrismaAgentRunPipelinePersistence('xiwei', worker),
      generator: createXiweiReflectionGenerator(),
    })
    const failed = await seedParseTask(
      'Reflection source product', 'Drawing: tolerance value is not supported by the current segment.',
    )
    await expect(processor(runtime, invalidEvidenceLlm(), runPipeline).execute(
      { parseJobId: failed.parseJobId }, processorContext(failed.jobId),
    )).rejects.toMatchObject({ code: 'PARSE_INVALID_EVIDENCE' })

    const storedRun = await admin.agentRun.findFirstOrThrow({ where: {
      tenantId, agentId: 'xiwei', jobId: failed.jobId,
    } })
    const storedSummary = await admin.agentRunSummary.findFirstOrThrow({ where: {
      tenantId, runId: storedRun.id, kind: 'FINAL',
    } })
    const storedReflection = await admin.agentReflection.findFirstOrThrow({ where: {
      tenantId, runId: storedRun.id, status: 'COMPLETED', summaryId: storedSummary.id,
    } })
    const event = await admin.systemEvent.findFirstOrThrow({ where: {
      tenantId, name: 'agent.reflection.completed', aggregateId: storedReflection.id,
    } })
    const receipts = new PrismaAgentMemoryReceipts(`xiwei-run-reflection-${randomUUID()}`, worker)
    const sourceEvent: UnifiedSystemEvent = {
      tenantId, eventId: event.eventId, actorId: event.actorId ?? actorId,
      occurredAt: event.occurredAt, name: event.name, aggregateType: event.aggregateType,
      aggregateId: event.aggregateId, publicPayload: isRecord(event.publicPayload) ? event.publicPayload : {},
    }
    await expect(new AgentMemoryEventProjector({
      ...receipts.projectorDependencies(), gateway,
      authorities: { get: () => new RunJournalEvidenceAuthority('xiwei', reflectionData) },
      onTelemetry: vi.fn(),
    }).project(registration, registration.eventAdapters[1]!, sourceEvent)).resolves.toMatchObject({
      enumerated: 1, completed: 1, failed: 0,
    })

    const next = await seedParseTask(
      'Reflection target product', 'Drawing B: controlled tolerance ±0.05 mm.',
    )
    const recalled = await runtime.prepare({
      tenantId, agentId: 'xiwei', actorId, requestId: next.jobId, taskId: next.jobId,
      entity: { type: 'product', id: next.productId }, goal: 'Extract evidence-grounded product knowledge.',
      query: 'product extraction evidence tolerance',
    })
    expect(recalled.memories).toEqual([expect.objectContaining({
      sourceEventId: event.eventId, evidenceRefs: [`run-summary:${storedSummary.id}`],
    })])
    const result = await processor(runtime, adaptiveLlm()).execute(
      { parseJobId: next.parseJobId }, processorContext(next.jobId),
    )
    expect(result.decisionTrace).toEqual([expect.objectContaining({
      kind: 'TOLERANCE_EVIDENCE_CONFIRMATION', evidenceSegmentIds: ['segment-000001'], outcome: 'CONFIRMED',
    })])
    const learned = await admin.knowledgeVersion.findFirstOrThrow({
      where: { sourceParseJobId: next.parseJobId }, include: { evidence: true },
    })
    expect(learned.body).toBe('The controlled dimension tolerance is ±0.05 mm.')
    expect(learned.evidence).toEqual([
      expect.objectContaining({ productFileId: next.productFileId, excerpt: expect.stringContaining('±0.05 mm') }),
    ])
  }, 120_000)

  it.runIf(live)('runs the correction loop through real Hindsight and the configured LLM', async () => {
    tenantId = await createTenant('xiwei-live-llm')
    const apiKey = process.env.OPENAI_API_KEY ?? process.env.LLM_API_KEY
    if (!apiKey) throw new Error('OPENAI_API_KEY or LLM_API_KEY is required for live Xiwei memory E2E')
    const globalBankSeed = `xiwei-live-${randomUUID()}`
    const liveMemory = createLiveMemoryGateway({
      baseUrl: process.env.HINDSIGHT_BASE_URL ?? 'http://127.0.0.1:8888',
      globalBankSeed,
      timeoutMs: 120_000,
    })
    liveMemoryCleanups.push(() => liveMemory.cleanup({ tenantId, agentId: CORE_AGENTS.xiwei.id }))
    await liveMemory.probe()
    const gateway = liveMemory.gateway
    const runtime = createMemoryRuntime(gateway, globalBankSeed)
    const llm = new OpenAiCompatibleLlmProvider({
      baseUrl: process.env.LLM_BASE_URL ?? 'https://api.openai.com/v1',
      apiKey,
      model: process.env.LLM_MODEL ?? process.env.OPENAI_MODEL ?? 'gpt-4.1-mini',
      timeoutMs: 120_000,
      maxInputCharacters: 200_000,
      maxOutputTokens: 4_096,
      ...(process.env.XIWEI_LIVE_PROXY_URL ? {
        fetch: proxyFetch(process.env.XIWEI_LIVE_PROXY_URL),
      } : {}),
    })

    const productA = await seedParseTask(
      'Live precision recliner gear A',
      'Current drawing A note: the controlled dimension has a bilateral tolerance of ±0.02 mm.',
    )
    await processor(runtime, llm).execute({ parseJobId: productA.parseJobId }, processorContext(productA.jobId))
    const aiA = await admin.knowledgeVersion.findFirstOrThrow({
      where: { sourceParseJobId: productA.parseJobId }, include: { evidence: true },
    })
    const correctionContext = transactionContext(randomUUID())
    const knowledge = new KnowledgeStore()
    const currentA = await appTransaction(correctionContext, (tx) => knowledge.get(tx, aiA.entryId))
    const revisedA = await appTransaction(correctionContext, (tx) => knowledge.revise(tx, correctionContext, {
      id: aiA.entryId,
      version: currentA!.version,
      title: 'Controlled tolerance',
      body: 'The controlled dimension tolerance is ±0.02 mm.',
      evidenceIds: [aiA.evidence[0]!.id],
    }))
    const correctionEvent = await admin.systemEvent.findFirstOrThrow({ where: {
      tenantId, aggregateId: aiA.entryId, resourceVersion: revisedA.version, name: 'knowledge.updated',
    } })
    const projected = await projectCorrection(gateway, correctionEvent)

    const productB = await seedParseTask(
      'Live precision recliner gear B',
      'Current drawing B note: the controlled dimension has a bilateral tolerance of ±0.03 mm.',
    )
    const pack = await runtime.prepare({
      tenantId, agentId: CORE_AGENTS.xiwei.id, actorId, requestId: productB.jobId, taskId: productB.jobId,
      entity: { type: 'product', id: productB.productId },
      goal: 'Extract evidence-grounded product knowledge from the current product document.',
      query: 'precision recliner gear controlled dimension tolerance',
    })
    expect(pack.memories).toEqual(expect.arrayContaining([expect.objectContaining({
      sourceRecordId: projected.memoryId,
      sourceEventId: correctionEvent.eventId,
    })]))

    const learned = await processor(runtime, llm).execute(
      { parseJobId: productB.parseJobId }, processorContext(productB.jobId),
    )
    expect(learned.decisionTrace).toEqual(expect.arrayContaining([expect.objectContaining({
      kind: 'TOLERANCE_EVIDENCE_CONFIRMATION',
      appliedMemoryIds: [projected.memoryId],
      evidenceSegmentIds: ['segment-000001'],
      outcome: 'CONFIRMED',
    })]))
    const learnedVersion = await admin.knowledgeVersion.findFirstOrThrow({
      where: { sourceParseJobId: productB.parseJobId }, include: { evidence: true },
    })
    expect(learnedVersion.body).toContain('0.03')
    expect(learnedVersion.body).not.toContain('0.02')
    expect(learnedVersion.evidence.every(({ productFileId }) => productFileId === productB.productFileId)).toBe(true)

    await gateway.invalidate({
      tenantId, agentId: CORE_AGENTS.xiwei.id, actorKind: 'LONG_LIVED', actorId, requestId: randomUUID(),
    }, { memoryId: projected.memoryId, reason: 'Live counterfactual verification' })
    const afterInvalidation = await runtime.prepare({
      tenantId, agentId: CORE_AGENTS.xiwei.id, actorId, requestId: randomUUID(),
      entity: { type: 'product', id: productB.productId },
      goal: 'Extract evidence-grounded product knowledge.', query: 'controlled dimension tolerance',
    })
    expect(afterInvalidation.memories.some(({ sourceRecordId }) => sourceRecordId === projected.memoryId)).toBe(false)
  }, 300_000)

  it.runIf(hindsightLive)('runs the behavior-change loop through real Hindsight with a controlled LLM boundary', async () => {
    tenantId = await createTenant('xiwei-live-hindsight')
    const globalBankSeed = `xiwei-hindsight-e2e-${randomUUID()}`
    const liveMemory = createLiveMemoryGateway({
      baseUrl: process.env.HINDSIGHT_BASE_URL ?? 'http://127.0.0.1:8888',
      globalBankSeed,
      timeoutMs: 120_000,
    })
    liveMemoryCleanups.push(() => liveMemory.cleanup({ tenantId, agentId: CORE_AGENTS.xiwei.id }))
    await liveMemory.probe()
    const gateway = liveMemory.gateway
    const runtime = createMemoryRuntime(gateway, globalBankSeed)
    const productA = await seedParseTask(
      'Hindsight precision recliner gear A',
      'Drawing A: controlled dimension tolerance ±0.02 mm.',
    )
    await processor(runtime, adaptiveLlm()).execute(
      { parseJobId: productA.parseJobId }, processorContext(productA.jobId),
    )
    const aiA = await admin.knowledgeVersion.findFirstOrThrow({
      where: { sourceParseJobId: productA.parseJobId }, include: { evidence: true },
    })
    const correctionContext = transactionContext(randomUUID())
    const knowledge = new KnowledgeStore()
    const currentA = await appTransaction(correctionContext, (tx) => knowledge.get(tx, aiA.entryId))
    const revisedA = await appTransaction(correctionContext, (tx) => knowledge.revise(tx, correctionContext, {
      id: aiA.entryId,
      version: currentA!.version,
      title: 'Controlled tolerance',
      body: 'The controlled dimension tolerance is ±0.02 mm.',
      evidenceIds: [aiA.evidence[0]!.id],
    }))
    const event = await admin.systemEvent.findFirstOrThrow({ where: {
      tenantId, aggregateId: aiA.entryId, resourceVersion: revisedA.version, name: 'knowledge.updated',
    } })
    const projected = await projectCorrection(gateway, event)

    const productB = await seedParseTask(
      'Hindsight precision recliner gear B',
      'Drawing B: controlled dimension tolerance ±0.03 mm.',
    )
    const pack = await runtime.prepare({
      tenantId, agentId: CORE_AGENTS.xiwei.id, actorId, requestId: productB.jobId, taskId: productB.jobId,
      entity: { type: 'product', id: productB.productId },
      goal: 'Extract evidence-grounded product knowledge from the current product document.',
      query: 'precision recliner gear tolerance',
    })
    expect(pack.memories).toEqual(expect.arrayContaining([expect.objectContaining({
      sourceRecordId: projected.memoryId,
      sourceEventId: event.eventId,
    })]))
    const result = await processor(runtime, adaptiveLlm()).execute(
      { parseJobId: productB.parseJobId }, processorContext(productB.jobId),
    )
    expect(result.decisionTrace).toEqual([expect.objectContaining({
      appliedMemoryIds: [projected.memoryId],
      evidenceSegmentIds: ['segment-000001'],
      outcome: 'CONFIRMED',
    })])
    const version = await admin.knowledgeVersion.findFirstOrThrow({
      where: { sourceParseJobId: productB.parseJobId }, include: { evidence: true },
    })
    expect(version.body).toContain('±0.03 mm')
    expect(version.body).not.toContain('±0.02 mm')
    expect(version.evidence.every(({ productFileId }) => productFileId === productB.productFileId)).toBe(true)

    await gateway.invalidate({
      tenantId, agentId: CORE_AGENTS.xiwei.id, actorKind: 'LONG_LIVED', actorId, requestId: randomUUID(),
    }, { memoryId: projected.memoryId, reason: 'Hindsight E2E counterfactual' })
    const afterInvalidation = await runtime.prepare({
      tenantId, agentId: CORE_AGENTS.xiwei.id, actorId, requestId: randomUUID(),
      entity: { type: 'product', id: productB.productId },
      goal: 'Extract evidence-grounded product knowledge.', query: 'precision recliner gear tolerance',
    })
    expect(afterInvalidation.memories.some(({ sourceRecordId }) => sourceRecordId === projected.memoryId)).toBe(false)
  }, 300_000)

  function memoryGateway() {
    return new DefaultMemoryGateway({
      repository: new PrismaMemoryRepository(),
      engine,
      router: new MemoryBankRouter(),
      businessFacts: new PrismaBusinessFactSource(),
    })
  }

  async function createTenant(prefix: string): Promise<string> {
    return (await admin.tenant.create({ data: {
      slug: `${prefix}-${randomUUID()}`, name: prefix, createdById: actorId,
    } })).id
  }

  function memoryRegistration() {
    const data = new PrismaKnowledgeMemoryData(CORE_AGENTS.xiwei.id, worker)
    const authority = new KnowledgeEvidenceAuthority(data)
    const declared = createXiweiMemoryRegistration(data)
    const registry = new AgentMemoryRegistry([
      declared,
    ], [authority.authorityId, 'run-journal-evidence'])
    return {
      data,
      authority,
      registration: registry.get(CORE_AGENTS.xiwei.id),
      registry,
    }
  }

  function createMemoryRuntime(gateway: DefaultMemoryGateway, globalBankSeed?: string) {
    const { registry, registration } = memoryRegistration()
    return new AgentMemoryRuntime({
      registry,
      gatewayFor: () => ({
        gateway,
        router: new ProfileScopedMemoryBankRouter(registration.profile, globalBankSeed),
      }),
      onError: vi.fn(),
      onTelemetry: vi.fn(),
    })
  }

  async function projectCorrection(
    gateway: DefaultMemoryGateway,
    stored: Awaited<ReturnType<DatabaseClient['systemEvent']['findFirstOrThrow']>>,
  ) {
    const { authority, registration } = memoryRegistration()
    const receipts = new PrismaAgentMemoryReceipts(`xiwei-e2e-${randomUUID()}`, worker)
    const event: UnifiedSystemEvent = {
      tenantId,
      eventId: stored.eventId,
      actorId: stored.actorId ?? actorId,
      occurredAt: stored.occurredAt,
      name: stored.name,
      aggregateType: stored.aggregateType,
      aggregateId: stored.aggregateId,
      publicPayload: isRecord(stored.publicPayload) ? stored.publicPayload : {},
    }
    const result = await new AgentMemoryEventProjector({
      ...receipts.projectorDependencies(),
      gateway,
      authorities: { get: () => authority },
      onTelemetry: vi.fn(),
    }).project(registration, registration.eventAdapters[0]!, event)
    expect(result).toMatchObject({ enumerated: 1, completed: 1, failed: 0 })
    const receipt = await admin.agentMemoryEventProjection.findFirstOrThrow({ where: {
      tenantId, sourceEventId: stored.eventId, agentId: CORE_AGENTS.xiwei.id,
      admissionRuleId: 'human-knowledge-correction',
    } })
    expect(receipt.status).toBe('COMPLETED')
    if (!receipt.memoryRecordId) throw new Error('projection did not persist memory id')
    return { memoryId: receipt.memoryRecordId }
  }

  function processor(memoryRuntime: AgentMemoryRuntime, llm: LlmProvider, runPipeline?: AgentRunPipeline) {
    return new ProductParseProcessor({
      storage: {
        getObject: vi.fn(async ({ key }: { key: string }) => {
          const text = documents.get(key)
          if (!text) throw new Error('missing test document')
          return new ReadableStream<Uint8Array>({ start(controller) {
            controller.enqueue(encoder.encode(text))
            controller.close()
          } })
        }),
      } as unknown as ObjectStorageProvider,
      extractors: new DocumentExtractorRegistry(),
      llm,
      memoryRuntime,
      ...(runPipeline ? { runPipeline } : {}),
      runTransaction: workerTransaction,
    })
  }

  function invalidEvidenceLlm(): LlmProvider {
    return {
      completeStructured: vi.fn(async (input) => ({
        value: input.parse({
          entries: [{ dimension: 'FACTS', title: 'Unsupported value', body: 'Tolerance is ±0.01 mm.',
            confidence: 90, evidence: [{ segmentId: 'segment-999999', confidence: 90 }] }],
          decisionTrace: [],
        }),
        usage: { inputTokens: 50, outputTokens: 20 },
      })),
    }
  }

  function adaptiveLlm(): LlmProvider {
    return {
      completeStructured: vi.fn(async (input) => {
        const payload = JSON.parse(input.messages[1]!.content) as {
          currentEvidenceSegments: Array<{ id: string; text: string }>
          historicalExperienceGuidance: Array<{ memoryId: string }>
        }
        const learned = payload.historicalExperienceGuidance.length > 0
        const current = payload.currentEvidenceSegments[0]!
        const tolerance = current.text.match(/±\s*\d+(?:\.\d+)?\s*mm/u)?.[0]?.replace(/\s+/gu, ' ')
        const value = {
          entries: [{
            dimension: 'FACTS',
            title: learned ? 'Controlled tolerance' : 'Tolerance',
            body: learned && tolerance
              ? `The controlled dimension tolerance is ${tolerance}.`
              : 'Default tolerance applies.',
            confidence: learned ? 97 : 65,
            evidence: [{ segmentId: current.id, confidence: learned ? 99 : 70 }],
          }],
          decisionTrace: learned ? [{
            kind: 'TOLERANCE_EVIDENCE_CONFIRMATION',
            field: 'controlled dimension tolerance',
            appliedMemoryIds: payload.historicalExperienceGuidance.map(({ memoryId }) => memoryId),
            evidenceSegmentIds: [current.id],
            outcome: tolerance ? 'CONFIRMED' : 'UNCONFIRMED',
          }] : [],
        }
        return { value: input.parse(value), usage: { inputTokens: 100, outputTokens: 100 } }
      }),
    }
  }

  const documents = new Map<string, string>()
  async function seedParseTask(name: string, document: string) {
    const product = await admin.product.create({ data: {
      tenantId, name, description: 'Fineblanked controlled-dimension precision gear',
      createdById: actorId, updatedById: actorId,
    } })
    const objectKey = `tenants/${tenantId}/xiwei-e2e/${randomUUID()}.txt`
    documents.set(objectKey, document)
    const productFileId = randomUUID()
    const upload = await admin.fileUpload.create({ data: {
      tenantId, providerKey: 's3', providerUploadId: randomUUID(), objectKey,
      originalName: 'drawing.txt', declaredMimeType: 'text/plain', declaredSize: BigInt(document.length),
      detectedMimeType: 'text/plain', verifiedSize: BigInt(document.length),
      sha256: createHash('sha256').update(document).digest('hex'), status: 'COMPLETED',
      partSize: 5_242_880n, partCount: 1, expiresAt: new Date(Date.now() + 60_000),
      completedAt: new Date(), consumedAt: new Date(), consumerType: 'PRODUCT_FILE',
      consumerId: productFileId, createdById: actorId,
    } })
    const file = await admin.productFile.create({ data: {
      id: productFileId, tenantId, productId: product.id, uploadId: upload.id, objectKey,
      originalName: upload.originalName, mimeType: 'text/plain', size: BigInt(document.length),
      sha256: upload.sha256!, kind: 'DOCUMENT', status: 'READY', createdById: actorId,
    } })
    const job = await admin.backgroundJob.create({ data: {
      tenantId, type: 'product.parse.v1', businessKey: `xiwei-e2e:${randomUUID()}`,
      status: 'RUNNING', attemptCount: 1, requestedById: actorId, requestId: randomUUID(),
      input: { parseJobId: randomUUID() },
    } })
    const parseJob = await admin.parseJob.create({ data: {
      tenantId, productId: product.id, productFileId: file.id, backgroundJobId: job.id,
      pipelineVersion: `xiwei-memory-e2e-${randomUUID()}`, requestedById: actorId,
    } })
    return { productId: product.id, productFileId: file.id, jobId: job.id, parseJobId: parseJob.id }
  }

  function processorContext(jobId: string) {
    return {
      tenantId, jobId, generation: 0, attemptNumber: 1, maxAttempts: 3,
      signal: new AbortController().signal,
      reportProgress: vi.fn(async () => undefined),
    }
  }

  function transactionContext(requestId: string): TenantTransactionContext {
    return { tenantId, actorId, requestId }
  }

  function workerTransaction<T>(context: TenantTransactionContext, callback: (tx: Prisma.TransactionClient) => Promise<T>) {
    return transaction(worker, context, callback)
  }

  function appTransaction<T>(context: TenantTransactionContext, callback: (tx: Prisma.TransactionClient) => Promise<T>) {
    return transaction(app, context, callback)
  }
})

function transaction<T>(
  database: DatabaseClient,
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return database.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
    return callback(tx)
  })
}

class PersistentMemoryEngine implements MemoryEngine {
  private readonly items = new Map<string, EngineRecallItem[]>()

  async ensureBank(): Promise<void> {}

  async retainExperience(input: Readonly<{
    bank: MemoryBank
    documentId: string
    content: string
  }>): Promise<{ externalMemoryIds: readonly string[] }> {
    const id = `remote-${input.documentId}`
    const values = this.items.get(input.bank.bankId) ?? []
    values.push({ id, text: input.content, type: 'experience', sourceFactIds: [], score: 0.99 })
    this.items.set(input.bank.bankId, values)
    return { externalMemoryIds: [id] }
  }

  async recall(input: Readonly<{ bank: MemoryBank }>): Promise<readonly EngineRecallItem[]> {
    return this.items.get(input.bank.bankId) ?? []
  }

  async invalidate(bank: MemoryBank, externalMemoryIds: readonly string[]): Promise<void> {
    const invalid = new Set(externalMemoryIds)
    this.items.set(bank.bankId, (this.items.get(bank.bankId) ?? []).filter(({ id }) => !invalid.has(id)))
  }

  async consolidate(): Promise<void> {}
}

function proxyFetch(proxyUrl: string): typeof fetch {
  const dispatcher = new ProxyAgent(proxyUrl)
  return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    undiciFetch(input as Parameters<typeof undiciFetch>[0], {
      ...init,
      dispatcher,
    } as Parameters<typeof undiciFetch>[1])) as typeof fetch
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
