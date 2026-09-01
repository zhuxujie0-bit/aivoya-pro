import { loadFactoryTourFixture } from '../../fixed/factory-tour.fixture.js'
import type { ContentAssetFixedGenerationMaterial, ContentAssetFixedModule } from '../types.js'

/**
 * FACTORY_TOUR: currently a single committed, silent placeholder MP4 — see
 * apps/worker/src/content-assets/fixed/factory-tour.fixture.ts for exactly what it is and why
 * (`isFixedFixture: true` below is the honest declaration of that). A separate session is building
 * real per-product factory-tour video generation; when it lands, only `generate()`'s body below
 * changes to call that real implementation and `isFixedFixture` flips to `false` — the module's
 * declared shape (contentType/assetKind/jobType/generate signature) already matches what
 * FixedContentAssetProcessor and JobRunner need, so nothing outside this file has to change.
 */
export const factoryTourModule: ContentAssetFixedModule = {
  contentType: 'FACTORY_TOUR',
  assetKind: 'VIDEO',
  jobType: 'content.asset.fixed-generation.v1',
  isFixedFixture: true,
  artifactKey: 'factory-tour.mp4',
  changeNote: 'OFFLINE_FIXTURE placeholder video (no paid provider call)',
  titleFor() {
    return '工厂巡礼'
  },
  async generate(): Promise<ContentAssetFixedGenerationMaterial> {
    return loadFactoryTourFixture()
  },
}
