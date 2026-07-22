import { randomUUID } from 'node:crypto'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import {
  ActiveTenantCatalog,
  EventStore,
  JobStore,
  OutboxStore,
  type PrismaClient,
  withTenantTransaction,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { inject } from 'vitest'
import { closeJobQueue, createJobQueue, type AivoyaJobQueue } from '../queues/job-queue.js'
import { OutboxDispatcher } from '../outbox/outbox-dispatcher.js'

export type FixtureJob = Readonly<{ id: string; tenantId: string; actorId: string }>

export interface WorkerIntegrationFixture {
  readonly queue: AivoyaJobQueue
  readonly dispatcher: OutboxDispatcher
  seedAcceptedEchoJob(): Promise<FixtureJob>
  seedAcceptedEchoJobs(count: number): Promise<FixtureJob[]>
  readJob(job: FixtureJob): Promise<{ status: string } | null>
  readEventNames(job: FixtureJob): Promise<string[]>
  releaseOutboxLease(job: FixtureJob): Promise<void>
  observedLeaseDurations(): readonly number[]
  observeDispatcherSleeps(): { readonly delays: number[] }
  runDispatcherIterations(iterations: number): Promise<void>
  close(): Promise<void>
}

export type WorkerIntegrationFixtureOptions = Readonly<{
  reliability?: Partial<NodeConfig['reliability']>
  throwAfterQueueAddOnce?: boolean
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
  const context = { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() }
  const outbox = new OutboxStore({
    batchSize: reliability.outboxBatchSize,
    leaseMs: reliability.outboxLeaseMs,
    maxAttempts: reliability.outboxMaxAttempts,
    maxAgeMs: reliability.outboxMaxAgeHours * 60 * 60 * 1_000,
    maxDelayMs: reliability.outboxMaxDelayMs,
  })
  const jobs = new JobStore(outbox, new EventStore())
  const leaseDurations: number[] = []
  const sleeps: number[] = []
  let throwAfterQueueAdd = options.throwAfterQueueAddOnce ?? false
  let completedTicks = 0
  let targetTicks: number | undefined
  let runningController: AbortController | undefined
  const dispatcher = new OutboxDispatcher(
    queue,
    new ActiveTenantCatalog(),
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

  async function seedAcceptedEchoJob(): Promise<FixtureJob> {
    const id = randomUUID()
    await withTenantTransaction({ ...context, requestId: randomUUID() }, (tx) => jobs.createEchoJob(tx, {
      jobId: id,
      tenantId: tenant.id,
      actorId: actor.id,
      requestId: randomUUID(),
      correlationId: randomUUID(),
      businessKey: `echo:${id}`,
      text: 'hello',
      maxAttempts: reliability.jobAttempts,
    }))
    return { id, tenantId: tenant.id, actorId: actor.id }
  }

  return {
    queue,
    dispatcher,
    seedAcceptedEchoJob,
    async seedAcceptedEchoJobs(count) {
      const seeded: FixtureJob[] = []
      for (let index = 0; index < count; index += 1) seeded.push(await seedAcceptedEchoJob())
      return seeded
    },
    readJob: (job) => admin.backgroundJob.findUnique({
      where: { id: job.id },
      select: { status: true },
    }),
    async readEventNames(job) {
      const events = await admin.systemEvent.findMany({
        where: { tenantId: job.tenantId, aggregateId: job.id },
        orderBy: { streamId: 'asc' },
        select: { name: true },
      })
      return events.map(({ name }) => name)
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
