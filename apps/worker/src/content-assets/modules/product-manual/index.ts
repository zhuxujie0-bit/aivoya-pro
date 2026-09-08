import {
  ContentAssetModuleOutputError,
  type ContentAssetModuleOutput,
  type ContentAssetPipelineModule,
  type ContentAssetPipelineSelectionInput,
} from '../types.js'

/**
 * PRODUCT_MANUAL: the five-page PDF slice of the shared brochure-pipeline run. See types.ts's header
 * comment on ContentAssetPipelineModule for why this is a `select`, not a `generate` — the pipeline
 * itself already ran once (by the time JobRunner calls this) and produced a PDF per locale
 * regardless of whether the request was PRODUCT_MANUAL or POSTER.
 */
export const productManualModule: ContentAssetPipelineModule = {
  contentType: 'PRODUCT_MANUAL',
  assetKind: 'DOCUMENT',
  jobType: 'content.asset.workflow.v1',
  isFixedFixture: false,
  changeNote: 'Generated from selected ProductFiles',
  titleFor(locale) {
    return locale?.toLowerCase().startsWith('en') ? 'Product Manual' : '产品手册'
  },
  async select(input: ContentAssetPipelineSelectionInput): Promise<ContentAssetModuleOutput> {
    const expected = input.pdfArtifacts.find((candidate) => candidate.locale === input.locale)
    if (!expected) throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INCOMPLETE')
    const artifact = await input.findPdfArtifact(expected.artifactId)
    if (!artifact
      || artifact.mimeType !== 'application/pdf'
      || artifact.sha256 !== artifact.contentFingerprint
      || artifact.sha256 !== expected.contentFingerprint
      || artifact.byteSize <= 0n) {
      throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INVALID')
    }
    return {
      assetKind: this.assetKind,
      title: this.titleFor(input.locale),
      changeNote: this.changeNote,
      objectKey: artifact.objectKey,
      mimeType: artifact.mimeType,
      byteSize: artifact.byteSize,
      sha256: artifact.sha256,
      sourceArtifactId: artifact.id,
    }
  },
}
export * from './text-grounded.js'
