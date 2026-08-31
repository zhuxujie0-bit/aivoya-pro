import {
  ContentAssetModuleOutputError,
  type ContentAssetModuleOutput,
  type ContentAssetPipelineModule,
  type ContentAssetPipelineSelectionInput,
} from '../types.js'

/**
 * POSTER: the composed PNG slice of the shared brochure-pipeline run (product photo + regional copy
 * text panel — see orchestration/pipeline.ts). Not a ContentAssetWorkflowArtifact row, unlike the PDF
 * (see the historical comment this replaces in job-runner.ts), so unlike productManualModule this
 * trusts payload.posterArtifacts directly instead of re-reading a DB row.
 */
export const posterModule: ContentAssetPipelineModule = {
  contentType: 'POSTER',
  assetKind: 'POSTER',
  jobType: 'content.asset.workflow.v1',
  isFixedFixture: false,
  changeNote: 'Generated from selected ProductFiles',
  titleFor(locale) {
    return locale?.toLowerCase().startsWith('en') ? 'Product Poster' : '产品海报'
  },
  async select(input: ContentAssetPipelineSelectionInput): Promise<ContentAssetModuleOutput> {
    const poster = input.posterArtifacts.find((candidate) => candidate.locale === input.locale)
    if (!poster) throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INCOMPLETE')
    const byteSize = BigInt(poster.byteSize)
    if (poster.mimeType !== 'image/png' || byteSize <= 0n) {
      throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INVALID')
    }
    return {
      assetKind: this.assetKind,
      title: this.titleFor(input.locale),
      changeNote: this.changeNote,
      objectKey: poster.objectKey,
      mimeType: poster.mimeType,
      byteSize,
      sha256: poster.sha256,
      // The poster's own provenance: it was derived from this run's GENERATED_IMAGE artifact, which
      // is a real, registered row with real checkpoint provenance.
      sourceArtifactId: input.generatedImageArtifactId,
    }
  },
}
