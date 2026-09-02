import { describe, expect, it, vi } from 'vitest'

import type { ExtractedDocument } from '../extractors/extractor.types.js'
import {
  buildHardProductEvidence,
  ProductEvidenceProcessor,
  type ProductEvidenceResultStore,
} from './product-evidence.processor.js'

const SOURCE_SHA = 'a'.repeat(64)
const TENANT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a11'
const PRODUCT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a12'
const FILE_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a13'
const PARSE_JOB_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a14'
const JOB_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a15'
const ACTOR_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a16'
const PROFILE_VERSIONS = {
  TEXT: 'text/1',
  TABLE: 'table/1',
  METADATA: 'metadata/1',
  OCR: 'ocr/1',
  VISION: 'vision/1',
} as const

describe('buildHardProductEvidence', () => {
  it('turns native text, table, and metadata extractor segments into immutable hard blocks', () => {
    const document: ExtractedDocument = {
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      segments: [
        { id: 'segment-000001', text: 'Product name', locator: { type: 'TEXT', lineStart: 1, lineEnd: 1 } },
        { id: 'segment-000002', text: '100 kg', locator: { type: 'ROW', rowNumber: 2 } },
        { id: 'segment-000003', text: '12 mm', locator: { type: 'CELL', sheetName: 'Specs', cell: 'B4' } },
        { id: 'segment-000004', text: 'Image metadata', locator: { type: 'METADATA', mediaType: 'IMAGE' } },
      ],
    }

    const first = buildHardProductEvidence({
      tenantId: TENANT_ID,
      productId: PRODUCT_ID,
      productFileId: FILE_ID,
      parseJobId: PARSE_JOB_ID,
      sourceFileSha256: SOURCE_SHA,
      document,
      profiles: ['TEXT', 'TABLE', 'METADATA'],
      profileVersions: PROFILE_VERSIONS,
    })
    const replay = buildHardProductEvidence({
      tenantId: TENANT_ID,
      productId: PRODUCT_ID,
      productFileId: FILE_ID,
      parseJobId: PARSE_JOB_ID,
      sourceFileSha256: SOURCE_SHA,
      document,
      profiles: ['METADATA', 'TABLE', 'TEXT'],
      profileVersions: PROFILE_VERSIONS,
    })

    expect(first.businessOutcome).toBe('COMPLETE')
    expect(first.blocks).toHaveLength(4)
    expect(first.blocks.map(({ category }) => category)).toEqual([
      'EXTRACTED_TEXT', 'EXTRACTED_TABLE', 'EXTRACTED_TABLE', 'ASSET_REFERENCE',
    ])
    expect(first.blocks[0]).toMatchObject({
      sourceFileSha256: SOURCE_SHA,
      profile: 'TEXT',
      profileVersion: 'text/1',
      locator: { type: 'TEXT', lineStart: 1, lineEnd: 1 },
      method: 'native-extractor',
      quality: 'EXACT',
      text: 'Product name',
    })
    expect(first.blocks.every(({ sourceBlockId }) => /^source-block:[a-f0-9]{64}$/u.test(sourceBlockId))).toBe(true)
    expect(replay.blocks).toEqual(first.blocks)
    expect(replay.fingerprint).toBe(first.fingerprint)
  })

  it('reports a raster image as needing vision while preserving native metadata', () => {
    const result = buildHardProductEvidence({
      tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID, parseJobId: PARSE_JOB_ID,
      sourceFileSha256: SOURCE_SHA,
      document: {
        mimeType: 'image/png',
        segments: [{ id: 'segment-000001', text: 'Image metadata', locator: { type: 'METADATA', mediaType: 'IMAGE' } }],
      },
      profiles: ['TEXT', 'TABLE', 'METADATA'],
      profileVersions: PROFILE_VERSIONS,
    })

    expect(result.businessOutcome).toBe('NEEDS_VISION')
    expect(result.blocks).toHaveLength(1)
    expect(result.blocks[0]?.category).toBe('ASSET_REFERENCE')
  })

  it('reports a video without semantic OCR as needing vision', () => {
    const result = buildHardProductEvidence({
      tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID, parseJobId: PARSE_JOB_ID,
      sourceFileSha256: SOURCE_SHA,
      document: {
        mimeType: 'video/mp4',
        segments: [{ id: 'segment-000001', text: 'Video metadata', locator: { type: 'METADATA', mediaType: 'VIDEO' } }],
      },
      profiles: ['TEXT', 'TABLE', 'METADATA'],
      profileVersions: PROFILE_VERSIONS,
    })

    expect(result.businessOutcome).toBe('NEEDS_VISION')
  })

  it('distinguishes partial extraction from an unusable document', () => {
    const partial = buildHardProductEvidence({
      tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID, parseJobId: PARSE_JOB_ID,
      sourceFileSha256: SOURCE_SHA,
      document: {
        mimeType: 'text/plain',
        segments: [{ id: 'segment-000001', text: 'some text', locator: { type: 'TEXT', lineStart: 1, lineEnd: 1 } }],
      },
      profiles: ['TEXT', 'TABLE', 'METADATA'],
      profileVersions: PROFILE_VERSIONS,
      failedProfiles: ['TABLE'],
    })
    const unusable = buildHardProductEvidence({
      tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID, parseJobId: PARSE_JOB_ID,
      sourceFileSha256: SOURCE_SHA,
      document: { mimeType: 'application/pdf', segments: [] },
      profiles: ['TEXT', 'TABLE', 'METADATA'],
      profileVersions: PROFILE_VERSIONS,
    })

    expect(partial.businessOutcome).toBe('PARTIAL')
    expect(unusable.businessOutcome).toBe('NEEDS_OCR')
    expect(unusable.blocks).toEqual([])
  })

  it('keeps allowlisted OCR and vision observations as separate hard block categories', () => {
    const result = buildHardProductEvidence({
      tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID, parseJobId: PARSE_JOB_ID,
      sourceFileSha256: SOURCE_SHA,
      document: {
        mimeType: 'text/plain',
        segments: [{ id: 'segment-000001', text: 'native text', locator: { type: 'TEXT', lineStart: 1, lineEnd: 1 } }],
      },
      profiles: ['TEXT', 'OCR', 'VISION'],
      profileVersions: PROFILE_VERSIONS,
      supplementalSegments: [
        { profile: 'OCR', text: 'label text', locator: { type: 'PAGE', pageNumber: 1 }, method: 'allowlisted-ocr', quality: 'PARTIAL' },
        { profile: 'VISION', text: 'visible gear', locator: { type: 'PAGE', pageNumber: 1 }, method: 'allowlisted-vision', quality: 'EXACT' },
      ],
    })

    expect(result.businessOutcome).toBe('COMPLETE')
    expect(result.blocks.map(({ category }) => category)).toEqual([
      'EXTRACTED_TEXT', 'OCR_TRANSCRIPT', 'MACHINE_VISUAL_OBSERVATION',
    ])
    expect(result.blocks.slice(1)).toEqual(expect.arrayContaining([
      expect.objectContaining({ profile: 'OCR', method: 'allowlisted-ocr', quality: 'PARTIAL', text: 'label text' }),
      expect.objectContaining({ profile: 'VISION', method: 'allowlisted-vision', quality: 'EXACT', text: 'visible gear' }),
    ]))
    expect(result.blocks.every((block) => !('confidence' in block))).toBe(true)
  })
})

describe('ProductEvidenceProcessor', () => {
  it('persists the native baseline snapshot before returning a V2 result', async () => {
    const source = {
      id: PARSE_JOB_ID, tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID,
      backgroundJobId: JOB_ID, requestedById: ACTOR_ID, resultSnapshot: null,
      productFile: { id: FILE_ID, productId: PRODUCT_ID, objectKey: 'file', mimeType: 'text/plain', sha256: SOURCE_SHA },
    }
    const storage = {
      getObject: vi.fn(async () => new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('native text'))
          controller.close()
        },
      })),
    }
    const extractors = {
      extract: vi.fn(async () => ({
        mimeType: 'text/plain',
        segments: [{ id: 'segment-000001', text: 'native text', locator: { type: 'TEXT', lineStart: 1, lineEnd: 1 } }],
      })),
    }
    const evidenceStore: ProductEvidenceResultStore = { recordEvidenceResult: vi.fn(async () => undefined) }
    const processor = new ProductEvidenceProcessor({
      storage: storage as never,
      extractors,
      evidenceStore,
      runTransaction: async (_context, callback) => callback({
        parseJob: { findUnique: vi.fn(async () => source) },
      } as never),
    })

    await expect(processor.execute({
      parseJobId: PARSE_JOB_ID, profiles: ['METADATA', 'TABLE', 'TEXT'], parserVersion: 'parser/1',
      preprocessVersion: 'preprocess/1', modelVersion: 'model/1', promptVersion: 'prompt/1',
    }, {
      tenantId: TENANT_ID, jobId: JOB_ID, generation: 0, attemptNumber: 1, maxAttempts: 3,
      signal: new AbortController().signal, reportProgress: vi.fn(async () => undefined),
    })).resolves.toMatchObject({
      type: 'product.prepare-evidence.v2',
      payload: { productId: PRODUCT_ID, productFileId: FILE_ID, businessOutcome: 'COMPLETE', blockCount: 1 },
      evidence: { sourceFileSha256: SOURCE_SHA, blocks: [expect.not.objectContaining({ confidence: expect.anything() })] },
    })
    expect(evidenceStore.recordEvidenceResult).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      parseJobId: PARSE_JOB_ID,
      businessOutcome: 'COMPLETE',
      resultSnapshot: expect.objectContaining({ blocks: expect.any(Array), blockCount: 1 }),
    }))
    expect(storage.getObject).toHaveBeenCalledOnce()
    expect(extractors.extract).toHaveBeenCalledOnce()
  })

  it('replays a persisted hard-evidence result without reading storage or invoking extractors', async () => {
    const persisted = {
      schemaVersion: 'product-hard-evidence/1' as const,
      tenantId: TENANT_ID,
      productId: PRODUCT_ID,
      productFileId: FILE_ID,
      parseJobId: PARSE_JOB_ID,
      sourceFileSha256: SOURCE_SHA,
      profiles: ['METADATA'] as const,
      profileVersions: { METADATA: 'metadata/1' },
      blocks: [],
      businessOutcome: 'UNUSABLE' as const,
      fingerprint: 'b'.repeat(64),
    }
    const source = {
      id: PARSE_JOB_ID, tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID,
      backgroundJobId: JOB_ID, requestedById: ACTOR_ID, resultSnapshot: persisted,
      productFile: { id: FILE_ID, productId: PRODUCT_ID, objectKey: 'file', mimeType: 'application/pdf', sha256: SOURCE_SHA },
    }
    const storage = { getObject: vi.fn() }
    const extractors = { extract: vi.fn() }
    const evidenceStore: ProductEvidenceResultStore = { recordEvidenceResult: vi.fn() }
    const processor = new ProductEvidenceProcessor({
      storage,
      extractors,
      evidenceStore,
      runTransaction: async (_context, callback) => callback({
        parseJob: { findUnique: vi.fn(async () => source) },
      } as never),
    })

    const result = await processor.execute({
      parseJobId: PARSE_JOB_ID, profiles: ['METADATA'], parserVersion: 'parser/1',
      preprocessVersion: 'preprocess/1', modelVersion: 'model/1', promptVersion: 'prompt/1',
    }, {
      tenantId: TENANT_ID, jobId: JOB_ID, generation: 0, attemptNumber: 1, maxAttempts: 3,
      signal: new AbortController().signal, reportProgress: vi.fn(async () => undefined),
    })

    expect(result.payload).toEqual({
      productId: PRODUCT_ID, productFileId: FILE_ID, sourceFileSha256: SOURCE_SHA,
      businessOutcome: 'UNUSABLE', profiles: ['METADATA'], blockCount: 0,
    })
    expect(storage.getObject).not.toHaveBeenCalled()
    expect(extractors.extract).not.toHaveBeenCalled()
    expect(evidenceStore.recordEvidenceResult).not.toHaveBeenCalled()
  })
})
