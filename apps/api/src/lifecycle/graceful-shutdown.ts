export interface ApiShutdownOptions {
  stopAccepting(): Promise<void>
  broadcastShutdown(): Promise<void>
  closeSse(): Promise<void>
  closeDatabase(): Promise<void>
  flushErrors(timeoutMs: number): Promise<unknown>
  logFailure(error: unknown): void
  forceExit(code: number): void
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
