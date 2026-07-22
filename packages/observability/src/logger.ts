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

type InternalChildFactory = (bindings: Record<string, unknown>, options?: unknown) => Logger

function enforceSanitizedChildren(logger: Logger, createChild: InternalChildFactory): Logger {
  const safeChild: InternalChildFactory = (bindings, childOptions) => {
    const sanitizedBindings = sanitizeForTelemetry(bindings) as Record<string, unknown>
    const child = createChild.call(logger, sanitizedBindings, childOptions)
    return enforceSanitizedChildren(child, createChild)
  }
  logger.child = safeChild as unknown as Logger['child']
  return logger
}

export function createLogger(options: LoggerOptions): Logger {
  const logger = pino({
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
        const sanitizedArgs = args.map(sanitizeForTelemetry) as typeof args
        return method.apply(this, sanitizedArgs)
      },
    },
  })
  return enforceSanitizedChildren(logger, logger.child as unknown as InternalChildFactory)
}
