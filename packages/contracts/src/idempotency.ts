import { z } from 'zod'

export const idempotencyKeySchema = z.string().min(1).max(128).regex(/^[\x20-\x7E]+$/)

export const idempotencyErrorSchema = z.object({
  code: z.enum(['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_KEY_REUSED', 'IDEMPOTENCY_IN_PROGRESS']),
  message: z.string(),
  requestId: z.string().min(1),
})

export const idempotencyReplayHeadersSchema = z.object({
  location: z.string().optional(),
  etag: z.string().optional(),
}).strict()
