import { createHash, randomUUID } from 'node:crypto'

import {
  createDatabaseClient,
  KnowledgeStore,
  type DatabaseClient,
  type Prisma,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import type { MemoryGateway } from '@aivoya/memory'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { AgentMemoryEventProjector } from './agent-memory-event-projector.js'
import { KnowledgeEvidenceAuthority } from './knowledge-evidence-authority.js'
import { AgentMemoryRegistry } from './memory-profile-registry.js'
import { PrismaAgentMemoryReceipts, PrismaKnowledgeMemoryData } from './prisma-agent-memory-infrastructure.js'
import { createXiweiMemoryRegistration } from './xiwei-memory-registration.js'

describe('registered Agent correction Event projection', () => {
  let admin: DatabaseClient
  let app: DatabaseClient
  let worker: DatabaseClient
  let actorId: string
  let tenantId: string

  beforeAll(async () => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    app = createDatabaseClient(fixture.urls.app)
    worker = createDatabaseClient(fixture.urls.worker)
    const actor = await admin.user.create({ data: {
      emailNormalized: `xiwei-projector-${randomUUID()}@aivoya.local`,
      displayName: 'Xiwei Projector',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `xiwei-projector-${randomUUID()}`,
      name: 'Xiwei Projector',
      createdById: actorId,
    } })).id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), app.$disconnect(), worker.$disconnect()]))

  it('loads canonical correction provenance and projects duplicate delivery once', async () => {
    const source = await seedAiKnowledge()
    const knowledge = new KnowledgeStore()
    const requestId = randomUUID()
    const transactionContext = { tenantId, actorId, requestId }
    const current = await app.$transaction(async (tx) => {
      await setContext(tx, transactionContext)
      return knowledge.get(tx, source.entryId)
    })
    const revised = await app.$transaction(async (tx) => {
      await setContext(tx, transactionContext)
      return knowledge.revise(tx, transactionContext, {
        id: source.entryId,
        version: current!.version,
        title: 'Controlled tolerance',
        body: 'The controlled dimension tolerance is ±0.02 mm.',
        evidenceIds: [source.evidenceId],
      })
    })
    const event = await admin.systemEvent.findFirstOrThrow({ where: {
      tenantId, aggregateId: source.entryId, resourceVersion: revised.version,
    } })
    const memoryId = randomUUID()
    const gateway = {
      record_experience: vi.fn(async () => ({ id: memoryId, state: 'ACTIVE' as const, deduplicated: false })),
    } as unknown as Pick<MemoryGateway, 'record_experience'> & { record_experience: ReturnType<typeof vi.fn> }
    const data = new PrismaKnowledgeMemoryData('xiwei', worker)
    const authority = new KnowledgeEvidenceAuthority(data)
    const registration = new AgentMemoryRegistry(
      [createXiweiMemoryRegistration(data)], [authority.authorityId, 'run-journal-evidence'],
    ).get('xiwei')
    const receipts = new PrismaAgentMemoryReceipts('integration-worker', worker)
    const projector = new AgentMemoryEventProjector({
      ...receipts.projectorDependencies(),
      gateway,
      authorities: { get: () => authority },
      onTelemetry: vi.fn(),
    })
    const input = {
      tenantId,
      eventId: event.eventId,
      actorId: event.actorId ?? actorId,
      occurredAt: event.occurredAt,
      name: event.name,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      publicPayload: isRecord(event.publicPayload) ? event.publicPayload : {},
    }

    await expect(projector.project(registration, registration.eventAdapters[0]!, input))
      .resolves.toMatchObject({ enumerated: 1, completed: 1, failed: 0 })
    await expect(projector.project(registration, registration.eventAdapters[0]!, input))
      .resolves.toMatchObject({ enumerated: 1, completed: 1, failed: 0 })

    expect(gateway.record_experience).toHaveBeenCalledOnce()
    const experience = gateway.record_experience.mock.calls[0]![1]
    expect(experience.sourceEventId).toBe(event.eventId)
    expect(experience.evidenceRefs).toEqual([expect.stringMatching(/^knowledge-evidence:/u)])
    expect(experience.metadata).toMatchObject({
      productId: source.productId,
      beforeVersionId: source.versionId,
      afterVersionId: revised.currentVersion.id,
      memoryProfileVersion: registration.profile.profileVersion,
      memoryTuningVersion: registration.tuning.tuningVersion,
      memoryAdapterVersion: '1.0.0',
      memoryAdmissionRuleId: 'human-knowledge-correction',
      memoryEvidenceAuthorityId: 'knowledge-evidence',
    })
    expect(experience.content).not.toContain('±0.02 mm')
    await expect(admin.agentMemoryEventEvaluation.findFirstOrThrow({ where: {
      tenantId, sourceEventId: event.eventId, agentId: 'xiwei', adapterId: 'knowledge-correction',
    } })).resolves.toMatchObject({ status: 'ENUMERATED', candidateCount: 1 })
    await expect(admin.agentMemoryEventProjection.findFirstOrThrow({ where: {
      tenantId, sourceEventId: event.eventId, agentId: 'xiwei',
      admissionRuleId: 'human-knowledge-correction',
    } })).resolves.toMatchObject({
      status: 'COMPLETED', memoryRecordId: memoryId,
      profileVersion: registration.profile.profileVersion,
      tuningVersion: registration.tuning.tuningVersion,
      importanceThreshold: registration.tuning.importanceThreshold,
    })
  })

  async function seedAiKnowledge() {
    const product = await admin.product.create({ data: {
      tenantId,
      name: 'Precision recliner gear',
      description: 'Fineblanked controlled-dimension automotive component',
      createdById: actorId,
      updatedById: actorId,
    } })
    const upload = await admin.fileUpload.create({ data: {
      tenantId,
      providerKey: 's3',
      providerUploadId: randomUUID(),
      objectKey: `tenants/${tenantId}/xiwei/${randomUUID()}.pdf`,
      originalName: 'drawing.pdf',
      declaredMimeType: 'application/pdf', declaredSize: 20n,
      detectedMimeType: 'application/pdf', verifiedSize: 20n,
      sha256: 'a'.repeat(64), status: 'COMPLETED',
      partSize: 5_242_880n, partCount: 1,
      expiresAt: new Date(Date.now() + 60_000), completedAt: new Date(), createdById: actorId,
    } })
    const file = await admin.productFile.create({ data: {
      tenantId, productId: product.id, uploadId: upload.id, objectKey: upload.objectKey,
      originalName: upload.originalName, mimeType: 'application/pdf', size: 20n,
      sha256: upload.sha256!, kind: 'DOCUMENT', status: 'PARSED', createdById: actorId,
    } })
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId, productId: product.id, dimension: 'FACTS', currentVersionNumber: 1,
      createdById: actorId, updatedById: actorId,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId, entryId: entry.id, versionNumber: 1,
      title: 'Tolerance', body: 'Default tolerance applies.', confidence: 85,
      origin: 'AI_EXTRACTED', createdById: actorId,
    } })
    const excerpt = 'Drawing note: controlled dimension tolerance ±0.02 mm.'
    const evidence = await admin.knowledgeEvidence.create({ data: {
      tenantId, knowledgeVersionId: version.id, productFileId: file.id,
      locatorType: 'PAGE', pageNumber: 4, excerpt,
      excerptSha256: createHash('sha256').update(excerpt).digest('hex'), confidence: 99,
    } })
    return { productId: product.id, entryId: entry.id, versionId: version.id, evidenceId: evidence.id }
  }
})

async function setContext(
  tx: Prisma.TransactionClient,
  context: { tenantId: string; actorId: string; requestId: string },
) {
  await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
  await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
  await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
