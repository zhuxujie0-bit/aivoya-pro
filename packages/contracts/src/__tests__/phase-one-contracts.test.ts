import { describe, expect, it } from 'vitest'
import {
  assetViewSchema,
  completeUploadRequestSchema,
  createAssetRequestSchema,
  approveAssetRequestSchema,
  assetFolderPageSchema,
  assetListQuerySchema,
  assetVersionPageSchema,
  signedDownloadResponseSchema,
  createFolderRequestSchema,
  createProductRequestSchema,
  createUploadRequestSchema,
  generateTextRequestSchema,
  knowledgeEntryViewSchema,
  listQuerySchema,
  productFileViewSchema,
  productViewSchema,
  reviseKnowledgeRequestSchema,
  restoreAssetRequestSchema,
  signUploadPartsRequestSchema,
  updateProductRequestSchema,
  uploadViewSchema,
} from '../index.js'

const PRODUCT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a11'
const FILE_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a12'
const ENTRY_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a13'
const VERSION_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a14'
const EVIDENCE_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a15'
const UPLOAD_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a16'
const ASSET_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a17'
const ASSET_VERSION_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a18'
const FOLDER_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a19'
const NOW = '2026-07-22T10:00:00.000Z'

describe('phase one public contracts', () => {
  it('bounds cursor pagination and rejects unknown query keys', () => {
    expect(listQuerySchema.parse({ limit: '100', cursor: 'abc' })).toEqual({ limit: 100, cursor: 'abc' })
    expect(() => listQuerySchema.parse({ limit: 101 })).toThrow()
    expect(() => listQuerySchema.parse({ limit: 10, tenantId: PRODUCT_ID })).toThrow()
  })

  it('accepts product commands and rejects trusted or stale fields', () => {
    expect(createProductRequestSchema.parse({ name: 'Precision Gear', description: 'Fineblanked gear' })).toEqual({
      name: 'Precision Gear',
      description: 'Fineblanked gear',
    })
    expect(updateProductRequestSchema.parse({ version: 2, name: 'Precision Gear V2' }).version).toBe(2)
    expect(() => createProductRequestSchema.parse({ name: 'Gear', tenantId: PRODUCT_ID })).toThrow()
    expect(() => updateProductRequestSchema.parse({ name: 'No version' })).toThrow()
  })

  it('parses product and immutable product-file views', () => {
    expect(productViewSchema.parse({
      id: PRODUCT_ID,
      name: 'Precision Gear',
      description: null,
      status: 'ACTIVE',
      knowledgePointCount: 7,
      sourceFileCount: 1,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    }).id).toBe(PRODUCT_ID)
    expect(productFileViewSchema.parse({
      id: FILE_ID,
      productId: PRODUCT_ID,
      originalName: 'manual.pdf',
      mimeType: 'application/pdf',
      size: '1024',
      sha256: 'a'.repeat(64),
      kind: 'DOCUMENT',
      status: 'READY',
      createdAt: NOW,
    }).size).toBe('1024')
  })


  it('validates multipart upload commands without accepting object keys', () => {
    expect(createUploadRequestSchema.parse({
      originalName: 'manual.pdf',
      declaredMimeType: 'application/pdf',
      size: '8388608',
      sha256: 'b'.repeat(64),
    }).originalName).toBe('manual.pdf')
    expect(signUploadPartsRequestSchema.parse({ partNumbers: [1, 2, 3] }).partNumbers).toEqual([1, 2, 3])
    expect(completeUploadRequestSchema.parse({
      parts: [{ partNumber: 1, etag: '"etag-1"' }],
    }).parts).toHaveLength(1)
    expect(() => createUploadRequestSchema.parse({
      originalName: 'manual.pdf', declaredMimeType: 'application/pdf', size: '10', objectKey: 'tenant-b/file',
    })).toThrow()
    expect(() => signUploadPartsRequestSchema.parse({ partNumbers: [1, 1] })).toThrow()
  })

  it('parses an upload view without provider internals', () => {
    const view = uploadViewSchema.parse({
      id: UPLOAD_ID,
      originalName: 'manual.pdf',
      declaredMimeType: 'application/pdf',
      detectedMimeType: null,
      declaredSize: '8388608',
      verifiedSize: null,
      sha256: null,
      status: 'UPLOADING',
      partSize: '8388608',
      partCount: 1,
      expiresAt: NOW,
      completedAt: null,
      createdAt: NOW,
    })
    expect(view).not.toHaveProperty('providerUploadId')
    expect(view).not.toHaveProperty('objectKey')
  })

  it('accepts evidence-backed knowledge and rejects invalid confidence or trusted fields', () => {
    const value = knowledgeEntryViewSchema.parse({
      id: ENTRY_ID,
      productId: PRODUCT_ID,
      dimension: 'ADVANTAGES',
      status: 'ACTIVE',
      version: 3,
      currentVersion: {
        id: VERSION_ID,
        versionNumber: 2,
        title: 'Stable mass production',
        body: 'Nine fineblanking presses sustain repeatable volume.',
        confidence: 96,
        origin: 'AI_EXTRACTED',
        actorId: PRODUCT_ID,
        evidenceCount: 1,
        createdAt: NOW,
        evidence: [{
          id: EVIDENCE_ID,
          productFileId: FILE_ID,
          locator: { type: 'PAGE', pageNumber: 6 },
          excerpt: 'Nine presses, monthly capacity eight million units.',
          confidence: 94,
        }],
      },
      createdAt: NOW,
      updatedAt: NOW,
    })
    expect(value.currentVersion.confidence).toBe(96)
    expect(() => knowledgeEntryViewSchema.parse({ ...value, tenantId: PRODUCT_ID })).toThrow()
    expect(() => knowledgeEntryViewSchema.parse({
      ...value,
      currentVersion: { ...value.currentVersion, confidence: 101 },
    })).toThrow()
  })

  it('requires optimistic versions for human knowledge revisions', () => {
    expect(reviseKnowledgeRequestSchema.parse({
      version: 3,
      title: 'Human title',
      body: 'Human corrected content.',
      evidenceIds: [EVIDENCE_ID],
    }).version).toBe(3)
    expect(() => reviseKnowledgeRequestSchema.parse({ title: 'x', body: 'y' })).toThrow()
  })

  it('validates folders, assets, and generation without accepting provider selection', () => {
    expect(createFolderRequestSchema.parse({ name: 'Q1 Germany', parentId: null })).toEqual({
      name: 'Q1 Germany', parentId: null,
    })
    expect(createAssetRequestSchema.parse({
      kind: 'COPY',
      folderId: FOLDER_ID,
      productId: PRODUCT_ID,
      title: 'German buyer email',
      body: 'Guten Tag',
      language: 'de',
      channel: 'EMAIL',
      market: 'DE',
      targetRole: 'Procurement',
    }).kind).toBe('COPY')
    expect(createAssetRequestSchema.parse({
      kind: 'DOCUMENT',
      uploadId: FILE_ID,
      title: 'Product manual',
    }).kind).toBe('DOCUMENT')
    expect(() => createAssetRequestSchema.parse({
      kind: 'COPY', uploadId: FILE_ID, title: 'Invalid copy',
    })).toThrow()
    expect(() => createAssetRequestSchema.parse({
      kind: 'DOCUMENT', body: 'Invalid binary body', title: 'Invalid document',
    })).toThrow()
    expect(() => createAssetRequestSchema.parse({
      kind: 'DOCUMENT', uploadId: FILE_ID, body: 'Mixed payload', title: 'Invalid document',
    })).toThrow()
    expect(generateTextRequestSchema.parse({
      productId: PRODUCT_ID,
      purpose: 'EMAIL',
      channel: 'EMAIL',
      market: 'DE',
      language: 'de',
      targetRole: 'Procurement',
      tone: 'Professional',
      folderId: FOLDER_ID,
    }).purpose).toBe('EMAIL')
    expect(() => generateTextRequestSchema.parse({
      productId: PRODUCT_ID,
      purpose: 'EMAIL',
      channel: 'EMAIL',
      market: 'DE',
      language: 'de',
      targetRole: 'Procurement',
      tone: 'Professional',
      provider: 'openai',
    })).toThrow()
    expect(() => generateTextRequestSchema.parse({
      productId: PRODUCT_ID,
      purpose: 'EMAIL',
      channel: 'EMAIL',
      market: 'DE',
      language: 'language-tag-over-16',
      targetRole: 'Procurement',
      tone: 'Professional',
    })).toThrow()
  })

  it('parses an immutable asset view', () => {
    expect(assetViewSchema.parse({
      id: ASSET_ID,
      folderId: FOLDER_ID,
      productId: PRODUCT_ID,
      kind: 'COPY',
      status: 'DRAFT',
      version: 1,
      archivedAt: null,
      archivedById: null,
      archivedFromStatus: null,
      currentVersion: {
        id: ASSET_VERSION_ID,
        versionNumber: 1,
        title: 'German buyer email',
        body: 'Guten Tag',
        language: 'de',
        channel: 'EMAIL',
        market: 'DE',
        targetRole: 'Procurement',
        mimeType: null,
        size: null,
        sha256: null,
        durationMs: null,
        width: null,
        height: null,
        generationRecordId: null,
        generationTruth: null,
        createdAt: NOW,
      },
      createdAt: NOW,
      updatedAt: NOW,
    }).currentVersion.versionNumber).toBe(1)

    const archived = {
      id: ASSET_ID,
      folderId: FOLDER_ID,
      productId: PRODUCT_ID,
      kind: 'COPY',
      status: 'ARCHIVED',
      version: 2,
      archivedAt: NOW,
      archivedById: ENTRY_ID,
      archivedFromStatus: 'DRAFT',
      currentVersion: {
        id: ASSET_VERSION_ID,
        versionNumber: 1,
        title: 'German buyer email',
        body: 'Guten Tag',
        language: 'de',
        channel: 'EMAIL',
        market: 'DE',
        targetRole: 'Procurement',
        mimeType: null,
        size: null,
        sha256: null,
        durationMs: null,
        width: null,
        height: null,
        generationRecordId: null,
        generationTruth: null,
        createdAt: NOW,
      },
      createdAt: NOW,
      updatedAt: NOW,
    } as const
    expect(assetViewSchema.parse(archived).archivedFromStatus).toBe('DRAFT')
    expect(assetViewSchema.parse({ ...archived, archivedFromStatus: null }).archivedFromStatus).toBeNull()
    expect(() => assetViewSchema.parse({ ...archived, archivedAt: null })).toThrow()
    expect(() => assetViewSchema.parse({ ...archived, archivedFromStatus: 'ARCHIVED' })).toThrow()
    expect(() => assetViewSchema.parse({
      ...archived,
      status: 'APPROVED',
      archivedFromStatus: 'DRAFT',
    })).toThrow()
  })

  it('defines public asset pagination, approval, filters, and signed download boundaries', () => {
    expect(approveAssetRequestSchema.parse({ version: 3 })).toEqual({ version: 3 })
    expect(restoreAssetRequestSchema.parse({ version: 4 })).toEqual({ version: 4 })
    expect(() => restoreAssetRequestSchema.parse({ version: 0 })).toThrow()
    expect(assetListQuerySchema.parse({
      limit: '20', folderId: FOLDER_ID, productId: PRODUCT_ID, kind: 'COPY',
      status: 'DRAFT', channel: 'EMAIL', market: 'DE',
    })).toMatchObject({ limit: 20, folderId: FOLDER_ID, market: 'DE' })
    expect(assetListQuerySchema.parse({ folderId: 'null' })).toMatchObject({
      folderId: null,
      limit: 50,
    })
    expect(assetFolderPageSchema.parse({ items: [], nextCursor: null })).toEqual({ items: [], nextCursor: null })
    expect(assetVersionPageSchema.parse({ items: [], nextCursor: null })).toEqual({ items: [], nextCursor: null })
    expect(signedDownloadResponseSchema.parse({
      url: 'https://storage.example/download?signature=opaque',
      expiresAt: NOW,
    })).toEqual({ url: 'https://storage.example/download?signature=opaque', expiresAt: NOW })
    expect(() => signedDownloadResponseSchema.parse({ url: 'not-a-url', expiresAt: NOW })).toThrow()
    expect(() => signedDownloadResponseSchema.parse({ url: 'javascript:alert(1)', expiresAt: NOW })).toThrow()
  })
})
