import 'reflect-metadata'
import {
  createErrorReporter,
  createProcessErrorBoundary,
  type ProcessErrorBoundary,
} from '@aivoya/observability'
import { bootstrapApi } from './bootstrap.js'
import { SseConnectionRegistry } from './events/sse-connection-registry.js'
import { createApiShutdownOptions, installApiShutdown } from './lifecycle/graceful-shutdown.js'
import { loadApiMainConfig, runApiStartupBoundary } from './lifecycle/startup-boundary.js'

let terminal: ProcessErrorBoundary | undefined

await runApiStartupBoundary(async () => {
  const config = loadApiMainConfig(process.env)
  const reporter = await createErrorReporter(config.sentry)
  terminal = createProcessErrorBoundary(reporter, { exit: (code) => process.exit(code) })

  process.once('uncaughtException', (error) => {
    void terminal?.handle(error, { code: 'PROCESS_UNCAUGHT_EXCEPTION' })
  })
  process.once('unhandledRejection', (error) => {
    void terminal?.handle(error, { code: 'PROCESS_UNHANDLED_REJECTION' })
  })

  const app = await bootstrapApi({ config, errorReporter: reporter })
  installApiShutdown(createApiShutdownOptions({
    httpServer: app.getHttpServer() as { close(): unknown },
    sseConnections: app.get(SseConnectionRegistry),
    application: app,
    reporter,
    forceExit: (code) => process.exit(code),
  }))
}, async (error) => {
  if (terminal) {
    await terminal.handle(error, { code: 'API_STARTUP_FAILURE' })
    return
  }
  const code = error instanceof Error && error.message === 'DEV_LOGIN_FORBIDDEN_IN_PRODUCTION'
    ? error.message
    : 'API_STARTUP_FAILURE'
  process.stderr.write(`${code}\n`)
  process.exitCode = 1
})
