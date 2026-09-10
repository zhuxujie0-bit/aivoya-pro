import { z } from 'zod'

import {
  contentAssetProductProfileSchema,
  contentAssetTextProductProfileSchema,
} from './content-asset-evidence.js'
import { contentAssetWorkflowInputModeSchema } from './content-asset-workflow.js'

export const CONTENT_ASSET_REGIONAL_COPY_INPUT_SCHEMA_VERSION = 'content-asset-regional-copy-input/1' as const
export const CONTENT_ASSET_REGIONAL_COPY_SCHEMA_VERSION = 'content-asset-regional-copy/1' as const

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u)
const evidenceBlockIdSchema = z.string().regex(/^(?:visual|text):[a-f0-9]{64}$/u)
const versionSchema = z.string().trim().min(1).max(128)
const copyTextSchema = z.string().trim().min(1).max(4_000)
const stableFactIdSchema = z.string().trim().min(1).max(128).regex(/^[a-z0-9][a-z0-9._:-]*$/iu)

export const contentAssetRegionalCopyLocaleSchema = z.enum(['zh-CN', 'en-US'])

export const contentAssetRegionalCopyEvidenceRefSchema = z.object({
  evidenceBlockId: evidenceBlockIdSchema,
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
    'GROUNDED_FACT',
  ]),
  publicUse: z.enum(['ALLOW', 'REDACT', 'REVIEW']),
}).strict()

export const contentAssetRegionalCopyImmutableFactSchema = z.object({
  factId: stableFactIdSchema,
  value: z.string().trim().min(1).max(512),
  evidenceBlockIds: z.array(evidenceBlockIdSchema).min(1).max(100),
}).strict().superRefine(({ evidenceBlockIds }, context) => {
  if (new Set(evidenceBlockIds).size !== evidenceBlockIds.length) {
    context.addIssue({ code: 'custom', path: ['evidenceBlockIds'], message: 'duplicate evidence block id' })
  }
})

export const contentAssetRegionalCopyInputSchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_REGIONAL_COPY_INPUT_SCHEMA_VERSION),
  inputMode: contentAssetWorkflowInputModeSchema.optional(),
  locale: contentAssetRegionalCopyLocaleSchema,
  profileReviewStatus: z.enum(['PENDING_REVIEW', 'APPROVED']),
  sourceProfileFingerprint: sha256Schema,
  regionProfileVersion: versionSchema,
  companyVoiceVersion: versionSchema.optional(),
  promptProfileVersion: versionSchema,
  modelProfileVersion: versionSchema,
  productProfile: z.union([contentAssetProductProfileSchema, contentAssetTextProductProfileSchema]),
  evidenceRefs: z.array(contentAssetRegionalCopyEvidenceRefSchema).min(1).max(1_000),
  immutableFacts: z.array(contentAssetRegionalCopyImmutableFactSchema).max(100),
}).strict().superRefine((input, context) => {
  const textProfile = input.productProfile.schemaVersion === 'content-asset-text-product-profile/1'
  if (textProfile !== (input.inputMode === 'TEXT_GROUNDED')) {
    context.addIssue({
      code: 'custom',
      path: ['inputMode'],
      message: 'input mode must match the product profile evidence modality',
    })
  }
  const evidenceIds = input.evidenceRefs.map(({ evidenceBlockId }) => evidenceBlockId)
  if (new Set(evidenceIds).size !== evidenceIds.length) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'duplicate evidence block id' })
  }

  const knownEvidence = new Set(evidenceIds)
  const publicEvidence = new Set(input.evidenceRefs
    .filter(({ category, publicUse }) => category !== 'SENSITIVE' && publicUse === 'ALLOW')
    .map(({ evidenceBlockId }) => evidenceBlockId))
  const observedFacts = [
    input.productProfile.productName,
    input.productProfile.category,
    ...(input.productProfile.schemaVersion === 'content-asset-text-product-profile/1'
      ? input.productProfile.groundedFacts
      : input.productProfile.visibleFeatures),
  ].filter((fact) => fact.state === 'OBSERVED')
  for (const [index, fact] of observedFacts.entries()) {
    if (fact.evidenceBlockIds.some((id) => !publicEvidence.has(id))) {
      context.addIssue({
        code: 'custom',
        path: ['productProfile', 'observedFacts', index, 'evidenceBlockIds'],
        message: 'observed public fact must reference allowed evidence',
      })
    }
  }

  for (const [index, finding] of input.productProfile.sensitiveFindings.entries()) {
    if (finding.evidenceBlockIds.some((id) => !knownEvidence.has(id))) {
      context.addIssue({
        code: 'custom',
        path: ['productProfile', 'sensitiveFindings', index, 'evidenceBlockIds'],
        message: 'sensitive finding references unknown evidence',
      })
    }
  }

  const factIds = input.immutableFacts.map(({ factId }) => factId)
  if (new Set(factIds).size !== factIds.length) {
    context.addIssue({ code: 'custom', path: ['immutableFacts'], message: 'duplicate immutable fact id' })
  }
  for (const [index, fact] of input.immutableFacts.entries()) {
    if (fact.evidenceBlockIds.some((id) => !publicEvidence.has(id))) {
      context.addIssue({
        code: 'custom',
        path: ['immutableFacts', index, 'evidenceBlockIds'],
        message: 'immutable fact must reference allowed evidence',
      })
    }
  }
})

const localizedCopyBlockBaseSchema = z.object({
  claimStrength: z.enum(['HARD', 'SOFT']),
  text: copyTextSchema,
  evidenceBlockIds: z.array(evidenceBlockIdSchema).max(100),
}).strict().superRefine((block, context) => {
  if (block.claimStrength === 'HARD' && block.evidenceBlockIds.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceBlockIds'], message: 'hard claim requires evidence' })
  }
  if (new Set(block.evidenceBlockIds).size !== block.evidenceBlockIds.length) {
    context.addIssue({ code: 'custom', path: ['evidenceBlockIds'], message: 'duplicate evidence block id' })
  }
})

export const contentAssetRegionalCopyBlockSchema = localizedCopyBlockBaseSchema

export const contentAssetRegionalCopyHardClaimSchema = z.object({
  claimStrength: z.literal('HARD'),
  text: copyTextSchema,
  evidenceBlockIds: z.array(evidenceBlockIdSchema).min(1).max(100),
}).strict().superRefine(({ evidenceBlockIds }, context) => {
  if (new Set(evidenceBlockIds).size !== evidenceBlockIds.length) {
    context.addIssue({ code: 'custom', path: ['evidenceBlockIds'], message: 'duplicate evidence block id' })
  }
})

export const contentAssetRegionalCopyModelResponseSchema = z.object({
  title: contentAssetRegionalCopyBlockSchema,
  summary: contentAssetRegionalCopyBlockSchema,
  visibleFeatures: z.array(contentAssetRegionalCopyHardClaimSchema).max(100),
  groundedFacts: z.array(contentAssetRegionalCopyHardClaimSchema).max(100).optional(),
  disclaimer: contentAssetRegionalCopyBlockSchema,
  cta: contentAssetRegionalCopyBlockSchema,
}).strict()

export const contentAssetRegionalCopySchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_REGIONAL_COPY_SCHEMA_VERSION),
  inputMode: contentAssetWorkflowInputModeSchema.optional(),
  locale: contentAssetRegionalCopyLocaleSchema,
  profileReviewStatus: z.enum(['PENDING_REVIEW', 'APPROVED']),
  inputFingerprint: sha256Schema,
  semanticOutputFingerprint: sha256Schema,
  sourceProfileFingerprint: sha256Schema,
  regionProfileVersion: versionSchema,
  companyVoiceVersion: versionSchema.optional(),
  promptProfileVersion: versionSchema,
  modelProfileVersion: versionSchema,
  immutableFacts: z.array(contentAssetRegionalCopyImmutableFactSchema).max(100),
  title: contentAssetRegionalCopyBlockSchema,
  summary: contentAssetRegionalCopyBlockSchema,
  visibleFeatures: z.array(contentAssetRegionalCopyHardClaimSchema).max(100),
  groundedFacts: z.array(contentAssetRegionalCopyHardClaimSchema).max(100).optional(),
  disclaimer: contentAssetRegionalCopyBlockSchema,
  cta: contentAssetRegionalCopyBlockSchema,
}).strict()

export type ContentAssetRegionalCopyLocale = z.infer<typeof contentAssetRegionalCopyLocaleSchema>
export type ContentAssetRegionalCopyEvidenceRef = z.infer<typeof contentAssetRegionalCopyEvidenceRefSchema>
export type ContentAssetRegionalCopyImmutableFact = z.infer<typeof contentAssetRegionalCopyImmutableFactSchema>
export type ContentAssetRegionalCopyInput = z.infer<typeof contentAssetRegionalCopyInputSchema>
export type ContentAssetRegionalCopyBlock = z.infer<typeof contentAssetRegionalCopyBlockSchema>
export type ContentAssetRegionalCopyModelResponse = z.infer<typeof contentAssetRegionalCopyModelResponseSchema>
export type ContentAssetRegionalCopy = z.infer<typeof contentAssetRegionalCopySchema>
