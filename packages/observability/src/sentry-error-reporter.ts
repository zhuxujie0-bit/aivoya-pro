import * as Sentry from '@sentry/node'
import type { ErrorReporter, ErrorReporterConfig, ErrorReporterContext } from './error-reporter.js'
import { sanitizeForTelemetry } from './redaction.js'

type SentryOptions = NonNullable<Parameters<typeof Sentry.init>[0]>
type SentryEvent = Parameters<NonNullable<SentryOptions['beforeSend']>>[0]
type SentryException = NonNullable<NonNullable<SentryEvent['exception']>['values']>[number]
type SentryFrame = NonNullable<NonNullable<SentryException['stacktrace']>['frames']>[number]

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

function safeCoordinate(value: number | undefined): number | undefined {
  return Number.isSafeInteger(value) && (value ?? -1) >= 0 ? value : undefined
}

function sanitizeExceptionTree(exception: NonNullable<SentryEvent['exception']>): NonNullable<SentryEvent['exception']> {
  if (!exception.values) return {}
  return {
    values: exception.values.map((value) => {
      const safeValue: SentryException = {}
      if (value.type) safeValue.type = sanitizeString(value.type)
      if (value.value) safeValue.value = sanitizeString(value.value)
      if (value.stacktrace?.frames) {
        safeValue.stacktrace = {
          frames: value.stacktrace.frames.map((frame) => {
            const safeFrame: SentryFrame = {}
            if (frame.filename) safeFrame.filename = sanitizeString(frame.filename)
            if (frame.function) safeFrame.function = sanitizeString(frame.function)
            const lineno = safeCoordinate(frame.lineno)
            const colno = safeCoordinate(frame.colno)
            if (lineno !== undefined) safeFrame.lineno = lineno
            if (colno !== undefined) safeFrame.colno = colno
            return safeFrame
          }),
        }
      }
      return safeValue
    }),
  }
}

function sanitizeEvent(event: SentryEvent): SentryEvent {
  delete event.request
  delete event.user
  if (event.message) event.message = sanitizeString(event.message)
  if (event.extra) event.extra = sanitizeForTelemetry(event.extra) as Record<string, unknown>
  if (event.exception) event.exception = sanitizeExceptionTree(event.exception)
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
