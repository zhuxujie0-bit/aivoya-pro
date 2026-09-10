import { createHash } from 'node:crypto'

import { z } from 'zod'

export const CONTENT_ASSET_WORKFLOW_JOB_TYPE = 'content.asset.workflow.v1' as const
export const CONTENT_ASSET_WORKFLOW_VERSION = 'content-asset-workflow/1' as const
export const CONTENT_ASSET_WORKFLOW_MANIFEST_SCHEMA_VERSION = 'content-asset-workflow-manifest/1' as const

const dateTimeSchema = z.string().datetime({ offset: true })
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u)
const versionSchema = z.string().trim().min(1).max(128)
const stableIdSchema = z.string().trim().min(1).max(160).regex(/^[a-z0-9][a-z0-9._:-]*$/iu)

export const contentAssetWorkflowObjectKeySchema = z.string().min(1).max(2_048).superRefine((value, context) => {
  if (value !== value.trim()
    || value.startsWith('/')
    || /^[a-z][a-z0-9+.-]*:/iu.test(value)
    || value.includes('\\')
    || /[?#]/u.test(value)
    || [...value].some((character) => {
      const codePoint = character.codePointAt(0) ?? 0
      return codePoint < 32 || codePoint === 127
    })
    || value.split('/').some((segment) => segment === '.' || segment === '..')) {
    context.addIssue({ code: 'custom', message: 'objectKey must be an internal opaque storage key' })
  }
})

export const contentAssetWorkflowLocaleSchema = z.enum(['zh-CN', 'en-US'])

export const contentAssetGenerationTypeSchema = z.enum([
  'POSTER',
  'PRODUCT_MANUAL',
  'FACTORY_TOUR',
  'DIGITAL_HUMAN',
])

export const contentAssetWorkflowInputModeSchema = z.enum(['VISUAL_REFERENCE', 'TEXT_GROUNDED'])

export const contentAssetGenerationParametersSchema = z.object({
  locale: z.string().trim().min(2).max(35),
  targetMarket: z.string().trim().min(1).max(64),
  aspectRatio: z.string().trim().min(3).max(11).regex(/^[1-9]\d{0,3}:[1-9]\d{0,3}$/u),
  durationSeconds: z.number().int().min(1).max(600),
}).strict().partial()

export const contentAssetGenerationRequestSchema = z.object({
  productId: z.string().uuid(),
  sourceFileIds: z.array(z.string().uuid()).max(2).optional(),
  generationType: contentAssetGenerationTypeSchema,
  parameters: contentAssetGenerationParametersSchema.optional(),
}).strict().superRefine(({ sourceFileIds }, context) => {
  if (sourceFileIds && new Set(sourceFileIds).size !== sourceFileIds.length) {
    context.addIssue({
      code: 'custom',
      path: ['sourceFileIds'],
      message: 'duplicate source file id',
    })
  }
})

/** Internal request retained by the existing image-to-brochure workflow. */
export const contentAssetWorkflowRequestSchema = z.object({
  inputMode: contentAssetWorkflowInputModeSchema,
  sourceUploadIds: z.array(z.string().uuid()),
  evidenceAssetSha256s: z.array(sha256Schema).max(8).optional(),
}).strict().superRefine(({ inputMode, sourceUploadIds, evidenceAssetSha256s = [] }, context) => {
  if (inputMode === 'VISUAL_REFERENCE' && sourceUploadIds.length === 0 && evidenceAssetSha256s.length === 0) {
    context.addIssue({ code: 'custom', message: 'at least one reference image is required' })
  }
  if (inputMode === 'TEXT_GROUNDED' && (sourceUploadIds.length > 0 || evidenceAssetSha256s.length > 0)) {
    context.addIssue({ code: 'custom', message: 'text-grounded mode cannot bind reference images' })
  }
  if (new Set(sourceUploadIds).size !== sourceUploadIds.length) {
    context.addIssue({ code: 'custom', path: ['sourceUploadIds'], message: 'duplicate source upload id' })
  }
  if (new Set(evidenceAssetSha256s).size !== evidenceAssetSha256s.length) {
    context.addIssue({ code: 'custom', path: ['evidenceAssetSha256s'], message: 'duplicate evidence asset sha256' })
  }
})

export const contentAssetWorkflowJobStatusSchema = z.enum([
  'ACCEPTED',
  'QUEUED',
  'RUNNING',
  'SUCCEEDED',
  'DEAD',
  'CANCELLED',
  'BLOCKED',
])

const terminalJobStatuses = new Set<ContentAssetWorkflowJobStatus>([
  'SUCCEEDED',
  'DEAD',
  'CANCELLED',
  'BLOCKED',
])

export function isContentAssetWorkflowTerminalStatus(status: string): boolean {
  const parsed = contentAssetWorkflowJobStatusSchema.safeParse(status)
  return parsed.success && terminalJobStatuses.has(parsed.data)
}

export const contentAssetWorkflowJobInputSchema = z.object({
  workflowRunId: z.string().uuid(),
}).strict()

const contentAssetWorkflowPdfResultSchema = z.object({
  locale: contentAssetWorkflowLocaleSchema,
  artifactId: z.string().uuid(),
  contentFingerprint: sha256Schema,
}).strict()

// The poster (text-over-photo composite of the same GENERATED_IMAGE artifact + regional copy every
// brochure run already produces) is written straight to object storage by the pipeline — see
// ContentAssetPosterComposerPort in apps/worker/src/content-assets/orchestration/types.ts — and is
// deliberately NOT a ContentAssetWorkflowArtifact row: it has no checkpoint step of its own and is
// not part of the 7-slot canonical manifest, so it carries its own storage descriptor (objectKey/
// sha256/byteSize) here instead of an artifactId a caller could look up via getArtifact. Optional on
// the result as a whole (unlike pdfArtifacts) only because this field did not exist on already-
// materialized historical results; every current pipeline run always includes it, for both POSTER and
// PRODUCT_MANUAL requests (this schema, like generatedImageArtifactId/pdfArtifacts, is deliberately
// generation-type-blind — see pipeline.ts).
const contentAssetWorkflowPosterResultSchema = z.object({
  locale: contentAssetWorkflowLocaleSchema,
  objectKey: contentAssetWorkflowObjectKeySchema,
  sha256: sha256Schema,
  byteSize: z.string().regex(/^[1-9]\d*$/u),
  mimeType: z.literal('image/png'),
  filename: z.string().trim().min(1).max(255),
}).strict()

export const contentAssetWorkflowJobResultSchema = z.object({
  manifestArtifactId: z.string().uuid(),
  manifestFingerprint: sha256Schema,
  generatedImageArtifactId: z.string().uuid(),
  pdfArtifacts: z.array(contentAssetWorkflowPdfResultSchema).length(2),
  posterArtifacts: z.array(contentAssetWorkflowPosterResultSchema).length(2).optional(),
  contentAssetId: z.string().uuid().optional(),
  contentAssetVersionId: z.string().uuid().optional(),
}).strict().superRefine(({ pdfArtifacts, posterArtifacts, contentAssetId, contentAssetVersionId }, context) => {
  if ((contentAssetId === undefined) !== (contentAssetVersionId === undefined)) {
    context.addIssue({ code: 'custom', path: ['contentAssetId'], message: 'materialized asset identity must be complete' })
  }
  const locales = pdfArtifacts.map(({ locale }) => locale).sort()
  if (locales[0] !== 'en-US' || locales[1] !== 'zh-CN') {
    context.addIssue({
      code: 'custom',
      path: ['pdfArtifacts'],
      message: 'result requires exactly one zh-CN and one en-US PDF',
    })
  }
  if (posterArtifacts) {
    const posterLocales = posterArtifacts.map(({ locale }) => locale).sort()
    if (posterLocales[0] !== 'en-US' || posterLocales[1] !== 'zh-CN') {
      context.addIssue({
        code: 'custom',
        path: ['posterArtifacts'],
        message: 'result requires exactly one zh-CN and one en-US poster',
      })
    }
  }
})

export const contentAssetWorkflowCheckpointStepSchema = z.enum([
  'EVIDENCE',
  'IMAGE_GENERATION',
  'REGIONAL_COPY_ZH_CN',
  'REGIONAL_COPY_EN_US',
  'BROCHURE_SPEC_ZH_CN',
  'BROCHURE_SPEC_EN_US',
  'HTML_ZH_CN',
  'HTML_EN_US',
  'PDF_ZH_CN',
  'PDF_EN_US',
  'MANIFEST',
])

export const CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS = contentAssetWorkflowCheckpointStepSchema.options

export const contentAssetWorkflowCheckpointStatusSchema = z.enum([
  'PENDING',
  'RUNNING',
  'WAITING_PROVIDER',
  'SUCCEEDED',
  'FAILED',
  'SUBMISSION_UNKNOWN',
])

export const contentAssetWorkflowCheckpointSchema = z.object({
  checkpointId: z.string().uuid(),
  jobId: z.string().uuid(),
  step: contentAssetWorkflowCheckpointStepSchema,
  status: contentAssetWorkflowCheckpointStatusSchema,
  jobGeneration: z.number().int().nonnegative(),
  attemptNumber: z.number().int().nonnegative(),
  resourceVersion: z.number().int().nonnegative(),
  inputFingerprint: sha256Schema.nullable(),
  outputFingerprint: sha256Schema.nullable(),
  providerId: versionSchema.nullable(),
  modelId: versionSchema.nullable(),
  modelVersion: versionSchema.nullable(),
  profileVersion: versionSchema.nullable(),
  templateVersion: versionSchema.nullable(),
  promptFingerprint: sha256Schema.nullable(),
  providerRequestKeyHash: sha256Schema.nullable(),
  providerOperationId: z.string().trim().min(1).max(512).nullable(),
  failureCode: z.string().trim().min(1).max(100).nullable(),
  startedAt: dateTimeSchema.nullable(),
  finishedAt: dateTimeSchema.nullable(),
  updatedAt: dateTimeSchema,
}).strict().superRefine((checkpoint, context) => {
  if (checkpoint.status !== 'PENDING') {
    requireCheckpointField(checkpoint, context, 'inputFingerprint')
    requireCheckpointField(checkpoint, context, 'startedAt')
  }
  const providerFields = [
    'providerId',
    'modelId',
    'modelVersion',
    'profileVersion',
    'promptFingerprint',
    'providerRequestKeyHash',
  ] as const
  if (providerFields.some((field) => checkpoint[field] !== null)) {
    for (const field of providerFields) requireCheckpointField(checkpoint, context, field)
  }
  if (checkpoint.status === 'WAITING_PROVIDER' || checkpoint.status === 'SUBMISSION_UNKNOWN') {
    for (const field of ['providerId', 'modelId', 'providerRequestKeyHash'] as const) {
      requireCheckpointField(checkpoint, context, field)
    }
  }
  if (checkpoint.status === 'WAITING_PROVIDER') {
    requireCheckpointField(checkpoint, context, 'providerOperationId')
  }
  if (checkpoint.status === 'SUCCEEDED') {
    requireCheckpointField(checkpoint, context, 'outputFingerprint')
    requireCheckpointField(checkpoint, context, 'finishedAt')
  }
  if (checkpoint.status === 'FAILED' || checkpoint.status === 'SUBMISSION_UNKNOWN') {
    requireCheckpointField(checkpoint, context, 'failureCode')
    requireCheckpointField(checkpoint, context, 'finishedAt')
  }
})

export const contentAssetWorkflowArtifactKindSchema = z.enum([
  'INPUT_IMAGE',
  'EVIDENCE_BUNDLE',
  'PRODUCT_PROFILE',
  'GENERATED_IMAGE',
  'REGIONAL_COPY',
  'BROCHURE_SPEC',
  'HTML',
  'PDF',
  'MANIFEST',
])

export const contentAssetWorkflowArtifactSourceRoleSchema = z.enum([
  'INPUT',
  'EVIDENCE',
  'DERIVED_FROM',
  'RENDERED_FROM',
])

export const contentAssetWorkflowArtifactSourceSchema = z.object({
  sourceArtifactId: z.string().uuid(),
  role: contentAssetWorkflowArtifactSourceRoleSchema,
  sourceFingerprint: sha256Schema,
}).strict()

export const contentAssetWorkflowArtifactProvenanceSchema = z.object({
  providerId: versionSchema.nullable(),
  modelId: versionSchema.nullable(),
  modelVersion: versionSchema.nullable(),
  profileVersion: versionSchema.nullable(),
  templateVersion: versionSchema.nullable(),
  promptFingerprint: sha256Schema.nullable(),
}).strict()

export const contentAssetWorkflowArtifactSchema = z.object({
  artifactId: z.string().uuid(),
  jobId: z.string().uuid(),
  artifactKey: stableIdSchema,
  kind: contentAssetWorkflowArtifactKindSchema,
  locale: contentAssetWorkflowLocaleSchema.nullable(),
  checkpointStep: contentAssetWorkflowCheckpointStepSchema.nullable(),
  schemaVersion: versionSchema,
  artifactVersion: versionSchema,
  contentFingerprint: sha256Schema,
  sha256: sha256Schema,
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(127),
  byteSize: z.string().regex(/^[1-9]\d*$/u),
  storageProvider: z.string().trim().min(1).max(64),
  objectKey: contentAssetWorkflowObjectKeySchema,
  uploadId: z.string().uuid().nullable(),
  provenance: contentAssetWorkflowArtifactProvenanceSchema,
  sources: z.array(contentAssetWorkflowArtifactSourceSchema),
  createdAt: dateTimeSchema,
}).strict().superRefine((artifact, context) => {
  const localeRequired = new Set<ContentAssetWorkflowArtifactKind>([
    'REGIONAL_COPY',
    'BROCHURE_SPEC',
    'HTML',
    'PDF',
  ]).has(artifact.kind)
  if (localeRequired !== (artifact.locale !== null)) {
    context.addIssue({
      code: 'custom',
      path: ['locale'],
      message: localeRequired ? 'locale is required for locale-specific artifact' : 'locale is forbidden for global artifact',
    })
  }

  const expectedStep = checkpointStepForArtifact(artifact.kind, artifact.locale)
  if (artifact.checkpointStep !== expectedStep) {
    context.addIssue({
      code: 'custom',
      path: ['checkpointStep'],
      message: `artifact checkpoint must be ${expectedStep ?? 'null'}`,
    })
  }
  // Mirrors the content_asset_workflow_artifacts_upload_check DB constraint: uploaded input
  // images bind a completed upload, evidence-derived input images (input-evidence-image:*)
  // read their bytes from the product-evidence object key and bind none.
  const evidenceDerivedInput = artifact.kind === 'INPUT_IMAGE'
    && artifact.artifactKey.startsWith('input-evidence-image:')
  const uploadRequired = artifact.kind === 'INPUT_IMAGE' && !evidenceDerivedInput
  if (uploadRequired !== (artifact.uploadId !== null)) {
    context.addIssue({
      code: 'custom',
      path: ['uploadId'],
      message: 'only uploaded input image artifacts bind a completed upload',
    })
  }
  const deterministicTextEvidence = artifact.kind === 'EVIDENCE_BUNDLE'
    && artifact.schemaVersion === 'content-asset-text-grounded-review/1'
  if ((artifact.kind === 'EVIDENCE_BUNDLE' && !deterministicTextEvidence)
    || artifact.kind === 'GENERATED_IMAGE'
    || artifact.kind === 'REGIONAL_COPY') {
    for (const field of [
      'providerId',
      'modelId',
      'modelVersion',
      'profileVersion',
      'promptFingerprint',
    ] as const) {
      if (artifact.provenance[field] === null) {
        context.addIssue({
          code: 'custom',
          path: ['provenance', field],
          message: `${field} is required for model-generated artifact`,
        })
      }
    }
  }
  if (artifact.kind === 'BROCHURE_SPEC' || artifact.kind === 'HTML' || artifact.kind === 'PDF') {
    if (artifact.provenance.templateVersion === null) {
      context.addIssue({
        code: 'custom',
        path: ['provenance', 'templateVersion'],
        message: 'templateVersion is required for brochure output',
      })
    }
  }
  const sourceIds = artifact.sources.map(({ sourceArtifactId }) => sourceArtifactId)
  if (new Set(sourceIds).size !== sourceIds.length) {
    context.addIssue({ code: 'custom', path: ['sources'], message: 'duplicate artifact source' })
  }
  if (sourceIds.includes(artifact.artifactId)) {
    context.addIssue({ code: 'custom', path: ['sources'], message: 'artifact cannot source itself' })
  }
})

const contentAssetWorkflowManifestArtifactKindSchema = z.enum([
  'GENERATED_IMAGE',
  'BROCHURE_SPEC',
  'HTML',
  'PDF',
])

export const contentAssetWorkflowManifestArtifactSchema = z.object({
  artifactId: z.string().uuid(),
  kind: contentAssetWorkflowManifestArtifactKindSchema,
  locale: contentAssetWorkflowLocaleSchema.nullable(),
  contentFingerprint: sha256Schema,
}).strict()

export const contentAssetWorkflowManifestSchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_WORKFLOW_MANIFEST_SCHEMA_VERSION),
  jobId: z.string().uuid(),
  workflowVersion: versionSchema,
  inputFingerprint: sha256Schema,
  artifacts: z.array(contentAssetWorkflowManifestArtifactSchema).length(7),
  manifestFingerprint: sha256Schema,
}).strict().superRefine((manifest, context) => {
  const artifactIds = manifest.artifacts.map(({ artifactId }) => artifactId)
  if (new Set(artifactIds).size !== artifactIds.length) {
    context.addIssue({ code: 'custom', path: ['artifacts'], message: 'duplicate manifest artifact id' })
  }
  const slots = manifest.artifacts.map(({ kind, locale }) => `${kind}:${locale ?? 'global'}`)
  if (new Set(slots).size !== slots.length) {
    context.addIssue({ code: 'custom', path: ['artifacts'], message: 'duplicate manifest artifact slot' })
  }
  for (const required of requiredManifestSlots) {
    if (!slots.includes(required)) {
      context.addIssue({
        code: 'custom',
        path: ['artifacts'],
        message: `missing required artifact ${required}`,
      })
    }
  }
  if (manifest.manifestFingerprint !== computeContentAssetWorkflowManifestFingerprint(manifest)) {
    context.addIssue({ code: 'custom', path: ['manifestFingerprint'], message: 'manifest fingerprint mismatch' })
  }
})

/** Internal persistence view. API responses must map artifacts and omit storageProvider/objectKey. */
export const contentAssetWorkflowInternalJobViewSchema = z.object({
  jobId: z.string().uuid(),
  tenantId: z.string().uuid(),
  status: contentAssetWorkflowJobStatusSchema,
  generation: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  progress: z.number().int().min(0).max(100),
  workflowVersion: versionSchema,
  inputFingerprint: sha256Schema,
  errorCode: z.string().max(100).nullable(),
  result: contentAssetWorkflowJobResultSchema.nullable(),
  checkpoints: z.array(contentAssetWorkflowCheckpointSchema).length(CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS.length),
  artifacts: z.array(contentAssetWorkflowArtifactSchema),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
}).strict()

export type ContentAssetGenerationType = z.infer<typeof contentAssetGenerationTypeSchema>
export type ContentAssetGenerationParameters = z.infer<typeof contentAssetGenerationParametersSchema>
export type ContentAssetGenerationRequest = z.infer<typeof contentAssetGenerationRequestSchema>
export type ContentAssetWorkflowRequest = z.infer<typeof contentAssetWorkflowRequestSchema>
export type ContentAssetWorkflowInputMode = z.infer<typeof contentAssetWorkflowInputModeSchema>
export type ContentAssetWorkflowJobStatus = z.infer<typeof contentAssetWorkflowJobStatusSchema>
export type ContentAssetWorkflowJobInput = z.infer<typeof contentAssetWorkflowJobInputSchema>
export type ContentAssetWorkflowJobResult = z.infer<typeof contentAssetWorkflowJobResultSchema>
export type ContentAssetWorkflowPosterResult = z.infer<typeof contentAssetWorkflowPosterResultSchema>
export type ContentAssetWorkflowCheckpointStep = z.infer<typeof contentAssetWorkflowCheckpointStepSchema>
export type ContentAssetWorkflowCheckpointStatus = z.infer<typeof contentAssetWorkflowCheckpointStatusSchema>
export type ContentAssetWorkflowCheckpoint = z.infer<typeof contentAssetWorkflowCheckpointSchema>
export type ContentAssetWorkflowArtifactKind = z.infer<typeof contentAssetWorkflowArtifactKindSchema>
export type ContentAssetWorkflowArtifactSourceRole = z.infer<typeof contentAssetWorkflowArtifactSourceRoleSchema>
export type ContentAssetWorkflowArtifactSource = z.infer<typeof contentAssetWorkflowArtifactSourceSchema>
export type ContentAssetWorkflowArtifactProvenance = z.infer<typeof contentAssetWorkflowArtifactProvenanceSchema>
export type ContentAssetWorkflowArtifact = z.infer<typeof contentAssetWorkflowArtifactSchema>
export type ContentAssetWorkflowManifestArtifact = z.infer<typeof contentAssetWorkflowManifestArtifactSchema>
export type ContentAssetWorkflowManifest = z.infer<typeof contentAssetWorkflowManifestSchema>
export type ContentAssetWorkflowInternalJobView = z.infer<typeof contentAssetWorkflowInternalJobViewSchema>

const requiredManifestSlots = [
  'GENERATED_IMAGE:global',
  'BROCHURE_SPEC:zh-CN',
  'BROCHURE_SPEC:en-US',
  'HTML:zh-CN',
  'HTML:en-US',
  'PDF:zh-CN',
  'PDF:en-US',
] as const

export function computeContentAssetWorkflowManifestFingerprint(manifest: unknown): string {
  const parsed = manifest as Record<string, unknown>
  const canonical: Record<string, unknown> = { ...parsed }
  delete canonical.manifestFingerprint
  if (Array.isArray(canonical.artifacts)) {
    canonical.artifacts = [...canonical.artifacts].sort((left, right) => {
      const leftRecord = left as Record<string, unknown>
      const rightRecord = right as Record<string, unknown>
      return [leftRecord.kind, leftRecord.locale ?? '', leftRecord.artifactId].join(':')
        .localeCompare([rightRecord.kind, rightRecord.locale ?? '', rightRecord.artifactId].join(':'))
    })
  }
  return hashCanonical(canonical)
}

export function validateContentAssetWorkflowManifestClosure(input: {
  readonly manifest: unknown
  readonly artifacts: readonly unknown[]
}): ContentAssetWorkflowManifest {
  const manifest = contentAssetWorkflowManifestSchema.parse(input.manifest)
  const artifacts = input.artifacts.map((artifact) => contentAssetWorkflowArtifactSchema.parse(artifact))
  const byId = new Map(artifacts.map((artifact) => [artifact.artifactId, artifact]))
  for (const entry of manifest.artifacts) {
    const artifact = byId.get(entry.artifactId)
    if (!artifact) throw new Error('CONTENT_ASSET_MANIFEST_ARTIFACT_MISSING')
    if (artifact.jobId !== manifest.jobId) throw new Error('CONTENT_ASSET_MANIFEST_JOB_MISMATCH')
    if (artifact.kind !== entry.kind || artifact.locale !== entry.locale) {
      throw new Error('CONTENT_ASSET_MANIFEST_ARTIFACT_IDENTITY_MISMATCH')
    }
    if (artifact.contentFingerprint !== entry.contentFingerprint) {
      throw new Error('CONTENT_ASSET_MANIFEST_ARTIFACT_FINGERPRINT_MISMATCH')
    }
  }
  return manifest
}

export type ContentAssetWorkflowTopology = Readonly<{
  admittedInputArtifactIds: readonly string[]
  selectedInputArtifactIds: readonly string[]
}>

export function validateContentAssetWorkflowTopology(input: {
  readonly manifest: unknown
  readonly artifacts: readonly unknown[]
}): ContentAssetWorkflowTopology {
  const manifest = contentAssetWorkflowManifestSchema.parse(input.manifest)
  const artifacts = input.artifacts.map((artifact) => contentAssetWorkflowArtifactSchema.parse(artifact))
  validateContentAssetWorkflowManifestClosure({ manifest, artifacts })
  if (artifacts.some(({ jobId: artifactJobId }) => artifactJobId !== manifest.jobId)) topologyFail()

  const inputs = artifacts.filter(({ kind }) => kind === 'INPUT_IMAGE')
  const byId = new Map(artifacts.map((artifact) => [artifact.artifactId, artifact]))
  if (byId.size !== artifacts.length) topologyFail()
  const evidence = topologyArtifact(artifacts, 'EVIDENCE_BUNDLE', null)
  const textGrounded = evidence.schemaVersion === 'content-asset-text-grounded-review/1'
  if (textGrounded ? inputs.length !== 0 : inputs.length < 1) topologyFail()
  const profile = topologyArtifact(artifacts, 'PRODUCT_PROFILE', null)
  // The IMAGE_GENERATION stage may persist optional angle companions alongside the primary
  // generated image. Exactly one primary; every companion must use the generated-image: key
  // prefix, and each generated image (primary or angle) carries the same source set.
  const generatedImages = artifacts.filter((artifact) => artifact.kind === 'GENERATED_IMAGE')
  const primaryImages = generatedImages.filter(({ artifactKey }) => artifactKey === 'generated-image')
  if (primaryImages.length !== 1) topologyFail()
  const image = primaryImages[0]!
  const angleImages = generatedImages.filter((artifact) => artifact !== image)
  if (angleImages.some(({ artifactKey }) => !artifactKey.startsWith('generated-image:'))) topologyFail()
  const manifestArtifact = artifacts.filter((artifact) => artifact.kind === 'MANIFEST'
    && artifact.locale === null
    && artifact.contentFingerprint === manifest.manifestFingerprint)
  if (manifestArtifact.length !== 1) topologyFail()

  if (textGrounded ? evidence.sources.length !== 0 : evidence.sources.length < 1) topologyFail()
  const admitted = textGrounded ? [] : evidence.sources.map((link) => {
    const artifact = byId.get(link.sourceArtifactId)
    if (!artifact || artifact.kind !== 'INPUT_IMAGE' || link.role !== 'INPUT'
      || link.sourceFingerprint !== artifact.contentFingerprint) topologyFail()
    return artifact
  }).sort((left, right) => left.artifactId.localeCompare(right.artifactId))
  topologyExactSources(evidence, admitted.map((artifact) => topologySource(artifact, 'INPUT')))
  topologyExactSources(profile, [topologySource(evidence, 'EVIDENCE')])

  const selected = admitted
  for (const generated of [image, ...angleImages]) {
    topologyExactSources(generated, textGrounded
      ? [topologySource(profile, 'EVIDENCE')]
      : [...selected.map((artifact) => topologySource(artifact, 'INPUT')), topologySource(profile, 'EVIDENCE')])
  }

  for (const locale of ['zh-CN', 'en-US'] as const) {
    const copy = topologyArtifact(artifacts, 'REGIONAL_COPY', locale)
    const spec = topologyArtifact(artifacts, 'BROCHURE_SPEC', locale)
    const html = topologyArtifact(artifacts, 'HTML', locale)
    const pdf = topologyArtifact(artifacts, 'PDF', locale)
    topologyExactSources(copy, [topologySource(profile, 'EVIDENCE')])
    // The brochure pipeline cites the admitted input images its spec actually placed
    // (additionalImages) alongside the mandatory copy+image pair, so those are allowed here —
    // but only ones that were admitted through the EVIDENCE bundle, with matching fingerprints.
    topologyExactSources(spec, [
      topologySource(copy, 'DERIVED_FROM'),
      topologySource(image, 'DERIVED_FROM'),
    ], [...admitted, ...angleImages].map((artifact) => topologySource(artifact, 'DERIVED_FROM')))
    topologyExactSources(html, [
      topologySource(spec, 'RENDERED_FROM'),
      topologySource(image, 'RENDERED_FROM'),
    ], [...admitted, ...angleImages].map((artifact) => topologySource(artifact, 'RENDERED_FROM')))
    topologyExactSources(pdf, [topologySource(html, 'RENDERED_FROM')])
    topologyReachable(pdf, [...admitted, evidence, profile, image], byId)
  }

  topologyExactSources(manifestArtifact[0]!, manifest.artifacts.map((entry) => ({
    sourceArtifactId: entry.artifactId,
    role: 'DERIVED_FROM' as const,
    sourceFingerprint: entry.contentFingerprint,
  })))
  return {
    admittedInputArtifactIds: admitted.map(({ artifactId }) => artifactId),
    selectedInputArtifactIds: selected.map(({ artifactId }) => artifactId),
  }
}

export function validateContentAssetWorkflowCheckpointProvenance(input: {
  readonly artifacts: readonly unknown[]
  readonly checkpoints: readonly unknown[]
}): void {
  const artifacts = input.artifacts.map((artifact) => contentAssetWorkflowArtifactSchema.parse(artifact))
  const checkpoints = input.checkpoints.map((checkpoint) => contentAssetWorkflowCheckpointSchema.parse(checkpoint))
  const byStep = new Map(checkpoints.map((checkpoint) => [checkpoint.step, checkpoint]))
  if (byStep.size !== checkpoints.length) provenanceFail()

  for (const artifact of artifacts) {
    if (artifact.kind === 'INPUT_IMAGE') continue
    const modeled = (artifact.kind === 'EVIDENCE_BUNDLE'
      && artifact.schemaVersion !== 'content-asset-text-grounded-review/1')
      || artifact.kind === 'GENERATED_IMAGE'
      || artifact.kind === 'REGIONAL_COPY'
    if (!modeled) {
      if (artifact.provenance.providerId !== null
        || artifact.provenance.modelId !== null
        || artifact.provenance.modelVersion !== null
        || artifact.provenance.promptFingerprint !== null) provenanceFail()
      continue
    }
    if (artifact.checkpointStep === null) provenanceFail()
    const checkpoint = byStep.get(artifact.checkpointStep)
    if (!checkpoint || checkpoint.status !== 'SUCCEEDED'
      || artifact.jobId !== checkpoint.jobId
      || artifact.provenance.providerId !== checkpoint.providerId
      || artifact.provenance.modelId !== checkpoint.modelId
      || artifact.provenance.modelVersion !== checkpoint.modelVersion
      || artifact.provenance.profileVersion !== checkpoint.profileVersion
      || artifact.provenance.promptFingerprint !== checkpoint.promptFingerprint) provenanceFail()
  }
}

function provenanceFail(): never {
  throw new Error('CONTENT_ASSET_WORKFLOW_PROVENANCE_INVALID')
}

function topologyArtifact(
  artifacts: readonly ContentAssetWorkflowArtifact[],
  kind: ContentAssetWorkflowArtifactKind,
  locale: 'zh-CN' | 'en-US' | null,
): ContentAssetWorkflowArtifact {
  const matches = artifacts.filter((artifact) => artifact.kind === kind && artifact.locale === locale)
  if (matches.length !== 1) topologyFail()
  return matches[0]!
}

function topologySource(
  artifact: ContentAssetWorkflowArtifact,
  role: ContentAssetWorkflowArtifactSourceRole,
) {
  return {
    sourceArtifactId: artifact.artifactId,
    role,
    sourceFingerprint: artifact.contentFingerprint,
  }
}

function topologyExactSources(
  artifact: ContentAssetWorkflowArtifact,
  expected: readonly ReturnType<typeof topologySource>[],
  optional: readonly ReturnType<typeof topologySource>[] = [],
): void {
  const identity = (source: ReturnType<typeof topologySource>) =>
    `${source.sourceArtifactId}:${source.role}:${source.sourceFingerprint}`
  const actualIdentity = artifact.sources.map(identity).sort()
  const expectedIdentity = expected.map(identity).sort()
  if (optional.length === 0) {
    if (JSON.stringify(actualIdentity) !== JSON.stringify(expectedIdentity)) topologyFail()
    return
  }
  // Every expected source must appear exactly once; anything further must come from `optional`
  // (each at most once). Unknown or duplicated sources still fail.
  const remaining = new Map<string, number>()
  for (const id of expectedIdentity) remaining.set(id, (remaining.get(id) ?? 0) + 1)
  const allowedOptional = new Map<string, number>()
  for (const id of optional.map(identity)) allowedOptional.set(id, 1)
  for (const id of actualIdentity) {
    const required = remaining.get(id) ?? 0
    if (required > 0) {
      remaining.set(id, required - 1)
      continue
    }
    const allowance = allowedOptional.get(id) ?? 0
    if (allowance < 1) topologyFail()
    allowedOptional.set(id, allowance - 1)
  }
  if ([...remaining.values()].some((count) => count > 0)) topologyFail()
}

function topologyReachable(
  start: ContentAssetWorkflowArtifact,
  targets: readonly ContentAssetWorkflowArtifact[],
  byId: ReadonlyMap<string, ContentAssetWorkflowArtifact>,
): void {
  const visited = new Set<string>()
  const pending = [start.artifactId]
  while (pending.length > 0) {
    const currentId = pending.pop()!
    if (visited.has(currentId)) continue
    visited.add(currentId)
    const current = byId.get(currentId)
    if (current) pending.push(...current.sources.map(({ sourceArtifactId }) => sourceArtifactId))
  }
  if (targets.some(({ artifactId }) => !visited.has(artifactId))) topologyFail()
}

function topologyFail(): never {
  throw new Error('CONTENT_ASSET_WORKFLOW_TOPOLOGY_INVALID')
}

function requireCheckpointField(
  checkpoint: Record<string, unknown>,
  context: z.RefinementCtx,
  field: string,
): void {
  if (checkpoint[field] === null || checkpoint[field] === undefined) {
    context.addIssue({ code: 'custom', path: [field], message: `${field} is required for checkpoint status` })
  }
}

function checkpointStepForArtifact(
  kind: ContentAssetWorkflowArtifactKind,
  locale: 'zh-CN' | 'en-US' | null,
): ContentAssetWorkflowCheckpointStep | null {
  switch (kind) {
    case 'INPUT_IMAGE': return null
    case 'EVIDENCE_BUNDLE':
    case 'PRODUCT_PROFILE': return 'EVIDENCE'
    case 'GENERATED_IMAGE': return 'IMAGE_GENERATION'
    case 'REGIONAL_COPY': return locale === 'zh-CN' ? 'REGIONAL_COPY_ZH_CN' : 'REGIONAL_COPY_EN_US'
    case 'BROCHURE_SPEC': return locale === 'zh-CN' ? 'BROCHURE_SPEC_ZH_CN' : 'BROCHURE_SPEC_EN_US'
    case 'HTML': return locale === 'zh-CN' ? 'HTML_ZH_CN' : 'HTML_EN_US'
    case 'PDF': return locale === 'zh-CN' ? 'PDF_ZH_CN' : 'PDF_EN_US'
    case 'MANIFEST': return 'MANIFEST'
  }
}

function hashCanonical(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalValue(value))).digest('hex')
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}
