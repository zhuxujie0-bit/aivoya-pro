import {
  CONTENT_ASSET_BROCHURE_TEMPLATE_TOLERANCE_FIELD_VERSION,
  computeContentAssetBrochureSpecFingerprint,
  validateContentAssetBrochurePair,
  type ContentAssetBrochureBlock,
  type ContentAssetBrochurePage,
  type ContentAssetBrochurePair,
  type ContentAssetBrochureSpec,
  type ContentAssetRegionalCopy,
  type ContentAssetWorkflowArtifact,
} from '@aivoya/contracts'

// How many additional customer photos (beyond the one used as the cover hero) fit on one
// PRODUCT_OVERVIEW page — matches contentAssetBrochureImageSlotSchema's own per-page ceiling of 4
// slots, so this is never an arbitrary product decision made twice in two places.
const MAX_OVERVIEW_IMAGES = 4
// How many observed visible features fit on one features page. 4 matches the only other place in
// this codebase that has ever had an opinion on the question (the regional-copy model prompt in
// generation/content-asset-regional-copy-model.ts: "Produce no more than four visibleFeatures") —
// reusing that number rather than inventing a second one.
const MAX_FEATURES_PER_PAGE = 4
// Total features ever shown, across VISIBLE_FEATURES and its ADDITIONAL_FEATURES continuation.
// Five pages is the ceiling (see contentAssetBrochureSpecSchema); a third features page is not an
// option, so evidence beyond this is reported via pageCoverage rather than silently dropped.
const MAX_FEATURES_TOTAL = MAX_FEATURES_PER_PAGE * 2

export function composeContentAssetBrochurePair(input: Readonly<{
  copies: readonly [ContentAssetRegionalCopy, ContentAssetRegionalCopy]
  inputMode?: 'VISUAL_REFERENCE' | 'TEXT_GROUNDED'
  generatedImage: ContentAssetWorkflowArtifact
  uploadedFallback?: ContentAssetWorkflowArtifact
  /**
   * Any further accepted uploads beyond `uploadedFallback` — real customer photos that were never
   * otherwise shown anywhere in the brochure. Composing this is the difference between a
   * three-page manual and one that honestly earns a PRODUCT_OVERVIEW page: nothing here is
   * generated or invented, it is exactly what the customer uploaded. May be empty; may be longer
   * than MAX_OVERVIEW_IMAGES fits (the excess is reported in pageCoverage, not dropped silently).
   */
  additionalImages: readonly ContentAssetWorkflowArtifact[]
  /**
   * Extra generated viewing-angle images (side/detail/context) from the IMAGE_GENERATION stage.
   * Real customer photos always come first on the overview page; angle images only top the page
   * up to its slot ceiling, and they carry the GENERATED role so the rendering stays honest.
   */
  angleImages?: readonly ContentAssetWorkflowArtifact[]
}>): ContentAssetBrochurePair {
  const specs = input.copies.map((copy) => composeContentAssetBrochureSpec({
    copy,
    ...(input.inputMode ? { inputMode: input.inputMode } : {}),
    generatedImage: input.generatedImage,
    ...(input.uploadedFallback ? { uploadedFallback: input.uploadedFallback } : {}),
    additionalImages: input.additionalImages,
    angleImages: input.angleImages ?? [],
  })) as [
    ContentAssetBrochureSpec,
    ContentAssetBrochureSpec,
  ]
  return validateContentAssetBrochurePair({ specs, copies: input.copies })
}

export function composeContentAssetBrochureSpec(input: Readonly<{
  copy: ContentAssetRegionalCopy
  inputMode?: 'VISUAL_REFERENCE' | 'TEXT_GROUNDED'
  generatedImage: ContentAssetWorkflowArtifact
  uploadedFallback?: ContentAssetWorkflowArtifact
  additionalImages: readonly ContentAssetWorkflowArtifact[]
  angleImages?: readonly ContentAssetWorkflowArtifact[]
}>): ContentAssetBrochureSpec {
  const { copy, generatedImage, uploadedFallback, additionalImages } = input
  const inputMode = input.inputMode ?? copy.inputMode ?? 'VISUAL_REFERENCE'
  const angleImages = input.angleImages ?? []
  const uploadedOverviewImages = additionalImages.slice(0, MAX_OVERVIEW_IMAGES)
  const angleOverviewImages = angleImages.slice(0, Math.max(0, MAX_OVERVIEW_IMAGES - uploadedOverviewImages.length))
  const overviewImages = [
    ...uploadedOverviewImages.map((artifact) => ({ artifact, role: 'UPLOADED' as const })),
    ...angleOverviewImages.map((artifact) => ({ artifact, role: 'GENERATED' as const })),
  ]
  const claims = inputMode === 'TEXT_GROUNDED' ? (copy.groundedFacts ?? []) : copy.visibleFeatures
  const shownFeatures = claims.slice(0, MAX_FEATURES_TOTAL)
  const firstPageFeatures = shownFeatures.slice(0, MAX_FEATURES_PER_PAGE)
  const secondPageFeatures = shownFeatures.slice(MAX_FEATURES_PER_PAGE)

  const imageFingerprints = [...new Set([
    generatedImage.sha256,
    ...(uploadedFallback ? [uploadedFallback.sha256] : []),
    ...overviewImages.map(({ artifact }) => artifact.sha256),
  ])]
  const candidates = [
    {
      role: 'GENERATED' as const,
      assetId: generatedImage.artifactId,
      sha256: generatedImage.sha256,
    },
    ...(uploadedFallback ? [{
      role: 'UPLOADED' as const,
      assetId: uploadedFallback.artifactId,
      sha256: uploadedFallback.sha256,
    }] : []),
  ]

  const pages: ContentAssetBrochurePage[] = [
    {
      pageId: 'page-cover',
      kind: 'COVER',
      heading: copy.title.text,
      blocks: [
        block('cover-title', 'HEADING', copy.title),
        ...(inputMode === 'TEXT_GROUNDED' ? [{
          blockId: 'conceptual-visual-label',
          type: 'PARAGRAPH' as const,
          claimStrength: 'SOFT' as const,
          text: copy.locale === 'zh-CN'
            ? '概念视觉：由已冻结的文字资料生成，不代表产品实拍或认证外观。'
            : 'Conceptual visual generated from frozen text sources; it is not a product photograph or certified appearance.',
          evidenceBlockIds: [],
        }] : []),
        block('cover-cta', 'CTA', copy.cta),
      ],
      imageSlots: [{ slotId: 'slot-hero', altText: copy.title.text, candidates }],
    },
  ]

  if (overviewImages.length > 0) {
    pages.push({
      pageId: 'page-overview',
      kind: 'PRODUCT_OVERVIEW',
      heading: copy.locale === 'zh-CN' ? '多角度视图' : 'Multi-view overview',
      blocks: [{
        blockId: 'overview-lead',
        type: 'PARAGRAPH',
        claimStrength: 'SOFT',
        text: copy.locale === 'zh-CN' ? '以下为产品各角度视图。' : 'The product is shown from multiple angles.',
        evidenceBlockIds: [],
      }],
      imageSlots: overviewImages.map(({ artifact, role }, index) => ({
        slotId: `slot-overview-${index + 1}`,
        altText: copy.title.text,
        candidates: [{ role, assetId: artifact.artifactId, sha256: artifact.sha256 }],
      })),
    })
  }

  pages.push({
    pageId: 'page-visible-features',
    kind: 'VISIBLE_FEATURES',
    heading: inputMode === 'TEXT_GROUNDED'
      ? (copy.locale === 'zh-CN' ? '产品事实' : 'Product facts')
      : (copy.locale === 'zh-CN' ? '可见特征' : 'Visible features'),
    blocks: [
      block('feature-summary', 'PARAGRAPH', copy.summary),
      ...firstPageFeatures.map((feature, index) => block(`feature-${index + 1}`, 'FEATURE', feature)),
    ],
    imageSlots: [{ slotId: 'slot-overview', altText: copy.title.text, candidates }],
  })

  if (secondPageFeatures.length > 0) {
    pages.push({
      pageId: 'page-additional-features',
      kind: 'ADDITIONAL_FEATURES',
      heading: copy.locale === 'zh-CN' ? '更多特性' : 'Additional features',
      blocks: secondPageFeatures.map((feature, index) =>
        block(`additional-feature-${index + 1}`, 'FEATURE', feature)),
      imageSlots: [],
    })
  }

  const pageCoverage = {
    additionalImagesObserved: additionalImages.length,
    additionalImagesShown: uploadedOverviewImages.length,
    visibleFeaturesObserved: claims.length,
    visibleFeaturesShown: firstPageFeatures.length + secondPageFeatures.length,
  }
  const truncatedImages = pageCoverage.additionalImagesShown < pageCoverage.additionalImagesObserved
  const truncatedFeatures = pageCoverage.visibleFeaturesShown < pageCoverage.visibleFeaturesObserved
  const disclaimerBlocks: ContentAssetBrochureBlock[] = [block('evidence-disclaimer', 'DISCLAIMER', copy.disclaimer)]
  if (truncatedImages || truncatedFeatures) {
    disclaimerBlocks.push({
      blockId: 'evidence-coverage-note',
      type: 'PARAGRAPH',
      claimStrength: 'SOFT',
      text: coverageNoteText(copy.locale, { truncatedImages, truncatedFeatures, ...pageCoverage }),
      evidenceBlockIds: [],
    })
  }
  pages.push({
    pageId: 'page-evidence-boundary',
    kind: 'EVIDENCE_BOUNDARY',
    heading: copy.locale === 'zh-CN' ? '资料边界' : 'Evidence boundary',
    blocks: disclaimerBlocks,
    imageSlots: [],
  })

  const unstamped = {
    schemaVersion: 'content-asset-brochure-spec/1' as const,
    templateVersion: CONTENT_ASSET_BROCHURE_TEMPLATE_TOLERANCE_FIELD_VERSION,
    level: 'LIGHT' as const,
    locale: copy.locale,
    sourceProfileFingerprint: copy.sourceProfileFingerprint,
    regionalCopyFingerprint: copy.semanticOutputFingerprint,
    imageFingerprints,
    immutableFacts: copy.immutableFacts,
    pages,
    pageCoverage,
  }
  return {
    ...unstamped,
    specFingerprint: computeContentAssetBrochureSpecFingerprint(unstamped),
  }
}

/**
 * Only used when evidence genuinely exceeded a page ceiling (a fifth features page or a second
 * overview page are not options — see MAX_FEATURES_TOTAL / MAX_OVERVIEW_IMAGES) — never appended
 * for a manual that already shows everything it observed, so a full five-page manual carries no
 * apologetic note and a short one is not made to look incomplete when it is not.
 */
function coverageNoteText(
  locale: ContentAssetRegionalCopy['locale'],
  coverage: Readonly<{
    truncatedImages: boolean
    truncatedFeatures: boolean
    additionalImagesObserved: number
    additionalImagesShown: number
    visibleFeaturesObserved: number
    visibleFeaturesShown: number
  }>,
): string {
  const zh = locale === 'zh-CN'
  const parts: string[] = []
  if (coverage.truncatedImages) {
    parts.push(zh
      ? `另有 ${coverage.additionalImagesObserved} 张产品图片，本手册展示其中 ${coverage.additionalImagesShown} 张`
      : `${coverage.additionalImagesShown} of ${coverage.additionalImagesObserved} additional product photos are shown`)
  }
  if (coverage.truncatedFeatures) {
    parts.push(zh
      ? `观察到 ${coverage.visibleFeaturesObserved} 项可见特性，本手册展示其中 ${coverage.visibleFeaturesShown} 项`
      : `${coverage.visibleFeaturesShown} of ${coverage.visibleFeaturesObserved} observed visible features are shown`)
  }
  const joined = parts.join(zh ? '；' : '; ')
  return zh ? `${joined}。完整资料请联系我们获取。` : `${joined}. Contact us for the complete material.`
}

function block(
  blockId: string,
  type: ContentAssetBrochureBlock['type'],
  copy: Readonly<{
    claimStrength: ContentAssetBrochureBlock['claimStrength']
    text: string
    evidenceBlockIds: readonly string[]
  }>,
): ContentAssetBrochureBlock {
  return {
    blockId,
    type,
    claimStrength: copy.claimStrength,
    text: copy.text,
    evidenceBlockIds: [...copy.evidenceBlockIds],
  }
}
