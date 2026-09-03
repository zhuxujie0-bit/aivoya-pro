import { z } from 'zod'
import { assetGenerationTruthSchema } from './content-asset-generation-truth.js'
import { cursorPageSchema } from './cursor.js'

const dateTimeSchema = z.string().datetime({ offset: true })
const optimisticVersionSchema = z.number().int().positive()
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/)

export const assetKindSchema = z.enum(['COPY', 'IMAGE', 'POSTER', 'VIDEO', 'DIGITAL_HUMAN', 'DOCUMENT'])
export const assetStatusSchema = z.enum(['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'ARCHIVED'])
export const assetFolderStatusSchema = z.enum(['ACTIVE', 'ARCHIVED'])
export const assetChannelSchema = z.enum(['EMAIL', 'LINKEDIN', 'WHATSAPP', 'LANDING_PAGE', 'GENERAL'])
export const generateTextPurposeSchema = z.enum([
  'VALUE_PROPOSITION', 'EMAIL', 'LINKEDIN', 'WHATSAPP', 'PRODUCT_INTRODUCTION',
])

export const createFolderRequestSchema = z.object({
  name: z.string().trim().min(1).max(160),
  parentId: z.string().uuid().nullable().default(null),
}).strict()

export const updateFolderRequestSchema = z.object({
  version: optimisticVersionSchema,
  name: z.string().trim().min(1).max(160).optional(),
  parentId: z.string().uuid().nullable().optional(),
}).strict().refine(({ name, parentId }) => name !== undefined || parentId !== undefined)

export const assetFolderViewSchema = z.object({
  id: z.string().uuid(),
  parentId: z.string().uuid().nullable(),
  name: z.string().min(1).max(160),
  status: assetFolderStatusSchema,
  version: optimisticVersionSchema,
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
}).strict()

export const assetFolderPageSchema = cursorPageSchema(assetFolderViewSchema)

export const createAssetRequestSchema = z.object({
  kind: assetKindSchema,
  folderId: z.string().uuid().nullable().optional(),
  productId: z.string().uuid().nullable().optional(),
  uploadId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(240),
  body: z.string().trim().min(1).max(100_000).optional(),
  language: z.string().trim().min(1).max(16).optional(),
  channel: assetChannelSchema.optional(),
  market: z.string().trim().min(1).max(64).optional(),
  targetRole: z.string().trim().min(1).max(120).optional(),
}).strict().superRefine(({ kind, body, uploadId }, context) => {
  const validSource = kind === 'COPY'
    ? body !== undefined && uploadId === undefined
    : uploadId !== undefined && body === undefined
  if (!validSource) context.addIssue({
    code: 'custom',
    message: 'COPY assets require body only; binary assets require a completed upload only',
  })
})

export const updateAssetRequestSchema = z.object({
  version: optimisticVersionSchema,
  folderId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1).max(240).optional(),
  body: z.string().trim().min(1).max(100_000).optional(),
  language: z.string().trim().min(1).max(16).optional(),
  channel: assetChannelSchema.optional(),
  market: z.string().trim().min(1).max(64).optional(),
  targetRole: z.string().trim().min(1).max(120).optional(),
  changeNote: z.string().trim().min(1).max(500).optional(),
}).strict()

export const assetVersionViewSchema = z.object({
  id: z.string().uuid(),
  versionNumber: z.number().int().positive(),
  title: z.string().min(1).max(240),
  body: z.string().max(100_000).nullable(),
  language: z.string().max(16).nullable(),
  channel: assetChannelSchema.nullable(),
  market: z.string().max(64).nullable(),
  targetRole: z.string().max(120).nullable(),
  mimeType: z.string().max(127).nullable(),
  size: z.string().regex(/^[1-9]\d*$/).nullable(),
  sha256: sha256Schema.nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  generationRecordId: z.string().uuid().nullable(),
  /**
   * The GENERATED_IMAGE artifact belonging to the generation task that produced this version.
   * It is projected for authenticated content-library thumbnails; the storage object key remains
   * server-only.
   */
  generatedImageArtifactId: z.string().uuid().nullable().optional(),
  /**
   * Server-derived signal for whether this version was really produced by a configured paid
   * provider, or by a local/offline placeholder — see deriveAssetGenerationTruth in
   * content-asset-generation-truth.ts. null means unknown provenance (predates this field, or was
   * never linked to a GenerationRecord that records a truthLabel at all): unknown must never be
   * presented as PROVIDER_GENERATED.
   */
  generationTruth: assetGenerationTruthSchema.nullable(),
  createdAt: dateTimeSchema,
}).strict()

export const assetViewSchema = z.object({
  id: z.string().uuid(),
  folderId: z.string().uuid().nullable(),
  productId: z.string().uuid().nullable(),
  kind: assetKindSchema,
  status: assetStatusSchema,
  version: optimisticVersionSchema,
  currentVersion: assetVersionViewSchema,
  archivedAt: dateTimeSchema.nullable().optional(),
  archivedById: z.string().uuid().nullable().optional(),
  archivedFromStatus: assetStatusSchema.nullable().optional(),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
}).strict().superRefine(({ status, archivedAt, archivedById, archivedFromStatus }, context) => {
  const archived = status === 'ARCHIVED'
  if (archived && (archivedAt == null || archivedById == null)) {
    context.addIssue({ code: 'custom', message: 'archive timestamp and actor must be present when status is ARCHIVED' })
  }
  if (!archived && (archivedAt != null || archivedById != null || archivedFromStatus != null)) {
    context.addIssue({ code: 'custom', message: 'archive metadata must be absent when status is not ARCHIVED' })
  }
  if (archivedFromStatus === 'ARCHIVED') {
    context.addIssue({ code: 'custom', path: ['archivedFromStatus'], message: 'archivedFromStatus cannot be ARCHIVED' })
  }
})

export const assetPageSchema = cursorPageSchema(assetViewSchema)

export const assetVersionPageSchema = cursorPageSchema(assetVersionViewSchema)

export const assetListQuerySchema = z.object({
  cursor: z.string().min(1).max(2048).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  folderId: z.preprocess(
    (value) => value === 'null' ? null : value,
    z.string().uuid().nullable().optional(),
  ),
  productId: z.string().uuid().optional(),
  kind: assetKindSchema.optional(),
  status: assetStatusSchema.optional(),
  channel: assetChannelSchema.optional(),
  market: z.string().trim().min(1).max(64).optional(),
}).strict()

export const approveAssetRequestSchema = z.object({
  version: optimisticVersionSchema,
}).strict()

export const restoreAssetRequestSchema = z.object({
  version: optimisticVersionSchema,
}).strict()

export const signedDownloadResponseSchema = z.object({
  url: z.string().url().refine((value) => ['http:', 'https:'].includes(new URL(value).protocol)),
  expiresAt: dateTimeSchema,
}).strict()

/** GET /assets/:id/download?disposition=…：`inline`（默认）供浏览器内预览用，`attachment` 供显式下载按钮强制另存为。 */
export const assetDownloadQuerySchema = z.object({
  disposition: z.enum(['inline', 'attachment']).optional(),
}).strict()

export const generateTextRequestSchema = z.object({
  productId: z.string().uuid(),
  purpose: generateTextPurposeSchema,
  channel: assetChannelSchema,
  market: z.string().trim().min(1).max(64),
  language: z.string().trim().min(1).max(16),
  targetRole: z.string().trim().min(1).max(120),
  tone: z.string().trim().min(1).max(120),
  folderId: z.string().uuid().nullable().optional(),
  targetAssetId: z.string().uuid().optional(),
  targetAssetVersion: optimisticVersionSchema.optional(),
}).strict().superRefine(({ targetAssetId, targetAssetVersion }, context) => {
  if ((targetAssetId === undefined) !== (targetAssetVersion === undefined)) {
    context.addIssue({ code: 'custom', message: 'target asset id and version must be supplied together' })
  }
})

export const acceptedJobSchema = z.object({
  jobId: z.string().uuid(),
  status: z.literal('ACCEPTED'),
}).strict()

export type AssetView = z.infer<typeof assetViewSchema>
export type AssetListQuery = z.infer<typeof assetListQuerySchema>
export type GenerateTextRequest = z.infer<typeof generateTextRequestSchema>
