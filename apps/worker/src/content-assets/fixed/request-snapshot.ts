export type FixedGenerationRequestSnapshot = Readonly<{
  productId: string
  generationType: 'FACTORY_TOUR' | 'DIGITAL_HUMAN'
  truthLabel: 'OFFLINE_FIXTURE' | 'MOCK'
}>

export class FixedGenerationSnapshotError extends Error {
  constructor() {
    super('CONTENT_ASSET_GENERATION_SNAPSHOT_INVALID')
    this.name = 'FixedGenerationSnapshotError'
  }
}

/**
 * Parses the requestSnapshot frozen by
 * ProductionContentAssetWorkflow.createFixedGenerationJob (apps/api/src/content-assets/production-
 * content-asset-workflow.ts): { schemaVersion, request: ContentAssetGenerationRequest, sourceFiles,
 * knowledgeVersionIds, evidenceIds, truthLabel }. Shared by the fixed-content-asset processor (to
 * resolve which fixture to load) and JobRunner's materialization step (to build the ContentAsset),
 * so both stay in sync with the one shape the API writes instead of drifting apart.
 */
export function parseFixedGenerationRequestSnapshot(value: unknown): FixedGenerationRequestSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new FixedGenerationSnapshotError()
  const snapshot = value as Record<string, unknown>
  const request = snapshot.request
  if (typeof request !== 'object' || request === null || Array.isArray(request)) throw new FixedGenerationSnapshotError()
  const fields = request as Record<string, unknown>
  if (typeof fields.productId !== 'string'
    || (fields.generationType !== 'FACTORY_TOUR' && fields.generationType !== 'DIGITAL_HUMAN')) {
    throw new FixedGenerationSnapshotError()
  }
  if (snapshot.truthLabel !== 'OFFLINE_FIXTURE' && snapshot.truthLabel !== 'MOCK') {
    throw new FixedGenerationSnapshotError()
  }
  return { productId: fields.productId, generationType: fields.generationType, truthLabel: snapshot.truthLabel }
}
