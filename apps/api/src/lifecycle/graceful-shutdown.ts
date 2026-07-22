import { flushErrorReporter, type ErrorReporter } from '@aivoya/observability'

export interface ApiShutdownOptions {
  stopAccepting(): Promise<void>
  broadcastShutdown(): Promise<void>
  closeSse(): Promise<void>
  closeDatabase(): Promise<void>
  flushErrors(timeoutMs: number): Promise<unknown>
  logFailure(error: unknown): void
  forceExit(code: number): void
}

export interface ApiShutdownResources {
  httpServer: { close(): unknown }
  sseConnections: {
    broadcastShutdown(): Promise<void>
    closeAll(): Promise<void>
  }
  application: { close(): Promise<void> }
  reporter: ErrorReporter
  forceExit(code: number): void
}

export function createApiShutdownOptions(resources: ApiShutdownResources): ApiShutdownOptions {
  return {
    stopAccepting: async () => { resources.httpServer.close() },
    broadcastShutdown: () => resources.sseConnections.broadcastShutdown(),
    closeSse: () => resources.sseConnections.closeAll(),
    closeDatabase: () => resources.application.close(),
    flushErrors: (timeoutMs) => flushErrorReporter(resources.reporter, timeoutMs),
    logFailure: (error) => resources.reporter.capture(error, { code: 'API_SHUTDOWN_FAILURE' }),
    forceExit: resources.forceExit,
  }
}

export function createApiShutdown(options: ApiShutdownOptions): () => Promise<void> {
  let started = false

  return async () => {
    if (started) {
      options.forceExit(1)
      return
    }
    started = true

    const steps = [
      () => options.stopAccepting(),
      () => options.broadcastShutdown(),
      () => options.closeSse(),
      () => options.closeDatabase(),
      () => options.flushErrors(2_000),
    ]

    for (const step of steps) {
      try {
        await step()
      } catch (error) {
        options.logFailure(error)
      }
    }
  }
}

export function installApiShutdown(options: ApiShutdownOptions): void {
  const shutdown = createApiShutdown(options)
  process.on('SIGTERM', () => { void shutdown() })
  process.on('SIGINT', () => { void shutdown() })
}
