import { z } from 'zod'

export const eventCursorSchema = z.string().regex(/^\d+$/).transform((value) => BigInt(value))

export const systemEventNameSchema = z.enum([
  'job.accepted', 'job.queued', 'job.running',
  'job.progress', 'job.succeeded', 'job.failed',
  'product.created', 'product.updated', 'product.archived',
  'upload.completed', 'product_file.attached',
  'knowledge.updated', 'knowledge.review_required',
  'asset.created', 'asset.updated', 'asset.approved', 'asset.archived',
])

export const systemEventAggregateTypeSchema = z.enum([
  'background_job', 'product', 'product_file', 'knowledge_entry', 'content_asset',
])

export const systemEventEnvelopeSchema = z.object({
  streamId: z.string().regex(/^\d+$/),
  eventId: z.string().uuid(),
  name: systemEventNameSchema,
  schemaVersion: z.number().int().positive(),
  aggregateType: systemEventAggregateTypeSchema,
  aggregateId: z.string().uuid(),
  resourceVersion: z.number().int().nonnegative(),
  payload: z.record(z.string(), z.unknown()),
  occurredAt: z.string().datetime(),
}).strict()
export type SystemEventEnvelope = z.infer<typeof systemEventEnvelopeSchema>
