const denied = /authorization|auth|cookie|password|secret|token|api[-_]?key|provider[-_]?key|idempotency[-_]?key|body|content|email/i
const allowed = new Set([
  'requestId', 'traceId', 'spanId', 'correlationId', 'causationId', 'tenantId', 'actorId',
  'membershipId', 'sessionId', 'jobId', 'jobType', 'generation', 'attempt', 'method',
  'routeTemplate', 'statusCode', 'durationMs', 'service', 'environment', 'version', 'level',
  'message', 'name', 'type', 'code', 'stack', 'safeCode', 'error',
])

export function sanitizeForTelemetry(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeForTelemetry)
  if (!value || typeof value !== 'object') return value

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !denied.test(key) && allowed.has(key))
      .map(([key, child]) => [key, sanitizeForTelemetry(child)]),
  )
}
