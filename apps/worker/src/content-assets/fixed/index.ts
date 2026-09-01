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
 * DIGITAL_HUMAN is intentionally not resolvable here: it is not a placeholder fixture but a replay
 * of the reviewed build-v2 cut, whose bytes must be verified against ACCEPTED_DIGITAL_HUMAN_VIDEO
 * on every call. That verification lives in the module (see ../modules/digital-human/index.ts), so
 * routing DIGITAL_HUMAN through this unverified helper would be a way to serve it without the
 * check. Callers that need it go through the registry.
 */
export function resolveFixedGenerationOutput(
  generationType: Extract<FixedGenerationType, 'FACTORY_TOUR'>,
  _request: FixedGenerationRequest,
): FixedGenerationOutput {
  if (generationType === 'FACTORY_TOUR') return loadFactoryTourFixture()
  throw new Error('FIXED_GENERATION_TYPE_NOT_RESOLVABLE_HERE')
}

export { loadFactoryTourFixture }
export { loadAcceptedDigitalHumanVideo } from './accepted-digital-human.js'
export {
  parseFixedGenerationRequestSnapshot,
  FixedGenerationSnapshotError,
  type FixedGenerationRequestSnapshot,
} from './request-snapshot.js'
export { createFixedContentAssetObjectStore, type FixedContentAssetObjectStorePort } from './object-store.js'
