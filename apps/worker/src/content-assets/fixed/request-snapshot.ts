export type FixedGenerationRequestSnapshot = Readonly<{
  productId: string
  generationType: 'FACTORY_TOUR' | 'DIGITAL_HUMAN'
  truthLabel: 'OFFLINE_FIXTURE' | 'MOCK' | 'UNVERIFIED'
  sourceFileIds: readonly string[]
  sourceFiles: readonly FrozenProductFileSnapshot[]
  knowledgeVersionIds: readonly string[]
  evidenceIds: readonly string[]
}>

export type FrozenProductFileSnapshot = Readonly<{
  id: string
  uploadId: string
  objectKey: string
  originalName: string
  mimeType: string
  size: string
  sha256: string
  kind: string
}>

export class FixedGenerationSnapshotError extends Error {
  constructor() {
    super('CONTENT_ASSET_GENERATION_SNAPSHOT_INVALID')
    this.name = 'FixedGenerationSnapshotError'
  }
}

const MAX_FROZEN_SOURCE_FILES = 128

/**
 * Parses the requestSnapshot frozen by
 * ProductionContentAssetWorkflow.createFixedGenerationJob (apps/api/src/content-assets/production-
 * content-asset-workflow.ts): { schemaVersion, request: ContentAssetGenerationRequest, sourceFiles,
 * knowledgeVersionIds, evidenceIds, truthLabel }. Shared by the fixed-content-asset processor (to
 * resolve the frozen generation inputs) and JobRunner's materialization step (to build the
 * ContentAsset), so both stay in sync with the one shape the API writes instead of drifting apart.
 */
export function parseFixedGenerationRequestSnapshot(value: unknown): FixedGenerationRequestSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new FixedGenerationSnapshotError()
  const snapshot = value as Record<string, unknown>
  if (snapshot.schemaVersion !== 'content-asset-generation-request/1') throw new FixedGenerationSnapshotError()
  const request = snapshot.request
  if (typeof request !== 'object' || request === null || Array.isArray(request)) throw new FixedGenerationSnapshotError()
  const fields = request as Record<string, unknown>
  if (typeof fields.productId !== 'string' || !isUuid(fields.productId)
    || (fields.generationType !== 'FACTORY_TOUR' && fields.generationType !== 'DIGITAL_HUMAN')) {
    throw new FixedGenerationSnapshotError()
  }
  const expectedTruth = fields.generationType === 'DIGITAL_HUMAN'
    ? snapshot.truthLabel === 'UNVERIFIED'
    : snapshot.truthLabel === 'OFFLINE_FIXTURE' || snapshot.truthLabel === 'MOCK'
  if (!expectedTruth
    // Public explicit selection stays capped separately. The API may resolve an omitted selection
    // to every parsed product file, so the immutable internal snapshot needs a larger bounded cap.
    || !isUniqueStringArray(fields.sourceFileIds, 1, MAX_FROZEN_SOURCE_FILES, isUuid)
    || !isUniqueStringArray(snapshot.knowledgeVersionIds, 1, 128, isUuid)
    || !isUniqueStringArray(snapshot.evidenceIds, 1, 1_024, isUuid)
    || !Array.isArray(snapshot.sourceFiles)
    || snapshot.sourceFiles.length !== fields.sourceFileIds.length) {
    throw new FixedGenerationSnapshotError()
  }
  const sourceFiles = snapshot.sourceFiles.map(parseFrozenProductFile)
  const sourceFileIds = fields.sourceFileIds as string[]
  const knowledgeVersionIds = snapshot.knowledgeVersionIds as string[]
  const evidenceIds = snapshot.evidenceIds as string[]
  if (sourceFiles.some((file, index) => file.id !== sourceFileIds[index])) {
    throw new FixedGenerationSnapshotError()
  }
  return {
    productId: fields.productId,
    generationType: fields.generationType,
    truthLabel: snapshot.truthLabel as FixedGenerationRequestSnapshot['truthLabel'],
    sourceFileIds: [...sourceFileIds],
    sourceFiles,
    knowledgeVersionIds: [...knowledgeVersionIds],
    evidenceIds: [...evidenceIds],
  }
}

function parseFrozenProductFile(value: unknown): FrozenProductFileSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new FixedGenerationSnapshotError()
  }
  const file = value as Record<string, unknown>
  if (typeof file.id !== 'string' || !isUuid(file.id)
    || typeof file.uploadId !== 'string' || !isUuid(file.uploadId)
    || typeof file.objectKey !== 'string' || !file.objectKey || file.objectKey.length > 2_048
    || typeof file.originalName !== 'string' || !file.originalName || file.originalName.length > 255
    || typeof file.mimeType !== 'string' || !file.mimeType || file.mimeType.length > 127
    || typeof file.size !== 'string' || !/^[1-9]\d*$/u.test(file.size)
    || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(file.sha256)
    || typeof file.kind !== 'string' || !file.kind) {
    throw new FixedGenerationSnapshotError()
  }
  return {
    id: file.id,
    uploadId: file.uploadId,
    objectKey: file.objectKey,
    originalName: file.originalName,
    mimeType: file.mimeType,
    size: file.size,
    sha256: file.sha256,
    kind: file.kind,
  }
}

function isUniqueStringArray(
  value: unknown,
  minimum: number,
  maximum: number,
  validate: (item: string) => boolean,
): value is string[] {
  return Array.isArray(value)
    && value.length >= minimum
    && value.length <= maximum
    && value.every((item) => typeof item === 'string' && validate(item))
    && new Set(value).size === value.length
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
}
