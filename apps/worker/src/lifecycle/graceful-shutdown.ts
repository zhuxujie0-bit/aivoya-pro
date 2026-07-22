export interface WorkerShutdownOptions {
  pauseWorker(): Promise<void>
  stopDispatcher(): Promise<void>
  stopReconciler(): Promise<void>
  drainWorker(timeoutMs: number): Promise<boolean>
  closeConnections(): Promise<void>
  flushErrors(timeoutMs: number): Promise<unknown>
  logFailure(error: unknown): void
  forceExit(code: number): void
}

export function createWorkerShutdown(options: WorkerShutdownOptions): () => Promise<void> {
  let started = false

  return async () => {
    if (started) {
      options.forceExit(1)
      return
    }
    started = true

    const steps = [
      () => options.pauseWorker(),
      () => options.stopDispatcher(),
      () => options.stopReconciler(),
      () => options.drainWorker(30_000),
      () => options.closeConnections(),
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

export function installWorkerShutdown(options: WorkerShutdownOptions): void {
  const shutdown = createWorkerShutdown(options)
  process.on('SIGTERM', () => { void shutdown() })
  process.on('SIGINT', () => { void shutdown() })
}
