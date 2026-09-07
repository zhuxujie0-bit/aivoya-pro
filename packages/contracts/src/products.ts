import { z } from 'zod'
import { cursorPageSchema } from './cursor.js'

const dateTimeSchema = z.string().datetime({ offset: true })
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/)
const positiveIntegerStringSchema = z.string().regex(/^[1-9]\d*$/)
const optimisticVersionSchema = z.number().int().positive()

export const PRODUCT_MATERIAL_MAX_INPUT_BYTES = 64 * 1024 * 1024
export const MAX_ARCHIVE_ENTRY_PATH_LENGTH = 512

export function isSafeArchiveEntryPath(value: string): boolean {
  if (value.length < 1 || value.length > MAX_ARCHIVE_ENTRY_PATH_LENGTH
    || value.startsWith('/') || value.includes('\\') || /^[a-z]:/iu.test(value)
    || /\p{Cc}/u.test(value)) return false
  return value.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..')
}

export const archiveEntryPathSchema = z.string()
  .min(1)
  .max(MAX_ARCHIVE_ENTRY_PATH_LENGTH)
  .refine(isSafeArchiveEntryPath, { message: 'Archive entry path must be a safe normalized relative path' })

export const productStatusSchema = z.enum(['ACTIVE', 'ARCHIVED'])
export const productFileKindSchema = z.enum(['DOCUMENT', 'IMAGE', 'VIDEO', 'ARCHIVE', 'OTHER'])
export const productFileStatusSchema = z.enum(['READY', 'PROCESSING', 'PARSED', 'FAILED', 'DELETED'])
export const productImageProgressSchema = z.object({
  completed: z.number().int().nonnegative(),
  total: z.number().int().positive(),
}).strict().refine(({ completed, total }) => completed <= total, {
  message: 'completed image count cannot exceed total image count',
})
export const knowledgeDimensionSchema = z.enum([
  'FACTS', 'ADVANTAGES', 'BENEFITS', 'ROLES', 'SCENARIOS', 'LIMITS', 'CREDIBILITY',
])
export const knowledgeStatusSchema = z.enum(['ACTIVE', 'DOUBTED', 'DELETED'])
export const knowledgeOriginSchema = z.enum(['AI_EXTRACTED', 'HUMAN_REVISED', 'ROLLBACK'])

export const createProductRequestSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000).optional(),
}).strict()

export const updateProductRequestSchema = z.object({
  version: optimisticVersionSchema,
  name: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(4000).nullable().optional(),
}).strict().refine(({ name, description }) => name !== undefined || description !== undefined, {
  message: 'At least one mutable product field is required',
})

export const productViewSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(160),
  description: z.string().max(4000).nullable(),
  status: productStatusSchema,
  knowledgePointCount: z.number().int().nonnegative(),
  sourceFileCount: z.number().int().nonnegative(),
  version: optimisticVersionSchema,
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
}).strict()

export const productPageSchema = cursorPageSchema(productViewSchema)
export const attachProductFileRequestSchema = z.object({ uploadId: z.string().uuid() }).strict()

export const productFileViewSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid(),
  originalName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(127),
  size: positiveIntegerStringSchema,
  sha256: sha256Schema,
  kind: productFileKindSchema,
  status: productFileStatusSchema,
  createdAt: dateTimeSchema,
}).strict()

export const productFilePageSchema = cursorPageSchema(productFileViewSchema)

const pageLocatorSchema = z.object({ type: z.literal('PAGE'), pageNumber: z.number().int().positive() }).strict()
const paragraphLocatorSchema = z.object({ type: z.literal('PARAGRAPH'), paragraphNumber: z.number().int().positive() }).strict()
const tableLocatorSchema = z.object({ type: z.literal('TABLE'), tableNumber: z.number().int().positive() }).strict()
const textRangeLocatorSchema = z.object({
  type: z.literal('TEXT_RANGE'),
  startOffset: z.number().int().nonnegative(),
  endOffset: z.number().int().positive(),
}).strict().refine(({ startOffset, endOffset }) => endOffset > startOffset)
const timeRangeLocatorSchema = z.object({
  type: z.literal('TIME_RANGE'),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive(),
}).strict().refine(({ startMs, endMs }) => endMs > startMs)
const sheetCellLocatorSchema = z.object({
  type: z.literal('SHEET_CELL'),
  sheetName: z.string().min(1).max(128),
  cellRange: z.string().min(1).max(64),
}).strict()
const slideLocatorSchema = z.object({ type: z.literal('SLIDE'), slideNumber: z.number().int().positive() }).strict()
const wholeFileLocatorSchema = z.object({ type: z.literal('WHOLE_FILE') }).strict()

export const directKnowledgeEvidenceLocatorSchema = z.union([
  pageLocatorSchema,
  paragraphLocatorSchema,
  tableLocatorSchema,
  textRangeLocatorSchema,
  timeRangeLocatorSchema,
  sheetCellLocatorSchema,
  slideLocatorSchema,
  wholeFileLocatorSchema,
])

const archiveEntryLocatorSchema = z.object({
  type: z.literal('ARCHIVE_ENTRY'),
  path: archiveEntryPathSchema,
  locator: directKnowledgeEvidenceLocatorSchema,
}).strict()

export const knowledgeEvidenceLocatorSchema = z.union([
  directKnowledgeEvidenceLocatorSchema,
  archiveEntryLocatorSchema,
])

export const knowledgeEvidenceViewSchema = z.object({
  id: z.string().uuid(),
  productFileId: z.string().uuid(),
  locator: knowledgeEvidenceLocatorSchema,
  excerpt: z.string().min(1).max(4000),
  confidence: z.number().int().min(0).max(100),
}).strict()

export const knowledgeVersionViewSchema = z.object({
  id: z.string().uuid(),
  versionNumber: z.number().int().positive(),
  title: z.string().min(1).max(240),
  body: z.string().min(1).max(20_000),
  confidence: z.number().int().min(0).max(100),
  origin: knowledgeOriginSchema,
  actorId: z.string().uuid(),
  evidenceCount: z.number().int().nonnegative(),
  restoredFromVersionId: z.string().uuid().nullable().optional(),
  createdAt: dateTimeSchema,
  evidence: z.array(knowledgeEvidenceViewSchema).max(1000),
}).strict()

export const knowledgeEntryViewSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid(),
  dimension: knowledgeDimensionSchema,
  status: knowledgeStatusSchema,
  version: optimisticVersionSchema,
  currentVersion: knowledgeVersionViewSchema,
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
}).strict()

export const knowledgeEntryPageSchema = cursorPageSchema(knowledgeEntryViewSchema)

export const knowledgeCommandResponseSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid(),
  status: knowledgeStatusSchema,
  version: optimisticVersionSchema,
  currentVersionId: z.string().uuid(),
  currentVersionNumber: z.number().int().positive(),
}).strict()

export const reviseKnowledgeRequestSchema = z.object({
  version: optimisticVersionSchema,
  title: z.string().trim().min(1).max(240),
  body: z.string().trim().min(1).max(20_000),
  evidenceIds: z.array(z.string().uuid()).max(1000).default([]),
}).strict()

export const optimisticCommandRequestSchema = z.object({ version: optimisticVersionSchema }).strict()
export const rollbackKnowledgeRequestSchema = z.object({
  version: optimisticVersionSchema,
  targetVersionId: z.string().uuid(),
}).strict()

const productParseJobViewShape = {
  id: z.string().uuid(),
  type: z.literal('product.parse.v1'),
  status: z.enum(['ACCEPTED', 'QUEUED', 'RUNNING', 'SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED']),
  generation: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  progress: z.number().int().min(0).max(100),
  imageProgress: productImageProgressSchema.optional(),
  errorCode: z.string().nullable(),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
  productFileId: z.string().uuid().optional(),
  result: z.object({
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
    xiweiSnapshotFingerprint: sha256Schema.optional(),
    xiweiSnapshotSha256: sha256Schema.optional(),
    brochurePages: z.unknown().optional(),
    reconciled: z.literal(true).optional(),
  }).strict().nullable(),
} as const

/**
 * Evidence v2 jobs share the v1 job envelope but carry the immutable hard-evidence
 * snapshot as their result. The snapshot schema lives in jobs.ts and is intentionally
 * open (passthrough); here we only pin the identity fields the web layer relies on.
 */
const productEvidenceJobViewShape = {
  ...productParseJobViewShape,
  type: z.literal('product.prepare-evidence.v2'),
  result: z.object({
    productId: z.string().uuid(),
    productFileId: z.string().uuid(),
  }).passthrough().nullable(),
} as const

/** The generic /jobs/:id response may not expose the ParseJob relation before completion. */
export const productParseJobViewSchema = z.union([
  z.object(productParseJobViewShape).strict(),
  z.object(productEvidenceJobViewShape).strict(),
])

/** Product-scoped parse-job listings always include the relation needed for in-flight mapping. */
export const productParseJobListItemSchema = z.union([
  z.object({ ...productParseJobViewShape, productFileId: z.string().uuid() }).strict(),
  z.object({ ...productEvidenceJobViewShape, productFileId: z.string().uuid() }).strict(),
])
export type ProductParseJobView = z.infer<typeof productParseJobListItemSchema>

export type ProductView = z.infer<typeof productViewSchema>
export type ProductFileView = z.infer<typeof productFileViewSchema>
export type KnowledgeEntryView = z.infer<typeof knowledgeEntryViewSchema>
export type KnowledgeCommandResponse = z.infer<typeof knowledgeCommandResponseSchema>
