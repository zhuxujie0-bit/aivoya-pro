import { LeadCandidatePayloadSchema, type LeadCandidatePayload } from '@aivoya/contracts/lead-import'
import {
  SearchPlanSchema,
  TaskDraftSchema,
  TaskStatusSchema,
  type SearchPlan,
  type TaskDraft,
  type TaskStatus,
} from '@aivoya/contracts/lead-search'
import { z } from 'zod'

export const SearchCheckpointSchema = z.object({
  activeSearchTaskId: z.string().uuid().nullable().default(null),
  url: z.string().url().max(4_096).nullable().default(null),
  collectedCount: z.number().int().nonnegative().default(0),
  navigationCount: z.number().int().nonnegative().default(0),
  noNewResultIterations: z.number().int().nonnegative().default(0),
  adapterState: z.record(z.string(), z.unknown()).default({}),
}).strict()

export const CollectionTaskSchema = z.object({
  id: z.string().uuid(),
  draft: TaskDraftSchema,
  plan: SearchPlanSchema.nullable(),
  status: TaskStatusSchema,
  queueSeq: z.number().int().positive().nullable().default(null),
  checkpoint: SearchCheckpointSchema.nullable(),
  lastError: z.string().max(2_000).nullable(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
}).strict()

export const StoredCandidateSchema = z.object({
  taskId: z.string().uuid(),
  candidate: LeadCandidatePayloadSchema,
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
}).strict()

export type SearchCheckpoint = z.infer<typeof SearchCheckpointSchema>
export type CollectionTask = z.infer<typeof CollectionTaskSchema>
export type StoredCandidate = z.infer<typeof StoredCandidateSchema>

export type {
  LeadCandidatePayload,
  SearchPlan,
  TaskDraft,
  TaskStatus,
}
