import { randomUUID } from 'node:crypto'

import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import type { JobEnvelope } from '@aivoya/contracts'
import {
  createDatabaseClient,
  EventStore,
  JobStore,
  OutboxStore,
  PRODUCT_PARSE_ENTITLEMENT_KEY,
  PRODUCT_PARSE_QUOTA_AMOUNT,
  ProductJobStore,
  QuotaService,
  jobQuotaOperationKeys,
  productParsePeriodKey,
  type DatabaseClient,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import type { LlmProvider, ObjectStorageProvider } from '@aivoya/provider-sdk'
import type { Job, JobsOptions, Queue } from 'bullmq'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { inject } from 'vitest'

import { DocumentExtractorRegistry } from '../extractors/extractor-registry.js'
import { OutboxDispatcher, type TenantCatalog } from '../outbox/outbox-dispatcher.js'
import { closeJobQueue, createJobQueue, type AivoyaJobQueue } from '../queues/job-queue.js'
import { JobReconciler } from '../reconciler/job-reconciler.js'
import { JobRunner } from '../processors/job-runner.js'
import { ProductParseProcessor } from '../processors/product-parse.processor.js'

const encoder = new TextEncoder()
const expectedResult = (fixture: RecoveryFixture) => ({
  productId: fixture.productId,
  productFileId: fixture.productFileId,
  knowledgeVersionCount: 1,
})

describe('product parse crash and Redis-loss recovery', () => {
  let fixture: RecoveryFixture | undefined

  afterEach(async () => {
    await fixture?.close()
    fixture = undefined
  })

  it('A: dispatches a committed accepted parse after Redis add becomes available', async () => {
    fixture = await createRecoveryFixture()
    let rejectNextAdd = true
    const redisLossQueue = {
      add: async (name: string, data: JobEnvelope, options?: JobsOptions) => {
        if (rejectNextAdd) {
          rejectNextAdd = false
          const error = new Error('Redis connection unavailable') as Error & { code: string }
          error.code = 'ECONNREFUSED'
          throw error
        }
        return fixture!.queue.add(name, data, options)
      },
    } as Queue<JobEnvelope>
    const dispatcher = fixture.createDispatcher(redisLossQueue)

    await expect(dispatcher.tick()).resolves.toEqual({ claimed: 1, dispatched: 0, failed: 1 })
    await expect(fixture.readState()).resolves.toMatchObject({
      job: { status: 'ACCEPTED', attemptCount: 0, generation: 0 },
      outbox: { status: 'PENDING', attempts: 1, leaseOwner: null, leaseUntil: null },
      productFile: { status: 'READY' },
      knowledgeEntries: [],
      attempts: [],
      ledger: [{ action: 'RESERVE' }],
    })
    await expect(fixture.queue.getJob(fixture.bullJobId)).resolves.toBeUndefined()

    await fixture.makeOutboxAvailable()
    await expect(fixture.createDispatcher().tick()).resolves.toEqual({ claimed: 1, dispatched: 1, failed: 0 })
    await fixture.run()

    await fixture.assertRecovered({ attemptCount: 1, outboxAttempts: 2 })
  })

  it('B: recovers a killed attempt after provider result but before the knowledge transaction', async () => {
    let crashOnce = true
    fixture = await createRecoveryFixture({
      afterProviderResultBeforeCommit: async () => {
        if (!crashOnce) return
        crashOnce = false
        throw new InjectedProcessCrash('after provider result')
      },
    })
    await fixture.dispatch()
    await fixture.claimForDirectProcessorCrash()

    await expect(fixture.executeProcessorDirectly(1)).rejects.toThrow(InjectedProcessCrash)
    await expect(fixture.readState()).resolves.toMatchObject({
      job: { status: 'RUNNING', attemptCount: 1, generation: 0 },
      productFile: { status: 'PROCESSING' },
      knowledgeEntries: [],
      attempts: [],
      ledger: [{ action: 'RESERVE' }],
    })
    await expect(fixture.countEvidence()).resolves.toBe(0)
    await expect(fixture.countExtractionAudits()).resolves.toBe(0)

    await fixture.reconcileKilledDelivery()
    await fixture.dispatch()
    await fixture.run()

    await fixture.assertRecovered({ attemptCount: 2, outboxAttempts: 2 })
    expect(fixture.llm.completeStructured).toHaveBeenCalledTimes(2)
  })

  it('C: redelivers once after knowledge commit but before JobRunner success settlement', async () => {
    let crashOnce = true
    fixture = await createRecoveryFixture({
      afterProcessorResultBeforeSuccess: async () => {
        if (!crashOnce) return
        crashOnce = false
        throw new InjectedProcessCrash('after processor result')
      },
    })
    await fixture.dispatch()

    await expect(fixture.run()).rejects.toThrow(InjectedProcessCrash)
    await expect(fixture.readState()).resolves.toMatchObject({
      job: { status: 'RUNNING', attemptCount: 1, generation: 0 },
      productFile: { status: 'PARSED' },
      knowledgeEntries: [{
        currentVersionNumber: 1,
        versions: [{ origin: 'AI_EXTRACTED', versionNumber: 1, evidence: [{}] }],
      }],
      attempts: [],
      ledger: [{ action: 'RESERVE' }],
    })
    await expect(fixture.countExtractionAudits()).resolves.toBe(1)

    await fixture.reconcileKilledDelivery()
    await fixture.dispatch()
    await fixture.run()

    await fixture.assertRecovered({ attemptCount: 2, outboxAttempts: 2 })
    expect(fixture.llm.completeStructured).toHaveBeenCalledTimes(2)
  })

  it('D: reuses the Bull job id after dispatcher death between queue add and Outbox acknowledgement', async () => {
    fixture = await createRecoveryFixture()
    let entered!: () => void
    let release!: () => void
    const afterAddEntered = new Promise<void>((resolve) => { entered = resolve })
    const mayAcknowledge = new Promise<void>((resolve) => { release = resolve })
    const firstDispatcher = fixture.createDispatcher(fixture.queue, {
      async afterQueueAdd() {
        entered()
        await mayAcknowledge
      },
    })
    const firstTick = firstDispatcher.tick()
    await afterAddEntered

    try {
      await expect(fixture.queue.getJob(fixture.bullJobId)).resolves.toMatchObject({ id: fixture.bullJobId })
      await expect(fixture.readState()).resolves.toMatchObject({
        job: { status: 'ACCEPTED', attemptCount: 0, generation: 0 },
        outbox: { status: 'CLAIMED', attempts: 1 },
        ledger: [{ action: 'RESERVE' }],
      })

      await fixture.expireOutboxLease()
      await expect(fixture.createDispatcher().tick()).resolves.toEqual({ claimed: 1, dispatched: 1, failed: 0 })
      expect(await fixture.allBullJobIds()).toEqual([fixture.bullJobId])
    } finally {
      release()
      await firstTick
    }

    await fixture.run()
    await fixture.assertRecovered({ attemptCount: 1, outboxAttempts: 2 })
  })
})

class InjectedProcessCrash extends Error {
  override readonly name = 'InjectedProcessCrash'
}

type RecoveryOptions = Readonly<{
  afterProviderResultBeforeCommit?: () => Promise<void>
  afterProcessorResultBeforeSuccess?: () => Promise<void>
}>

type RecoveredExpectation = Readonly<{
  attemptCount: number
  outboxAttempts: number
}>

interface RecoveryFixture {
  readonly queue: AivoyaJobQueue
  readonly llm: LlmProvider
  readonly reliability: NodeConfig['reliability']
  readonly tenantId: string
  readonly actorId: string
  readonly jobId: string
  readonly parseJobId: string
  readonly productId: string
  readonly productFileId: string
  readonly bullJobId: string
  createDispatcher(queue?: Queue<JobEnvelope>, hook?: ConstructorParameters<typeof OutboxDispatcher>[4]): OutboxDispatcher
  dispatch(): Promise<void>
  run(): Promise<void>
  executeProcessorDirectly(attemptNumber: number): Promise<void>
  claimForDirectProcessorCrash(): Promise<void>
  reconcileKilledDelivery(): Promise<void>
  makeOutboxAvailable(): Promise<void>
  expireOutboxLease(): Promise<void>
  readState(): Promise<RecoveryState>
  countEvidence(): Promise<number>
  countExtractionAudits(): Promise<number>
  allBullJobIds(): Promise<string[]>
  assertRecovered(expected: RecoveredExpectation): Promise<void>
  close(): Promise<void>
}

type RecoveryState = Awaited<ReturnType<typeof readRecoveryState>>

async function createRecoveryFixture(options: RecoveryOptions = {}): Promise<RecoveryFixture> {
  const postgres = getPostgres16Fixture()
  const redisUrl = inject('aivoyaRedisUrl')
  const admin = postgres.createAdminClient()
  const app = createDatabaseClient(postgres.urls.app)
  const worker = createDatabaseClient(postgres.urls.worker)
  const reliability = loadNodeConfig({
    APP_ENV: 'test',
    NODE_ENV: 'test',
    DATABASE_URL: postgres.urls.worker,
    REDIS_URL: redisUrl,
    WEB_ORIGIN: 'http://127.0.0.1:3344',
    BULLMQ_PREFIX: `aivoya:parse-recovery:${randomUUID()}`,
  }, 'worker').reliability
  const queue = createJobQueue(redisUrl, reliability)
  await queue.waitUntilReady()

  const actor = await admin.user.create({
    data: {
      emailNormalized: `parse-recovery-${randomUUID()}@aivoya.local`,
      displayName: 'Parse recovery actor',
    },
  })
  const tenant = await admin.tenant.create({
    data: {
      slug: `parse-recovery-${randomUUID()}`,
      name: 'Parse recovery tenant',
      createdById: actor.id,
    },
  })
  const tenantContext = (): TenantTransactionContext => ({
    tenantId: tenant.id,
    actorId: actor.id,
    requestId: randomUUID(),
  })
  const periodKey = productParsePeriodKey()
  await seedProductParseQuota(admin, tenant.id, periodKey)
  const source = await seedProductFile(admin, tenant.id, actor.id)
  const quota = new QuotaService()
  const outbox = new OutboxStore({
    batchSize: reliability.outboxBatchSize,
    leaseMs: reliability.outboxLeaseMs,
    maxAttempts: reliability.outboxMaxAttempts,
    maxAgeMs: reliability.outboxMaxAgeHours * 60 * 60 * 1_000,
    maxDelayMs: reliability.outboxMaxDelayMs,
  })
  const productJobs = new ProductJobStore(new JobStore(outbox, new EventStore()))
  const jobId = randomUUID()
  const parseJobId = randomUUID()
  const acceptedContext = tenantContext()
  await runTransaction(app, acceptedContext, (tx) => productJobs.createParseJob(tx, {
    jobId,
    parseJobId,
    tenantId: tenant.id,
    actorId: actor.id,
    requestId: acceptedContext.requestId,
    correlationId: randomUUID(),
    productId: source.productId,
    productFileId: source.productFileId,
    pipelineVersion: 'phase1e-recovery-v1',
    maxAttempts: reliability.jobAttempts,
  }, async () => {
    await quota.reserve(tx, acceptedContext, {
      entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY,
      periodKey,
      amount: PRODUCT_PARSE_QUOTA_AMOUNT,
      operationKey: jobQuotaOperationKeys(jobId, 0).reserve,
    })
  }))

  const storage = deterministicStorage()
  const llm = deterministicLlm()
  const processor = new ProductParseProcessor({
    storage,
    extractors: new DocumentExtractorRegistry(),
    llm,
    ...(options.afterProviderResultBeforeCommit
      ? { afterProviderResultBeforeCommit: options.afterProviderResultBeforeCommit }
      : {}),
    runTransaction: (context, callback) => runTransaction(worker, context, callback),
  })
  const runner = new JobRunner(
    new Map([['product.parse.v1', processor]]),
    reliability,
    quota,
    options.afterProcessorResultBeforeSuccess
      ? { afterProcessorResultBeforeSuccess: options.afterProcessorResultBeforeSuccess }
      : undefined,
  )
  const tenants: TenantCatalog = { listActiveTenantIds: async () => [tenant.id] }
  const envelope: JobEnvelope = {
    jobId,
    tenantId: tenant.id,
    generation: 0,
    type: 'product.parse.v1',
    schemaVersion: 1,
  }
  const bullJobId = `${jobId}-0`
  let dispatcherOrdinal = 0

  const recoveryFixture: RecoveryFixture = {
    queue,
    llm,
    reliability,
    tenantId: tenant.id,
    actorId: actor.id,
    jobId,
    parseJobId,
    productId: source.productId,
    productFileId: source.productFileId,
    bullJobId,
    createDispatcher(selectedQueue = queue, hook = {}) {
      dispatcherOrdinal += 1
      return new OutboxDispatcher(
        selectedQueue,
        tenants,
        `parse-recovery-dispatcher-${dispatcherOrdinal}-${randomUUID()}`,
        reliability,
        hook,
      )
    },
    async dispatch() {
      await expect(recoveryFixture.createDispatcher().tick())
        .resolves.toEqual({ claimed: 1, dispatched: 1, failed: 0 })
    },
    async run() {
      await runner.run({ data: envelope, attemptsMade: 0 } as Job<JobEnvelope>)
    },
    async executeProcessorDirectly(attemptNumber) {
      await processor.execute({ parseJobId }, {
        tenantId: tenant.id,
        jobId,
        generation: 0,
        attemptNumber,
        maxAttempts: reliability.jobAttempts,
        signal: new AbortController().signal,
        reportProgress: async () => undefined,
      })
    },
    async claimForDirectProcessorCrash() {
      await admin.backgroundJob.update({
        where: { id: jobId },
        data: {
          status: 'RUNNING',
          attemptCount: 1,
          startedAt: new Date(),
          heartbeatAt: new Date(),
          resourceVersion: { increment: 1 },
        },
      })
    },
    async reconcileKilledDelivery() {
      const delivery = await queue.getJob(bullJobId)
      await delivery?.remove()
      await admin.backgroundJob.update({
        where: { id: jobId },
        data: { heartbeatAt: new Date(Date.now() - reliability.jobStaleAfterMs - 1) },
      })
      const reconciler = new JobReconciler(queue, tenants, reliability)
      await expect(reconciler.tick()).resolves.toMatchObject({ stale: 1, rebuilt: 1 })
      await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: jobId } }))
        .resolves.toMatchObject({ status: 'QUEUED', attemptCount: 1, generation: 0 })
    },
    async makeOutboxAvailable() {
      await admin.outboxEvent.updateMany({
        where: { tenantId: tenant.id, backgroundJobId: jobId },
        data: { status: 'PENDING', availableAt: new Date(0), leaseOwner: null, leaseUntil: null },
      })
    },
    async expireOutboxLease() {
      await admin.outboxEvent.updateMany({
        where: { tenantId: tenant.id, backgroundJobId: jobId },
        data: { leaseUntil: new Date(0) },
      })
    },
    readState: () => readRecoveryState(admin, tenant.id, jobId, parseJobId, source.productId, source.productFileId),
    countEvidence: () => admin.knowledgeEvidence.count({
      where: { knowledgeVersion: { sourceParseJobId: parseJobId } },
    }),
    countExtractionAudits: () => admin.auditEvent.count({
      where: {
        tenantId: tenant.id,
        action: 'KNOWLEDGE_EXTRACTION_COMMITTED',
        resourceId: source.productFileId,
      },
    }),
    async allBullJobIds() {
      const jobs = await queue.getJobs(['waiting', 'active', 'completed', 'failed', 'delayed', 'paused'])
      return jobs.map(({ id }) => id).filter((id): id is string => id !== undefined).sort()
    },
    assertRecovered: async (expected) => assertRecovered(recoveryFixture, admin, expected),
    async close() {
      try {
        await queue.obliterate({ force: true })
      } finally {
        await Promise.allSettled([
          closeJobQueue(queue),
          admin.$disconnect(),
          app.$disconnect(),
          worker.$disconnect(),
        ])
      }
    },
  }
  return recoveryFixture
}

async function seedProductParseQuota(
  admin: DatabaseClient,
  tenantId: string,
  periodKey: string,
): Promise<void> {
  await admin.entitlementDefinition.upsert({
    where: { key: PRODUCT_PARSE_ENTITLEMENT_KEY },
    update: {},
    create: {
      key: PRODUCT_PARSE_ENTITLEMENT_KEY,
      kind: 'QUOTA',
      description: 'Product parse jobs',
      unit: 'job',
    },
  })
  const plan = await admin.plan.create({
    data: { key: `parse-recovery-${randomUUID()}`, version: 1, name: 'Parse recovery plan' },
  })
  await admin.planEntitlement.create({
    data: {
      planId: plan.id,
      planVersion: plan.version,
      entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY,
      limitValue: 10n,
    },
  })
  await admin.plan.update({ where: { id: plan.id }, data: { publishedAt: new Date() } })
  const subscription = await admin.tenantSubscription.create({
    data: {
      tenantId,
      planId: plan.id,
      planVersion: plan.version,
      startsAt: new Date(0),
    },
  })
  await admin.quotaBucket.create({
    data: {
      tenantId,
      subscriptionId: subscription.id,
      entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY,
      periodKey,
      limitValue: 10n,
    },
  })
}

async function seedProductFile(
  admin: DatabaseClient,
  tenantId: string,
  actorId: string,
): Promise<{ productId: string; productFileId: string }> {
  const product = await admin.product.create({
    data: {
      tenantId,
      name: `Parse recovery product ${randomUUID()}`,
      description: 'Deterministic product parse recovery fixture',
      createdById: actorId,
      updatedById: actorId,
    },
  })
  const productFileId = randomUUID()
  const objectKey = `tenants/${tenantId}/uploads/${randomUUID()}/source.txt`
  const upload = await admin.fileUpload.create({
    data: {
      tenantId,
      providerKey: 's3',
      providerUploadId: randomUUID(),
      objectKey,
      originalName: 'source.txt',
      declaredMimeType: 'text/plain',
      declaredSize: 22n,
      detectedMimeType: 'text/plain',
      verifiedSize: 22n,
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
    },
  })
  await admin.productFile.create({
    data: {
      id: productFileId,
      tenantId,
      productId: product.id,
      uploadId: upload.id,
      objectKey,
      originalName: upload.originalName,
      mimeType: 'text/plain',
      size: 22n,
      sha256: 'a'.repeat(64),
      kind: 'DOCUMENT',
      status: 'READY',
      createdById: actorId,
    },
  })
  return { productId: product.id, productFileId }
}

function deterministicStorage(): ObjectStorageProvider {
  return {
    getObject: vi.fn(async () => new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('Grounded recovery fact'))
        controller.close()
      },
    })),
  } as unknown as ObjectStorageProvider
}

function deterministicLlm(): LlmProvider {
  return {
    completeStructured: vi.fn(async (input) => ({
      value: input.parse({
        entries: [{
          dimension: 'FACTS',
          title: 'Recovered grounded fact',
          body: 'A single fact grounded in the deterministic source.',
          confidence: 91,
          evidence: [{ segmentId: 'segment-000001', confidence: 93 }],
        }],
      }),
      usage: { inputTokens: 10, outputTokens: 10 },
    })),
  }
}

async function readRecoveryState(
  admin: DatabaseClient,
  tenantId: string,
  jobId: string,
  parseJobId: string,
  productId: string,
  productFileId: string,
) {
  const [job, outbox, productFile, parseJobs, knowledgeEntries, attempts, ledger] = await Promise.all([
    admin.backgroundJob.findUniqueOrThrow({ where: { id: jobId } }),
    admin.outboxEvent.findFirstOrThrow({ where: { tenantId, backgroundJobId: jobId } }),
    admin.productFile.findUniqueOrThrow({ where: { id: productFileId } }),
    admin.parseJob.findMany({ where: { tenantId, id: parseJobId } }),
    admin.knowledgeEntry.findMany({
      where: { tenantId, productId },
      orderBy: { id: 'asc' },
      include: {
        versions: {
          orderBy: { versionNumber: 'asc' },
          include: { evidence: { orderBy: { id: 'asc' } } },
        },
      },
    }),
    admin.jobAttempt.findMany({
      where: { tenantId, backgroundJobId: jobId },
      orderBy: { attemptNumber: 'asc' },
    }),
    admin.usageLedger.findMany({
      where: {
        tenantId,
        operationKey: { startsWith: `job:${jobId}:g0:` },
      },
      orderBy: { createdAt: 'asc' },
    }),
  ])
  return { job, outbox, productFile, parseJobs, knowledgeEntries, attempts, ledger }
}

async function assertRecovered(
  fixture: RecoveryFixture,
  admin: DatabaseClient,
  expected: RecoveredExpectation,
): Promise<void> {
  const state = await fixture.readState()
  expect(state.parseJobs).toHaveLength(1)
  expect(state.job).toMatchObject({
    status: 'SUCCEEDED',
    generation: 0,
    attemptCount: expected.attemptCount,
    progress: 100,
    result: expectedResult(fixture),
  })
  expect(state.outbox).toMatchObject({
    status: 'DISPATCHED',
    attempts: expected.outboxAttempts,
    leaseOwner: null,
    leaseUntil: null,
  })
  expect(state.productFile.status).toBe('PARSED')
  expect(state.knowledgeEntries).toHaveLength(1)
  expect(state.knowledgeEntries[0]).toMatchObject({
    currentVersionNumber: 1,
    versions: [{
      versionNumber: 1,
      origin: 'AI_EXTRACTED',
      sourceParseJobId: fixture.parseJobId,
      evidence: [{ productFileId: fixture.productFileId }],
    }],
  })
  expect(state.knowledgeEntries[0]!.versions).toHaveLength(1)
  expect(state.knowledgeEntries[0]!.versions[0]!.evidence).toHaveLength(1)
  expect(state.attempts).toHaveLength(1)
  expect(state.attempts[0]).toMatchObject({
    generation: 0,
    attemptNumber: expected.attemptCount,
    outcome: 'SUCCEEDED',
  })
  expect(state.ledger.map(({ action, operationKey, reserveOperationKey }) => ({
    action,
    operationKey,
    reserveOperationKey,
  }))).toEqual([
    {
      action: 'RESERVE',
      operationKey: jobQuotaOperationKeys(fixture.jobId, 0).reserve,
      reserveOperationKey: null,
    },
    {
      action: 'COMMIT',
      operationKey: jobQuotaOperationKeys(fixture.jobId, 0).commit,
      reserveOperationKey: jobQuotaOperationKeys(fixture.jobId, 0).reserve,
    },
  ])
  await expect(admin.quotaBucket.findUniqueOrThrow({
    where: {
      tenantId_entitlementKey_periodKey: {
        tenantId: fixture.tenantId,
        entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY,
        periodKey: productParsePeriodKey(),
      },
    },
  })).resolves.toMatchObject({ usedValue: 1n, reservedValue: 0n })
  await expect(admin.auditEvent.count({
    where: {
      tenantId: fixture.tenantId,
      action: 'KNOWLEDGE_EXTRACTION_COMMITTED',
      resourceId: fixture.productFileId,
    },
  })).resolves.toBe(1)
  const entryId = state.knowledgeEntries[0]!.id
  const [knowledgeEvents, jobEvents, deadLetters] = await Promise.all([
    admin.systemEvent.findMany({
      where: { tenantId: fixture.tenantId, aggregateId: entryId },
      orderBy: { streamId: 'asc' },
    }),
    admin.systemEvent.findMany({
      where: { tenantId: fixture.tenantId, aggregateId: fixture.jobId },
      orderBy: { streamId: 'asc' },
    }),
    admin.deadLetterEntry.count({
      where: { tenantId: fixture.tenantId, backgroundJobId: fixture.jobId },
    }),
  ])
  expect(knowledgeEvents.map(({ name }) => name)).toEqual(['knowledge.updated'])
  expect(jobEvents.filter(({ name }) => name === 'job.queued')).toHaveLength(1)
  expect(jobEvents.filter(({ name }) => name === 'job.succeeded')).toHaveLength(1)
  expect(deadLetters).toBe(0)
  expect(await fixture.allBullJobIds()).toEqual([fixture.bullJobId])
}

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
