import { AssetStore, KnowledgeStore, QuotaService, withTenantTransaction } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { LlmProviderError, type LlmProvider, type ObjectStorageProvider } from '@aivoya/provider-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DocumentExtractorRegistry } from '../extractors/extractor-registry.js'
import type { ProcessorContext } from './job-processor.js'
import { JobBlockedError, JobExecutionError } from './job-errors.js'
import { JobRunner } from './job-runner.js'
import { ProductParseProcessor } from './product-parse.processor.js'
import { createWorkerIntegrationFixture, type WorkerIntegrationFixture } from '../testing/worker-integration-fixture.js'

function processorThatWaitsForAbort() {
  return {
    execute: (_input: unknown, context: { signal: AbortSignal }) => new Promise<never>((_, reject) => {
      context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true })
    }),
  }
}

function processorThatFailsRetryably() {
  return { execute: async () => { throw Object.assign(new Error('provider unavailable'), { status: 503 }) } }
}

const completed = (echoed: string) => ({
  type: 'system.test.echo.v1' as const,
  payload: { echoed, completedAt: new Date().toISOString() },
})

describe('JobRunner', () => {
  let fixture: WorkerIntegrationFixture | undefined

  afterEach(async () => {
    await fixture?.close()
    fixture = undefined
  })

  it('creates one echo result when the same BullMQ envelope is delivered twice', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedQueuedEchoJob()
    await fixture.runner.run(fixture.bullJob(job, 0) as never)
    await fixture.runner.run(fixture.bullJob(job, 0) as never)

    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'SUCCEEDED', result: { echoed: 'hello' } })
    expect(await fixture.countEchoResults(job)).toBe(1)
    await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 1n, reserved: 0n })
    await expect(fixture.readUsageLedger(job)).resolves.toEqual([
      { action: 'RESERVE', operationKey: `job:${job.id}:g0:reserve`, reserveOperationKey: null },
      { action: 'COMMIT', operationKey: `job:${job.id}:g0:commit`, reserveOperationKey: `job:${job.id}:g0:reserve` },
    ])
    await expect(fixture.readEventNames(job)).resolves.toEqual([
      'job.accepted', 'job.queued', 'job.running', 'job.progress', 'job.succeeded',
    ])
    const admin = getPostgres16Fixture().createAdminClient()
    try {
      await expect(admin.systemEvent.findFirstOrThrow({
        where: { tenantId: job.tenantId, aggregateId: job.id, name: 'job.succeeded' },
        select: { publicPayload: true },
      })).resolves.toEqual({ publicPayload: { jobId: job.id, status: 'SUCCEEDED' } })
    } finally {
      await admin.$disconnect()
    }
  })

  it('passes trusted job identity to the processor context', async () => {
    fixture = await createWorkerIntegrationFixture()
    let received!: ProcessorContext
    const runner = fixture.createRunner({
      async execute(_input, context) {
        received = context
        return completed('identity checked')
      },
    })
    const job = await fixture.seedQueuedEchoJob()

    await runner.run(fixture.bullJob(job, 0) as never)

    expect(received).toMatchObject({
      tenantId: job.tenantId,
      jobId: job.id,
      generation: 0,
      attemptNumber: 1,
      maxAttempts: 5,
    })
  })

  it('persists a product parse result without creating an echo result', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedQueuedProductParseJob()
    const productResult = {
      productId: job.productId,
      productFileId: job.productFileId,
      knowledgeVersionCount: 2,
    }
    const runner = new JobRunner(
      new Map([['product.parse.v1', {
        execute: async () => ({ type: 'product.parse.v1' as const, payload: productResult }),
      }]]),
      fixture.reliability,
      new QuotaService(),
    )

    await runner.run(productBullJob(job) as never)

    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'SUCCEEDED', result: productResult })
    expect(await fixture.countEchoResults(job)).toBe(0)
  })

  it('rejects a processor result whose type differs from the persisted job type', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })
    const runner = fixture.createRunner({
      execute: async () => ({
        type: 'product.parse.v1' as const,
        payload: {
          productId: randomUuidForResult(),
          productFileId: randomUuidForResult(),
          knowledgeVersionCount: 1,
        },
      }),
    })

    await expect(runner.run(fixture.bullJob(job, 0) as never))
      .rejects.toThrow('JOB_RESULT_TYPE_MISMATCH')
    await expect(fixture.readJob(job)).resolves.toMatchObject({
      status: 'DEAD', result: null, errorCode: 'JOB_RESULT_TYPE_MISMATCH',
    })
    expect(await fixture.countEchoResults(job)).toBe(0)
  })

  it('rejects a queue envelope whose type differs from the persisted job type', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })
    const execute = vi.fn(async () => completed('must not execute'))
    const runner = new JobRunner(
      new Map([['product.parse.v1', { execute }]]),
      fixture.reliability,
      new QuotaService(),
    )
    const mismatched = {
      ...fixture.bullJob(job, 0),
      data: { ...fixture.bullJob(job, 0).data, type: 'product.parse.v1' as const },
    }

    await expect(runner.run(mismatched as never)).rejects.toThrow('JOB_TYPE_MISMATCH')
    expect(execute).not.toHaveBeenCalled()
    await expect(fixture.readJob(job)).resolves.toMatchObject({
      status: 'DEAD', result: null, errorCode: 'JOB_TYPE_MISMATCH',
    })
  })

  it('records QUEUED before RUNNING when Redis exposes an ACCEPTED job before dispatcher acknowledgement', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedAcceptedEchoJob()

    await fixture.runner.run(fixture.bullJob(job, 0) as never)
    await fixture.dispatcher.tick()

    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'SUCCEEDED' })
    await expect(fixture.readEventNames(job)).resolves.toEqual([
      'job.accepted', 'job.queued', 'job.running', 'job.progress', 'job.succeeded',
    ])
  })

  it('dead-letters a terminal timeout and releases the quota once', async () => {
    fixture = await createWorkerIntegrationFixture({
      reliability: { jobTimeoutMs: 25, jobHeartbeatMs: 5, jobAttempts: 1 },
      processor: processorThatWaitsForAbort(),
    })
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })
    await expect(fixture.runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow(/JOB_TIMEOUT after 25ms/)
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'DEAD', errorCode: 'JOB_TIMEOUT', attemptCount: 1 })
    expect(await fixture.countDeadLetters(job)).toBe(1)
    await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 0n, reserved: 0n })
  })

  it('converges to success when a product knowledge commit wins the timeout lock race', async () => {
    fixture = await createWorkerIntegrationFixture({
      reliability: { jobTimeoutMs: 25, jobHeartbeatMs: 5, jobAttempts: 1 },
    })
    const job = await fixture.seedQueuedProductParseJob({ maxAttempts: 1 })
    const store = new KnowledgeStore()
    const processor = {
      async execute(_input: unknown, context: ProcessorContext) {
        await withTenantTransaction({
          tenantId: job.tenantId,
          actorId: job.actorId,
          requestId: job.id,
        }, async (tx) => {
          await tx.$queryRaw`SELECT id FROM background_jobs WHERE id = ${job.id}::uuid FOR UPDATE`
          await tx.productFile.update({ where: { id: job.productFileId }, data: { status: 'PROCESSING' } })
          await store.commitExtraction(tx, {
            tenantId: job.tenantId,
            actorId: job.actorId,
            requestId: job.id,
          }, {
            parseJobId: job.parseJobId,
            productId: job.productId,
            productFileId: job.productFileId,
            entries: [{
              dimension: 'FACTS',
              title: 'Committed before timeout',
              body: 'The durable business transaction won the lock race.',
              confidence: 95,
              evidence: [{ locator: { type: 'WHOLE_FILE' }, excerpt: 'Grounded source text', confidence: 95 }],
            }],
          })
        })
        await abortThenDelay(context.signal, 30)
        return {
          type: 'product.parse.v1' as const,
          payload: {
            productId: job.productId,
            productFileId: job.productFileId,
            knowledgeVersionCount: 1,
          },
        }
      },
    }
    const runner = new JobRunner(
      new Map([['product.parse.v1', processor]]),
      fixture.reliability,
      new QuotaService(),
    )

    await expect(runner.run(productBullJob(job) as never)).resolves.toBeUndefined()

    const admin = getPostgres16Fixture().createAdminClient()
    try {
      await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: job.id } })).resolves.toMatchObject({
        status: 'SUCCEEDED',
        progress: 100,
        result: {
          productId: job.productId,
          productFileId: job.productFileId,
          knowledgeVersionCount: 1,
        },
      })
      await expect(admin.productFile.findUniqueOrThrow({ where: { id: job.productFileId } }))
        .resolves.toMatchObject({ status: 'PARSED' })
      await expect(admin.knowledgeVersion.count({ where: { sourceParseJobId: job.parseJobId } })).resolves.toBe(1)
      await expect(admin.deadLetterEntry.count({ where: { backgroundJobId: job.id } })).resolves.toBe(0)
    } finally {
      await admin.$disconnect()
    }
    await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 1n, reserved: 0n })
  })

  it('converges generation failure handling to a uniquely linked successful asset', async () => {
    fixture = await createWorkerIntegrationFixture()
    const echo = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })
    const admin = getPostgres16Fixture().createAdminClient()
    const generationRecordId = randomUUID()
    const product = await admin.product.create({ data: {
      tenantId: echo.tenantId, name: 'Convergence product',
      createdById: echo.actorId, updatedById: echo.actorId,
    } })
    await admin.backgroundJob.update({
      where: { id: echo.id },
      data: { type: 'content.generate-text.v1', input: { generationRecordId } },
    })
    await admin.generationRecord.create({ data: {
      id: generationRecordId,
      tenantId: echo.tenantId,
      backgroundJobId: echo.id,
      purpose: 'VALUE_PROPOSITION',
      promptTemplateKey: 'evidence_bound_text_generation',
      promptTemplateVersion: '1.0.0',
      requestHash: 'a'.repeat(64),
      requestSnapshot: { productId: product.id },
      reservedUnits: 1n,
      createdById: echo.actorId,
    } })
    const knowledgeEntry = await admin.knowledgeEntry.create({ data: {
      tenantId: echo.tenantId,
      productId: product.id,
      dimension: 'FACTS',
      currentVersionNumber: 1,
      createdById: echo.actorId,
      updatedById: echo.actorId,
    } })
    const knowledgeVersion = await admin.knowledgeVersion.create({ data: {
      tenantId: echo.tenantId,
      entryId: knowledgeEntry.id,
      versionNumber: 1,
      title: 'Convergence provenance',
      body: 'Frozen evidence for the converged generation.',
      confidence: 90,
      origin: 'HUMAN_REVISED',
      createdById: echo.actorId,
    } })
    await admin.generationInput.create({ data: {
      tenantId: echo.tenantId,
      generationRecordId,
      knowledgeVersionId: knowledgeVersion.id,
      ordinal: 0,
    } })
    const processor = {
      async execute() {
        await withTenantTransaction({
          tenantId: echo.tenantId, actorId: echo.actorId, requestId: echo.id,
        }, async (tx) => {
          await tx.$queryRaw`SELECT id FROM background_jobs WHERE id = ${echo.id}::uuid FOR UPDATE`
          const startedAt = new Date()
          await tx.generationRecord.update({
            where: { id: generationRecordId },
            data: { status: 'RUNNING', providerKey: 'openai-compatible', model: 'convergence-model', startedAt },
          })
          const committed = await new AssetStore().commitGeneratedText(tx, {
            tenantId: echo.tenantId,
            actorId: echo.actorId,
            generationRecordId,
            productId: product.id,
            title: 'Converged generation',
            body: 'Committed evidence-bound body',
            language: 'en',
            channel: 'GENERAL',
            market: 'US',
            targetRole: 'Engineer',
          })
          await tx.generationRecord.update({
            where: { id: generationRecordId },
            data: {
              status: 'SUCCEEDED',
              providerKey: 'openai-compatible',
              model: 'convergence-model',
              startedAt,
              responseHash: 'c'.repeat(64),
              responseSnapshot: { body: 'Committed evidence-bound body', citations: [] },
              inputTokens: 1,
              outputTokens: 1,
              settledUnits: 1n,
              completedAt: new Date(),
            },
          })
          expect(committed.version.generationRecordId).toBe(generationRecordId)
        })
        throw new Error('failure path raced durable generation success')
      },
    }
    const runner = new JobRunner(
      new Map([['content.generate-text.v1', processor]]),
      fixture.reliability,
      new QuotaService(),
    )

    try {
      await expect(runner.run(generationBullJob(echo) as never)).resolves.toBeUndefined()
      const linked = await admin.contentAssetVersion.findUniqueOrThrow({
        where: { tenantId_generationRecordId: { tenantId: echo.tenantId, generationRecordId } },
      })
      await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: echo.id } })).resolves.toMatchObject({
        status: 'SUCCEEDED',
        result: { assetId: linked.assetId, assetVersionNumber: 1, generationRecordId },
      })
      await expect(admin.deadLetterEntry.count({ where: { backgroundJobId: echo.id } })).resolves.toBe(0)
      await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 1n, reserved: 0n })
    } finally {
      await admin.$disconnect()
    }
  })

  it('rejects a linked successful generation that has no frozen provenance inputs', async () => {
    fixture = await createWorkerIntegrationFixture()
    const echo = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })
    const admin = getPostgres16Fixture().createAdminClient()
    const generationRecordId = randomUUID()
    const product = await admin.product.create({ data: {
      tenantId: echo.tenantId,
      name: 'Corrupted generation product',
      createdById: echo.actorId,
      updatedById: echo.actorId,
    } })
    await admin.backgroundJob.update({
      where: { id: echo.id },
      data: { type: 'content.generate-text.v1', input: { generationRecordId } },
    })
    await admin.generationRecord.create({ data: {
      id: generationRecordId,
      tenantId: echo.tenantId,
      backgroundJobId: echo.id,
      purpose: 'VALUE_PROPOSITION',
      promptTemplateKey: 'evidence_bound_text_generation',
      promptTemplateVersion: '1.0.0',
      requestHash: 'f'.repeat(64),
      requestSnapshot: { productId: product.id },
      reservedUnits: 1n,
      createdById: echo.actorId,
    } })
    const processor = {
      async execute() {
        const startedAt = new Date()
        await admin.generationRecord.update({
          where: { id: generationRecordId },
          data: {
            status: 'RUNNING',
            providerKey: 'openai-compatible',
            model: 'corruption-model',
            startedAt,
          },
        })
        const asset = await admin.contentAsset.create({ data: {
          tenantId: echo.tenantId,
          productId: product.id,
          kind: 'COPY',
          currentVersionNumber: 1,
          createdById: echo.actorId,
          updatedById: echo.actorId,
        } })
        await admin.contentAssetVersion.create({ data: {
          tenantId: echo.tenantId,
          assetId: asset.id,
          versionNumber: 1,
          title: 'Corrupted generated asset',
          body: 'Linked without frozen provenance.',
          generationRecordId,
          createdById: echo.actorId,
        } })
        await admin.generationRecord.update({
          where: { id: generationRecordId },
          data: {
            status: 'SUCCEEDED',
            providerKey: 'openai-compatible',
            model: 'corruption-model',
            startedAt,
            responseHash: 'e'.repeat(64),
            responseSnapshot: { body: 'Linked without frozen provenance.', citations: [] },
            inputTokens: 1,
            outputTokens: 1,
            settledUnits: 1n,
            completedAt: new Date(),
          },
        })
        throw new LlmProviderError('LLM_TIMEOUT', true)
      },
    }
    const runner = new JobRunner(
      new Map([['content.generate-text.v1', processor]]),
      fixture.reliability,
      new QuotaService(),
    )

    try {
      await expect(runner.run(generationBullJob(echo) as never))
        .rejects.toThrow('GENERATION_INTEGRITY_ERROR')
      await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: echo.id } }))
        .resolves.toMatchObject({ status: 'DEAD', errorCode: 'GENERATION_INTEGRITY_ERROR' })
      await expect(admin.deadLetterEntry.findFirstOrThrow({ where: { backgroundJobId: echo.id } }))
        .resolves.toMatchObject({ reasonCode: 'GENERATION_INTEGRITY_ERROR' })
      await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 0n, reserved: 0n })
    } finally {
      await admin.$disconnect()
    }
  })

  it('releases quota and leaves no asset for a terminal generation provider timeout', async () => {
    fixture = await createWorkerIntegrationFixture()
    const echo = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })
    const admin = getPostgres16Fixture().createAdminClient()
    const generationRecordId = randomUUID()
    await admin.backgroundJob.update({
      where: { id: echo.id },
      data: { type: 'content.generate-text.v1', input: { generationRecordId } },
    })
    await admin.generationRecord.create({ data: {
      id: generationRecordId,
      tenantId: echo.tenantId,
      backgroundJobId: echo.id,
      purpose: 'VALUE_PROPOSITION',
      promptTemplateKey: 'evidence_bound_text_generation',
      promptTemplateVersion: '1.0.0',
      requestHash: 'b'.repeat(64),
      requestSnapshot: { productId: randomUUID() },
      reservedUnits: 1n,
      createdById: echo.actorId,
    } })
    const processor = {
      async execute() {
        await withTenantTransaction({
          tenantId: echo.tenantId, actorId: echo.actorId, requestId: echo.id,
        }, (tx) => tx.generationRecord.update({
          where: { id: generationRecordId },
          data: { status: 'FAILED', errorCode: 'LLM_TIMEOUT', settledUnits: 0n, completedAt: new Date() },
        }))
        throw new LlmProviderError('LLM_TIMEOUT', true)
      },
    }
    const runner = new JobRunner(
      new Map([['content.generate-text.v1', processor]]), fixture.reliability, new QuotaService(),
    )

    try {
      await expect(runner.run(generationBullJob(echo) as never)).rejects.toThrow('LLM_TIMEOUT')
      await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: echo.id } }))
        .resolves.toMatchObject({ status: 'DEAD', errorCode: 'LLM_TIMEOUT' })
      await expect(admin.contentAssetVersion.count({ where: { generationRecordId } })).resolves.toBe(0)
      await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 0n, reserved: 0n })
    } finally {
      await admin.$disconnect()
    }
  })

  it('marks a RUNNING generation failed when the JobRunner timeout wins the processor race', async () => {
    fixture = await createWorkerIntegrationFixture({
      reliability: { jobTimeoutMs: 25, jobHeartbeatMs: 5, jobAttempts: 1 },
    })
    const echo = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })
    const admin = getPostgres16Fixture().createAdminClient()
    const generationRecordId = randomUUID()
    await admin.backgroundJob.update({
      where: { id: echo.id },
      data: { type: 'content.generate-text.v1', input: { generationRecordId } },
    })
    await admin.generationRecord.create({ data: {
      id: generationRecordId,
      tenantId: echo.tenantId,
      backgroundJobId: echo.id,
      purpose: 'VALUE_PROPOSITION',
      promptTemplateKey: 'evidence_bound_text_generation',
      promptTemplateVersion: '1.0.0',
      requestHash: 'd'.repeat(64),
      requestSnapshot: { productId: randomUUID() },
      reservedUnits: 1n,
      createdById: echo.actorId,
    } })
    const processor = {
      async execute(_input: unknown, context: ProcessorContext) {
        await withTenantTransaction({
          tenantId: echo.tenantId, actorId: echo.actorId, requestId: echo.id,
        }, (tx) => tx.generationRecord.update({
          where: { id: generationRecordId },
          data: {
            status: 'RUNNING', providerKey: 'openai-compatible', model: 'timeout-model', startedAt: new Date(),
          },
        }))
        return processorThatWaitsForAbort().execute(_input, context)
      },
    }
    const runner = new JobRunner(
      new Map([['content.generate-text.v1', processor]]), fixture.reliability, new QuotaService(),
    )

    try {
      await expect(runner.run(generationBullJob(echo) as never)).rejects.toThrow(/JOB_TIMEOUT after 25ms/)
      await expect(admin.generationRecord.findUniqueOrThrow({ where: { id: generationRecordId } }))
        .resolves.toMatchObject({ status: 'FAILED', errorCode: 'JOB_TIMEOUT', settledUnits: 0n })
      await expect(admin.contentAssetVersion.count({ where: { generationRecordId } })).resolves.toBe(0)
      await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 0n, reserved: 0n })
    } finally {
      await admin.$disconnect()
    }
  })

  it('marks a PENDING generation failed when prepare rolls back before beginProcessing', async () => {
    fixture = await createWorkerIntegrationFixture()
    const echo = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })
    const admin = getPostgres16Fixture().createAdminClient()
    const generationRecordId = randomUUID()
    await admin.backgroundJob.update({
      where: { id: echo.id },
      data: { type: 'content.generate-text.v1', input: { generationRecordId } },
    })
    await admin.generationRecord.create({ data: {
      id: generationRecordId,
      tenantId: echo.tenantId,
      backgroundJobId: echo.id,
      purpose: 'VALUE_PROPOSITION',
      promptTemplateKey: 'evidence_bound_text_generation',
      promptTemplateVersion: '1.0.0',
      requestHash: 'e'.repeat(64),
      requestSnapshot: { productId: randomUUID() },
      reservedUnits: 1n,
      createdById: echo.actorId,
    } })
    const runner = new JobRunner(new Map([['content.generate-text.v1', {
      execute: async () => {
        throw new JobExecutionError('GENERATION_INPUT_INSUFFICIENT', 'GENERATION_INPUT_INSUFFICIENT', false)
      },
    }]]), fixture.reliability, new QuotaService())

    try {
      await expect(runner.run(generationBullJob(echo) as never)).rejects.toThrow('GENERATION_INPUT_INSUFFICIENT')
      await expect(admin.generationRecord.findUniqueOrThrow({ where: { id: generationRecordId } }))
        .resolves.toMatchObject({
          status: 'FAILED', errorCode: 'GENERATION_INPUT_INSUFFICIENT', settledUnits: 0n,
        })
      await expect(admin.contentAssetVersion.count({ where: { generationRecordId } })).resolves.toBe(0)
    } finally {
      await admin.$disconnect()
    }
  })

  it('atomically marks a product file failed when the final timeout wins before business commit', async () => {
    const jobTimeoutMs = 1_000
    fixture = await createWorkerIntegrationFixture({
      reliability: { jobTimeoutMs, jobHeartbeatMs: 5, jobAttempts: 1 },
    })
    const job = await fixture.seedQueuedProductParseJob({ maxAttempts: 1 })
    let releaseLlm!: () => void
    let markLlmEntered!: () => void
    let markProcessorSettled!: () => void
    const llmGate = new Promise<void>((resolve) => { releaseLlm = resolve })
    const llmEntered = new Promise<void>((resolve) => { markLlmEntered = resolve })
    const processorSettled = new Promise<void>((resolve) => { markProcessorSettled = resolve })
    const llm: LlmProvider = {
      async completeStructured(input) {
        markLlmEntered()
        await llmGate
        return {
          value: input.parse({ entries: [{
            dimension: 'FACTS',
            title: 'Too late',
            body: 'This result must never commit.',
            confidence: 90,
            evidence: [{ segmentId: 'segment-000001', confidence: 90 }],
          }] }),
          usage: { inputTokens: 10, outputTokens: 10 },
        }
      },
    }
    const storage = {
      getObject: async () => new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('Grounded source text'))
          controller.close()
        },
      }),
    } as unknown as ObjectStorageProvider
    const productProcessor = new ProductParseProcessor({
      storage,
      extractors: new DocumentExtractorRegistry(),
      llm,
    })
    const processor = {
      execute: (input: unknown, context: ProcessorContext) =>
        productProcessor.execute(input, context).finally(markProcessorSettled),
    }
    const runner = new JobRunner(
      new Map([['product.parse.v1', processor]]),
      fixture.reliability,
      new QuotaService(),
    )

    const execution = runner.run(productBullJob(job) as never)
    const executionError = execution.then(
      () => { throw new Error('Expected JobRunner to time out') },
      (caught: unknown) => caught,
    )

    const admin = getPostgres16Fixture().createAdminClient()
    try {
      const firstToSettle = await Promise.race([
        llmEntered.then(() => 'llm-entered' as const),
        executionError.then(() => 'execution-settled' as const),
      ])
      expect(firstToSettle).toBe('llm-entered')
      const caught = await executionError
      expect(caught).toBeInstanceOf(Error)
      expect((caught as Error).message).toMatch(`JOB_TIMEOUT after ${jobTimeoutMs}ms`)
      await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: job.id } }))
        .resolves.toMatchObject({ status: 'DEAD', errorCode: 'JOB_TIMEOUT' })
      await expect(admin.productFile.findUniqueOrThrow({ where: { id: job.productFileId } }))
        .resolves.toMatchObject({ status: 'FAILED' })
      releaseLlm()
      await processorSettled
      await expect(admin.knowledgeVersion.count({ where: { sourceParseJobId: job.parseJobId } })).resolves.toBe(0)
      await expect(admin.productFile.findUniqueOrThrow({ where: { id: job.productFileId } }))
        .resolves.toMatchObject({ status: 'FAILED' })
    } finally {
      releaseLlm()
      await admin.$disconnect()
    }
    await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 0n, reserved: 0n })
  })

  it('keeps the reserve during a retryable nonterminal attempt', async () => {
    fixture = await createWorkerIntegrationFixture({ processor: processorThatFailsRetryably() })
    const job = await fixture.seedQueuedEchoJob()
    await expect(fixture.runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow(/PROVIDER_TRANSIENT/)
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'QUEUED', attemptCount: 1 })
    await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 0n, reserved: 1n })
  })

  it('settles uncertain paid submission as BLOCKED with no automatic retry or dead letter', async () => {
    fixture = await createWorkerIntegrationFixture({
      processor: {
        execute: async () => {
          throw new JobBlockedError(
            'HEYGEN_SUBMISSION_UNKNOWN',
            'HEYGEN_SUBMISSION_UNKNOWN job_id=11111111-1111-4111-8111-111111111111',
          )
        },
      },
    })
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 5 })

    await expect(fixture.runner.run(fixture.bullJob(job, 0) as never))
      .rejects.toThrow('HEYGEN_SUBMISSION_UNKNOWN')
    await expect(fixture.readJob(job)).resolves.toMatchObject({
      status: 'BLOCKED', attemptCount: 1, errorCode: 'HEYGEN_SUBMISSION_UNKNOWN',
    })
    await expect(fixture.readAttempts(job)).resolves.toEqual([
      expect.objectContaining({ attemptNumber: 1, outcome: 'BLOCKED' }),
    ])
    expect(await fixture.countDeadLetters(job)).toBe(0)
    await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 0n, reserved: 0n })
    await expect(fixture.readEventNames(job)).resolves.toContain('job.blocked')
  })

  it('marks validation failures DEAD without a retry', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedQueuedEchoJob({ input: { text: '' } })
    await expect(fixture.runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow(/JOB_INPUT_INVALID/)
    await expect(fixture.runner.run(fixture.bullJob(job, 0) as never)).resolves.toBeUndefined()
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'DEAD', attemptCount: 1 })
    expect(await fixture.countDeadLetters(job)).toBe(1)
  })

  it('redacts unknown processor messages from durable failure records and BullMQ errors', async () => {
    const sensitive = 'private product body: launch code violet'
    fixture = await createWorkerIntegrationFixture({
      reliability: { jobAttempts: 1 },
      processor: { execute: async () => { throw new Error(sensitive) } },
    })
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })

    await expect(fixture.runner.run(fixture.bullJob(job, 0) as never))
      .rejects.toThrow('UNEXPECTED_JOB_ERROR: Job execution failed')

    const admin = getPostgres16Fixture().createAdminClient()
    try {
      const [background, attempt, deadLetter] = await Promise.all([
        admin.backgroundJob.findUniqueOrThrow({
          where: { id: job.id }, select: { errorMessage: true },
        }),
        admin.jobAttempt.findFirstOrThrow({
          where: { backgroundJobId: job.id }, select: { errorMessage: true },
        }),
        admin.deadLetterEntry.findFirstOrThrow({
          where: { backgroundJobId: job.id }, select: { safeError: true },
        }),
      ])
      const durableFailure = JSON.stringify({ background, attempt, deadLetter })
      expect(durableFailure).not.toContain(sensitive)
      expect(durableFailure).toContain('Job execution failed')
    } finally {
      await admin.$disconnect()
    }
  })

  it('uses persisted attempts when rebuilt BullMQ deliveries reset attemptsMade to zero', async () => {
    fixture = await createWorkerIntegrationFixture({ processor: processorThatFailsRetryably() })
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 3 })

    for (let delivery = 0; delivery < 3; delivery += 1) {
      await expect(fixture.runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow(/PROVIDER_TRANSIENT/)
    }

    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'DEAD', attemptCount: 3 })
    await expect(fixture.readAttempts(job)).resolves.toEqual([
      expect.objectContaining({ attemptNumber: 1, outcome: 'RETRY' }),
      expect.objectContaining({ attemptNumber: 2, outcome: 'RETRY' }),
      expect.objectContaining({ attemptNumber: 3, outcome: 'DEAD' }),
    ])
  })

  // job_attempts 的每一行在结算事务里一次性写入、之后不再 UPDATE，所以不存在半开的尝试
  // 记录。这条测试盯的是那一行写进去的内容是不是真的：startedAt 必须是 claim 时刻而不是
  // 结算时刻，durationMs 必须是真实耗时而不是常量 0 —— 假的耗时比没有耗时更坏，它会让人
  // 拿着一列 0 去做延迟分析。
  it('seals each attempt once, with the real claim time and elapsed duration', async () => {
    const executionMs = 40
    fixture = await createWorkerIntegrationFixture({
      processor: {
        type: 'system.test.echo.v1',
        async execute() {
          await new Promise((resolve) => setTimeout(resolve, executionMs))
          return completed('slow but successful')
        },
      },
    })
    const job = await fixture.seedQueuedEchoJob()

    await fixture.runner.run(fixture.bullJob(job, 0) as never)

    const attempts = await fixture.readAttempts(job)
    expect(attempts).toHaveLength(1)
    const [attempt] = attempts
    expect(attempt!.outcome).toBe('SUCCEEDED')
    expect(attempt!.startedAt!.getTime()).toBeLessThan(attempt!.finishedAt!.getTime())
    // 用执行耗时的一半做下界：既能证明它不是硬编码的 0，又不会因为调度抖动而 flaky。
    expect(attempt!.durationMs).toBeGreaterThanOrEqual(executionMs / 2)
    expect(attempt!.durationMs).toBe(attempt!.finishedAt!.getTime() - attempt!.startedAt!.getTime())
  })

  it('terminates an execution when its progress fence is superseded by a newer attempt', async () => {
    fixture = await createWorkerIntegrationFixture()
    let releaseFirst!: () => void
    let markStarted!: () => void
    let continuedAfterStaleFence = false
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    const continueFirst = new Promise<void>((resolve) => { releaseFirst = resolve })
    const firstRunner = fixture.createRunner({
      async execute(_input, context) {
        markStarted()
        await continueFirst
        await context.reportProgress(75)
        continuedAfterStaleFence = true
        return completed('stale execution')
      },
    })
    const secondRunner = fixture.createRunner({ execute: async () => completed('new execution') })
    const job = await fixture.seedQueuedEchoJob()

    const staleRun = firstRunner.run(fixture.bullJob(job, 0) as never)
    await started
    await fixture.forceRequeue(job)
    await secondRunner.run(fixture.bullJob(job, 0) as never)
    releaseFirst()
    await staleRun

    expect(continuedAfterStaleFence).toBe(false)
    await expect(fixture.readJob(job)).resolves.toMatchObject({
      status: 'SUCCEEDED', progress: 100, result: { echoed: 'new execution' }, attemptCount: 2,
    })
    await expect(fixture.readUsageLedger(job)).resolves.toHaveLength(2)
  })

  it('propagates quota settlement failures without classifying the job as processor failure', async () => {
    fixture = await createWorkerIntegrationFixture()
    class FailingCommitQuota extends QuotaService {
      override async commit(): Promise<never> {
        throw new Error('SETTLEMENT_DB_DOWN')
      }
    }
    const runner = fixture.createRunner({ execute: async () => completed('hello') }, new FailingCommitQuota())
    const job = await fixture.seedQueuedEchoJob()

    await expect(runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow('SETTLEMENT_DB_DOWN')

    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'RUNNING', attemptCount: 1 })
    await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 0n, reserved: 1n })
    expect(await fixture.countDeadLetters(job)).toBe(0)
  })

  it('times out a processor that ignores AbortSignal at the configured deadline', async () => {
    let releaseProcessor!: () => void
    let markProcessorFinished!: () => void
    let processorFinished = false
    const processorGate = new Promise<void>((resolve) => { releaseProcessor = resolve })
    const processorFinishedSignal = new Promise<void>((resolve) => { markProcessorFinished = resolve })
    fixture = await createWorkerIntegrationFixture({
      reliability: { jobTimeoutMs: 25, jobHeartbeatMs: 5, jobAttempts: 1 },
      processor: { execute: async () => {
        await processorGate
        processorFinished = true
        markProcessorFinished()
        return completed('too late')
      } },
    })
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })

    try {
      await expect(fixture.runner.run(fixture.bullJob(job, 0) as never))
        .rejects.toThrow(/JOB_TIMEOUT after 25ms/)
      expect(processorFinished).toBe(false)
      releaseProcessor()
      await processorFinishedSignal
      await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'DEAD', errorCode: 'JOB_TIMEOUT' })
    } finally {
      releaseProcessor()
    }
  })

  it('settles success when processor completion races an unawaited committed progress update', async () => {
    fixture = await createWorkerIntegrationFixture()
    let progressDone!: Promise<void>
    const runner = fixture.createRunner({
      async execute(_input, context) {
        progressDone = context.reportProgress(40)
        return completed('progress raced success')
      },
    })
    const job = await fixture.seedQueuedEchoJob()

    await runner.run(fixture.bullJob(job, 0) as never)
    await progressDone

    await expect(fixture.readJob(job)).resolves.toMatchObject({
      status: 'SUCCEEDED', progress: 100, result: { echoed: 'progress raced success' }, attemptCount: 1,
    })
  })

  it('settles timeout when it races an unawaited committed progress update', async () => {
    fixture = await createWorkerIntegrationFixture({
      reliability: { jobTimeoutMs: 25, jobHeartbeatMs: 5, jobAttempts: 1 },
    })
    let progressDone!: Promise<void>
    const runner = fixture.createRunner({
      async execute(_input, context) {
        progressDone = context.reportProgress(40)
        await new Promise((resolve) => setTimeout(resolve, 150))
        return completed('too late')
      },
    })
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })

    await expect(runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow(/JOB_TIMEOUT after 25ms/)
    await progressDone

    await expect(fixture.readJob(job)).resolves.toMatchObject({
      status: 'DEAD', progress: 40, errorCode: 'JOB_TIMEOUT', attemptCount: 1,
    })
  })
})

function randomUuidForResult(): string {
  return '00000000-0000-4000-8000-000000000001'
}

function productBullJob(job: { id: string; tenantId: string }) {
  return {
    data: {
      jobId: job.id,
      tenantId: job.tenantId,
      generation: 0,
      type: 'product.parse.v1' as const,
      schemaVersion: 1 as const,
    },
    attemptsMade: 0,
  }
}

function generationBullJob(job: { id: string; tenantId: string }) {
  return {
    data: {
      jobId: job.id,
      tenantId: job.tenantId,
      generation: 0,
      type: 'content.generate-text.v1' as const,
      schemaVersion: 1 as const,
    },
    attemptsMade: 0,
  }
}

async function abortThenDelay(signal: AbortSignal, delayMs: number): Promise<void> {
  if (!signal.aborted) {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
  }
  await new Promise((resolve) => setTimeout(resolve, delayMs))
}
import { randomUUID } from 'node:crypto'
