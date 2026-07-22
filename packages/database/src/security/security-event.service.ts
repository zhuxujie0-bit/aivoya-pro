import { Buffer } from 'node:buffer'
import { z } from 'zod'
import { getPrismaClient } from '../client.js'

export type RecordSecurityEventInput = Readonly<{
  type: 'LOGIN_SUCCEEDED' | 'LOGIN_FAILED' | 'SESSION_REVOKED'
  outcome: 'SUCCESS' | 'DENIED'
  actorUserId?: string
  tenantHint?: string
  requestId: string
  ipHash?: Uint8Array
  userAgentHash?: Uint8Array
  details?: Record<string, unknown>
}>

const securityEventInputSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('LOGIN_SUCCEEDED'),
    outcome: z.enum(['SUCCESS', 'DENIED']),
    actorUserId: z.string().uuid().optional(),
    tenantHint: z.string().optional(),
    requestId: z.string().uuid(),
    ipHash: z.instanceof(Uint8Array).optional(),
    userAgentHash: z.instanceof(Uint8Array).optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    type: z.literal('LOGIN_FAILED'),
    outcome: z.enum(['SUCCESS', 'DENIED']),
    actorUserId: z.string().uuid().optional(),
    tenantHint: z.string().optional(),
    requestId: z.string().uuid(),
    ipHash: z.instanceof(Uint8Array).optional(),
    userAgentHash: z.instanceof(Uint8Array).optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    type: z.literal('SESSION_REVOKED'),
    outcome: z.enum(['SUCCESS', 'DENIED']),
    actorUserId: z.string().uuid().optional(),
    tenantHint: z.string().optional(),
    requestId: z.string().uuid(),
    ipHash: z.instanceof(Uint8Array).optional(),
    userAgentHash: z.instanceof(Uint8Array).optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
])

const blockedDetailKeys = new Set([
  'password',
  'cookie',
  'token',
  'authorization',
  'body',
  'email',
])
const maxDetailsBytes = 8 * 1024

function redactDetails(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactDetails)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, nested]) => (
        blockedDetailKeys.has(key.toLowerCase()) ? [] : [[key, redactDetails(nested)]]
      )),
    )
  }
  return value
}

function sanitizedDetails(details: Record<string, unknown> | undefined): Record<string, unknown> {
  const redacted = redactDetails(details ?? {})
  let serialized: string
  try {
    serialized = JSON.stringify(redacted)
  } catch {
    throw new Error('SECURITY_EVENT_DETAILS_INVALID')
  }
  if (Buffer.byteLength(serialized, 'utf8') > maxDetailsBytes) {
    throw new Error('SECURITY_EVENT_DETAILS_TOO_LARGE')
  }
  return JSON.parse(serialized) as Record<string, unknown>
}

/** Writes global security events exclusively through the restricted definer. */
export class SecurityEventService {
  async record(input: RecordSecurityEventInput): Promise<{ id: string }> {
    const event = securityEventInputSchema.parse(input)
    const details = sanitizedDetails(event.details)
    const rows = await getPrismaClient().$queryRaw<Array<{ id: string }>>`
      SELECT app_private.record_security_event(
        ${event.type}::text,
        ${event.outcome}::text,
        ${event.actorUserId ?? null}::uuid,
        ${event.tenantHint ?? null}::text,
        ${event.requestId}::uuid,
        ${event.ipHash ? Buffer.from(event.ipHash) : null}::bytea,
        ${event.userAgentHash ? Buffer.from(event.userAgentHash) : null}::bytea,
        ${JSON.stringify(details)}::jsonb
      ) AS id
    `
    const created = rows[0]
    if (!created) throw new Error('SECURITY_EVENT_INSERT_FAILED')
    return created
  }
}
