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

export async function flushErrorReporter(reporter: ErrorReporter, timeoutMs: number): Promise<boolean> {
  const requestedTimeout = Number.isFinite(timeoutMs) ? Math.max(0, timeoutMs) : 2_000
  const boundedTimeout = Math.min(requestedTimeout, 2_000)
  let timeout: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<boolean>((resolve) => {
    timeout = setTimeout(() => resolve(false), boundedTimeout)
  })
  const flush = Promise.resolve()
    .then(() => reporter.flush(boundedTimeout))
    .then((result) => result === true, () => false)

  try {
    return await Promise.race([flush, deadline])
  } finally {
    if (timeout) clearTimeout(timeout)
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
  try {
    return (await importer()).createSentryErrorReporter(config)
  } catch {
    return new NoopErrorReporter()
  }
}
