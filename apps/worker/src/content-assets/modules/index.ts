import { digitalHumanModule } from './digital-human/index.js'
import { factoryTourModule } from './factory-tour/index.js'
import { posterModule } from './poster/index.js'
import { productManualModule } from './product-manual/index.js'
import type {
  ContentAssetFixedModule,
  ContentAssetModule,
  ContentAssetModuleType,
  ContentAssetPipelineModule,
} from './types.js'

/**
 * The one place callers (JobRunner materialization, ProductionContentAssetWorkflow job creation)
 * look up a content type's module instead of branching on `generationType` themselves. Every module
 * this registry can return implements ContentAssetModuleDescriptor (types.ts), so a caller never
 * needs to know which of the two shapes (pipeline-backed vs fixture-backed) it got back just to read
 * assetKind/jobType/isFixedFixture/titleFor/changeNote.
 */
const CONTENT_ASSET_MODULES: Readonly<Record<ContentAssetModuleType, ContentAssetModule>> = {
  PRODUCT_MANUAL: productManualModule,
  POSTER: posterModule,
  FACTORY_TOUR: factoryTourModule,
  DIGITAL_HUMAN: digitalHumanModule,
}

export function getContentAssetModule(contentType: ContentAssetModuleType): ContentAssetModule {
  return CONTENT_ASSET_MODULES[contentType]
}

export function isFixedContentAssetModuleType(
  contentType: ContentAssetModuleType,
): contentType is 'FACTORY_TOUR' | 'DIGITAL_HUMAN' {
  return CONTENT_ASSET_MODULES[contentType].jobType === 'content.asset.fixed-generation.v1'
}

/** Typed narrowing for callers that already know they hold a fixture-backed content type (e.g.
 *  FixedContentAssetProcessor, whose input is already validated to FACTORY_TOUR/DIGITAL_HUMAN by
 *  parseFixedGenerationRequestSnapshot) — avoids re-widening back to the full ContentAssetModule
 *  union just to call `.generate()`. */
export function getFixedContentAssetModule(
  contentType: 'FACTORY_TOUR' | 'DIGITAL_HUMAN',
): ContentAssetFixedModule {
  return CONTENT_ASSET_MODULES[contentType] as ContentAssetFixedModule
}

/** Typed narrowing for callers that already know they hold a pipeline-backed content type (e.g.
 *  JobRunner's brochure-pipeline materialization, whose request is already validated to
 *  PRODUCT_MANUAL/POSTER). */
export function getPipelineContentAssetModule(
  contentType: 'PRODUCT_MANUAL' | 'POSTER',
): ContentAssetPipelineModule {
  return CONTENT_ASSET_MODULES[contentType] as ContentAssetPipelineModule
}

export { factoryTourModule, digitalHumanModule, posterModule, productManualModule }
export * from './types.js'
