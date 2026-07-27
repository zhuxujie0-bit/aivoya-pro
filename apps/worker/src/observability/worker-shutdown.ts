import {
  flushErrorReporter,
  type ErrorReporter,
  type ProcessErrorBoundary,
} from '@aivoya/observability'

export interface StoppableWorkerRuntime {
  stop(): Promise<void>
}

export async function shutdownWorker(
  runtime: StoppableWorkerRuntime,
  reporter: ErrorReporter,
  terminal: ProcessErrorBoundary,
  exit: (code: number) => void,
): Promise<void> {
  try {
    await runtime.stop()
  } catch (error) {
    await terminal.handle(error, { code: 'WORKER_SHUTDOWN_FAILURE' })
    return
  }
  await flushErrorReporter(reporter, 2_000)
  exit(0)
}
