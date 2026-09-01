import { loadFactoryTourFixture, type FactoryTourFixtureOutput } from './factory-tour.fixture.js'

export type FixedGenerationType = 'FACTORY_TOUR' | 'DIGITAL_HUMAN'
export type FixedGenerationOutput = FactoryTourFixtureOutput

/**
 * The frozen request (productId etc, from GenerationRecord.requestSnapshot) is accepted for
 * interface parity with a future real provider-backed resolver, but is intentionally unused today:
 * both outputs are static committed fixtures, not personalized per request, so they stay
 * byte-identical/deterministic regardless of input.
 */
export type FixedGenerationRequest = Readonly<{ productId: string }>

/**
 * Kept for direct/standalone use of the factory-tour fixture. The worker's own call site
 * (FixedContentAssetProcessor) no longer calls this — it goes through the module registry instead
 * (`getFixedContentAssetModule(generationType).generate(...)`, see
 * apps/worker/src/content-assets/modules/), which is the same underlying loadFactoryTourFixture
 * this function calls, so the two cannot drift out of sync.
 *
 * DIGITAL_HUMAN is intentionally not resolvable here. Its production module is provider-backed and
 * the only route to it is the injected live runtime; this fixture helper remains FACTORY_TOUR-only.
 */
export function resolveFixedGenerationOutput(
  generationType: Extract<FixedGenerationType, 'FACTORY_TOUR'>,
  _request: FixedGenerationRequest,
): FixedGenerationOutput {
  if (generationType === 'FACTORY_TOUR') return loadFactoryTourFixture()
  throw new Error('FIXED_GENERATION_TYPE_NOT_RESOLVABLE_HERE')
}

export { loadFactoryTourFixture }
export {
  parseFixedGenerationRequestSnapshot,
  FixedGenerationSnapshotError,
  type FixedGenerationRequestSnapshot,
} from './request-snapshot.js'
export { createFixedContentAssetObjectStore, type FixedContentAssetObjectStorePort } from './object-store.js'
