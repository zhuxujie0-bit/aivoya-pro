import { loadFactoryTourFixture, type FactoryTourFixtureOutput } from './factory-tour.fixture.js'

export type FixedGenerationType = 'FACTORY_TOUR' | 'DIGITAL_HUMAN'
export type FixedGenerationOutput = FactoryTourFixtureOutput

/**
 * Test-only factory-tour fixture input. Canonical production generation does not call this helper.
 */
export type FixedGenerationRequest = Readonly<{ productId: string }>

/**
 * Kept only for explicit fixture tests and historical byte verification. The worker's production
 * call site never calls this; FACTORY_TOUR is injected with createAivoFactoryTourModule and missing
 * live configuration fails closed.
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
  void _request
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
