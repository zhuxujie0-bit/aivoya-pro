import { StorageProviderError, type ObjectStorageProvider } from './object-storage-provider.js'
import type { ProviderExecutionContext } from '../provider-adapter.js'

const PRODUCT_EVIDENCE_ASSET_PREFIX = 'product-evidence'
const ASSET_SHA256_PATTERN = /^[a-f0-9]{64}$/u
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const ALLOWED_CONTENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export type ProductEvidenceAssetInput = Readonly<{
  tenantId: string
  parseJobId: string
  assetSha256: string
  bytes: Uint8Array
  contentType: string
}>

export type ProductEvidenceAssetRef = Readonly<{
  assetSha256: string
  contentType: string
}>

/** Deterministic server-owned key. Keep this key out of persisted evidence and API responses. */
export function productEvidenceAssetObjectKey(tenantId: string, parseJobId: string, assetSha256: string): string {
  assertUuid(tenantId, 'tenantId')
  assertUuid(parseJobId, 'parseJobId')
  if (!ASSET_SHA256_PATTERN.test(assetSha256)) throw new TypeError('assetSha256 must be a lowercase SHA-256')
  return `tenants/${tenantId}/${PRODUCT_EVIDENCE_ASSET_PREFIX}/${parseJobId}/assets/${assetSha256}`
}

/** Ensure an extracted image exists once, reusing the deterministic object on replay. */
export async function ensureProductEvidenceAsset(
  storage: ObjectStorageProvider,
  input: ProductEvidenceAssetInput,
  context: ProviderExecutionContext,
): Promise<ProductEvidenceAssetRef> {
  const contentType = normalizeContentType(input.contentType)
  if (!ALLOWED_CONTENT_TYPES.has(contentType)) throw new TypeError('PRODUCT_EVIDENCE_ASSET_MIME_UNSUPPORTED')
  if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength === 0) throw new TypeError('PRODUCT_EVIDENCE_ASSET_EMPTY')
  const key = productEvidenceAssetObjectKey(input.tenantId, input.parseJobId, input.assetSha256)

  try {
    await storage.headObject({ key }, context)
    return { assetSha256: input.assetSha256, contentType }
  } catch (error) {
    if (!isStorageNotFound(error)) throw error
  }

  if (!storage.putObject) throw new TypeError('PRODUCT_EVIDENCE_ASSET_STORAGE_READ_ONLY')
  await storage.putObject({
    key,
    body: input.bytes,
    contentType,
    metadata: { assetSha256: input.assetSha256 },
  }, context)
  return { assetSha256: input.assetSha256, contentType }
}

export function isProductEvidenceAssetContentType(value: string | undefined): value is 'image/jpeg' | 'image/png' | 'image/webp' {
  return value !== undefined && ALLOWED_CONTENT_TYPES.has(normalizeContentType(value))
}

export function normalizeProductEvidenceAssetContentType(value: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  const normalized = normalizeContentType(value)
  if (!ALLOWED_CONTENT_TYPES.has(normalized)) throw new TypeError('PRODUCT_EVIDENCE_ASSET_MIME_UNSUPPORTED')
  return normalized as 'image/jpeg' | 'image/png' | 'image/webp'
}

function normalizeContentType(value: string): string {
  return value.toLowerCase().split(';', 1)[0]!.trim()
}

function isStorageNotFound(error: unknown): boolean {
  return error instanceof StorageProviderError && error.code === 'STORAGE_NOT_FOUND'
}

function assertUuid(value: string, field: string): void {
  if (!UUID_PATTERN.test(value)) throw new TypeError(`${field} must be a UUID`)
}
