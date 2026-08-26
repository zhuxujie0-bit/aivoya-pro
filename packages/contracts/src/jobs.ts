import { z } from 'zod'

export const skillResultStatusSchema = z.enum(['completed', 'needs_review', 'stopped', 'failed'])
export type SkillResultStatus = z.infer<typeof skillResultStatusSchema>

import {
  CONTENT_ASSET_WORKFLOW_JOB_TYPE,
  contentAssetWorkflowJobResultSchema,
} from './content-asset-workflow.js'
import {
  FIND_CUSTOMERS_JOB_TYPE,
  findCustomersJobResultSchema,
} from './find-customers-job.js'

export const jobTypeSchema = z.enum([
  'system.test.echo.v1',
  'product.parse.v1',
  'content.generate-text.v1',
  'buyer.discovery.v1',
  'agent.xiwei.v1',
  CONTENT_ASSET_WORKFLOW_JOB_TYPE,
  FIND_CUSTOMERS_JOB_TYPE,
])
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

export const productParseJobInputSchema = z.object({ parseJobId: z.string().uuid() }).strict()
export type ProductParseJobInput = z.infer<typeof productParseJobInputSchema>

export const generateTextJobInputSchema = z.object({ generationRecordId: z.string().uuid() }).strict()
export type GenerateTextJobInput = z.infer<typeof generateTextJobInputSchema>

export const buyerDiscoveryJobInputSchema = z.object({
  discoveryRequestId: z.string().uuid(),
}).strict()
export type BuyerDiscoveryJobInput = z.infer<typeof buyerDiscoveryJobInputSchema>

export const xiweiAgentJobInputSchema = z.object({
  agentRunId: z.string().uuid(),
  skillRunId: z.string().uuid(),
}).strict()
export type XiweiAgentJobInput = z.infer<typeof xiweiAgentJobInputSchema>

const dateTimeSchema = z.string().datetime({ offset: true })

export const echoJobResultSchema = z.object({ echoed: z.string(), completedAt: dateTimeSchema }).strict()
export const productParseJobResultSchema = z.object({
  productId: z.string().uuid(),
  productFileId: z.string().uuid(),
  knowledgeVersionCount: z.number().int().nonnegative(),
}).strict()
export const generateTextJobResultSchema = z.object({
  assetId: z.string().uuid(),
  assetVersionNumber: z.number().int().positive(),
  generationRecordId: z.string().uuid(),
}).strict()
export const buyerDiscoveryJobResultSchema = z.object({
  discoveryRunId: z.string().regex(/^discovery-run:[a-f0-9]{64}$/),
  candidateCount: z.number().int().nonnegative(),
}).strict()
export const xiweiAgentJobResultSchema = z.object({
  agentRunId: z.string().uuid(),
  skillRunId: z.string().uuid(),
  status: skillResultStatusSchema,
  primaryArtifactId: z.string().uuid(),
}).strict()
export type XiweiAgentJobResult = z.infer<typeof xiweiAgentJobResultSchema>

export const createEchoJobResponseSchema = z.object({
  jobId: z.string().uuid(),
  status: z.literal('ACCEPTED'),
}).strict()

const jobViewBase = {
  id: z.string().uuid(),
  status: jobStatusSchema,
  generation: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  progress: z.number().int().min(0).max(100),
  errorCode: z.string().nullable(),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
} as const

export const jobViewSchema = z.discriminatedUnion('type', [
  z.object({ ...jobViewBase, type: z.literal('system.test.echo.v1'), result: echoJobResultSchema.nullable() }).strict(),
  z.object({ ...jobViewBase, type: z.literal('product.parse.v1'), result: productParseJobResultSchema.nullable() }).strict(),
  z.object({ ...jobViewBase, type: z.literal('content.generate-text.v1'), result: generateTextJobResultSchema.nullable() }).strict(),
  z.object({ ...jobViewBase, type: z.literal('buyer.discovery.v1'), result: buyerDiscoveryJobResultSchema.nullable() }).strict(),
  z.object({ ...jobViewBase, type: z.literal('agent.xiwei.v1'), result: xiweiAgentJobResultSchema.nullable() }).strict(),
  z.object({
    ...jobViewBase,
    type: z.literal(CONTENT_ASSET_WORKFLOW_JOB_TYPE),
    result: contentAssetWorkflowJobResultSchema.nullable(),
  }).strict(),
  z.object({
    ...jobViewBase,
    type: z.literal(FIND_CUSTOMERS_JOB_TYPE),
    result: findCustomersJobResultSchema.nullable(),
  }).strict(),
])
export type JobView = z.infer<typeof jobViewSchema>

export const manualRetryResponseSchema = z.object({
  jobId: z.string().uuid(),
  generation: z.number().int().positive(),
  status: z.literal('ACCEPTED'),
}).strict()
