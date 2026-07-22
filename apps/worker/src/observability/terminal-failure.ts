import type { ErrorReporter } from '@aivoya/observability'

export interface WorkerFailureContext {
  jobId: string
  jobType: string
  attempt: number
  maxAttempts: number
}

export function reportWorkerFailure(
  reporter: ErrorReporter,
  error: unknown,
  context: WorkerFailureContext,
): void {
  if (context.attempt < context.maxAttempts) return
  try {
    reporter.capture(error, {
      jobId: context.jobId,
      jobType: context.jobType,
      attempt: context.attempt,
      code: 'WORKER_TERMINAL_FAILURE',
    })
  } catch {
    // Error telemetry is best-effort and must not change the terminal job outcome.
  }
}
