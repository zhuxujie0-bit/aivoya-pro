export interface ErrorReporterContext {
  requestId?: string
  tenantId?: string | null
  actorId?: string | null
  jobId?: string
  code?: string
  [key: string]: unknown
}

export interface ErrorReporter {
  capture(error: unknown, context?: ErrorReporterContext): void
  flush(timeoutMs: number): Promise<boolean>
}

export interface ErrorReporterConfig {
  dsn: string | undefined
  environment: string
  release: string
  tracesSampleRate?: number
}

export class NoopErrorReporter implements ErrorReporter {
  capture(): void {}

  async flush(): Promise<boolean> {
    return true
  }
}

type ReporterImporter = () => Promise<{
  createSentryErrorReporter(config: ErrorReporterConfig): ErrorReporter
}>

export async function createErrorReporter(
  config: ErrorReporterConfig,
  importer: ReporterImporter = () => import('./sentry-error-reporter.js'),
): Promise<ErrorReporter> {
  if (!config.dsn) return new NoopErrorReporter()
  return (await importer()).createSentryErrorReporter(config)
}
