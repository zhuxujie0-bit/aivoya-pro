import { z } from 'zod'

export const jobTypeSchema = z.literal('system.test.echo.v1')
export const jobStatusSchema = z.enum([
  'ACCEPTED', 'QUEUED', 'RUNNING', 'SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED',
])

export const jobEnvelopeSchema = z.object({
  jobId: z.string().uuid(),
  tenantId: z.string().uuid(),
  generation: z.number().int().nonnegative(),
  type: jobTypeSchema,
  schemaVersion: z.literal(1),
}).strict()
export type JobEnvelope = z.infer<typeof jobEnvelopeSchema>

export const echoJobInputSchema = z.object({ text: z.string().min(1).max(4096) }).strict()
export type EchoJobInput = z.infer<typeof echoJobInputSchema>

export const echoJobResultSchema = z.object({ echoed: z.string(), completedAt: z.string().datetime() }).strict()

export const createEchoJobResponseSchema = z.object({
  jobId: z.string().uuid(),
  status: z.literal('ACCEPTED'),
}).strict()

export const jobViewSchema = z.object({
  id: z.string().uuid(),
  type: jobTypeSchema,
  status: jobStatusSchema,
  generation: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  progress: z.number().int().min(0).max(100),
  result: echoJobResultSchema.nullable(),
  errorCode: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict()
export type JobView = z.infer<typeof jobViewSchema>

export const manualRetryResponseSchema = z.object({
  jobId: z.string().uuid(),
  generation: z.number().int().positive(),
  status: z.literal('ACCEPTED'),
}).strict()
