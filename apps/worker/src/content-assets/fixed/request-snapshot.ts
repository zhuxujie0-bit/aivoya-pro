export type FixedGenerationRequestSnapshot = Readonly<{
  productId: string
  sourceFileIds: readonly string[]
  generationType: 'FACTORY_TOUR' | 'DIGITAL_HUMAN'
  truthLabel: 'PROVIDER_GENERATED' | 'OFFLINE_FIXTURE' | 'MOCK'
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
  const sourceFileIds = fields.sourceFileIds
  if (typeof fields.productId !== 'string'
    || !Array.isArray(sourceFileIds) || sourceFileIds.length < 1 || sourceFileIds.length > 2
    || sourceFileIds.some((id) => typeof id !== 'string')
    || new Set(sourceFileIds).size !== sourceFileIds.length
    || (fields.generationType !== 'FACTORY_TOUR' && fields.generationType !== 'DIGITAL_HUMAN')) {
    throw new FixedGenerationSnapshotError()
  }
  if (snapshot.truthLabel !== 'PROVIDER_GENERATED'
    && snapshot.truthLabel !== 'OFFLINE_FIXTURE'
    && snapshot.truthLabel !== 'MOCK') {
    throw new FixedGenerationSnapshotError()
  }
  if (fields.generationType === 'DIGITAL_HUMAN' && snapshot.truthLabel === 'PROVIDER_GENERATED') {
    throw new FixedGenerationSnapshotError()
  }
  return {
    productId: fields.productId,
    sourceFileIds: sourceFileIds as string[],
    generationType: fields.generationType,
    truthLabel: snapshot.truthLabel,
  }
}
