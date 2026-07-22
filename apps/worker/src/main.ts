import { loadNodeConfig } from '@aivoya/config'
import { ActiveTenantCatalog, getPrismaClient, QuotaService } from '@aivoya/database'
import { createErrorReporter, createProcessErrorBoundary } from '@aivoya/observability'
import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import { createWorkerHealthRuntime } from './health/worker-readiness.js'
import { OutboxDispatcher } from './outbox/outbox-dispatcher.js'
import { JobReconciler } from './reconciler/job-reconciler.js'
import { createWorkerRuntime } from './runtime.js'
import { shutdownWorker } from './observability/worker-shutdown.js'
import { closeJobQueue, createJobQueue } from './queues/job-queue.js'
import { createAbortableLoopRole, createProcessorWorkerRole, createWorkerRoles } from './roles.js'
import { JobRunner } from './processors/job-runner.js'
import { createProcessorRegistry } from './processors/processor-registry.js'

const config = loadNodeConfig(process.env, 'worker')
const reporter = await createErrorReporter(config.sentry)
const terminal = createProcessErrorBoundary(reporter, { exit: (code) => process.exit(code) })
process.once('uncaughtException', (error) => {
  void terminal.handle(error, { code: 'PROCESS_UNCAUGHT_EXCEPTION' })
})
process.once('unhandledRejection', (error) => {
  void terminal.handle(error, { code: 'PROCESS_UNHANDLED_REJECTION' })
})

const database = getPrismaClient()
const redis = new Redis(config.redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  retryStrategy: () => null,
})
redis.on('error', () => undefined)
const dependencies = createWorkerHealthRuntime({
  database: {
    $queryRawUnsafe: (sql) => database.$queryRawUnsafe(sql),
    $disconnect: () => database.$disconnect(),
  },
  redis,
})
const queue = createJobQueue(config.redisUrl, config.reliability)
const dispatcher = new OutboxDispatcher(
  queue,
  new ActiveTenantCatalog(),
  `worker-${randomUUID()}`,
  config.reliability,
)
const reconciler = new JobReconciler(queue, new ActiveTenantCatalog(), config.reliability)
const runner = new JobRunner(createProcessorRegistry(config.appEnv), config.reliability, new QuotaService())
const queueResource = {
  start: async () => undefined,
  stop: () => closeJobQueue(queue),
}
const roles = createWorkerRoles(config, {
  queue,
  processors: () => createProcessorWorkerRole({
    queueName: queue.name,
    redisConnection: queue.redisConnection,
    reliability: config.reliability,
    runner,
  }),
  outbox: () => createAbortableLoopRole((signal) => dispatcher.run(signal)),
  reconciler: () => createAbortableLoopRole((signal) => reconciler.run(signal)),
})
const runtime = createWorkerRuntime([queueResource, dependencies, ...roles])
try {
  await runtime.start()
  process.stdout.write('Aivoya worker runtime started\n')
} catch (error) {
  await terminal.handle(error, { code: 'WORKER_STARTUP_FAILURE' })
}

let closing = false
async function shutdown() {
  if (closing) process.exit(1)
  closing = true
  await shutdownWorker(runtime, reporter, terminal, (code) => process.exit(code))
}

process.once('SIGINT', () => void shutdown())
process.once('SIGTERM', () => void shutdown())
