import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import { EventStore } from '../events/event-store.js'
import type { Prisma, PrismaClient } from '../generated/prisma/client.js'
import { JobStore } from '../jobs/job-store.js'
import { OutboxStore } from '../outbox/outbox-store.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { GenerationStore, GenerationStoreError } from './generation-store.js'

const outboxConfig = {
  batchSize: 100,
  leaseMs: 30_000,
  maxAttempts: 20,
  maxAgeMs: 86_400_000,
  maxDelayMs: 300_000,
}

describe('generation store', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  const store = new GenerationStore(new JobStore(new OutboxStore(outboxConfig), new EventStore()))
  let context: TenantTransactionContext

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `generation-${randomUUID()}@aivoya.local`, displayName: 'Generation Actor',
    } })
    const tenant = await admin.tenant.create({ data: {
      slug: `generation-${randomUUID()}`, name: 'Generation', createdById: actor.id,
    } })
    context = { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() }
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('atomically creates and deduplicates a pending generation job', async () => {
    const jobId = randomUUID()
    const generationRecordId = randomUUID()
    const input = pendingInput(jobId, generationRecordId)
    let beforeCreateCalls = 0

    const results = await Promise.all(Array.from({ length: 20 }, () => withTenantTransaction(context, (tx) =>
      store.createPending(tx, input, async () => { beforeCreateCalls += 1 }))))

    expect(results.filter(({ created }) => created)).toHaveLength(1)
    expect(new Set(results.map(({ job }) => job.id))).toEqual(new Set([jobId]))
    expect(new Set(results.map(({ record }) => record.id))).toEqual(new Set([generationRecordId]))
    expect(beforeCreateCalls).toBe(1)
    const state = await withTenantTransaction(context, async (tx) => ({
      records: await tx.generationRecord.findMany(),
      jobs: await tx.backgroundJob.findMany({ where: { type: 'content.generate-text.v1' } }),
      outbox: await tx.outboxEvent.findMany({ where: { backgroundJobId: jobId } }),
      events: await tx.systemEvent.findMany({ where: { aggregateId: jobId } }),
    }))
    expect(state.records).toEqual([expect.objectContaining({
      id: generationRecordId, status: 'PENDING', reservedUnits: 1n,
      requestSnapshot: expect.objectContaining({ productId: expect.any(String), purpose: 'EMAIL' }),
      providerKey: null, model: null, responseSnapshot: null,
    })])
    expect(state.jobs).toEqual([expect.objectContaining({
      id: jobId, input: { generationRecordId }, status: 'ACCEPTED',
    })])
    expect(state.outbox).toHaveLength(1)
    expect(state.events).toHaveLength(1)
  })

  it('rolls back the job, record, outbox, and event when acceptance work fails', async () => {
    const jobId = randomUUID()
    const generationRecordId = randomUUID()

    await expect(withTenantTransaction(context, (tx) => store.createPending(
      tx,
      pendingInput(jobId, generationRecordId),
      async () => { throw new Error('quota unavailable') },
    ))).rejects.toThrow('quota unavailable')

    const state = await admin.$transaction(async (tx) => ({
      job: await tx.backgroundJob.findUnique({ where: { id: jobId } }),
      record: await tx.generationRecord.findUnique({ where: { id: generationRecordId } }),
      outbox: await tx.outboxEvent.findMany({ where: { backgroundJobId: jobId } }),
      events: await tx.systemEvent.findMany({ where: { aggregateId: jobId } }),
    }))
    expect(state).toEqual({ job: null, record: null, outbox: [], events: [] })
  })

  it('freezes ordered knowledge inputs exactly once and rejects a different replay', async () => {
    const { productId, factVersionId, benefitVersionId } = await seedGenerationKnowledge(admin, context)
    const generation = await withTenantTransaction(context, (tx) => store.createPending(
      tx, pendingInput(randomUUID(), randomUUID(), productId),
    ))
    const ordered = [factVersionId, benefitVersionId]

    const concurrent = await Promise.all(Array.from({ length: 20 }, () => withTenantTransaction(context, (tx) =>
      store.freezeInputs(tx, { generationRecordId: generation.record.id, knowledgeVersionIds: ordered }))))
    const first = concurrent[0]!
    const replay = await withTenantTransaction(context, (tx) => store.freezeInputs(tx, {
      generationRecordId: generation.record.id, knowledgeVersionIds: ordered,
    }))

    expect(first.map(({ knowledgeVersionId, ordinal }) => ({ knowledgeVersionId, ordinal }))).toEqual([
      { knowledgeVersionId: factVersionId, ordinal: 0 },
      { knowledgeVersionId: benefitVersionId, ordinal: 1 },
    ])
    expect(replay).toEqual(first)
    expect(concurrent.every((inputs) => inputs.length === 2)).toBe(true)
    expect(await admin.generationInput.count({ where: { generationRecordId: generation.record.id } })).toBe(2)
    await expect(withTenantTransaction(context, (tx) => store.freezeInputs(tx, {
      generationRecordId: generation.record.id, knowledgeVersionIds: [...ordered].reverse(),
    }))).rejects.toEqual(expect.objectContaining<Partial<GenerationStoreError>>({ code: 'GENERATION_INPUT_CONFLICT' }))
    await expect(withTenantTransaction(context, (tx) => store.freezeInputs(tx, {
      generationRecordId: generation.record.id, knowledgeVersionIds: [randomUUID()],
    }))).rejects.toEqual(expect.objectContaining<Partial<GenerationStoreError>>({ code: 'GENERATION_INPUT_CONFLICT' }))
  })

  it('fences processing state changes by current background-job generation', async () => {
    const generation = await withTenantTransaction(context, (tx) => store.createPending(
      tx, pendingInput(randomUUID(), randomUUID()),
    ))
    await admin.backgroundJob.update({ where: { id: generation.job.id }, data: { status: 'RUNNING' } })

    const running = await runtimeTransaction(worker, context, async (tx) => store.beginProcessing(tx, {
      generationRecordId: generation.record.id,
      generation: 0,
      providerKey: 'structured-test',
      model: 'test-model',
      startedAt: new Date(),
    }))
    expect(running).toMatchObject({ status: 'RUNNING', providerKey: 'structured-test', model: 'test-model' })

    const failed = await runtimeTransaction(worker, context, (tx) => store.finishProcessing(tx, {
      generationRecordId: generation.record.id,
      generation: 0,
      outcome: 'FAILED',
      errorCode: 'GENERATION_OUTPUT_INVALID',
      inputTokens: 17,
      outputTokens: 4,
      settledUnits: 0n,
      completedAt: new Date(),
    }))
    expect(failed).toMatchObject({ status: 'FAILED', inputTokens: 17, outputTokens: 4 })

    await admin.backgroundJob.update({ where: { id: generation.job.id }, data: { generation: 1 } })
    const retried = await runtimeTransaction(worker, context, (tx) => store.beginProcessing(tx, {
      generationRecordId: generation.record.id,
      generation: 1,
      providerKey: 'structured-test',
      model: 'test-model',
      startedAt: new Date(),
    }))
    expect(retried).toMatchObject({
      status: 'RUNNING', inputTokens: null, outputTokens: null, settledUnits: null,
      completedAt: null, errorCode: null,
    })
    await expect(runtimeTransaction(worker, context, (tx) => store.finishProcessing(tx, {
      generationRecordId: generation.record.id,
      generation: 0,
      outcome: 'FAILED',
      errorCode: 'LLM_TIMEOUT',
      settledUnits: 0n,
      completedAt: new Date(),
    }))).rejects.toEqual(expect.objectContaining<Partial<GenerationStoreError>>({ code: 'GENERATION_FENCE_LOST' }))
  })

  it('grants the worker the complete Aivo operation tuple and fences it to one RUNNING transition', async () => {
    const columns = [
      'provider_operation_id',
      'provider_request_key_hash',
      'provider_request_fingerprint',
      'provider_profile_version',
    ]
    const privileges = await admin.$queryRaw<Array<{ columnName: string; workerUpdate: boolean; appUpdate: boolean }>>`
      SELECT
        column_name AS "columnName",
        has_column_privilege('aivoya_worker', 'generation_records', column_name, 'UPDATE') AS "workerUpdate",
        has_column_privilege('aivoya_app', 'generation_records', column_name, 'UPDATE') AS "appUpdate"
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'generation_records'
        AND column_name IN (
          'provider_operation_id',
          'provider_request_key_hash',
          'provider_request_fingerprint',
          'provider_profile_version'
        )
      ORDER BY column_name
    `
    expect(privileges.map(({ columnName }) => columnName)).toEqual(columns.toSorted())
    expect(privileges.every(({ workerUpdate, appUpdate }) => workerUpdate && !appUpdate)).toBe(true)

    const generation = await withTenantTransaction(context, (tx) => store.createPending(
      tx, pendingInput(randomUUID(), randomUUID()),
    ))
    await admin.backgroundJob.update({ where: { id: generation.job.id }, data: { status: 'RUNNING' } })
    await runtimeTransaction(worker, context, (tx) => store.beginProcessing(tx, {
      generationRecordId: generation.record.id,
      generation: 0,
      providerKey: 'aivo-public-api',
      model: 'factory-tour-aivo-storyboard/1',
      startedAt: new Date(),
    }))
    const tuple = {
      providerOperationId: 'aivo-operation-1',
      providerRequestKeyHash: 'a'.repeat(64),
      providerRequestFingerprint: 'b'.repeat(64),
      providerProfileVersion: 'factory-tour-aivo-storyboard/1',
    }
    await expect(runtimeTransaction(worker, context, (tx) => tx.generationRecord.update({
      where: { id: generation.record.id },
      data: tuple,
    }))).resolves.toMatchObject(tuple)
    await expect(runtimeTransaction(worker, context, (tx) => tx.generationRecord.update({
      where: { id: generation.record.id },
      data: { providerOperationId: 'aivo-operation-2' },
    }))).rejects.toMatchObject({ meta: { driverAdapterError: { cause: { code: '55000' } } } })
    await expect(runtimeTransaction(worker, context, (tx) => tx.generationRecord.update({
      where: { id: generation.record.id },
      data: {
        providerOperationId: null,
        providerRequestKeyHash: null,
        providerRequestFingerprint: null,
        providerProfileVersion: null,
      },
    }))).rejects.toMatchObject({ meta: { driverAdapterError: { cause: { code: '55000' } } } })
  })

  function pendingInput(jobId: string, generationRecordId: string, productId = randomUUID()) {
    return {
      ...context,
      jobId,
      generationRecordId,
      correlationId: randomUUID(),
      businessKey: `content-generate:${generationRecordId}`,
      purpose: 'EMAIL' as const,
      promptTemplateKey: 'evidence_bound_text_generation',
      promptTemplateVersion: '1.0.0',
      requestHash: 'b'.repeat(64),
      requestSnapshot: {
        productId, purpose: 'EMAIL', channel: 'EMAIL', market: 'DE', language: 'en',
        targetRole: 'Buyer', tone: 'Professional',
      },
      reservedUnits: 1n,
      maxAttempts: 5,
    }
  }
})

async function runtimeTransaction<T>(
  client: DatabaseClient,
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
    return callback(tx)
  })
}

async function seedGenerationKnowledge(admin: PrismaClient, context: TenantTransactionContext) {
  const product = await admin.product.create({ data: {
    tenantId: context.tenantId, name: `Product ${randomUUID()}`,
    createdById: context.actorId, updatedById: context.actorId,
  } })
  const upload = await admin.fileUpload.create({ data: {
    tenantId: context.tenantId, providerKey: 'test', providerUploadId: randomUUID(),
    objectKey: `tenants/${context.tenantId}/knowledge/${randomUUID()}`, originalName: 'source.pdf',
    declaredMimeType: 'application/pdf', declaredSize: 10n, detectedMimeType: 'application/pdf',
    verifiedSize: 10n, sha256: 'c'.repeat(64), status: 'COMPLETED', partSize: 5_242_880n,
    partCount: 1, expiresAt: new Date(Date.now() + 60_000), completedAt: new Date(), createdById: context.actorId,
  } })
  const file = await admin.productFile.create({ data: {
    tenantId: context.tenantId, productId: product.id, uploadId: upload.id, objectKey: upload.objectKey,
    originalName: upload.originalName, mimeType: upload.detectedMimeType!, size: upload.verifiedSize!,
    sha256: upload.sha256!, kind: 'DOCUMENT', createdById: context.actorId,
  } })
  async function entry(dimension: 'FACTS' | 'BENEFITS') {
    const knowledge = await admin.knowledgeEntry.create({ data: {
      tenantId: context.tenantId, productId: product.id, dimension, currentVersionNumber: 1,
      createdById: context.actorId, updatedById: context.actorId,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId: context.tenantId, entryId: knowledge.id, versionNumber: 1, title: dimension,
      body: `${dimension} evidence`, confidence: 90, origin: 'HUMAN_REVISED', createdById: context.actorId,
    } })
    await admin.knowledgeEvidence.create({ data: {
      tenantId: context.tenantId, knowledgeVersionId: version.id, productFileId: file.id,
      locatorType: 'PAGE', pageNumber: 1, excerpt: `${dimension} source`, excerptSha256: 'd'.repeat(64), confidence: 90,
    } })
    return version.id
  }
  return { productId: product.id, factVersionId: await entry('FACTS'), benefitVersionId: await entry('BENEFITS') }
}
