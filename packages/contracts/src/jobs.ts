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
import {
  digitalHumanExecutionBindingSchema,
  digitalHumanLiveProvenanceSchema,
} from './digital-human.js'

export const FIXED_CONTENT_ASSET_JOB_TYPE = 'content.asset.fixed-generation.v1' as const
export const FACTORY_TOUR_AIVO_PROFILE_VERSION = 'factory-tour-aivo-storyboard/1' as const

export const jobTypeSchema = z.enum([
  'system.test.echo.v1',
  'product.parse.v1',
  'content.generate-text.v1',
  'buyer.discovery.v1',
  'agent.xiwei.v1',
  CONTENT_ASSET_WORKFLOW_JOB_TYPE,
  FIXED_CONTENT_ASSET_JOB_TYPE,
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

export const fixedContentAssetJobInputSchema = z.object({
  generationRecordId: z.string().uuid(),
}).strict()
export type FixedContentAssetJobInput = z.infer<typeof fixedContentAssetJobInputSchema>

const dateTimeSchema = z.string().datetime({ offset: true })

// Mirrors apps/worker/src/processors/brochure-page-understanding.ts BrochurePageKind exactly:
// the producer only ever emits counts keyed by these five literals, so extra keys here would
// silently accept a producer that has drifted.
const brochurePageKindSchema = z.enum(['COVER', 'COMPANY_PROFILE', 'CREDENTIALS', 'PRODUCT', 'OTHER'])

export const brochurePagesSummarySchema = z.object({
  pagesTotal: z.number().int().nonnegative(),
  pagesProcessed: z.number().int().nonnegative(),
  pagesFailed: z.number().int().nonnegative(),
  kinds: z.partialRecord(brochurePageKindSchema, z.number().int().nonnegative()),
}).strict()

export const echoJobResultSchema = z.object({ echoed: z.string(), completedAt: dateTimeSchema }).strict()
export const productParseJobResultSchema = z.object({
  productId: z.string().uuid(),
  productFileId: z.string().uuid(),
  knowledgeVersionCount: z.number().int().nonnegative(),
  providerProvenance: z.object({
    providerKey: z.string().min(1).max(128),
    model: z.string().min(1).max(240),
    adapterVersion: z.string().min(1).max(240),
  }).strict().optional(),
  visionProvenance: z.object({
    providerKey: z.string().min(1).max(128),
    model: z.string().min(1).max(240),
    profileVersion: z.string().min(1).max(160),
    adapterVersion: z.string().min(1).max(240),
  }).strict().optional(),
  // Absent, not nullable-and-required: JobRunner.fail() has a legitimate second success path.
  // When product.parse.v1's business-critical work (the knowledge-extraction transaction) commits
  // durably but the run is then aborted before it reaches the snapshot-writing step (e.g. it loses
  // a timeout/lock race), JobRunner reconciles the job to SUCCEEDED from the committed state
  // directly, without ever computing a snapshot — so these fields simply never existed for jobs
  // that took that path, and making them required would 500 a real, already-committed success.
  xiweiSnapshotFingerprint: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  xiweiSnapshotSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  // Absent for the same reason, and additionally absent on every job whose source never went
  // through the raster-brochure understanding path at all.
  brochurePages: brochurePagesSummarySchema.optional(),
  // True only on the JobRunner.fail() reconciliation path described above. Absent (not `false`)
  // on every normal completion, so existing readers see nothing different; lets a caller tell a
  // salvaged completion apart from a clean one from the persisted result alone.
  reconciled: z.literal(true).optional(),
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

const factoryTourProviderProvenanceSchema = z.object({
  providerId: z.literal('aivo-public-api'),
  operation: z.literal('storyboard'),
  operationId: z.string().trim().min(1).max(512),
  modelId: z.string().trim().min(1).max(160),
  profileVersion: z.literal(FACTORY_TOUR_AIVO_PROFILE_VERSION),
  requestFingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
  requestKeyHash: z.string().regex(/^[a-f0-9]{64}$/u),
  generationParameters: z.object({
    aspectRatio: z.enum(['16:9', '9:16']),
    duration: z.union([z.literal(4), z.literal(6), z.literal(8)]),
  }).strict(),
}).strict()

const factoryTourMediaSchema = z.object({
  durationMs: z.number().int().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  codec: z.string().trim().min(1).max(64),
}).strict()

const fixedContentAssetResultShape = {
  generationRecordId: z.string().uuid(),
  // Descriptor of the object the processor wrote to storage; job-runner re-reads and verifies this
  // (sha256 + byte length) before materializing the ContentAsset, and fails closed on mismatch.
  objectKey: z.string().min(1).max(2_048),
  mimeType: z.string().trim().min(1).max(127),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  byteSize: z.string().regex(/^[1-9]\d*$/u),
  filename: z.string().trim().min(1).max(255),
  contentAssetId: z.string().uuid().optional(),
  contentAssetVersionId: z.string().uuid().optional(),
} as const

const fixtureContentAssetJobResultSchema = z.object({
  ...fixedContentAssetResultShape,
  generationType: z.enum(['FACTORY_TOUR', 'DIGITAL_HUMAN']),
  truthLabel: z.enum(['OFFLINE_FIXTURE', 'MOCK']),
}).strict()

const factoryTourLiveJobResultSchema = z.object({
  ...fixedContentAssetResultShape,
  generationType: z.literal('FACTORY_TOUR'),
  truthLabel: z.literal('PROVIDER_GENERATED'),
  provenance: factoryTourProviderProvenanceSchema,
  media: factoryTourMediaSchema,
}).strict().superRefine(({ media }, context) => {
  if (Math.abs(media.durationMs - 8_000) > 1_000
    || Math.abs((media.width / media.height) - (16 / 9)) > 0.02) {
    context.addIssue({ code: 'custom', message: 'measured media violates FACTORY_TOUR profile' })
  }
})

const digitalHumanLiveJobResultSchema = z.object({
  ...fixedContentAssetResultShape,
  generationType: z.literal('DIGITAL_HUMAN'),
  truthLabel: z.literal('PROVIDER_GENERATED'),
  storageProvider: z.literal('s3-compatible'),
  videoId: z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/u),
  executionBinding: digitalHumanExecutionBindingSchema,
  provenance: digitalHumanLiveProvenanceSchema,
}).strict()

export const fixedContentAssetJobResultSchema = z.union([
  fixtureContentAssetJobResultSchema,
  factoryTourLiveJobResultSchema,
  digitalHumanLiveJobResultSchema,
]).superRefine(({ contentAssetId, contentAssetVersionId }, context) => {
  if ((contentAssetId === undefined) !== (contentAssetVersionId === undefined)) {
    context.addIssue({ code: 'custom', message: 'materialized asset identity must be complete' })
  }
})
export type FixedContentAssetJobResult = z.infer<typeof fixedContentAssetJobResultSchema>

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
    type: z.literal(FIXED_CONTENT_ASSET_JOB_TYPE),
    result: fixedContentAssetJobResultSchema.nullable(),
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
