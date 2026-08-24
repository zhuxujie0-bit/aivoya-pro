import {
  CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION,
  computeContentAssetBrochureSpecFingerprint,
  validateContentAssetBrochurePair,
  type ContentAssetBrochureBlock,
  type ContentAssetBrochurePair,
  type ContentAssetBrochureSpec,
  type ContentAssetRegionalCopy,
  type ContentAssetWorkflowArtifact,
} from '@aivoya/contracts'

export function composeContentAssetBrochurePair(input: Readonly<{
  copies: readonly [ContentAssetRegionalCopy, ContentAssetRegionalCopy]
  generatedImage: ContentAssetWorkflowArtifact
  uploadedFallback: ContentAssetWorkflowArtifact
}>): ContentAssetBrochurePair {
  const specs = input.copies.map((copy) => composeContentAssetBrochureSpec({
    copy,
    generatedImage: input.generatedImage,
    uploadedFallback: input.uploadedFallback,
  })) as [
    ContentAssetBrochureSpec,
    ContentAssetBrochureSpec,
  ]
  return validateContentAssetBrochurePair({ specs, copies: input.copies })
}

export function composeContentAssetBrochureSpec(input: Readonly<{
  copy: ContentAssetRegionalCopy
  generatedImage: ContentAssetWorkflowArtifact
  uploadedFallback: ContentAssetWorkflowArtifact
}>): ContentAssetBrochureSpec {
  const { copy, generatedImage, uploadedFallback } = input
  const imageFingerprints = [...new Set([generatedImage.sha256, uploadedFallback.sha256])]
  const candidates = [
    {
      role: 'GENERATED' as const,
      assetId: generatedImage.artifactId,
      sha256: generatedImage.sha256,
    },
    {
      role: 'UPLOADED' as const,
      assetId: uploadedFallback.artifactId,
      sha256: uploadedFallback.sha256,
    },
  ]
  const pages = [
    {
      pageId: 'page-cover',
      kind: 'COVER' as const,
      heading: copy.title.text,
      blocks: [
        block('cover-title', 'HEADING', copy.title),
        block('cover-cta', 'CTA', copy.cta),
      ],
      imageSlots: [{ slotId: 'slot-hero', altText: copy.title.text, candidates }],
    },
    {
      pageId: 'page-visible-features',
      kind: 'VISIBLE_FEATURES' as const,
      heading: copy.locale === 'zh-CN' ? '可见特征' : 'Visible features',
      blocks: [
        block('feature-summary', 'PARAGRAPH', copy.summary),
        ...copy.visibleFeatures.map((feature, index) =>
          block(`feature-${String(index + 1)}`, 'FEATURE', feature)),
      ],
      imageSlots: [{ slotId: 'slot-overview', altText: copy.title.text, candidates }],
    },
    {
      pageId: 'page-evidence-boundary',
      kind: 'EVIDENCE_BOUNDARY' as const,
      heading: copy.locale === 'zh-CN' ? '资料边界' : 'Evidence boundary',
      blocks: [block('evidence-disclaimer', 'DISCLAIMER', copy.disclaimer)],
      imageSlots: [],
    },
  ]
  const unstamped = {
    schemaVersion: 'content-asset-brochure-spec/1' as const,
    templateVersion: CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION,
    level: 'LIGHT' as const,
    locale: copy.locale,
    sourceProfileFingerprint: copy.sourceProfileFingerprint,
    regionalCopyFingerprint: copy.semanticOutputFingerprint,
    imageFingerprints,
    immutableFacts: copy.immutableFacts,
    pages,
  }
  return {
    ...unstamped,
    specFingerprint: computeContentAssetBrochureSpecFingerprint(unstamped),
  }
}

function block(
  blockId: string,
  type: ContentAssetBrochureBlock['type'],
  copy: Readonly<{
    claimStrength: ContentAssetBrochureBlock['claimStrength']
    text: string
    evidenceBlockIds: string[]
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
