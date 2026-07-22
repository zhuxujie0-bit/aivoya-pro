import 'reflect-metadata'
import { loadNodeConfig } from '@aivoya/config'
import { createErrorReporter, createProcessErrorBoundary } from '@aivoya/observability'
import { bootstrapApi } from './bootstrap.js'

let config
try {
  config = loadNodeConfig(process.env, 'api')
} catch (error) {
  if (process.env.APP_ENV === 'production' && process.env.DEV_LOGIN_ENABLED === 'true') {
    throw new Error('DEV_LOGIN_FORBIDDEN_IN_PRODUCTION')
  }
  throw error
}
const reporter = await createErrorReporter(config.sentry)
const terminal = createProcessErrorBoundary(reporter, { exit: (code) => process.exit(code) })

process.once('uncaughtException', (error) => {
  void terminal.handle(error, { code: 'PROCESS_UNCAUGHT_EXCEPTION' })
})
process.once('unhandledRejection', (error) => {
  void terminal.handle(error, { code: 'PROCESS_UNHANDLED_REJECTION' })
})

try {
  const app = await bootstrapApi({ config, errorReporter: reporter })
  let closing = false
  const shutdown = async () => {
    if (closing) return
    closing = true
    try {
      await app.close()
      await reporter.flush(2_000)
      process.exit(0)
    } catch (error) {
      await terminal.handle(error, { code: 'API_SHUTDOWN_FAILURE' })
    }
  }
  process.once('SIGINT', () => void shutdown())
  process.once('SIGTERM', () => void shutdown())
} catch (error) {
  await terminal.handle(error, { code: 'API_STARTUP_FAILURE' })
}
