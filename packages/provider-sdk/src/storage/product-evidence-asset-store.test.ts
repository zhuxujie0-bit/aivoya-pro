import { describe, expect, it, vi } from 'vitest'

import {
  ensureProductEvidenceAsset,
  productEvidenceAssetObjectKey,
} from './product-evidence-asset-store.js'
import { StorageProviderError, type ObjectStorageProvider } from './object-storage-provider.js'

const TENANT_ID = '00000000-0000-4000-8000-000000000001'
const PARSE_JOB_ID = '00000000-0000-4000-8000-000000000002'
const ASSET_SHA = 'a'.repeat(64)
const context = { tenantId: TENANT_ID, requestId: PARSE_JOB_ID, signal: new AbortController().signal }

describe('product evidence derived asset store', () => {
  it('builds a deterministic tenant and parse-job scoped key without exposing it in the snapshot contract', () => {
    expect(productEvidenceAssetObjectKey(TENANT_ID, PARSE_JOB_ID, ASSET_SHA)).toBe(
      `tenants/${TENANT_ID}/product-evidence/${PARSE_JOB_ID}/assets/${ASSET_SHA}`,
    )
    expect(productEvidenceAssetObjectKey(TENANT_ID, PARSE_JOB_ID, ASSET_SHA))
      .toBe(productEvidenceAssetObjectKey(TENANT_ID, PARSE_JOB_ID, ASSET_SHA))
  })

  it('reuses an existing object for the same asset SHA without writing again', async () => {
    const storage = {
      headObject: vi.fn(async () => ({ key: 'opaque', size: 3n, etag: undefined, contentType: 'image/png', lastModified: undefined, metadata: {} })),
      putObject: vi.fn(),
    } as unknown as ObjectStorageProvider

    await expect(ensureProductEvidenceAsset(storage, {
      tenantId: TENANT_ID,
      parseJobId: PARSE_JOB_ID,
      assetSha256: ASSET_SHA,
      bytes: Uint8Array.of(1, 2, 3),
      contentType: 'image/png',
    }, context)).resolves.toEqual({
      assetSha256: ASSET_SHA,
      contentType: 'image/png',
    })
    expect(storage.putObject).not.toHaveBeenCalled()
  })

  it('writes a missing object once with the deterministic key and bounded content type', async () => {
    const storage = {
      headObject: vi.fn(async () => { throw new StorageProviderError('STORAGE_NOT_FOUND', false) }),
      putObject: vi.fn(async () => ({ key: 'opaque', size: 3n, etag: undefined, contentType: 'image/jpeg', lastModified: undefined, metadata: {} })),
    } as unknown as ObjectStorageProvider

    await ensureProductEvidenceAsset(storage, {
      tenantId: TENANT_ID,
      parseJobId: PARSE_JOB_ID,
      assetSha256: ASSET_SHA,
      bytes: Uint8Array.of(1, 2, 3),
      contentType: 'image/jpeg; charset=binary',
    }, context)

    expect(storage.putObject).toHaveBeenCalledWith(expect.objectContaining({
      key: productEvidenceAssetObjectKey(TENANT_ID, PARSE_JOB_ID, ASSET_SHA),
      contentType: 'image/jpeg',
      body: Uint8Array.of(1, 2, 3),
      metadata: { assetSha256: ASSET_SHA },
    }), context)
  })

  it('rejects an unsupported content type before touching storage', async () => {
    const storage = {
      headObject: vi.fn(),
      putObject: vi.fn(),
    } as unknown as ObjectStorageProvider

    await expect(ensureProductEvidenceAsset(storage, {
      tenantId: TENANT_ID,
      parseJobId: PARSE_JOB_ID,
      assetSha256: ASSET_SHA,
      bytes: Uint8Array.of(1),
      contentType: 'text/html',
    }, context)).rejects.toThrow('PRODUCT_EVIDENCE_ASSET_MIME_UNSUPPORTED')
    expect(storage.headObject).not.toHaveBeenCalled()
    expect(storage.putObject).not.toHaveBeenCalled()
  })
})
