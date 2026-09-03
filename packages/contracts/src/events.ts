import { z } from 'zod'

export const eventCursorSchema = z.string().regex(/^\d+$/).transform((value) => BigInt(value))

export const systemEventNameSchema = z.enum([
  'job.accepted', 'job.queued', 'job.running',
  'job.progress', 'job.succeeded', 'job.failed', 'job.blocked',
  'product.created', 'product.updated', 'product.archived',
  'upload.completed', 'product_file.attached',
  'knowledge.updated', 'knowledge.review_required',
  'agent.run.signal_authorized',
  'agent.reflection.completed',
  'asset.created', 'asset.updated', 'asset.approved', 'asset.archived',
])

export const systemEventAggregateTypeSchema = z.enum([
  'background_job', 'product', 'product_file', 'knowledge_entry', 'content_asset',
  'agent_run', 'agent_reflection',
])

export const agentRunSignalAuthorizedPayloadSchema = z.object({
  runId: z.string().uuid(),
  agentId: z.string().trim().min(1).max(120).regex(/^[a-z0-9][a-z0-9._-]*$/u),
  authority: z.literal('HUMAN_REVISED_KNOWLEDGE'),
  reflectionSignals: z.tuple([z.literal('humanCorrection')]),
  knowledgeEntryId: z.string().uuid(),
  knowledgeVersionId: z.string().uuid(),
}).strict()
export type AgentRunSignalAuthorizedPayload = z.infer<typeof agentRunSignalAuthorizedPayloadSchema>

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
