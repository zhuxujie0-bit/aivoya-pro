import { flushErrorReporter, type ErrorReporter } from '@aivoya/observability'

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

export interface WorkerShutdownResources {
  processor?: { pause(): Promise<void>; drain(timeoutMs: number): Promise<boolean> }
  dispatcher?: { stop(): Promise<void> }
  reconciler?: { stop(): Promise<void> }
  connections: { stop(): Promise<void> }
  reporter: ErrorReporter
  forceExit(code: number): void
}

export function createWorkerShutdownOptions(resources: WorkerShutdownResources): WorkerShutdownOptions {
  return {
    pauseWorker: async () => { await resources.processor?.pause() },
    stopDispatcher: async () => { await resources.dispatcher?.stop() },
    stopReconciler: async () => { await resources.reconciler?.stop() },
    drainWorker: async (timeoutMs) => await resources.processor?.drain(timeoutMs) ?? true,
    closeConnections: () => resources.connections.stop(),
    flushErrors: (timeoutMs) => flushErrorReporter(resources.reporter, timeoutMs),
    logFailure: (error) => resources.reporter.capture(error, { code: 'WORKER_SHUTDOWN_FAILURE' }),
    forceExit: resources.forceExit,
  }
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
        try { options.logFailure(error) } catch { /* best effort */ }
      }
    }
  }
}

export function createWorkerShutdownSignalListener(shutdown: () => Promise<void>): () => void {
  return () => {
    try { void shutdown().catch(() => undefined) } catch { /* best effort */ }
  }
}

export function installWorkerShutdown(options: WorkerShutdownOptions): void {
  const shutdown = createWorkerShutdown(options)
  const listener = createWorkerShutdownSignalListener(shutdown)
  process.on('SIGTERM', listener)
  process.on('SIGINT', listener)
}
