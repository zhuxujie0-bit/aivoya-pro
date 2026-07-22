import 'reflect-metadata'
import { loadNodeConfig } from '@aivoya/config'
import { createErrorReporter, createProcessErrorBoundary } from '@aivoya/observability'
import { bootstrapApi } from './bootstrap.js'
import { SseConnectionRegistry } from './events/sse-connection-registry.js'
import { createApiShutdownOptions, installApiShutdown } from './lifecycle/graceful-shutdown.js'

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
  installApiShutdown(createApiShutdownOptions({
    httpServer: app.getHttpServer() as { close(): unknown },
    sseConnections: app.get(SseConnectionRegistry),
    application: app,
    reporter,
    forceExit: (code) => process.exit(code),
  }))
} catch (error) {
  await terminal.handle(error, { code: 'API_STARTUP_FAILURE' })
}
