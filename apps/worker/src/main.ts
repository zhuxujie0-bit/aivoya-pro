import { loadNodeConfig } from '@aivoya/config'
import { createDatabaseClient } from '@aivoya/database'
import { createErrorReporter, createProcessErrorBoundary } from '@aivoya/observability'
import { Redis } from 'ioredis'
import { createWorkerHealthRuntime } from './health/worker-readiness.js'
import { createWorkerRuntime } from './runtime.js'
import { shutdownWorker } from './observability/worker-shutdown.js'

const config = loadNodeConfig(process.env, 'worker')
const reporter = await createErrorReporter(config.sentry)
const terminal = createProcessErrorBoundary(reporter, { exit: (code) => process.exit(code) })
process.once('uncaughtException', (error) => {
  void terminal.handle(error, { code: 'PROCESS_UNCAUGHT_EXCEPTION' })
})
process.once('unhandledRejection', (error) => {
  void terminal.handle(error, { code: 'PROCESS_UNHANDLED_REJECTION' })
})

const database = createDatabaseClient(config.databaseUrl)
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
const runtime = createWorkerRuntime([dependencies])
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
