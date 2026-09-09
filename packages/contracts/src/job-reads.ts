import { z } from 'zod'

export const jobStatusSchema = z.enum([
  'ACCEPTED', 'QUEUED', 'RUNNING', 'SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED',
])
export type JobStatus = z.infer<typeof jobStatusSchema>

const dateTimeSchema = z.string().datetime({ offset: true })

export const jobListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict()
export type JobListQuery = z.infer<typeof jobListQuerySchema>

export const jobListItemSchema = z.object({
  id: z.string().uuid(),
  type: z.string().trim().min(1).max(120),
  status: jobStatusSchema,
  progress: z.number().int().min(0).max(100),
  errorCode: z.string().trim().min(1).max(100).nullable(),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
  productId: z.string().uuid().nullable(),
  productName: z.string().trim().min(1).max(240).nullable(),
  productFileId: z.string().uuid().nullable(),
  sourceFileName: z.string().trim().min(1).max(512).nullable(),
  assetId: z.string().uuid().nullable(),
}).strict()
export const jobListResponseSchema = z.object({ items: z.array(jobListItemSchema) }).strict()
export type JobListItem = z.infer<typeof jobListItemSchema>
export type JobListResponse = z.infer<typeof jobListResponseSchema>
