export const FACTORY_TOUR_DISCLOSURE = 'AI_GENERATED_SYNTHETIC_VISUALIZATION' as const

export type FactoryTourFamily = 'ASSEMBLY' | 'MACHINING_FORMING'
export type FactoryTourAspectRatio = '16:9' | '9:16' | '1:1' | '4:3' | '3:4'
export type FactoryTourCamera = 'WIDE_STATIC' | 'SLOW_PUSH' | 'TRACKING' | 'MACRO' | 'FIXED_DETAIL'
export type FactoryTourShotRole = 'ESTABLISHING' | 'PROCESS' | 'QUALITY' | 'DISPATCH'

export type ProductAssetKnowledgeRef = Readonly<{
  entryId: string
  versionId: string
  versionNumber: number
  evidenceIds: readonly string[]
}>

export type ProductAssetEvidenceBindingRef = Readonly<{
  evidenceId: string
  productFileId: string
  knowledgeVersionIds: readonly string[]
}>

export type ProductAssetSourceFileRef = Readonly<{
  productFileId: string
  sha256: string
  mimeType: string
  size: string
  kind: 'DOCUMENT' | 'IMAGE' | 'VIDEO' | 'ARCHIVE' | 'OTHER'
}>

export type ProductAssetReferenceAssetRef = Readonly<{
  assetId: string
  versionNumber: number
  sha256: string
  kind: 'IMAGE'
}>

/**
 * Structural mirror of the product-side snapshot. It intentionally lives in media-engine so the
 * middle execution package can ship without changing the public Aivoya runtime contracts.
 */
export type ProductAssetContext = Readonly<{
  schemaVersion: 'product-asset-context/1'
  productId: string
  productVersion: number
  knowledge: readonly ProductAssetKnowledgeRef[]
  evidenceBindings: readonly ProductAssetEvidenceBindingRef[]
  sourceFiles: readonly ProductAssetSourceFileRef[]
  referenceAssets: readonly ProductAssetReferenceAssetRef[]
  fingerprint: string
  issuedAt: string
}>

export type FactoryTourProcessRef = Readonly<{
  station: string
  segment?: string
  knowledgeVersionId: string
  evidenceIds: readonly string[]
}>

export type FactoryTourShotIntent = Readonly<{
  schemaVersion: 'factory-tour-shot/1'
  family: FactoryTourFamily
  role: FactoryTourShotRole
  ordinal: number
  totalShots: number
  camera: FactoryTourCamera
  process?: FactoryTourProcessRef
  disclosure: typeof FACTORY_TOUR_DISCLOSURE
}>

export type FactoryTourTemplateRef = Readonly<{
  templateId: 'factory-tour.workflow.frame' | 'factory-tour.workflow.clip'
  version: string
}>

export type FactoryTourFrameRequest = Readonly<{
  context: ProductAssetContext
  purpose: 'factory_tour'
  kind: 'IMAGE'
  language: string
  aspectRatio: FactoryTourAspectRatio
  template: FactoryTourTemplateRef & Readonly<{ templateId: 'factory-tour.workflow.frame' }>
  factoryTourShot: FactoryTourShotIntent
  count: 1
}>

export type FactoryTourClipRequest = Readonly<{
  context: ProductAssetContext
  purpose: 'factory_tour'
  kind: 'VIDEO'
  language: string
  aspectRatio: FactoryTourAspectRatio
  template: FactoryTourTemplateRef & Readonly<{ templateId: 'factory-tour.workflow.clip' }>
  factoryTourShot: FactoryTourShotIntent
  durationSeconds: number
}>

export type FactoryTourMediaRequest = FactoryTourFrameRequest | FactoryTourClipRequest

export type ProductAssetContextFingerprintPayload = Omit<ProductAssetContext, 'fingerprint' | 'issuedAt'>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const SHA256 = /^[a-f0-9]{64}$/u
const POSITIVE_INTEGER = /^[1-9]\d*$/u
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/u
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u
const ASPECT_RATIOS = new Set<FactoryTourAspectRatio>(['16:9', '9:16', '1:1', '4:3', '3:4'])
const FAMILIES = new Set<FactoryTourFamily>(['ASSEMBLY', 'MACHINING_FORMING'])
const ROLES = new Set<FactoryTourShotRole>(['ESTABLISHING', 'PROCESS', 'QUALITY', 'DISPATCH'])
const CAMERAS = new Set<FactoryTourCamera>(['WIDE_STATIC', 'SLOW_PUSH', 'TRACKING', 'MACRO', 'FIXED_DETAIL'])
const SOURCE_KINDS = new Set<ProductAssetSourceFileRef['kind']>(['DOCUMENT', 'IMAGE', 'VIDEO', 'ARCHIVE', 'OTHER'])
const REFERENCE_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export function parseProductAssetContext(raw: unknown): ProductAssetContext {
  const value = record(raw, 'PRODUCT_ASSET_CONTEXT_INVALID')
  exactKeys(value, ['schemaVersion', 'productId', 'productVersion', 'knowledge', 'evidenceBindings', 'sourceFiles', 'referenceAssets', 'fingerprint', 'issuedAt'])
  if (value.schemaVersion !== 'product-asset-context/1') invalid('PRODUCT_ASSET_CONTEXT_INVALID')
  const knowledge = boundedArray(value.knowledge, 1, 100, 'PRODUCT_ASSET_CONTEXT_INVALID')
    .map(parseKnowledgeRef)
  const sourceFiles = boundedArray(value.sourceFiles, 1, 100, 'PRODUCT_ASSET_CONTEXT_INVALID')
    .map(parseSourceFileRef)
  const evidenceBindings = boundedArray(value.evidenceBindings, 1, 1_000, 'PRODUCT_ASSET_CONTEXT_INVALID')
    .map(parseEvidenceBindingRef)
  const referenceAssets = boundedArray(value.referenceAssets, 0, 8, 'PRODUCT_ASSET_CONTEXT_INVALID')
    .map(parseReferenceAssetRef)
  unique(knowledge.map(({ versionId }) => versionId), 'PRODUCT_ASSET_CONTEXT_INVALID')
  unique(evidenceBindings.map(({ evidenceId }) => evidenceId), 'PRODUCT_ASSET_CONTEXT_INVALID')
  unique(sourceFiles.map(({ productFileId }) => productFileId), 'PRODUCT_ASSET_CONTEXT_INVALID')
  unique(referenceAssets.map(({ assetId, versionNumber }) => `${assetId}:${versionNumber}`), 'PRODUCT_ASSET_CONTEXT_INVALID')
  assertEvidenceBindingClosure(knowledge, sourceFiles, evidenceBindings)
  const issuedAt = string(value.issuedAt, 1, 80, 'PRODUCT_ASSET_CONTEXT_INVALID')
  if (Number.isNaN(Date.parse(issuedAt))) invalid('PRODUCT_ASSET_CONTEXT_INVALID')
  return {
    schemaVersion: 'product-asset-context/1',
    productId: uuid(value.productId, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    productVersion: positiveInt(value.productVersion, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    knowledge,
    evidenceBindings,
    sourceFiles,
    referenceAssets,
    fingerprint: sha(value.fingerprint, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    issuedAt,
  }
}

export function parseFactoryTourMediaRequest(raw: unknown): FactoryTourMediaRequest {
  const value = record(raw, 'FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  if (value.kind === 'IMAGE') return parseFrameRequest(value)
  if (value.kind === 'VIDEO') return parseClipRequest(value)
  return invalid('FACTORY_TOUR_MEDIA_REQUEST_INVALID')
}

export function productAssetContextFingerprintPayload(
  context: ProductAssetContext,
): ProductAssetContextFingerprintPayload {
  return {
    schemaVersion: context.schemaVersion,
    productId: context.productId,
    productVersion: context.productVersion,
    knowledge: context.knowledge,
    evidenceBindings: context.evidenceBindings,
    sourceFiles: context.sourceFiles,
    referenceAssets: context.referenceAssets,
  }
}

function parseFrameRequest(value: Record<string, unknown>): FactoryTourFrameRequest {
  exactKeys(value, ['context', 'purpose', 'kind', 'language', 'aspectRatio', 'template', 'factoryTourShot', 'count'])
  if (value.purpose !== 'factory_tour' || value.kind !== 'IMAGE' || value.count !== 1) {
    invalid('FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  }
  const template = parseTemplate(value.template, 'factory-tour.workflow.frame')
  return {
    context: parseProductAssetContext(value.context),
    purpose: 'factory_tour',
    kind: 'IMAGE',
    language: language(value.language),
    aspectRatio: aspectRatio(value.aspectRatio),
    template: { templateId: 'factory-tour.workflow.frame', version: template.version },
    factoryTourShot: parseShotIntent(value.factoryTourShot),
    count: 1,
  }
}

function parseClipRequest(value: Record<string, unknown>): FactoryTourClipRequest {
  exactKeys(value, ['context', 'purpose', 'kind', 'language', 'aspectRatio', 'template', 'factoryTourShot', 'durationSeconds'])
  if (value.purpose !== 'factory_tour' || value.kind !== 'VIDEO') invalid('FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  const template = parseTemplate(value.template, 'factory-tour.workflow.clip')
  const durationSeconds = positiveInt(value.durationSeconds, 'FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  if (durationSeconds < 4 || durationSeconds > 6) invalid('FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  return {
    context: parseProductAssetContext(value.context),
    purpose: 'factory_tour',
    kind: 'VIDEO',
    language: language(value.language),
    aspectRatio: aspectRatio(value.aspectRatio),
    template: { templateId: 'factory-tour.workflow.clip', version: template.version },
    factoryTourShot: parseShotIntent(value.factoryTourShot),
    durationSeconds,
  }
}

function parseKnowledgeRef(raw: unknown): ProductAssetKnowledgeRef {
  const value = record(raw, 'PRODUCT_ASSET_CONTEXT_INVALID')
  exactKeys(value, ['entryId', 'versionId', 'versionNumber', 'evidenceIds'])
  const evidenceIds = boundedArray(value.evidenceIds, 1, 100, 'PRODUCT_ASSET_CONTEXT_INVALID')
    .map((item) => uuid(item, 'PRODUCT_ASSET_CONTEXT_INVALID'))
  unique(evidenceIds, 'PRODUCT_ASSET_CONTEXT_INVALID')
  return {
    entryId: uuid(value.entryId, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    versionId: uuid(value.versionId, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    versionNumber: positiveInt(value.versionNumber, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    evidenceIds,
  }
}

function parseEvidenceBindingRef(raw: unknown): ProductAssetEvidenceBindingRef {
  const value = record(raw, 'PRODUCT_ASSET_CONTEXT_INVALID')
  exactKeys(value, ['evidenceId', 'productFileId', 'knowledgeVersionIds'])
  const knowledgeVersionIds = boundedArray(
    value.knowledgeVersionIds, 1, 100, 'PRODUCT_ASSET_CONTEXT_INVALID',
  ).map((item) => uuid(item, 'PRODUCT_ASSET_CONTEXT_INVALID'))
  unique(knowledgeVersionIds, 'PRODUCT_ASSET_CONTEXT_INVALID')
  return {
    evidenceId: uuid(value.evidenceId, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    productFileId: uuid(value.productFileId, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    knowledgeVersionIds,
  }
}

function assertEvidenceBindingClosure(
  knowledge: readonly ProductAssetKnowledgeRef[],
  sourceFiles: readonly ProductAssetSourceFileRef[],
  bindings: readonly ProductAssetEvidenceBindingRef[],
): void {
  const expectedEvidenceIds = [...new Set(knowledge.flatMap(({ evidenceIds }) => evidenceIds))].sort()
  if (JSON.stringify(bindings.map(({ evidenceId }) => evidenceId).sort()) !== JSON.stringify(expectedEvidenceIds)) {
    invalid('PRODUCT_ASSET_CONTEXT_INVALID')
  }
  const sourceFileIds = new Set(sourceFiles.map(({ productFileId }) => productFileId))
  for (const binding of bindings) {
    const expectedVersionIds = knowledge
      .filter(({ evidenceIds }) => evidenceIds.includes(binding.evidenceId))
      .map(({ versionId }) => versionId)
      .sort()
    if (!sourceFileIds.has(binding.productFileId)
      || JSON.stringify([...binding.knowledgeVersionIds].sort()) !== JSON.stringify(expectedVersionIds)) {
      invalid('PRODUCT_ASSET_CONTEXT_INVALID')
    }
  }
}

function parseSourceFileRef(raw: unknown): ProductAssetSourceFileRef {
  const value = record(raw, 'PRODUCT_ASSET_CONTEXT_INVALID')
  exactKeys(value, ['productFileId', 'sha256', 'mimeType', 'size', 'kind'])
  if (typeof value.kind !== 'string' || !SOURCE_KINDS.has(value.kind as ProductAssetSourceFileRef['kind'])) {
    invalid('PRODUCT_ASSET_CONTEXT_INVALID')
  }
  const size = string(value.size, 1, 30, 'PRODUCT_ASSET_CONTEXT_INVALID')
  if (!POSITIVE_INTEGER.test(size) || BigInt(size) > BigInt(Number.MAX_SAFE_INTEGER)) {
    invalid('PRODUCT_ASSET_CONTEXT_INVALID')
  }
  const mimeType = string(value.mimeType, 1, 127, 'PRODUCT_ASSET_CONTEXT_INVALID').toLocaleLowerCase('en-US')
  if (value.kind === 'IMAGE' && !REFERENCE_IMAGE_MIME_TYPES.has(mimeType)) {
    invalid('PRODUCT_ASSET_CONTEXT_INVALID')
  }
  return {
    productFileId: uuid(value.productFileId, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    sha256: sha(value.sha256, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    mimeType,
    size,
    kind: value.kind as ProductAssetSourceFileRef['kind'],
  }
}

function parseReferenceAssetRef(raw: unknown): ProductAssetReferenceAssetRef {
  const value = record(raw, 'PRODUCT_ASSET_CONTEXT_INVALID')
  exactKeys(value, ['assetId', 'versionNumber', 'sha256', 'kind'])
  if (value.kind !== 'IMAGE') invalid('PRODUCT_ASSET_CONTEXT_INVALID')
  return {
    assetId: uuid(value.assetId, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    versionNumber: positiveInt(value.versionNumber, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    sha256: sha(value.sha256, 'PRODUCT_ASSET_CONTEXT_INVALID'),
    kind: 'IMAGE',
  }
}

function parseShotIntent(raw: unknown): FactoryTourShotIntent {
  const value = record(raw, 'FACTORY_TOUR_SHOT_INVALID')
  exactKeys(value, ['schemaVersion', 'family', 'role', 'ordinal', 'totalShots', 'camera', 'process', 'disclosure'], ['process'])
  if (value.schemaVersion !== 'factory-tour-shot/1'
    || typeof value.family !== 'string' || !FAMILIES.has(value.family as FactoryTourFamily)
    || typeof value.role !== 'string' || !ROLES.has(value.role as FactoryTourShotRole)
    || typeof value.camera !== 'string' || !CAMERAS.has(value.camera as FactoryTourCamera)
    || value.disclosure !== FACTORY_TOUR_DISCLOSURE) {
    invalid('FACTORY_TOUR_SHOT_INVALID')
  }
  const ordinal = nonNegativeInt(value.ordinal, 'FACTORY_TOUR_SHOT_INVALID')
  const totalShots = positiveInt(value.totalShots, 'FACTORY_TOUR_SHOT_INVALID')
  if (ordinal > 11 || totalShots < 3 || totalShots > 12 || ordinal >= totalShots) invalid('FACTORY_TOUR_SHOT_INVALID')
  const role = value.role as FactoryTourShotRole
  const process = value.process === undefined ? undefined : parseProcessRef(value.process)
  if ((role === 'ESTABLISHING' && (ordinal !== 0 || process !== undefined))
    || (role !== 'ESTABLISHING' && ordinal === 0)
    || (role === 'DISPATCH' && process !== undefined)
    || ((role === 'PROCESS' || role === 'QUALITY') && process === undefined)) {
    invalid('FACTORY_TOUR_SHOT_INVALID')
  }
  return {
    schemaVersion: 'factory-tour-shot/1',
    family: value.family as FactoryTourFamily,
    role,
    ordinal,
    totalShots,
    camera: value.camera as FactoryTourCamera,
    ...(process ? { process } : {}),
    disclosure: FACTORY_TOUR_DISCLOSURE,
  }
}

function parseProcessRef(raw: unknown): FactoryTourProcessRef {
  const value = record(raw, 'FACTORY_TOUR_SHOT_INVALID')
  exactKeys(value, ['station', 'segment', 'knowledgeVersionId', 'evidenceIds'], ['segment'])
  const evidenceIds = boundedArray(value.evidenceIds, 1, 100, 'FACTORY_TOUR_SHOT_INVALID')
    .map((item) => uuid(item, 'FACTORY_TOUR_SHOT_INVALID'))
  unique(evidenceIds, 'FACTORY_TOUR_SHOT_INVALID')
  return {
    station: inline(value.station, 'FACTORY_TOUR_SHOT_INVALID'),
    ...(value.segment === undefined ? {} : { segment: inline(value.segment, 'FACTORY_TOUR_SHOT_INVALID') }),
    knowledgeVersionId: uuid(value.knowledgeVersionId, 'FACTORY_TOUR_SHOT_INVALID'),
    evidenceIds,
  }
}

function parseTemplate(raw: unknown, templateId: FactoryTourTemplateRef['templateId']): FactoryTourTemplateRef {
  const value = record(raw, 'FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  exactKeys(value, ['templateId', 'version'])
  if (value.templateId !== templateId) invalid('FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  const parsedVersion = string(value.version, 1, 80, 'FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  if (!VERSION.test(parsedVersion)) invalid('FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  return { templateId, version: parsedVersion }
}

function language(value: unknown): string {
  const parsed = string(value, 2, 32, 'FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  if (!LANGUAGE.test(parsed)) invalid('FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  return parsed
}

function aspectRatio(value: unknown): FactoryTourAspectRatio {
  if (typeof value !== 'string' || !ASPECT_RATIOS.has(value as FactoryTourAspectRatio)) {
    invalid('FACTORY_TOUR_MEDIA_REQUEST_INVALID')
  }
  return value as FactoryTourAspectRatio
}

function record(value: unknown, code: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(code)
  return value as Record<string, unknown>
}

function exactKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): void {
  const allowed = new Set([...required, ...optional])
  if (Object.keys(value).some((key) => !allowed.has(key))
    || required.some((key) => !optional.includes(key) && !(key in value))) {
    invalid('FACTORY_TOUR_INPUT_UNEXPECTED_FIELD')
  }
}

function boundedArray(value: unknown, min: number, max: number, code: string): readonly unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) invalid(code)
  return value
}

function string(value: unknown, min: number, max: number, code: string): string {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) invalid(code)
  return value.trim()
}

function uuid(value: unknown, code: string): string {
  const parsed = string(value, 36, 36, code)
  if (!UUID.test(parsed)) invalid(code)
  return parsed
}

function sha(value: unknown, code: string): string {
  const parsed = string(value, 64, 64, code)
  if (!SHA256.test(parsed)) invalid(code)
  return parsed
}

function positiveInt(value: unknown, code: string): number {
  if (!Number.isInteger(value) || (value as number) < 1) invalid(code)
  return value as number
}

function nonNegativeInt(value: unknown, code: string): number {
  if (!Number.isInteger(value) || (value as number) < 0) invalid(code)
  return value as number
}

function inline(value: unknown, code: string): string {
  const parsed = string(value, 1, 120, code)
  if (/[\p{Cc}\p{Cf}]/u.test(parsed)) invalid(code)
  return parsed
}

function unique(values: readonly string[], code: string): void {
  if (new Set(values).size !== values.length) invalid(code)
}

function invalid(code: string): never {
  throw new Error(code)
}
