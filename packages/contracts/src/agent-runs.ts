import { z } from 'zod'

import { agentIdSchema } from './agent-runtime.js'

export const AGENT_RUN_READ_STATUSES = Object.freeze([
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'BLOCKED',
  'ABORTED',
] as const)

export const agentRunReadStatusSchema = z.enum(AGENT_RUN_READ_STATUSES)
export type AgentRunReadStatus = z.infer<typeof agentRunReadStatusSchema>

const dateTimeSchema = z.string().datetime({ offset: true })
const countSchema = z.number().int().nonnegative()

export const agentRunStatusCountsSchema = z.object({
  RUNNING: countSchema,
  SUCCEEDED: countSchema,
  FAILED: countSchema,
  CANCELLED: countSchema,
  BLOCKED: countSchema,
  ABORTED: countSchema,
}).strict()

export const agentRunKindSummarySchema = z.object({
  kind: agentIdSchema,
  running: countSchema,
  succeededLast24Hours: countSchema,
  failedLast24Hours: countSchema,
}).strict()

export const agentRunSummaryResponseSchema = z.object({
  statusCounts: agentRunStatusCountsSchema,
  completedLast24Hours: countSchema,
  lastUpdatedAt: dateTimeSchema.nullable(),
  byKind: z.array(agentRunKindSummarySchema),
}).strict()
export type AgentRunSummaryResponse = z.infer<typeof agentRunSummaryResponseSchema>

export const agentRunRecentItemSchema = z.object({
  id: z.string().uuid(),
  kind: agentIdSchema,
  status: agentRunReadStatusSchema,
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
  summary: z.string().max(1_000).nullable(),
}).strict()

export const agentRunRecentResponseSchema = z.object({
  items: z.array(agentRunRecentItemSchema),
}).strict()
export type AgentRunRecentResponse = z.infer<typeof agentRunRecentResponseSchema>

export const agentRunListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.preprocess(
    (value) => value === '' ? undefined : value,
    agentRunReadStatusSchema.optional(),
  ),
}).strict()
export type AgentRunListQuery = z.infer<typeof agentRunListQuerySchema>
