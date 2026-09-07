import { z } from 'zod'

export const DIGITAL_HUMAN_LIVE_PROVENANCE_SCHEMA_VERSION =
  'digital-human-live-provenance/1' as const
export const DIGITAL_HUMAN_RECOVERY_SCHEMA_VERSION = 'digital-human-recovery/1' as const

const boundedIdSchema = z.string().trim().min(1).max(256)
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u)

export const digitalHumanExecutionBindingSchema = z.object({
  jobId: z.string().uuid(),
  generationRecordId: z.string().uuid(),
  generation: z.number().int().nonnegative(),
}).strict()

export const groundedDigitalHumanScriptSchema = z.object({
  text: z.string().trim().min(1).max(20_000),
  wordCount: z.number().int().positive(),
  scriptSha256: sha256Schema,
  knowledgeVersionIds: z.array(boundedIdSchema).min(1).max(128),
  model: z.object({
    providerId: boundedIdSchema,
    modelId: boundedIdSchema,
  }).strict(),
  profileVersion: z.literal('digital-human-script/en-grounded/2'),
  promptFingerprint: sha256Schema,
  tokenUsage: z.object({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
  }).strict(),
  sentences: z.array(z.object({
    text: z.string().trim().min(1).max(4_000),
    knowledgeVersionIds: z.array(boundedIdSchema).length(1),
    supportingSpan: z.string().trim().min(1).max(4_000),
    supportingSpanSha256: sha256Schema,
  }).strict()).min(1).max(32),
}).strict()

export const digitalHumanLiveProvenanceSchema = z.object({
  schemaVersion: z.literal(DIGITAL_HUMAN_LIVE_PROVENANCE_SCHEMA_VERSION),
  knowledge: z.array(z.object({
    entryId: boundedIdSchema,
    versionId: boundedIdSchema,
    versionNumber: z.number().int().positive(),
    confidence: z.number().int().min(0).max(100),
    origin: boundedIdSchema,
    evidenceIds: z.array(boundedIdSchema).max(256),
    contentSha256: sha256Schema,
  }).strict()).min(1).max(128),
  script: groundedDigitalHumanScriptSchema,
  speech: z.object({
    providerId: boundedIdSchema,
    apiVersion: boundedIdSchema,
    modelId: boundedIdSchema.nullable(),
    profileVersion: boundedIdSchema,
    voiceId: boundedIdSchema,
    audioUrlSha256: sha256Schema,
    durationMs: z.number().int().nonnegative().optional(),
  }).strict(),
  render: z.object({
    providerId: boundedIdSchema,
    apiVersion: boundedIdSchema,
    modelId: boundedIdSchema.nullable(),
    profileVersion: boundedIdSchema,
    videoId: boundedIdSchema,
    avatarImageUrl: z.string().url().max(2_048),
    aspectRatio: z.literal('16:9'),
    resolution: z.literal('720p'),
  }).strict(),
}).strict()

export const digitalHumanRecoveryStateSchema = z.object({
  schemaVersion: z.literal(DIGITAL_HUMAN_RECOVERY_SCHEMA_VERSION),
  tenantId: z.string().uuid(),
  productId: z.string().uuid(),
  requestId: z.string().trim().min(1).max(64),
  executionBinding: digitalHumanExecutionBindingSchema,
  submittedAttemptNumber: z.number().int().positive(),
  videoId: boundedIdSchema,
  provenance: digitalHumanLiveProvenanceSchema,
}).strict().superRefine((state, context) => {
  if (state.videoId !== state.provenance.render.videoId) {
    context.addIssue({ code: 'custom', path: ['videoId'], message: 'video identity must match provenance' })
  }
})

export type DigitalHumanExecutionBinding = z.infer<typeof digitalHumanExecutionBindingSchema>
export type DigitalHumanLiveProvenance = z.infer<typeof digitalHumanLiveProvenanceSchema>
export type DigitalHumanRecoveryState = z.infer<typeof digitalHumanRecoveryStateSchema>
