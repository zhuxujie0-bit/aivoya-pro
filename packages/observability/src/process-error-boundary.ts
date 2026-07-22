import type { ErrorReporter, ErrorReporterContext } from './error-reporter.js'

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
      } finally {
        try {
          await reporter.flush(2_000)
        } finally {
          options.exit(1)
        }
      }
    },
  }
}
