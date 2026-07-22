import { flushErrorReporter, type ErrorReporter, type ErrorReporterContext } from './error-reporter.js'

export interface ProcessErrorBoundary {
  handle(error: unknown, context?: ErrorReporterContext): Promise<void>
}

export interface ProcessErrorBoundaryOptions {
  exit(code: number): void
  context?: () => ErrorReporterContext
}

export function createProcessErrorBoundary(
  reporter: ErrorReporter,
  options: ProcessErrorBoundaryOptions,
): ProcessErrorBoundary {
  let handling = false

  return {
    async handle(error, context = {}) {
      if (handling) return
      handling = true
      try {
        reporter.capture(error, { ...options.context?.(), ...context })
      } catch {
        // A terminal telemetry failure must not start another error cycle.
      }
      await flushErrorReporter(reporter, 2_000)
      options.exit(1)
    },
  }
}
