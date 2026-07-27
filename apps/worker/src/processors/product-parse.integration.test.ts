import { randomUUID } from 'node:crypto'

import {
  createDatabaseClient,
  KnowledgeStore,
  type DatabaseClient,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import type { LlmProvider, ObjectStorageProvider } from '@aivoya/provider-sdk'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { DocumentExtractorRegistry } from '../extractors/extractor-registry.js'
import { ProductParseProcessor } from './product-parse.processor.js'

const encoder = new TextEncoder()

describe('ProductParseProcessor database integration', () => {
  let admin: DatabaseClient
  let app: DatabaseClient
  let worker: DatabaseClient
  let tenantId: string
  let actorId: string

  beforeAll(async () => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    app = createDatabaseClient(fixture.urls.app)
    worker = createDatabaseClient(fixture.urls.worker)
    const actor = await admin.user.create({
      data: { emailNormalized: `parse-worker-${randomUUID()}@aivoya.local`, displayName: 'Parse worker actor' },
    })
    actorId = actor.id
    const tenant = await admin.tenant.create({
      data: { slug: `parse-worker-${randomUUID()}`, name: 'Parse worker tenant', createdById: actorId },
    })
    tenantId = tenant.id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), app.$disconnect(), worker.$disconnect()]))

  it('commits exactly one evidence-backed version under concurrent duplicate delivery', async () => {
    const source = await seedSource()
    const { processor, llm } = processorFor(() => modelExtraction())

    const results = await Promise.all(Array.from({ length: 4 }, () => processor.execute(
      { parseJobId: source.parseJobId },
      processorContext(source.jobId),
    )))

    expect(results).toEqual(Array.from({ length: 4 }, () => ({
      type: 'product.parse.v1',
      payload: { productId: source.productId, productFileId: source.productFileId, knowledgeVersionCount: 1 },
    })))
    expect(llm.completeStructured).toHaveBeenCalledTimes(4)
    await expect(admin.knowledgeVersion.count({ where: { sourceParseJobId: source.parseJobId } })).resolves.toBe(1)
    await expect(admin.knowledgeEvidence.count({
      where: { knowledgeVersion: { sourceParseJobId: source.parseJobId } },
    })).resolves.toBe(1)
    await expect(admin.productFile.findUniqueOrThrow({ where: { id: source.productFileId } }))
      .resolves.toMatchObject({ status: 'PARSED' })

    const recovered = await processor.execute({ parseJobId: source.parseJobId }, processorContext(source.jobId))
    expect(recovered.payload.knowledgeVersionCount).toBe(1)
    await expect(admin.knowledgeVersion.count({ where: { sourceParseJobId: source.parseJobId } })).resolves.toBe(1)
    await expect(admin.productFile.findUniqueOrThrow({ where: { id: source.productFileId } }))
      .resolves.toMatchObject({ status: 'PARSED' })
  })

  it('adds a later AI proposal without replacing the human current version', async () => {
    const firstSource = await seedSource()
    const firstProcessor = processorFor(() => modelExtraction()).processor
    await firstProcessor.execute({ parseJobId: firstSource.parseJobId }, processorContext(firstSource.jobId))
    const firstVersion = await admin.knowledgeVersion.findFirstOrThrow({
      where: { sourceParseJobId: firstSource.parseJobId },
    })
    const store = new KnowledgeStore()
    const humanContext = transactionContext(randomUUID())
    const current = await runAppTransaction(humanContext, (tx) => store.get(tx, firstVersion.entryId))
    const revised = await runAppTransaction(humanContext, (tx) => store.revise(tx, humanContext, {
      id: firstVersion.entryId,
      version: current!.version,
      title: 'Human current title',
      body: 'Human-reviewed current body',
      evidenceIds: [],
    }))

    const laterSource = await seedSource(firstSource.productId)
    const laterProcessor = processorFor(() => modelExtraction('AI later title')).processor
    await laterProcessor.execute({ parseJobId: laterSource.parseJobId }, processorContext(laterSource.jobId))

    const after = await runAppTransaction(transactionContext(randomUUID()), (tx) => store.get(tx, firstVersion.entryId))
    expect(after).toMatchObject({
      version: revised.version,
      currentVersion: { id: revised.currentVersion.id, title: 'Human current title', origin: 'HUMAN_REVISED' },
    })
    const history = await runAppTransaction(transactionContext(randomUUID()), (tx) => store.history(tx, {
      entryId: firstVersion.entryId,
      limit: 10,
    }))
    expect(history.items.map(({ versionNumber, origin }) => [versionNumber, origin])).toEqual([
      [2, 'HUMAN_REVISED'], [1, 'AI_EXTRACTED'],
    ])
    await expect(admin.knowledgeEntry.count({ where: { productId: firstSource.productId } })).resolves.toBe(2)
  })

  it('rejects an old attempt after a new attempt owns the job without committing or failing its file', async () => {
    const source = await seedSource()
    let release!: () => void
    let entered!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const llmEntered = new Promise<void>((resolve) => { entered = resolve })
    const { processor } = processorFor(() => modelExtraction(), async () => {
      entered()
      await gate
    })
    const oldExecution = processor.execute({ parseJobId: source.parseJobId }, processorContext(source.jobId))
    await llmEntered
    await admin.backgroundJob.update({
      where: { id: source.jobId },
      data: { status: 'QUEUED', attemptCount: 2 },
    })
    release()

    await expect(oldExecution).rejects.toMatchObject({ code: 'JOB_EXECUTION_STALE' })
    await expect(admin.knowledgeVersion.count({ where: { sourceParseJobId: source.parseJobId } })).resolves.toBe(0)
    await expect(admin.productFile.findUniqueOrThrow({ where: { id: source.productFileId } }))
      .resolves.toMatchObject({ status: 'PROCESSING' })
  })

  it('rolls back knowledge when cancellation arrives after the store writes but before commit', async () => {
    const source = await seedSource()
    const controller = new AbortController()
    const realStore = new KnowledgeStore()
    const abortingStore: Pick<KnowledgeStore, 'commitExtraction'> = {
      async commitExtraction(tx, context, input) {
        const result = await realStore.commitExtraction(tx, context, input)
        controller.abort(new Error('cancelled after knowledge write'))
        return result
      },
    }
    const { processor } = processorFor(() => modelExtraction(), async () => undefined, abortingStore)

    await expect(processor.execute(
      { parseJobId: source.parseJobId },
      processorContext(source.jobId, controller.signal),
    )).rejects.toThrow('cancelled after knowledge write')
    await expect(admin.knowledgeVersion.count({ where: { sourceParseJobId: source.parseJobId } })).resolves.toBe(0)
    await expect(admin.productFile.findUniqueOrThrow({ where: { id: source.productFileId } }))
      .resolves.toMatchObject({ status: 'PROCESSING' })
  })

  function processorFor(
    extraction: () => unknown,
    beforeCompletion: () => Promise<void> = async () => undefined,
    knowledgeStore?: Pick<KnowledgeStore, 'commitExtraction'>,
  ) {
    const storage = {
      getObject: vi.fn(async () => new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('Grounded source text'))
          controller.close()
        },
      })),
    } as unknown as ObjectStorageProvider
    const llm: LlmProvider = {
      completeStructured: vi.fn(async (input) => {
        await beforeCompletion()
        return {
          value: input.parse(extraction()),
          usage: { inputTokens: 10, outputTokens: 10 },
        }
      }),
    }
    return {
      llm,
      processor: new ProductParseProcessor({
        storage,
        extractors: new DocumentExtractorRegistry(),
        llm,
        ...(knowledgeStore ? { knowledgeStore } : {}),
        runTransaction: runWorkerTransaction,
      }),
    }
  }

  async function seedSource(existingProductId?: string) {
    const product = existingProductId
      ? await admin.product.findUniqueOrThrow({ where: { id: existingProductId } })
      : await admin.product.create({ data: {
        tenantId,
        name: `Processor product ${randomUUID()}`,
        createdById: actorId,
        updatedById: actorId,
      } })
    const productFileId = randomUUID()
    const objectKey = `tenants/${tenantId}/uploads/${randomUUID()}/source.txt`
    const upload = await admin.fileUpload.create({ data: {
      tenantId,
      providerKey: 's3',
      providerUploadId: randomUUID(),
      objectKey,
      originalName: 'source.txt',
      declaredMimeType: 'text/plain',
      declaredSize: 20n,
      detectedMimeType: 'text/plain',
      verifiedSize: 20n,
      sha256: 'a'.repeat(64),
      status: 'COMPLETED',
      partSize: 5_242_880n,
      partCount: 1,
      expiresAt: new Date(Date.now() + 60_000),
      completedAt: new Date(),
      consumedAt: new Date(),
      consumerType: 'PRODUCT_FILE',
      consumerId: productFileId,
      createdById: actorId,
    } })
    const productFile = await admin.productFile.create({ data: {
      id: productFileId,
      tenantId,
      productId: product.id,
      uploadId: upload.id,
      objectKey,
      originalName: upload.originalName,
      mimeType: 'text/plain',
      size: 20n,
      sha256: 'a'.repeat(64),
      kind: 'DOCUMENT',
      status: 'READY',
      createdById: actorId,
    } })
    const backgroundJob = await admin.backgroundJob.create({ data: {
      tenantId,
      type: 'product.parse.v1',
      businessKey: `processor:${productFile.id}:${randomUUID()}`,
      status: 'RUNNING',
      attemptCount: 1,
      requestedById: actorId,
      requestId: randomUUID(),
      input: { parseJobId: randomUUID() },
    } })
    const parseJob = await admin.parseJob.create({ data: {
      tenantId,
      productId: product.id,
      productFileId: productFile.id,
      backgroundJobId: backgroundJob.id,
      pipelineVersion: `v-${randomUUID()}`,
      requestedById: actorId,
    } })
    return {
      productId: product.id,
      productFileId: productFile.id,
      jobId: backgroundJob.id,
      parseJobId: parseJob.id,
    }
  }

  function processorContext(jobId: string, signal = new AbortController().signal) {
    return {
      tenantId,
      jobId,
      generation: 0,
      attemptNumber: 1,
      maxAttempts: 3,
      signal,
      reportProgress: vi.fn(async () => undefined),
    }
  }

  function transactionContext(requestId: string): TenantTransactionContext {
    return { tenantId, actorId, requestId }
  }

  function runWorkerTransaction<T>(
    context: TenantTransactionContext,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return runTransaction(worker, context, callback)
  }

  function runAppTransaction<T>(
    context: TenantTransactionContext,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return runTransaction(app, context, callback)
  }
})

function runTransaction<T>(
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

function modelExtraction(title = 'Grounded fact') {
  return {
    entries: [{
      dimension: 'FACTS',
      title,
      body: 'A fact based on the source.',
      confidence: 91,
      evidence: [{ segmentId: 'segment-000001', confidence: 93 }],
    }],
  }
}
