const denied = /authorization|auth|cookie|password|secret|token|api[-_]?key|provider[-_]?key|idempotency[-_]?key|body|content|email/i
const allowed = new Set([
  'requestId', 'traceId', 'spanId', 'correlationId', 'causationId', 'tenantId', 'actorId',
  'membershipId', 'sessionId', 'jobId', 'jobType', 'generation', 'attempt', 'method',
  'routeTemplate', 'statusCode', 'durationMs', 'service', 'environment', 'version', 'level',
  'message', 'name', 'type', 'code', 'stack', 'cause', 'safeCode', 'error',
])

const CENSOR = '[REDACTED]'
const credentialUrl = /\b(postgres(?:ql)?|rediss?):\/\/[^\s"'<>]+/gi
const bearerCredential = /\bBearer\s+[^\s,;"']+/gi
const jwtCredential = /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g
const opaqueApiCredential = /\b(?:sk|pk|api)[-_][A-Za-z0-9_-]{16,}\b/gi
const trailingSensitiveValue = /(["']?\b(?:authorization|cookie|request[-_ ]?body|body|content)["']?\s*[:=]\s*)[\s\S]*/i
const assignedSensitiveValue = /(["']?\b(?:password|passwd|pwd|api[-_ ]?key|provider[-_ ]?key|idempotency[-_ ]?key|token|secret)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;}]+)/gi

function sanitizeTelemetryString(value: string): string {
  return value
    .replace(credentialUrl, `$1://${CENSOR}`)
    .replace(bearerCredential, `Bearer ${CENSOR}`)
    .replace(jwtCredential, CENSOR)
    .replace(opaqueApiCredential, CENSOR)
    .replace(trailingSensitiveValue, `$1${CENSOR}`)
    .replace(assignedSensitiveValue, `$1${CENSOR}`)
}

function sanitizeError(error: Error, seen: WeakSet<object>): Record<string, unknown> {
  if (seen.has(error)) return { name: error.name, message: '[Circular Error]' }
  seen.add(error)

  const extended = error as Error & { code?: unknown; cause?: unknown }
  const serialized: Record<string, unknown> = {
    name: error.name,
    code: extended.code,
    message: error.message,
    stack: error.stack,
    cause: extended.cause,
  }

  return Object.fromEntries(
    Object.entries(serialized)
      .filter(([, child]) => child !== undefined)
      .map(([key, child]) => [key, sanitizeValue(child, seen)]),
  )
}

function sanitizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return sanitizeTelemetryString(value)
  if (Array.isArray(value)) {
    if (seen.has(value)) return '[Circular]'
    seen.add(value)
    return value.map((child) => sanitizeValue(child, seen))
  }
  if (value instanceof Error) return sanitizeError(value, seen)
  if (!value || typeof value !== 'object') return value
  if (seen.has(value)) return '[Circular]'
  seen.add(value)

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !denied.test(key) && allowed.has(key))
      .map(([key, child]) => [key, sanitizeValue(child, seen)]),
  )
}

export function sanitizeForTelemetry(value: unknown): unknown {
  return sanitizeValue(value, new WeakSet())
}
