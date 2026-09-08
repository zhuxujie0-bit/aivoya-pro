import { createHash } from 'node:crypto'

import { z } from 'zod'

import {
  contentAssetRegionalCopyImmutableFactSchema,
  contentAssetRegionalCopyLocaleSchema,
  type ContentAssetRegionalCopy,
  type ContentAssetRegionalCopyImmutableFact,
} from './content-asset-regional-copy.js'

export const CONTENT_ASSET_BROCHURE_SPEC_SCHEMA_VERSION = 'content-asset-brochure-spec/1' as const
export const CONTENT_ASSET_BROCHURE_PAIR_SCHEMA_VERSION = 'content-asset-brochure-pair/1' as const
export const CONTENT_ASSET_BROCHURE_MANIFEST_SCHEMA_VERSION = 'content-asset-brochure-manifest/1' as const
export const CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION = 'content-asset-brochure-template-light/1' as const
// "Tolerance field" design system ported from data/产品手册's approved brochure build
// (three fixed mm-grid templates, absolute positioning, overflow-clipped A4 sheets).
export const CONTENT_ASSET_BROCHURE_TEMPLATE_TOLERANCE_FIELD_VERSION = 'content-asset-brochure-template-tolerance-field/2' as const

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u)
const evidenceBlockIdSchema = z.string().regex(/^(?:visual|text):[a-f0-9]{64}$/u)
const versionSchema = z.string().trim().min(1).max(128)
const copyTextSchema = z.string().trim().min(1).max(4_000)
const stableIdSchema = z.string().trim().min(1).max(128).regex(/^[a-z0-9][a-z0-9._:-]*$/iu)
const pathSchema = z.string().trim().min(1).max(1_024)

export const contentAssetBrochureLevelSchema = z.literal('LIGHT')

export const contentAssetBrochureBlockTypeSchema = z.enum([
  'HEADING',
  'PARAGRAPH',
  'FEATURE',
  'CTA',
  'DISCLAIMER',
])

export const contentAssetBrochurePageKindSchema = z.enum([
  'COVER',
  // Additional angles of the customer's own uploaded photos beyond the one used as the cover
  // hero — never the AI-generated image again, and never present when only one photo was
  // uploaded. See composeContentAssetBrochureSpec.
  'PRODUCT_OVERVIEW',
  'VISIBLE_FEATURES',
  // Overflow for observed visible features beyond what VISIBLE_FEATURES holds. Only present
  // when there are enough evidence-backed features to spill onto a second page; never a
  // repeat of VISIBLE_FEATURES' own content.
  'ADDITIONAL_FEATURES',
  'EVIDENCE_BOUNDARY',
])

export const contentAssetBrochureImageRoleSchema = z.enum(['GENERATED', 'UPLOADED'])

export const contentAssetBrochureBlockSchema = z.object({
  blockId: stableIdSchema,
  type: contentAssetBrochureBlockTypeSchema,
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

export const contentAssetBrochureImageCandidateSchema = z.object({
  role: contentAssetBrochureImageRoleSchema,
  assetId: stableIdSchema,
  sha256: sha256Schema,
}).strict()

export const contentAssetBrochureImageSlotSchema = z.object({
  slotId: stableIdSchema,
  altText: z.string().trim().min(1).max(512),
  candidates: z.array(contentAssetBrochureImageCandidateSchema).min(1).max(2),
}).strict().superRefine((slot, context) => {
  const roles = slot.candidates.map(({ role }) => role)
  if (new Set(roles).size !== roles.length) {
    context.addIssue({ code: 'custom', path: ['candidates'], message: 'duplicate image role' })
  }
})

export const contentAssetBrochurePageSchema = z.object({
  pageId: stableIdSchema,
  kind: contentAssetBrochurePageKindSchema,
  heading: copyTextSchema,
  blocks: z.array(contentAssetBrochureBlockSchema).min(1).max(20),
  imageSlots: z.array(contentAssetBrochureImageSlotSchema).max(4),
}).strict().superRefine((page, context) => {
  const blockIds = page.blocks.map(({ blockId }) => blockId)
  if (new Set(blockIds).size !== blockIds.length) {
    context.addIssue({ code: 'custom', path: ['blocks'], message: 'duplicate block id' })
  }
  const slotIds = page.imageSlots.map(({ slotId }) => slotId)
  if (new Set(slotIds).size !== slotIds.length) {
    context.addIssue({ code: 'custom', path: ['imageSlots'], message: 'duplicate image slot id' })
  }
})

// Mirrors the pagesTotal/pagesProcessed shape of ExtractionCoverage (see
// apps/worker/src/extractors/extractor.types.ts) for the same reason: when the ceiling on a
// page (an image gallery capped at 4 slots, a feature list capped across two pages) is smaller
// than the observed evidence, that gap must be reported, never silently dropped. "Observed" is
// the full count found in the evidence; "shown" is how much actually made it onto a page — equal
// when nothing was cut, shown < observed only when a real page-count or per-page ceiling bit.
export const contentAssetBrochurePageCoverageSchema = z.object({
  additionalImagesObserved: z.number().int().min(0).max(1_000),
  additionalImagesShown: z.number().int().min(0).max(4),
  visibleFeaturesObserved: z.number().int().min(0).max(100),
  visibleFeaturesShown: z.number().int().min(0).max(100),
}).strict().superRefine((coverage, context) => {
  if (coverage.additionalImagesShown > coverage.additionalImagesObserved) {
    context.addIssue({ code: 'custom', path: ['additionalImagesShown'], message: 'shown cannot exceed observed' })
  }
  if (coverage.visibleFeaturesShown > coverage.visibleFeaturesObserved) {
    context.addIssue({ code: 'custom', path: ['visibleFeaturesShown'], message: 'shown cannot exceed observed' })
  }
})

export const contentAssetBrochureSpecSchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_BROCHURE_SPEC_SCHEMA_VERSION),
  templateVersion: versionSchema,
  level: contentAssetBrochureLevelSchema,
  locale: contentAssetRegionalCopyLocaleSchema,
  sourceProfileFingerprint: sha256Schema,
  regionalCopyFingerprint: sha256Schema,
  imageFingerprints: z.array(sha256Schema).max(16),
  immutableFacts: z.array(contentAssetRegionalCopyImmutableFactSchema).max(100),
  pages: z.array(contentAssetBrochurePageSchema).min(2).max(5),
  pageCoverage: contentAssetBrochurePageCoverageSchema,
  specFingerprint: sha256Schema,
}).strict().superRefine((spec, context) => {
  const pageIds = spec.pages.map(({ pageId }) => pageId)
  if (new Set(pageIds).size !== pageIds.length) {
    context.addIssue({ code: 'custom', path: ['pages'], message: 'duplicate page id' })
  }
  if (spec.pages[0]?.kind !== 'COVER') {
    context.addIssue({ code: 'custom', path: ['pages', 0, 'kind'], message: 'first page must be COVER' })
  }
  const last = spec.pages[spec.pages.length - 1]
  if (last?.kind !== 'EVIDENCE_BOUNDARY') {
    context.addIssue({ code: 'custom', path: ['pages', spec.pages.length - 1, 'kind'], message: 'last page must be EVIDENCE_BOUNDARY' })
  }
  const middleKinds = spec.pages.slice(1, -1).map(({ kind }) => kind)
  if (middleKinds.some((kind) => kind === 'COVER' || kind === 'EVIDENCE_BOUNDARY')) {
    context.addIssue({ code: 'custom', path: ['pages'], message: 'middle pages must be PRODUCT_OVERVIEW, VISIBLE_FEATURES, or ADDITIONAL_FEATURES' })
  }
  if (new Set(middleKinds).size !== middleKinds.length) {
    context.addIssue({ code: 'custom', path: ['pages'], message: 'duplicate middle page kind' })
  }
  // ADDITIONAL_FEATURES is a continuation, never a standalone page: it must be immediately
  // preceded by VISIBLE_FEATURES so a reader never meets "more features" before "features".
  const additionalFeaturesIndex = spec.pages.findIndex(({ kind }) => kind === 'ADDITIONAL_FEATURES')
  if (additionalFeaturesIndex !== -1 && spec.pages[additionalFeaturesIndex - 1]?.kind !== 'VISIBLE_FEATURES') {
    context.addIssue({
      code: 'custom',
      path: ['pages', additionalFeaturesIndex, 'kind'],
      message: 'ADDITIONAL_FEATURES must immediately follow VISIBLE_FEATURES',
    })
  }

  // pageCoverage must describe what the pages actually contain, not a number the composer could
  // drift from the real content — the same defensive cross-check style as the imageFingerprints
  // check below.
  const overviewPage = spec.pages.find(({ kind }) => kind === 'PRODUCT_OVERVIEW')
  // Only UPLOADED slots count: additionalImagesShown describes real customer photos, while
  // GENERATED slots on the overview page are AI viewing angles topping the gallery up.
  const shownImages = overviewPage?.imageSlots
    .filter((slot) => slot.candidates.some(({ role }) => role === 'UPLOADED')).length ?? 0
  if (shownImages !== spec.pageCoverage.additionalImagesShown) {
    context.addIssue({ code: 'custom', path: ['pageCoverage', 'additionalImagesShown'], message: 'does not match PRODUCT_OVERVIEW image slot count' })
  }
  const shownFeatures = spec.pages
    .filter(({ kind }) => kind === 'VISIBLE_FEATURES' || kind === 'ADDITIONAL_FEATURES')
    .reduce((total, page) => total + page.blocks.filter(({ type }) => type === 'FEATURE').length, 0)
  if (shownFeatures !== spec.pageCoverage.visibleFeaturesShown) {
    context.addIssue({ code: 'custom', path: ['pageCoverage', 'visibleFeaturesShown'], message: 'does not match rendered FEATURE block count' })
  }

  const imageFingerprints = spec.imageFingerprints
  if (new Set(imageFingerprints).size !== imageFingerprints.length) {
    context.addIssue({ code: 'custom', path: ['imageFingerprints'], message: 'duplicate image fingerprint' })
  }
  const knownImages = new Set(imageFingerprints)
  for (const [pageIndex, page] of spec.pages.entries()) {
    for (const [slotIndex, slot] of page.imageSlots.entries()) {
      for (const [candidateIndex, candidate] of slot.candidates.entries()) {
        if (!knownImages.has(candidate.sha256)) {
          context.addIssue({
            code: 'custom',
            path: ['pages', pageIndex, 'imageSlots', slotIndex, 'candidates', candidateIndex, 'sha256'],
            message: 'image fingerprint not listed in imageFingerprints',
          })
        }
      }
    }
  }

  if (spec.specFingerprint !== computeContentAssetBrochureSpecFingerprint(spec)) {
    context.addIssue({ code: 'custom', path: ['specFingerprint'], message: 'spec fingerprint mismatch' })
  }
})

export const contentAssetBrochurePairSchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_BROCHURE_PAIR_SCHEMA_VERSION),
  specs: z.array(contentAssetBrochureSpecSchema).min(2).max(2),
}).strict().superRefine((pair, context) => {
  const locales = pair.specs.map(({ locale }) => locale).sort()
  if (locales[0] !== 'en-US' || locales[1] !== 'zh-CN') {
    context.addIssue({ code: 'custom', path: ['specs'], message: 'pair requires exactly one zh-CN and one en-US locale' })
    return
  }
  const [first, second] = pair.specs as [ContentAssetBrochureSpec, ContentAssetBrochureSpec]
  if (first.sourceProfileFingerprint !== second.sourceProfileFingerprint) {
    context.addIssue({ code: 'custom', path: ['specs'], message: 'source profile fingerprint drift across locales' })
  }
  if (first.templateVersion !== second.templateVersion) {
    context.addIssue({ code: 'custom', path: ['specs'], message: 'template version drift across locales' })
  }
  if (canonicalFacts(first.immutableFacts) !== canonicalFacts(second.immutableFacts)) {
    context.addIssue({ code: 'custom', path: ['specs'], message: 'immutable fact drift across locales' })
  }
})

export const contentAssetBrochureImageDecisionSchema = z.object({
  locale: contentAssetRegionalCopyLocaleSchema,
  pageId: stableIdSchema,
  slotId: stableIdSchema,
  selectedRole: contentAssetBrochureImageRoleSchema,
  assetId: stableIdSchema,
  sha256: sha256Schema,
  fallbackUsed: z.boolean(),
}).strict()

const manifestFileSchema = z.object({
  locale: contentAssetRegionalCopyLocaleSchema,
  path: pathSchema,
  sha256: sha256Schema,
}).strict()

export const contentAssetBrochureManifestSchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_BROCHURE_MANIFEST_SCHEMA_VERSION),
  templateVersion: versionSchema,
  specs: z.array(z.object({
    locale: contentAssetRegionalCopyLocaleSchema,
    specFingerprint: sha256Schema,
    spec: contentAssetBrochureSpecSchema,
  }).strict()).min(2).max(2),
  html: z.array(manifestFileSchema).min(2).max(2),
  pdf: z.array(manifestFileSchema).min(2).max(2),
  imageDecisions: z.array(contentAssetBrochureImageDecisionSchema).max(64),
}).strict().superRefine((manifest, context) => {
  for (const [key, entries] of [
    ['specs', manifest.specs],
    ['html', manifest.html],
    ['pdf', manifest.pdf],
  ] as const) {
    const locales = entries.map(({ locale }) => locale).sort()
    if (locales[0] !== 'en-US' || locales[1] !== 'zh-CN') {
      context.addIssue({ code: 'custom', path: [key], message: `${key} requires exactly one zh-CN and one en-US locale` })
    }
  }
  for (const [index, entry] of manifest.specs.entries()) {
    if (entry.locale !== entry.spec.locale || entry.specFingerprint !== entry.spec.specFingerprint) {
      context.addIssue({ code: 'custom', path: ['specs', index], message: 'spec entry does not match embedded spec' })
    }
  }
})

export type ContentAssetBrochureLevel = z.infer<typeof contentAssetBrochureLevelSchema>
export type ContentAssetBrochureBlockType = z.infer<typeof contentAssetBrochureBlockTypeSchema>
export type ContentAssetBrochurePageKind = z.infer<typeof contentAssetBrochurePageKindSchema>
export type ContentAssetBrochureImageRole = z.infer<typeof contentAssetBrochureImageRoleSchema>
export type ContentAssetBrochureBlock = z.infer<typeof contentAssetBrochureBlockSchema>
export type ContentAssetBrochureImageCandidate = z.infer<typeof contentAssetBrochureImageCandidateSchema>
export type ContentAssetBrochureImageSlot = z.infer<typeof contentAssetBrochureImageSlotSchema>
export type ContentAssetBrochurePage = z.infer<typeof contentAssetBrochurePageSchema>
export type ContentAssetBrochureSpec = z.infer<typeof contentAssetBrochureSpecSchema>
export type ContentAssetBrochurePair = z.infer<typeof contentAssetBrochurePairSchema>
export type ContentAssetBrochureImageDecision = z.infer<typeof contentAssetBrochureImageDecisionSchema>
export type ContentAssetBrochureManifest = z.infer<typeof contentAssetBrochureManifestSchema>

export type ContentAssetBrochureSpecFingerprintInput = Omit<ContentAssetBrochureSpec, 'specFingerprint'> & {
  readonly specFingerprint?: string
}

export function computeContentAssetBrochureSpecFingerprint(spec: ContentAssetBrochureSpecFingerprintInput): string {
  const rest: Record<string, unknown> = { ...spec }
  delete rest.specFingerprint
  return hashCanonical(rest)
}

export function validateContentAssetBrochurePair(input: {
  readonly specs: readonly [ContentAssetBrochureSpec, ContentAssetBrochureSpec],
  readonly copies: readonly [ContentAssetRegionalCopy, ContentAssetRegionalCopy],
}): ContentAssetBrochurePair {
  const pair = contentAssetBrochurePairSchema.parse({
    schemaVersion: CONTENT_ASSET_BROCHURE_PAIR_SCHEMA_VERSION,
    specs: input.specs,
  })
  const copyByLocale = new Map(input.copies.map((copy) => [copy.locale, copy]))
  for (const spec of pair.specs) {
    const copy = copyByLocale.get(spec.locale)
    if (!copy) {
      throw new Error('CONTENT_ASSET_BROCHURE_COPY_LOCALE_MISSING')
    }
    if (copy.sourceProfileFingerprint !== spec.sourceProfileFingerprint) {
      throw new Error('CONTENT_ASSET_BROCHURE_SOURCE_DRIFT')
    }
    if (spec.regionalCopyFingerprint !== copy.semanticOutputFingerprint) {
      throw new Error('CONTENT_ASSET_BROCHURE_COPY_FINGERPRINT_MISMATCH')
    }
    if (canonicalFacts(spec.immutableFacts) !== canonicalFacts(copy.immutableFacts)) {
      throw new Error('CONTENT_ASSET_BROCHURE_FACT_DRIFT')
    }
    const copyEvidence = new Set([
      copy.title,
      copy.summary,
      ...copy.visibleFeatures,
      ...(copy.groundedFacts ?? []),
      copy.disclaimer,
      copy.cta,
    ].flatMap((block) => block.evidenceBlockIds))
    for (const page of spec.pages) {
      for (const block of page.blocks) {
        if (block.claimStrength !== 'HARD') continue
        for (const evidenceBlockId of block.evidenceBlockIds) {
          if (!copyEvidence.has(evidenceBlockId)) {
            throw new Error('CONTENT_ASSET_BROCHURE_EVIDENCE_INVALID')
          }
        }
      }
    }
  }
  return pair
}

function canonicalFacts(facts: readonly ContentAssetRegionalCopyImmutableFact[]): string {
  return JSON.stringify(facts
    .map(({ factId, value, evidenceBlockIds }) => ({
      factId,
      value,
      evidenceBlockIds: [...evidenceBlockIds].sort(),
    }))
    .sort((left, right) => left.factId.localeCompare(right.factId)))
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
