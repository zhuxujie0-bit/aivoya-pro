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
 * DIGITAL_HUMAN is intentionally not resolvable here. Its production module is provider-backed and
 * the only route to it is the injected live runtime; this fixture helper remains FACTORY_TOUR-only.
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
export {
  parseFixedGenerationRequestSnapshot,
  FixedGenerationSnapshotError,
  type FixedGenerationRequestSnapshot,
} from './request-snapshot.js'
export { createFixedContentAssetObjectStore, type FixedContentAssetObjectStorePort } from './object-store.js'
