import { z } from 'zod'

export const eventCursorSchema = z.string().regex(/^\d+$/).transform((value) => BigInt(value))

export const systemEventEnvelopeSchema = z.object({
  streamId: z.string().regex(/^\d+$/),
  eventId: z.string().uuid(),
  name: z.enum([
    'job.accepted', 'job.queued', 'job.running',
    'job.progress', 'job.succeeded', 'job.failed',
  ]),
  schemaVersion: z.number().int().positive(),
  aggregateType: z.string().min(1).max(100),
  aggregateId: z.string().uuid(),
  resourceVersion: z.number().int().nonnegative(),
  payload: z.record(z.string(), z.unknown()),
  occurredAt: z.string().datetime(),
}).strict()
export type SystemEventEnvelope = z.infer<typeof systemEventEnvelopeSchema>
