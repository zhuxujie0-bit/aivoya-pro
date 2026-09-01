import { randomUUID } from 'node:crypto'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import {
  EventStore,
  JobStore,
  OutboxStore,
  QuotaService,
  TEST_JOB_ENTITLEMENT_KEY,
  TEST_JOB_PERIOD_KEY,
  TEST_JOB_QUOTA_AMOUNT,
  jobQuotaOperationKeys,
  type PrismaClient,
  withTenantTransaction,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { inject } from 'vitest'
import { closeJobQueue, createJobQueue, type AivoyaJobQueue } from '../queues/job-queue.js'
import { OutboxDispatcher } from '../outbox/outbox-dispatcher.js'
import type { TenantCatalog } from '../outbox/outbox-dispatcher.js'
import { JobRunner } from '../processors/job-runner.js'
import { createProcessorRegistry } from '../processors/processor-registry.js'
import type { JobProcessor } from '../processors/echo.processor.js'

export type FixtureJob = Readonly<{ id: string; tenantId: string; actorId: string }>
export type FixtureProductParseJob = FixtureJob & Readonly<{
  parseJobId: string
  productId: string
  productFileId: string
  objectKey: string
}>

export interface WorkerIntegrationFixture {
  readonly queue: AivoyaJobQueue
  readonly dispatcher: OutboxDispatcher
  readonly tenants: TenantCatalog
  readonly reliability: NodeConfig['reliability']
  readonly runner: JobRunner
  createRunner(processor: JobProcessor, quota?: QuotaService): JobRunner
  seedAcceptedEchoJob(): Promise<FixtureJob>
  seedQueuedEchoJob(input?: { input?: { text: string }; maxAttempts?: number }): Promise<FixtureJob>
  seedQueuedProductParseJob(input?: { maxAttempts?: number }): Promise<FixtureProductParseJob>
  seedAcceptedEchoJobs(count: number): Promise<FixtureJob[]>
  seedFreshRunningEchoJobs(count: number): Promise<void>
  seedStaleRunningEchoJob(input: { heartbeatAgeMs: number }): Promise<FixtureJob>
  refreshHeartbeat(job: FixtureJob): Promise<void>
  claimOutbox(job: FixtureJob, leaseUntil: Date): Promise<void>
  readOutbox(job: FixtureJob): Promise<{ status: string; leaseOwner: string | null; leaseUntil: Date | null }>
  bullJob(job: FixtureJob, attemptsMade: number): { data: { jobId: string; tenantId: string; generation: number; type: 'system.test.echo.v1'; schemaVersion: 1 }; attemptsMade: number }
  readJob(job: FixtureJob): Promise<{ status: string; result: unknown; errorCode: string | null; attemptCount: number; progress: number } | null>
  readAttempts(job: FixtureJob): Promise<Array<{
    id: string
    attemptNumber: number
    outcome: string | null
    startedAt: Date | null
    finishedAt: Date | null
    durationMs: number | null
  }>>
  readEventNames(job: FixtureJob): Promise<string[]>
  countEchoResults(job: FixtureJob): Promise<number>
  countDeadLetters(job: FixtureJob): Promise<number>
  readTestJobQuota(): Promise<{ used: bigint; reserved: bigint }>
  readUsageLedger(job: FixtureJob): Promise<Array<{ action: string; operationKey: string; reserveOperationKey: string | null }>>
  forceRequeue(job: FixtureJob): Promise<void>
  releaseOutboxLease(job: FixtureJob): Promise<void>
  observedLeaseDurations(): readonly number[]
  observeDispatcherSleeps(): { readonly delays: number[] }
  runDispatcherIterations(iterations: number): Promise<void>
  close(): Promise<void>
}

export type WorkerIntegrationFixtureOptions = Readonly<{
  reliability?: Partial<NodeConfig['reliability']>
  throwAfterQueueAddOnce?: boolean
  processor?: JobProcessor
}>

export async function createWorkerIntegrationFixture(
  options: WorkerIntegrationFixtureOptions = {},
): Promise<WorkerIntegrationFixture> {
  const postgres = getPostgres16Fixture()
  const redisUrl = inject('aivoyaRedisUrl')
  const admin = postgres.createAdminClient()
  const reliability = {
    ...loadNodeConfig({
      APP_ENV: 'test',
      NODE_ENV: 'test',
      DATABASE_URL: postgres.urls.worker,
      REDIS_URL: redisUrl,
      WEB_ORIGIN: 'http://127.0.0.1:3344',
      BULLMQ_PREFIX: `aivoya:test:${randomUUID()}`,
    }, 'worker').reliability,
    ...options.reliability,
  }
  const queue = createJobQueue(redisUrl, reliability)
  await queue.waitUntilReady()

  const actor = await admin.user.create({
    data: { emailNormalized: `worker-${randomUUID()}@aivoya.local`, displayName: 'Worker fixture' },
  })
  const tenant = await admin.tenant.create({
    data: { slug: `worker-${randomUUID()}`, name: 'Worker fixture', createdById: actor.id },
  })
  const tenants: TenantCatalog = {
    listActiveTenantIds: async () => [tenant.id],
  }
  const context = { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() }
  await admin.entitlementDefinition.upsert({
    where: { key: TEST_JOB_ENTITLEMENT_KEY },
    update: {},
    create: { key: TEST_JOB_ENTITLEMENT_KEY, kind: 'QUOTA', description: 'Worker test jobs', unit: 'job' },
  })
  const plan = await admin.plan.create({ data: { key: `worker-jobs-${randomUUID()}`, version: 1, name: 'Worker jobs' } })
  await admin.planEntitlement.create({ data: {
    planId: plan.id, planVersion: plan.version, entitlementKey: TEST_JOB_ENTITLEMENT_KEY, limitValue: 10n,
  } })
  await admin.plan.update({ where: { id: plan.id }, data: { publishedAt: new Date() } })
  const subscription = await admin.tenantSubscription.create({ data: {
    tenantId: tenant.id, planId: plan.id, planVersion: plan.version, startsAt: new Date(0),
  } })
  await admin.quotaBucket.create({ data: {
    tenantId: tenant.id, subscriptionId: subscription.id, entitlementKey: TEST_JOB_ENTITLEMENT_KEY,
    periodKey: TEST_JOB_PERIOD_KEY, limitValue: 10n,
  } })
  const outbox = new OutboxStore({
    batchSize: reliability.outboxBatchSize,
    leaseMs: reliability.outboxLeaseMs,
    maxAttempts: reliability.outboxMaxAttempts,
    maxAgeMs: reliability.outboxMaxAgeHours * 60 * 60 * 1_000,
    maxDelayMs: reliability.outboxMaxDelayMs,
  })
  const jobs = new JobStore(outbox, new EventStore())
  const quota = new QuotaService()
  const runner = new JobRunner(
    options.processor ? new Map([['system.test.echo.v1', options.processor]]) : createProcessorRegistry('test'),
    reliability,
    quota,
  )
  const leaseDurations: number[] = []
  const sleeps: number[] = []
  let throwAfterQueueAdd = options.throwAfterQueueAddOnce ?? false
  let completedTicks = 0
  let targetTicks: number | undefined
  let runningController: AbortController | undefined
  const dispatcher = new OutboxDispatcher(
    queue,
    tenants,
    `dispatcher-${randomUUID()}`,
    reliability,
    {
      async afterClaim({ rows, leaseMs }) {
        if (rows.length > 0) leaseDurations.push(leaseMs)
      },
      async afterQueueAdd() {
        if (!throwAfterQueueAdd) return
        throwAfterQueueAdd = false
        throw new Error('AIVOYA_FAULT_AFTER_QUEUE_ADD')
      },
      async afterTick() {
        completedTicks += 1
        if (targetTicks !== undefined && completedTicks >= targetTicks) runningController?.abort()
      },
      async beforeSleep(delayMs) {
        sleeps.push(delayMs)
      },
    },
  )

  async function seedAcceptedEchoJob(input: { input?: { text: string }; maxAttempts?: number } = {}): Promise<FixtureJob> {
    const id = randomUUID()
    const requestId = randomUUID()
    await withTenantTransaction({ ...context, requestId }, async (tx) => {
      await quota.reserve(tx, { ...context, requestId }, {
        entitlementKey: TEST_JOB_ENTITLEMENT_KEY,
        periodKey: TEST_JOB_PERIOD_KEY,
        amount: TEST_JOB_QUOTA_AMOUNT,
        operationKey: jobQuotaOperationKeys(id, 0).reserve,
      })
      await jobs.createEchoJob(tx, {
        jobId: id,
        tenantId: tenant.id,
        actorId: actor.id,
        requestId,
        correlationId: randomUUID(),
        businessKey: `echo:${id}`,
        text: input.input?.text ?? 'hello',
        maxAttempts: input.maxAttempts ?? reliability.jobAttempts,
      })
    })
    return { id, tenantId: tenant.id, actorId: actor.id }
  }

  return {
    queue,
    dispatcher,
    tenants,
    reliability,
    runner,
    createRunner(processor, runnerQuota = new QuotaService()) {
      return new JobRunner(new Map([['system.test.echo.v1', processor]]), reliability, runnerQuota)
    },
    seedAcceptedEchoJob,
    async seedQueuedEchoJob(input) {
      const job = await seedAcceptedEchoJob(input)
      await dispatcher.tick()
      return job
    },
    async seedQueuedProductParseJob(input = {}) {
      const jobId = randomUUID()
      const parseJobId = randomUUID()
      const productFileId = randomUUID()
      const objectKey = `tenants/${tenant.id}/uploads/${randomUUID()}/source.txt`
      const product = await admin.product.create({ data: {
        tenantId: tenant.id,
        name: `Worker parse product ${randomUUID()}`,
        description: 'Worker parse fixture',
        createdById: actor.id,
        updatedById: actor.id,
      } })
      const upload = await admin.fileUpload.create({ data: {
        tenantId: tenant.id,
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
        createdById: actor.id,
      } })
      await admin.productFile.create({ data: {
        id: productFileId,
        tenantId: tenant.id,
        productId: product.id,
        uploadId: upload.id,
        objectKey,
        originalName: upload.originalName,
        mimeType: 'text/plain',
        size: 20n,
        sha256: 'a'.repeat(64),
        kind: 'DOCUMENT',
        status: 'READY',
        createdById: actor.id,
      } })
      await admin.$transaction(async (tx) => {
        await quota.reserve(tx, context, {
          entitlementKey: TEST_JOB_ENTITLEMENT_KEY,
          periodKey: TEST_JOB_PERIOD_KEY,
          amount: TEST_JOB_QUOTA_AMOUNT,
          operationKey: jobQuotaOperationKeys(jobId, 0).reserve,
        })
        await tx.backgroundJob.create({ data: {
          id: jobId,
          tenantId: tenant.id,
          type: 'product.parse.v1',
          businessKey: `product-parse:${productFileId}:fixture`,
          status: 'QUEUED',
          requestedById: actor.id,
          requestId: randomUUID(),
          input: { parseJobId },
          maxAttempts: input.maxAttempts ?? reliability.jobAttempts,
        } })
        await tx.parseJob.create({ data: {
          id: parseJobId,
          tenantId: tenant.id,
          productId: product.id,
          productFileId,
          backgroundJobId: jobId,
          pipelineVersion: 'fixture',
          requestedById: actor.id,
        } })
      })
      return {
        id: jobId,
        tenantId: tenant.id,
        actorId: actor.id,
        parseJobId,
        productId: product.id,
        productFileId,
        objectKey,
      }
    },
    async seedAcceptedEchoJobs(count) {
      const seeded: FixtureJob[] = []
      for (let index = 0; index < count; index += 1) seeded.push(await seedAcceptedEchoJob())
      return seeded
    },
    async seedFreshRunningEchoJobs(count) {
      await admin.backgroundJob.createMany({
        data: Array.from({ length: count }, (_, index) => ({
          tenantId: tenant.id,
          type: 'system.test.echo.v1',
          businessKey: `running:${randomUUID()}:${index}`,
          status: 'RUNNING' as const,
          requestedById: actor.id,
          requestId: randomUUID(),
          input: { text: 'still running' },
          heartbeatAt: new Date(),
        })),
      })
    },
    async seedStaleRunningEchoJob({ heartbeatAgeMs }) {
      const job = await seedAcceptedEchoJob()
      await admin.backgroundJob.update({
        where: { id: job.id },
        data: {
          status: 'RUNNING',
          heartbeatAt: new Date(Date.now() - heartbeatAgeMs),
        },
      })
      return job
    },
    async refreshHeartbeat(job) {
      await admin.backgroundJob.update({
        where: { id: job.id },
        data: { heartbeatAt: new Date() },
      })
    },
    async claimOutbox(job, leaseUntil) {
      await admin.outboxEvent.updateMany({
        where: { backgroundJobId: job.id },
        data: { status: 'CLAIMED', leaseOwner: 'active-dispatcher', leaseUntil },
      })
    },
    readOutbox: (job) => admin.outboxEvent.findFirstOrThrow({
      where: { backgroundJobId: job.id },
      select: { status: true, leaseOwner: true, leaseUntil: true },
    }),
    readJob: (job) => admin.backgroundJob.findUnique({
      where: { id: job.id },
      select: { status: true, result: true, errorCode: true, attemptCount: true, progress: true },
    }),
    readAttempts: (job) => admin.jobAttempt.findMany({
      where: { tenantId: job.tenantId, backgroundJobId: job.id },
      orderBy: { attemptNumber: 'asc' },
      select: { id: true, attemptNumber: true, outcome: true, startedAt: true, finishedAt: true, durationMs: true },
    }),
    bullJob: (job, attemptsMade) => ({
      data: { jobId: job.id, tenantId: job.tenantId, generation: 0, type: 'system.test.echo.v1', schemaVersion: 1 },
      attemptsMade,
    }),
    async readEventNames(job) {
      const events = await admin.systemEvent.findMany({
        where: { tenantId: job.tenantId, aggregateId: job.id },
        orderBy: { streamId: 'asc' },
        select: { name: true },
      })
      return events.map(({ name }) => name)
    },
    countEchoResults: (job) => admin.echoJobResult.count({ where: { backgroundJobId: job.id } }),
    countDeadLetters: (job) => admin.deadLetterEntry.count({ where: { backgroundJobId: job.id } }),
    async readTestJobQuota() {
      const bucket = await admin.quotaBucket.findFirstOrThrow({ where: { tenantId: tenant.id, entitlementKey: TEST_JOB_ENTITLEMENT_KEY } })
      return { used: bucket.usedValue, reserved: bucket.reservedValue }
    },
    async readUsageLedger(job) {
      return admin.usageLedger.findMany({
        where: { tenantId: job.tenantId },
        orderBy: { createdAt: 'asc' },
        select: { action: true, operationKey: true, reserveOperationKey: true },
      })
    },
    async forceRequeue(job) {
      await admin.backgroundJob.update({
        where: { id: job.id },
        data: { status: 'QUEUED', heartbeatAt: null, resourceVersion: { increment: 1 } },
      })
    },
    async releaseOutboxLease(job) {
      await admin.outboxEvent.updateMany({
        where: { backgroundJobId: job.id, status: { in: ['PENDING', 'CLAIMED'] } },
        data: { status: 'PENDING', availableAt: new Date(), leaseOwner: null, leaseUntil: null },
      })
    },
    observedLeaseDurations: () => leaseDurations,
    observeDispatcherSleeps: () => ({ delays: sleeps }),
    async runDispatcherIterations(iterations) {
      if (!Number.isInteger(iterations) || iterations < 1) throw new RangeError('iterations must be positive')
      runningController = new AbortController()
      targetTicks = completedTicks + iterations
      try {
        await dispatcher.run(runningController.signal)
      } finally {
        runningController = undefined
        targetTicks = undefined
      }
    },
    async close() {
      runningController?.abort()
      await Promise.allSettled([
        queue.drain(true),
        disconnectAdmin(admin),
      ])
      await closeJobQueue(queue)
    },
  }
}

async function disconnectAdmin(admin: PrismaClient): Promise<void> {
  await admin.$disconnect()
}
