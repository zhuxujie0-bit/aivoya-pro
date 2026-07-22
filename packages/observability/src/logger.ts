import pino, { type Logger } from 'pino'
import { requestContextStore } from './request-context.js'
import { sanitizeForTelemetry } from './redaction.js'

export type { Logger } from 'pino'

export interface LoggerOptions {
  service: string
  environment: string
  version: string
  level: string
}

export function createLogger(options: LoggerOptions): Logger {
  return pino({
    level: options.level,
    base: { service: options.service, environment: options.environment, version: options.version },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.secret', '*.token', '*.body'],
      censor: '[REDACTED]',
    },
    mixin: () => sanitizeForTelemetry(requestContextStore.get() ?? {}) as Record<string, unknown>,
    hooks: {
      logMethod(args, method) {
        const [first, ...rest] = args
        if (first && typeof first === 'object') {
          return method.apply(this, [sanitizeForTelemetry(first), ...rest])
        }
        return method.apply(this, args)
      },
    },
  })
}
