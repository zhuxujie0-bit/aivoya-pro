import * as Sentry from '@sentry/node'
import type { ErrorReporter, ErrorReporterConfig, ErrorReporterContext } from './error-reporter.js'
import { sanitizeForTelemetry } from './redaction.js'

type SentryOptions = NonNullable<Parameters<typeof Sentry.init>[0]>
type SentryEvent = Parameters<NonNullable<SentryOptions['beforeSend']>>[0]

function sanitizeString(value: string): string {
  const sanitized = sanitizeForTelemetry({ message: value }) as { message?: unknown }
  return typeof sanitized.message === 'string' ? sanitized.message : '[REDACTED]'
}

function sanitizeCapturedError(error: unknown): unknown {
  const sanitized = sanitizeForTelemetry({ error }) as { error?: unknown }
  if (!(error instanceof Error) || !sanitized.error || typeof sanitized.error !== 'object') {
    return sanitized.error ?? new Error('Unknown error')
  }

  const fields = sanitized.error as { name?: unknown; message?: unknown; stack?: unknown; cause?: unknown }
  const safeError = new Error(typeof fields.message === 'string' ? fields.message : error.name)
  safeError.name = typeof fields.name === 'string' ? fields.name : error.name
  if (typeof fields.stack === 'string') safeError.stack = fields.stack
  if (fields.cause !== undefined) safeError.cause = fields.cause
  return safeError
}

function sanitizeEvent(event: SentryEvent): SentryEvent {
  delete event.request
  delete event.user
  if (event.message) event.message = sanitizeString(event.message)
  if (event.extra) event.extra = sanitizeForTelemetry(event.extra) as Record<string, unknown>
  for (const value of event.exception?.values ?? []) {
    if (value.value) value.value = sanitizeString(value.value)
    if (value.type) value.type = sanitizeString(value.type)
  }
  return event
}

class SentryErrorReporter implements ErrorReporter {
  capture(error: unknown, context: ErrorReporterContext = {}): void {
    Sentry.withScope((scope) => {
      scope.setExtras(sanitizeForTelemetry(context) as Record<string, unknown>)
      Sentry.captureException(sanitizeCapturedError(error))
    })
  }

  flush(timeoutMs: number): Promise<boolean> {
    return Sentry.flush(Math.min(Math.max(0, timeoutMs), 2_000))
  }
}

export function createSentryErrorReporter(config: ErrorReporterConfig): ErrorReporter {
  Sentry.init({
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    sendDefaultPii: false,
    tracesSampleRate: config.tracesSampleRate ?? (config.environment === 'production' ? 0.05 : 0),
    beforeSend: sanitizeEvent,
  })
  return new SentryErrorReporter()
}
