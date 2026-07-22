import { loadNodeConfig } from '@aivoya/config'
import { createErrorReporter, createProcessErrorBoundary } from '@aivoya/observability'
import { createWorkerRuntime } from './runtime.js'

const config = loadNodeConfig(process.env, 'worker')
const reporter = await createErrorReporter(config.sentry)
const terminal = createProcessErrorBoundary(reporter, { exit: (code) => process.exit(code) })
process.once('uncaughtException', (error) => {
  void terminal.handle(error, { code: 'PROCESS_UNCAUGHT_EXCEPTION' })
})
process.once('unhandledRejection', (error) => {
  void terminal.handle(error, { code: 'PROCESS_UNHANDLED_REJECTION' })
})

const runtime = createWorkerRuntime([])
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
  try {
    await runtime.stop()
    await reporter.flush(2_000)
    process.exit(0)
  } catch (error) {
    await terminal.handle(error, { code: 'WORKER_SHUTDOWN_FAILURE' })
  }
}

process.once('SIGINT', () => void shutdown())
process.once('SIGTERM', () => void shutdown())
