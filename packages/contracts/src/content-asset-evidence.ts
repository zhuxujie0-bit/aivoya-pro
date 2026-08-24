import { z } from 'zod'

export const CONTENT_ASSET_EVIDENCE_SCHEMA_VERSION = 'content-asset-evidence/1' as const
export const CONTENT_ASSET_PRODUCT_PROFILE_SCHEMA_VERSION = 'content-asset-product-profile/1' as const
export const CONTENT_ASSET_READINESS_SCHEMA_VERSION = 'content-asset-readiness/1' as const
export const CONTENT_ASSET_STAGE_ONE_SCHEMA_VERSION = 'content-asset-stage-one/1' as const
export const CONTENT_ASSET_VISION_SCHEMA_VERSION = 'content-asset-vision/1' as const

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u)
const stableIdSchema = z.string().trim().min(1).max(256).regex(/^[a-z0-9][a-z0-9._:-]*$/iu)
const evidenceBlockIdSchema = z.string().regex(/^visual:[a-f0-9]{64}$/u)
const boundedTextSchema = z.string().trim().min(1).max(4_000)

export const contentAssetImageSourceSchema = z.object({
  sourceId: stableIdSchema,
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  sha256: sha256Schema,
  sizeBytes: z.number().int().positive().max(15 * 1024 * 1024),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  privacyFlags: z.array(z.enum([
    'EXIF_PRESENT',
    'EXIF_GPS_PRESENT',
    'BACKGROUND_PERSONAL_DATA',
    'VISIBLE_CREDENTIAL',
  ])).max(16),
}).strict()

export const contentAssetNormalizedRegionSchema = z.object({
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
  width: z.number().finite().positive().max(1),
  height: z.number().finite().positive().max(1),
}).strict().superRefine((region, context) => {
  if (region.x + region.width > 1) {
    context.addIssue({ code: 'custom', path: ['width'], message: 'region exceeds image width' })
  }
  if (region.y + region.height > 1) {
    context.addIssue({ code: 'custom', path: ['height'], message: 'region exceeds image height' })
  }
})

export const contentAssetEvidenceBlockSchema = z.object({
  evidenceBlockId: evidenceBlockIdSchema,
  sourceId: stableIdSchema,
  modality: z.enum(['VISUAL', 'OCR']),
  category: z.enum([
    'BRAND',
    'VISIBLE_TEXT',
    'PRODUCT_IDENTITY',
    'PRODUCT_CATEGORY',
    'INTERFACE',
    'DISPLAY',
    'LABEL',
    'CONDITION',
    'PHYSICAL_FEATURE',
    'BACKGROUND',
    'SENSITIVE',
    'UNKNOWN',
  ]),
  region: contentAssetNormalizedRegionSchema,
  rawContent: boundedTextSchema,
  normalizedContent: boundedTextSchema,
  confidence: z.number().finite().min(0).max(1),
  publicUse: z.enum(['ALLOW', 'REDACT', 'REVIEW']),
}).strict()

const observedFieldSchema = z.object({
  state: z.literal('OBSERVED'),
  value: z.string().trim().min(1).max(512),
  evidenceBlockIds: z.array(evidenceBlockIdSchema).min(1).max(100),
  confidence: z.number().finite().min(0).max(1),
}).strict().superRefine(({ evidenceBlockIds }, context) => {
  if (new Set(evidenceBlockIds).size !== evidenceBlockIds.length) {
    context.addIssue({ code: 'custom', path: ['evidenceBlockIds'], message: 'duplicate evidence block id' })
  }
})

const unknownFieldSchema = z.object({
  state: z.literal('UNKNOWN'),
  reason: z.string().trim().min(1).max(2_000),
}).strict()

export const contentAssetObservedOrUnknownFieldSchema = z.discriminatedUnion('state', [
  observedFieldSchema,
  unknownFieldSchema,
])

export const contentAssetProductGroupSchema = z.object({
  groupId: stableIdSchema,
  sourceIds: z.array(stableIdSchema).min(1).max(8),
  evidenceBlockIds: z.array(evidenceBlockIdSchema).max(1_000),
  confidence: z.number().finite().min(0).max(1),
}).strict().superRefine(({ sourceIds, evidenceBlockIds }, context) => {
  if (new Set(sourceIds).size !== sourceIds.length) {
    context.addIssue({ code: 'custom', path: ['sourceIds'], message: 'duplicate source id' })
  }
  if (new Set(evidenceBlockIds).size !== evidenceBlockIds.length) {
    context.addIssue({ code: 'custom', path: ['evidenceBlockIds'], message: 'duplicate evidence block id' })
  }
})

export const contentAssetEvidenceBundleSchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_EVIDENCE_SCHEMA_VERSION),
  sources: z.array(contentAssetImageSourceSchema).min(1).max(8),
  evidenceBlocks: z.array(contentAssetEvidenceBlockSchema).max(1_000),
  productGroup: contentAssetProductGroupSchema,
  warnings: z.array(z.string().trim().min(1).max(1_000)).max(200),
}).strict().superRefine((bundle, context) => {
  const sourceIds = bundle.sources.map(({ sourceId }) => sourceId)
  const evidenceIds = bundle.evidenceBlocks.map(({ evidenceBlockId }) => evidenceBlockId)
  if (new Set(sourceIds).size !== sourceIds.length) {
    context.addIssue({ code: 'custom', path: ['sources'], message: 'duplicate source id' })
  }
  if (new Set(bundle.sources.map(({ sha256 }) => sha256)).size !== bundle.sources.length) {
    context.addIssue({ code: 'custom', path: ['sources'], message: 'duplicate source sha256' })
  }
  if (new Set(evidenceIds).size !== evidenceIds.length) {
    context.addIssue({ code: 'custom', path: ['evidenceBlocks'], message: 'duplicate evidence block id' })
  }
  const knownSources = new Set(sourceIds)
  const knownEvidence = new Set(evidenceIds)
  if (bundle.evidenceBlocks.some(({ sourceId }) => !knownSources.has(sourceId))) {
    context.addIssue({ code: 'custom', path: ['evidenceBlocks'], message: 'unknown evidence source' })
  }
  if (bundle.productGroup.sourceIds.length !== sourceIds.length
    || bundle.productGroup.sourceIds.some((sourceId) => !knownSources.has(sourceId))) {
    context.addIssue({ code: 'custom', path: ['productGroup', 'sourceIds'], message: 'product group must contain every source' })
  }
  if (bundle.productGroup.evidenceBlockIds.length !== evidenceIds.length
    || bundle.productGroup.evidenceBlockIds.some((evidenceId) => !knownEvidence.has(evidenceId))) {
    context.addIssue({ code: 'custom', path: ['productGroup', 'evidenceBlockIds'], message: 'product group must contain every evidence block' })
  }
})

export const contentAssetSensitiveFindingSchema = z.object({
  category: z.enum([
    'PERSONAL_DATA',
    'SUPPLIER_INFORMATION',
    'PROCESS_PARAMETER',
    'MACHINE_PARAMETER',
    'CREDENTIAL',
    'OTHER',
  ]),
  evidenceBlockIds: z.array(evidenceBlockIdSchema).min(1).max(100),
  action: z.enum(['REDACT', 'REVIEW']),
}).strict()

export const contentAssetProductProfileSchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_PRODUCT_PROFILE_SCHEMA_VERSION),
  productName: contentAssetObservedOrUnknownFieldSchema,
  category: contentAssetObservedOrUnknownFieldSchema,
  visibleFeatures: z.array(observedFieldSchema).max(100),
  sensitiveFindings: z.array(contentAssetSensitiveFindingSchema).max(100),
}).strict()

export const contentAssetMissingEvidenceSchema = z.enum([
  'PRODUCT_LABEL_CLOSEUP',
  'PRODUCT_MANUAL',
  'SPECIFICATION_SHEET',
  'CERTIFICATION_DOCUMENT',
  'PACKAGING_PHOTO',
  'COMPANY_BROCHURE',
  'COMPANY_CONTACT',
])

export const contentAssetReadinessSchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_READINESS_SCHEMA_VERSION),
  level: z.enum(['LIGHT', 'FULL']),
  status: z.literal('REVIEW_REQUIRED'),
  missingEvidence: z.array(contentAssetMissingEvidenceSchema).max(20),
  supplementSuggestions: z.array(contentAssetMissingEvidenceSchema).max(3),
}).strict()

export const contentAssetVisionResponseSchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_VISION_SCHEMA_VERSION),
  analyzerVersion: z.string().trim().min(1).max(128),
  promptVersion: z.string().trim().min(1).max(128),
  evidenceBlocks: z.array(contentAssetEvidenceBlockSchema).max(1_000),
  productGroup: contentAssetProductGroupSchema,
  productName: contentAssetObservedOrUnknownFieldSchema,
  category: contentAssetObservedOrUnknownFieldSchema,
  visibleFeatures: z.array(observedFieldSchema).max(100),
  sensitiveFindings: z.array(contentAssetSensitiveFindingSchema).max(100),
  supplementSuggestions: z.array(contentAssetMissingEvidenceSchema).max(3),
  warnings: z.array(z.string().trim().min(1).max(1_000)).max(200),
}).strict()

export const contentAssetStageOneReviewSchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_STAGE_ONE_SCHEMA_VERSION),
  inputFingerprint: sha256Schema,
  semanticOutputFingerprint: sha256Schema,
  evidenceBundle: contentAssetEvidenceBundleSchema,
  productProfile: contentAssetProductProfileSchema,
  readiness: contentAssetReadinessSchema,
}).strict().superRefine((review, context) => {
  const knownEvidence = new Set(review.evidenceBundle.evidenceBlocks.map(({ evidenceBlockId }) => evidenceBlockId))
  const facts = [
    review.productProfile.productName,
    review.productProfile.category,
    ...review.productProfile.visibleFeatures,
  ]
  for (const [index, fact] of facts.entries()) {
    if (fact.state === 'OBSERVED' && fact.evidenceBlockIds.some((id) => !knownEvidence.has(id))) {
      context.addIssue({ code: 'custom', path: ['productProfile', 'facts', index], message: 'fact references unknown evidence' })
    }
  }
  for (const [index, finding] of review.productProfile.sensitiveFindings.entries()) {
    if (finding.evidenceBlockIds.some((id) => !knownEvidence.has(id))) {
      context.addIssue({ code: 'custom', path: ['productProfile', 'sensitiveFindings', index], message: 'finding references unknown evidence' })
    }
  }
})

export type ContentAssetImageSource = z.infer<typeof contentAssetImageSourceSchema>
export type ContentAssetEvidenceBlock = z.infer<typeof contentAssetEvidenceBlockSchema>
export type ContentAssetEvidenceBundle = z.infer<typeof contentAssetEvidenceBundleSchema>
export type ContentAssetProductProfile = z.infer<typeof contentAssetProductProfileSchema>
export type ContentAssetReadiness = z.infer<typeof contentAssetReadinessSchema>
export type ContentAssetVisionResponse = z.infer<typeof contentAssetVisionResponseSchema>
export type ContentAssetStageOneReview = z.infer<typeof contentAssetStageOneReviewSchema>
