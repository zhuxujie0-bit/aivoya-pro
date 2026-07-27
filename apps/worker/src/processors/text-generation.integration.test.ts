import { createHash, randomUUID } from 'node:crypto'

import {
  AssetStore,
  AuditService,
  createDatabaseClient,
  EventStore,
  GenerationStore,
  JobStore,
  OutboxStore,
  type DatabaseClient,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { LlmProviderError, type LlmProvider } from '@aivoya/provider-sdk'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { TextGenerationProcessor } from './text-generation.processor.js'

describe('TextGenerationProcessor database integration', () => {
  let admin: DatabaseClient
  let worker: DatabaseClient
  let tenantId: string
  let actorId: string

  beforeAll(async () => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    worker = createDatabaseClient(fixture.urls.worker)
    const actor = await admin.user.create({ data: {
      emailNormalized: `text-generation-${randomUUID()}@aivoya.local`, displayName: 'Generation worker actor',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `text-generation-${randomUUID()}`, name: 'Generation worker tenant', createdById: actorId,
    } })).id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('freezes provenance and recovers one committed draft under duplicate delivery', async () => {
    const source = await seedSource()
    const llm = successfulLlm(source.knowledgeVersionIds)
    const processor = processorFor(llm)
    const progress: number[] = []

    const first = await processor.execute(
      { generationRecordId: source.generationRecordId },
      context(source.jobId, 1, progress),
    )
    const recovered = await processor.execute(
      { generationRecordId: source.generationRecordId },
      context(source.jobId, 1, []),
    )

    expect(first).toEqual(recovered)
    expect(progress).toEqual([10, 25, 40, 60, 80, 95])
    expect(llm.completeStructured).toHaveBeenCalledOnce()
    await expect(admin.generationInput.findMany({
      where: { generationRecordId: source.generationRecordId }, orderBy: { ordinal: 'asc' },
    })).resolves.toEqual(source.knowledgeVersionIds.map((knowledgeVersionId, ordinal) =>
      expect.objectContaining({ knowledgeVersionId, ordinal })))
    const linked = await admin.contentAssetVersion.findUniqueOrThrow({
      where: { tenantId_generationRecordId: { tenantId, generationRecordId: source.generationRecordId } },
    })
    expect(linked).toMatchObject({ versionNumber: 1, body: generatedBody(), generationRecordId: source.generationRecordId })
    await expect(admin.contentAssetVersion.count({ where: { generationRecordId: source.generationRecordId } }))
      .resolves.toBe(1)
    await expect(admin.generationRecord.findUniqueOrThrow({ where: { id: source.generationRecordId } }))
      .resolves.toMatchObject({
        status: 'SUCCEEDED', providerKey: 'openai-compatible', model: 'integration-model',
        inputTokens: 21, outputTokens: 8, settledUnits: 1n,
        responseSnapshot: { body: generatedBody(), citations: source.knowledgeVersionIds },
      })
    await expect(admin.auditEvent.count({
      where: { tenantId, resourceId: linked.assetId, action: 'CONTENT_ASSET_GENERATED' },
    })).resolves.toBe(1)
    await expect(admin.systemEvent.count({
      where: { tenantId, aggregateId: linked.assetId, name: 'asset.created' },
    })).resolves.toBe(1)
  })

  it('reuses frozen knowledge and original startedAt after a retryable provider timeout', async () => {
    const source = await seedSource()
    const timeout: LlmProvider = {
      completeStructured: vi.fn(async () => { throw new LlmProviderError('LLM_TIMEOUT', true) }),
    }
    const first = processorFor(timeout)
    await expect(first.execute(
      { generationRecordId: source.generationRecordId }, context(source.jobId, 1, []),
    )).rejects.toMatchObject({ code: 'LLM_TIMEOUT', retryable: true })
    const failed = await admin.generationRecord.findUniqueOrThrow({ where: { id: source.generationRecordId } })
    expect(failed).toMatchObject({ status: 'FAILED', errorCode: 'LLM_TIMEOUT', settledUnits: 0n })
    expect(failed.startedAt).not.toBeNull()

    const factEntry = await admin.knowledgeVersion.findUniqueOrThrow({
      where: { id: source.knowledgeVersionIds[0] }, select: { entryId: true },
    })
    const newVersion = await admin.knowledgeVersion.create({ data: {
      tenantId, entryId: factEntry.entryId, versionNumber: 2, title: 'Changed after first attempt',
      body: 'A newer current fact must not replace frozen provenance.', confidence: 90,
      origin: 'HUMAN_REVISED', createdById: actorId,
    } })
    await admin.knowledgeEntry.update({
      where: { id: factEntry.entryId }, data: { currentVersionNumber: 2, version: { increment: 1 } },
    })
    await admin.backgroundJob.update({
      where: { id: source.jobId }, data: { status: 'RUNNING', attemptCount: 2 },
    })
    const llm = successfulLlm(source.knowledgeVersionIds)
    await processorFor(llm).execute(
      { generationRecordId: source.generationRecordId }, context(source.jobId, 2, []),
    )

    const prompt = llm.completeStructured.mock.calls[0]![0]
    expect(JSON.stringify(prompt.messages)).toContain(source.knowledgeVersionIds[0]!)
    expect(JSON.stringify(prompt.messages)).not.toContain(newVersion.id)
    await expect(admin.generationRecord.findUniqueOrThrow({ where: { id: source.generationRecordId } }))
      .resolves.toMatchObject({ status: 'SUCCEEDED', startedAt: failed.startedAt })
  })

  it('adds exactly one immutable version to an explicit COPY target', async () => {
    const product = await seedProduct()
    const target = await admin.contentAsset.create({ data: {
      tenantId, productId: product.id, kind: 'COPY', currentVersionNumber: 1,
      createdById: actorId, updatedById: actorId,
    } })
    await admin.contentAssetVersion.create({ data: {
      tenantId, assetId: target.id, versionNumber: 1, title: 'Existing target', body: 'Original body',
      createdById: actorId,
    } })
    const source = await seedSource({
      product,
      targetAssetId: target.id,
      targetAssetVersion: target.version,
    })
    const processor = processorFor(successfulLlm(source.knowledgeVersionIds))

    const result = await processor.execute(
      { generationRecordId: source.generationRecordId }, context(source.jobId, 1, []),
    )

    expect(result.payload).toMatchObject({ assetId: target.id, assetVersionNumber: 2 })
    await expect(admin.contentAssetVersion.findMany({
      where: { assetId: target.id }, orderBy: { versionNumber: 'asc' },
    })).resolves.toEqual([
      expect.objectContaining({ versionNumber: 1, body: 'Original body', generationRecordId: null }),
      expect.objectContaining({ versionNumber: 2, body: generatedBody(), generationRecordId: source.generationRecordId }),
    ])
  })

  it('fails without a partial version when the explicit target changes after prepare', async () => {
    const product = await seedProduct()
    const target = await admin.contentAsset.create({ data: {
      tenantId, productId: product.id, kind: 'COPY', currentVersionNumber: 1,
      createdById: actorId, updatedById: actorId,
    } })
    await admin.contentAssetVersion.create({ data: {
      tenantId, assetId: target.id, versionNumber: 1, title: 'Concurrent target', body: 'Original body',
      createdById: actorId,
    } })
    const source = await seedSource({
      product,
      targetAssetId: target.id,
      targetAssetVersion: target.version,
    })
    const llm: LlmProvider = {
      completeStructured: vi.fn(async (input) => {
        await admin.contentAsset.update({
          where: { id: target.id },
          data: { version: { increment: 1 }, updatedById: actorId },
        })
        return {
          value: input.parse({
            body: generatedBody(),
            citations: source.knowledgeVersionIds,
          }),
          usage: { inputTokens: 21, outputTokens: 8 },
        }
      }),
    }

    await expect(processorFor(llm).execute(
      { generationRecordId: source.generationRecordId },
      context(source.jobId, 1, []),
    )).rejects.toMatchObject({ code: 'ASSET_VERSION_CONFLICT', retryable: false })
    await expect(admin.generationRecord.findUniqueOrThrow({
      where: { id: source.generationRecordId },
    })).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'ASSET_VERSION_CONFLICT',
      settledUnits: 0n,
    })
    await expect(admin.contentAssetVersion.findMany({
      where: { assetId: target.id },
    })).resolves.toEqual([
      expect.objectContaining({ versionNumber: 1, generationRecordId: null }),
    ])
  })

  function processorFor(llm: LlmProvider) {
    const events = new EventStore()
    return new TextGenerationProcessor({
      llm,
      providerKey: 'openai-compatible',
      model: 'integration-model',
      generations: new GenerationStore(new JobStore(new OutboxStore({
        batchSize: 10, leaseMs: 30_000, maxAttempts: 3, maxAgeMs: 86_400_000, maxDelayMs: 60_000,
      }), events)),
      assets: new AssetStore(),
      audit: new AuditService(),
      events,
      runTransaction: runWorkerTransaction,
    })
  }

  async function seedSource(options: {
    product?: Awaited<ReturnType<typeof seedProduct>>
    targetAssetId?: string
    targetAssetVersion?: number
  } = {}) {
    const product = options.product ?? await seedProduct()
    const productFile = await seedProductFile(product.id)
    const knowledgeVersionIds = [
      await seedKnowledge(product.id, productFile.id, 'FACTS', 'Verified performance is 20%.'),
      await seedKnowledge(product.id, productFile.id, 'ADVANTAGES', 'This advantage reduces rework.'),
    ]
    const generationRecordId = randomUUID()
    const job = await admin.backgroundJob.create({ data: {
      tenantId,
      type: 'content.generate-text.v1',
      businessKey: `processor-generation:${randomUUID()}`,
      status: 'RUNNING',
      attemptCount: 1,
      maxAttempts: 3,
      requestedById: actorId,
      requestId: randomUUID(),
      input: { generationRecordId },
    } })
    await admin.generationRecord.create({ data: {
      id: generationRecordId,
      tenantId,
      backgroundJobId: job.id,
      purpose: 'VALUE_PROPOSITION',
      promptTemplateKey: 'evidence_bound_text_generation',
      promptTemplateVersion: '1.0.0',
      requestHash: 'a'.repeat(64),
      requestSnapshot: {
        productId: product.id,
        purpose: 'VALUE_PROPOSITION',
        channel: 'GENERAL',
        market: 'CN',
        language: 'zh-CN',
        targetRole: '工程师',
        tone: '专业',
        ...((options.targetAssetId && options.targetAssetVersion) ? {
          targetAssetId: options.targetAssetId,
          targetAssetVersion: options.targetAssetVersion,
        } : {}),
      },
      reservedUnits: 1n,
      createdById: actorId,
    } })
    return { productId: product.id, jobId: job.id, generationRecordId, knowledgeVersionIds }
  }

  async function seedProduct() {
    return admin.product.create({ data: {
      tenantId, name: 'Evidence product', createdById: actorId, updatedById: actorId,
    } })
  }

  async function seedProductFile(productId: string) {
    const fileId = randomUUID()
    const upload = await admin.fileUpload.create({ data: {
      tenantId, providerKey: 's3', providerUploadId: randomUUID(),
      objectKey: `tenants/${tenantId}/uploads/${randomUUID()}/evidence.txt`, originalName: 'evidence.txt',
      declaredMimeType: 'text/plain', declaredSize: 20n, detectedMimeType: 'text/plain',
      verifiedSize: 20n, sha256: 'b'.repeat(64), status: 'COMPLETED', partSize: 5_242_880n,
      partCount: 1, expiresAt: new Date(Date.now() + 60_000), completedAt: new Date(),
      consumedAt: new Date(), consumerType: 'PRODUCT_FILE', consumerId: fileId, createdById: actorId,
    } })
    return admin.productFile.create({ data: {
      id: fileId, tenantId, productId, uploadId: upload.id, objectKey: upload.objectKey,
      originalName: upload.originalName, mimeType: upload.detectedMimeType!, size: upload.verifiedSize!,
      sha256: upload.sha256!, kind: 'DOCUMENT', status: 'PARSED', createdById: actorId,
    } })
  }

  async function seedKnowledge(
    productId: string,
    productFileId: string,
    dimension: 'FACTS' | 'ADVANTAGES',
    body: string,
  ) {
    const entry = await admin.knowledgeEntry.create({ data: {
      tenantId, productId, dimension, currentVersionNumber: 1,
      createdById: actorId, updatedById: actorId,
    } })
    const version = await admin.knowledgeVersion.create({ data: {
      tenantId, entryId: entry.id, versionNumber: 1, title: `${dimension} title`, body,
      confidence: 90, origin: 'HUMAN_REVISED', createdById: actorId,
    } })
    await admin.knowledgeEvidence.create({ data: {
      tenantId, knowledgeVersionId: version.id, productFileId, locatorType: 'WHOLE_FILE',
      excerpt: `${dimension} source`, excerptSha256: createHash('sha256').update(dimension).digest('hex'),
      confidence: 90,
    } })
    return version.id
  }

  function context(jobId: string, attemptNumber: number, progress: number[]) {
    return {
      tenantId, jobId, generation: 0, attemptNumber, maxAttempts: 3,
      signal: new AbortController().signal,
      reportProgress: async (value: number) => { progress.push(value) },
    }
  }

  function runWorkerTransaction<T>(
    context: TenantTransactionContext,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
      return callback(tx)
    })
  }
})

function successfulLlm(knowledgeVersionIds: readonly string[]) {
  return {
    completeStructured: vi.fn(async (input) => ({
      value: input.parse({ body: generatedBody(), citations: knowledgeVersionIds }),
      usage: { inputTokens: 21, outputTokens: 8 },
    })),
  } satisfies LlmProvider
}

function generatedBody(): string {
  return '我们的产品已经验证，性能提升 20%。'
}
