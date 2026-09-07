import { describe, expect, it, vi } from 'vitest'

import type { ExtractedDocument } from '../extractors/extractor.types.js'
import {
  buildHardProductEvidence,
  PRODUCT_EVIDENCE_VISUAL_CONCURRENCY,
  ProductEvidenceProcessor,
  type ProductEvidenceResultStore,
} from './product-evidence.processor.js'
import type { ProductEvidenceVisionReadResult } from './product-evidence-vision-provider.js'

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

  it('reads each visual candidate and maps OCR and visual observations with provider metadata', async () => {
    const source = {
      id: PARSE_JOB_ID, tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID,
      backgroundJobId: JOB_ID, requestedById: ACTOR_ID, resultSnapshot: null,
      productFile: { id: FILE_ID, productId: PRODUCT_ID, objectKey: 'file', mimeType: 'image/png', sha256: SOURCE_SHA },
    }
    const firstBytes = Uint8Array.of(1, 2, 3)
    const secondBytes = Uint8Array.of(4, 5, 6)
    const storage = {
      getObject: vi.fn(async () => new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(Uint8Array.of(9, 8, 7)); controller.close() },
      })),
    }
    const extractors = {
      extract: vi.fn(async () => ({
        mimeType: 'image/png',
        segments: [{ id: 'segment-000001', text: 'Image metadata', locator: { type: 'METADATA', mediaType: 'IMAGE' } }],
      })),
    }
    const assetExtractor = vi.fn(async () => [
      { bytes: firstBytes, mimeType: 'image/png' as const, sha256: 'b'.repeat(64), locator: { type: 'WHOLE_FILE' as const }, width: 10, height: 10 },
      { bytes: secondBytes, mimeType: 'image/png' as const, sha256: 'c'.repeat(64), locator: { type: 'PAGE' as const, pageNumber: 2 }, width: 20, height: 20 },
    ])
    const firstRead = deferred<ProductEvidenceVisionReadResult>()
    const secondRead = deferred<ProductEvidenceVisionReadResult>()
    const visionReader = {
      read: vi.fn((request: { images: readonly { bytes: Uint8Array }[] }) =>
        request.images[0]?.bytes === firstBytes ? firstRead.promise : secondRead.promise),
    }
    const evidenceStore: ProductEvidenceResultStore = { recordEvidenceResult: vi.fn(async () => undefined) }
    const reportProgress = vi.fn(async () => undefined)
    const processor = new ProductEvidenceProcessor({
      storage: storage as never,
      extractors,
      evidenceStore,
      assetExtractor,
      visionReader,
      runTransaction: async (_context, callback) => callback({
        parseJob: { findUnique: vi.fn(async () => source) },
      } as never),
    })

    const resultPromise = processor.execute({
      parseJobId: PARSE_JOB_ID, profiles: ['METADATA', 'OCR', 'TABLE', 'TEXT', 'VISION'], parserVersion: 'parser/1',
      preprocessVersion: 'preprocess/1', modelVersion: 'model/1', promptVersion: 'prompt/1',
    }, {
      tenantId: TENANT_ID, jobId: JOB_ID, generation: 0, attemptNumber: 1, maxAttempts: 3,
      signal: new AbortController().signal, reportProgress,
    })

    await vi.waitFor(() => expect(visionReader.read).toHaveBeenCalledTimes(2))
    expect(assetExtractor).toHaveBeenCalledOnce()
    secondRead.resolve({
      ocrText: '第二张铭牌', visualObservations: ['黑色旋钮'],
      layoutRelations: [], visualAnchors: ['顶部旋钮'], unknowns: [],
      provider: 'openai', model: 'gpt-5.6-luna', durationMs: 34,
    })
    firstRead.resolve({
      ocrText: '第一张铭牌', visualObservations: ['金属外壳'],
      layoutRelations: ['铭牌位于右侧'], visualAnchors: ['右侧铭牌'], unknowns: ['无法确认内部结构'],
      provider: 'dashscope', model: 'qwen3.7-flash', durationMs: 12,
    })
    const result = await resultPromise

    expect(visionReader.read).toHaveBeenCalledTimes(2)
    expect(visionReader.read.mock.calls.map(([input]) => input.images[0]?.bytes)).toEqual([firstBytes, secondBytes])
    expect(reportProgress.mock.calls
      .filter(([, checkpoint]) => checkpoint !== undefined)
      .map(([, checkpoint]) => checkpoint)).toEqual([
      { imageProgress: { completed: 0, total: 2 } },
      { imageProgress: { completed: 1, total: 2 } },
      { imageProgress: { completed: 2, total: 2 } },
      { imageProgress: { completed: 2, total: 2 } },
      { imageProgress: { completed: 2, total: 2 } },
    ])
    expect(result.evidence.businessOutcome).toBe('COMPLETE')
    expect(result.evidence.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: 'OCR_TRANSCRIPT', text: '第一张铭牌', locator: { type: 'WHOLE_FILE' } }),
      expect.objectContaining({ category: 'MACHINE_VISUAL_OBSERVATION', text: '金属外壳', locator: { type: 'WHOLE_FILE' } }),
      expect.objectContaining({ category: 'MACHINE_VISUAL_OBSERVATION', text: '铭牌位于右侧', locator: { type: 'WHOLE_FILE' } }),
      expect.objectContaining({ category: 'MACHINE_VISUAL_OBSERVATION', text: '右侧铭牌', locator: { type: 'WHOLE_FILE' } }),
      expect.objectContaining({ category: 'MACHINE_VISUAL_OBSERVATION', text: '无法确认内部结构', locator: { type: 'WHOLE_FILE' } }),
      expect.objectContaining({ category: 'OCR_TRANSCRIPT', text: '第二张铭牌', locator: { type: 'PAGE', pageNumber: 2 } }),
    ]))
    expect(result.evidence.blocks
      .filter(({ category }) => category === 'OCR_TRANSCRIPT' || category === 'MACHINE_VISUAL_OBSERVATION')
      .map(({ text }) => text)).toEqual([
      '第一张铭牌', '金属外壳', '铭牌位于右侧', '右侧铭牌', '无法确认内部结构',
      '第二张铭牌', '黑色旋钮', '顶部旋钮',
    ])
    expect(evidenceStore.recordEvidenceResult).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      resultSnapshot: expect.objectContaining({
        blocks: expect.arrayContaining([
          expect.objectContaining({ method: expect.stringContaining('vision:dashscope/qwen3.7-flash;durationMs=12;') }),
          expect.objectContaining({ method: expect.stringContaining('vision:openai/gpt-5.6-luna;durationMs=34;') }),
        ]),
      }),
    }))
    const snapshot = evidenceStore.recordEvidenceResult.mock.calls[0]?.[1]?.resultSnapshot as Record<string, unknown>
    expect(JSON.stringify(snapshot)).not.toContain('confidence')
    expect(JSON.stringify(snapshot)).not.toContain('apiKey')
  })

  it('continues visual candidates but marks the evidence for review when one read fails', async () => {
    const source = {
      id: PARSE_JOB_ID, tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID,
      backgroundJobId: JOB_ID, requestedById: ACTOR_ID, resultSnapshot: null,
      productFile: { id: FILE_ID, productId: PRODUCT_ID, objectKey: 'file', mimeType: 'image/png', sha256: SOURCE_SHA },
    }
    const storage = { getObject: vi.fn(async () => new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(Uint8Array.of(9)); controller.close() },
    })) }
    const extractors = { extract: vi.fn(async () => ({
      mimeType: 'image/png',
      segments: [{ id: 'segment-000001', text: 'Image metadata', locator: { type: 'METADATA', mediaType: 'IMAGE' } }],
    })) }
    const assetExtractor = vi.fn(async () => [
      { bytes: Uint8Array.of(1), mimeType: 'image/png' as const, sha256: 'b'.repeat(64), locator: { type: 'WHOLE_FILE' as const }, width: 1, height: 1 },
      { bytes: Uint8Array.of(2), mimeType: 'image/png' as const, sha256: 'c'.repeat(64), locator: { type: 'WHOLE_FILE' as const }, width: 1, height: 1 },
      { bytes: Uint8Array.of(3), mimeType: 'image/png' as const, sha256: 'd'.repeat(64), locator: { type: 'WHOLE_FILE' as const }, width: 1, height: 1 },
    ])
    const visionReader = {
      read: vi.fn(async ({ images }: { images: readonly { bytes: Uint8Array }[] }) => {
        const page = images[0]?.bytes[0]
        if (page === 2) throw new Error('upstream failure')
        return {
          ocrText: `第${page}张可读文字`, visualObservations: [`第${page}张可见部件`],
          layoutRelations: [], visualAnchors: [], unknowns: [],
          provider: 'dashscope' as const, model: 'qwen3.7-flash' as const, durationMs: 8,
        }
      }),
    }
    const evidenceStore: ProductEvidenceResultStore = { recordEvidenceResult: vi.fn(async () => undefined) }
    const processor = new ProductEvidenceProcessor({
      storage: storage as never, extractors, evidenceStore, assetExtractor, visionReader,
      runTransaction: async (_context, callback) => callback({ parseJob: { findUnique: vi.fn(async () => source) } } as never),
    })

    const result = await processor.execute({
      parseJobId: PARSE_JOB_ID, profiles: ['METADATA', 'OCR', 'TABLE', 'TEXT', 'VISION'], parserVersion: 'parser/1',
      preprocessVersion: 'preprocess/1', modelVersion: 'model/1', promptVersion: 'prompt/1',
    }, {
      tenantId: TENANT_ID, jobId: JOB_ID, generation: 0, attemptNumber: 1, maxAttempts: 3,
      signal: new AbortController().signal, reportProgress: vi.fn(async () => undefined),
    })

    expect(visionReader.read).toHaveBeenCalledTimes(3)
    expect(result.evidence.businessOutcome).toBe('NEEDS_REVIEW')
    expect(result.evidence.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: 'OCR_TRANSCRIPT', text: '第1张可读文字' }),
      expect.objectContaining({ category: 'MACHINE_VISUAL_OBSERVATION', text: '第1张可见部件' }),
      expect.objectContaining({ category: 'OCR_TRANSCRIPT', text: '第3张可读文字' }),
      expect.objectContaining({ category: 'MACHINE_VISUAL_OBSERVATION', text: '第3张可见部件' }),
    ]))
    expect(result.evidence.blocks).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ text: '第2张可读文字' }),
      expect.objectContaining({ text: '第2张可见部件' }),
    ]))
  })

  it('never exceeds the configured visual concurrency ceiling', async () => {
    const source = {
      id: PARSE_JOB_ID, tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID,
      backgroundJobId: JOB_ID, requestedById: ACTOR_ID, resultSnapshot: null,
      productFile: { id: FILE_ID, productId: PRODUCT_ID, objectKey: 'file', mimeType: 'application/pdf', sha256: SOURCE_SHA },
    }
    const storage = { getObject: vi.fn(async () => new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(Uint8Array.of(9)); controller.close() },
    })) }
    const extractors = { extract: vi.fn(async () => ({ mimeType: 'application/pdf', segments: [] })) }
    const candidates = Array.from({ length: PRODUCT_EVIDENCE_VISUAL_CONCURRENCY + 5 }, (_, index) => ({
      bytes: Uint8Array.of(index), mimeType: 'image/jpeg' as const, sha256: `${index.toString(16).padStart(2, '0')}${'e'.repeat(62)}`,
      locator: { type: 'PAGE' as const, pageNumber: index + 1 }, width: 1, height: 1,
    }))
    const assetExtractor = vi.fn(async () => candidates)
    let active = 0
    let maxActive = 0
    const visionReader = {
      read: vi.fn(async () => {
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        active -= 1
        return {
          ocrText: '', visualObservations: ['可见部件'], layoutRelations: [], visualAnchors: [], unknowns: [],
          provider: 'dashscope' as const, model: 'qwen3.7-flash' as const, durationMs: 1,
        }
      }),
    }
    const evidenceStore: ProductEvidenceResultStore = { recordEvidenceResult: vi.fn(async () => undefined) }
    const processor = new ProductEvidenceProcessor({
      storage: storage as never, extractors, evidenceStore, assetExtractor, visionReader,
      runTransaction: async (_context, callback) => callback({ parseJob: { findUnique: vi.fn(async () => source) } } as never),
    })

    await processor.execute({
      parseJobId: PARSE_JOB_ID, profiles: ['VISION'], parserVersion: 'parser/1',
      preprocessVersion: 'preprocess/1', modelVersion: 'model/1', promptVersion: 'prompt/1',
    }, {
      tenantId: TENANT_ID, jobId: JOB_ID, generation: 0, attemptNumber: 1, maxAttempts: 3,
      signal: new AbortController().signal, reportProgress: vi.fn(async () => undefined),
    })

    expect(maxActive).toBe(PRODUCT_EVIDENCE_VISUAL_CONCURRENCY)
    expect(maxActive).toBeLessThanOrEqual(PRODUCT_EVIDENCE_VISUAL_CONCURRENCY)
  })

  it('does not invoke a vision reader when asset extraction returns no candidates', async () => {
    const source = {
      id: PARSE_JOB_ID, tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID,
      backgroundJobId: JOB_ID, requestedById: ACTOR_ID, resultSnapshot: null,
      productFile: { id: FILE_ID, productId: PRODUCT_ID, objectKey: 'file', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sha256: SOURCE_SHA },
    }
    const storage = { getObject: vi.fn(async () => new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(Uint8Array.of(9)); controller.close() },
    })) }
    const extractors = { extract: vi.fn(async () => ({ mimeType: source.productFile.mimeType, segments: [] })) }
    const assetExtractor = vi.fn(async () => [])
    const visionReader = { read: vi.fn() }
    const evidenceStore: ProductEvidenceResultStore = { recordEvidenceResult: vi.fn(async () => undefined) }
    const processor = new ProductEvidenceProcessor({
      storage: storage as never, extractors, evidenceStore, assetExtractor, visionReader,
      runTransaction: async (_context, callback) => callback({ parseJob: { findUnique: vi.fn(async () => source) } } as never),
    })

    const result = await processor.execute({
      parseJobId: PARSE_JOB_ID, profiles: ['METADATA', 'OCR', 'TABLE', 'TEXT', 'VISION'], parserVersion: 'parser/1',
      preprocessVersion: 'preprocess/1', modelVersion: 'model/1', promptVersion: 'prompt/1',
    }, {
      tenantId: TENANT_ID, jobId: JOB_ID, generation: 0, attemptNumber: 1, maxAttempts: 3,
      signal: new AbortController().signal, reportProgress: vi.fn(async () => undefined),
    })

    expect(visionReader.read).not.toHaveBeenCalled()
    expect(result.evidence.businessOutcome).toBe('UNUSABLE')
  })

  it('persists each visual candidate and leaves only its asset SHA in the evidence snapshot', async () => {
    const source = {
      id: PARSE_JOB_ID, tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: FILE_ID,
      backgroundJobId: JOB_ID, requestedById: ACTOR_ID, resultSnapshot: null,
      productFile: { id: FILE_ID, productId: PRODUCT_ID, objectKey: 'file', mimeType: 'application/pdf', sha256: SOURCE_SHA },
    }
    const candidateSha = 'd'.repeat(64)
    const candidateBytes = Uint8Array.of(5, 6, 7)
    const storage = { getObject: vi.fn(async () => new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(Uint8Array.of(9)); controller.close() },
    })) }
    const extractors = { extract: vi.fn(async () => ({ mimeType: 'application/pdf', segments: [] })) }
    const assetExtractor = vi.fn(async () => [{
      bytes: candidateBytes, mimeType: 'image/jpeg' as const, sha256: candidateSha,
      locator: { type: 'PAGE' as const, pageNumber: 1 }, width: 20, height: 10,
    }])
    const assetStore = vi.fn(async (input: {
      tenantId: string; parseJobId: string; assetSha256: string; bytes: Uint8Array; contentType: string
    }) => ({ assetSha256: input.assetSha256, contentType: input.contentType }))
    const visionReader = { read: vi.fn(async () => ({
      ocrText: '铭牌', visualObservations: ['黑色外壳'], layoutRelations: [], visualAnchors: [], unknowns: [],
      provider: 'dashscope' as const, model: 'qwen3.7-flash' as const, durationMs: 2,
    })) }
    const evidenceStore: ProductEvidenceResultStore = { recordEvidenceResult: vi.fn(async () => undefined) }
    const processor = new ProductEvidenceProcessor({
      storage: storage as never, extractors, evidenceStore, assetExtractor, assetStore, visionReader,
      runTransaction: async (_context, callback) => callback({ parseJob: { findUnique: vi.fn(async () => source) } } as never),
    })

    const result = await processor.execute({
      parseJobId: PARSE_JOB_ID, profiles: ['METADATA', 'OCR', 'TABLE', 'TEXT', 'VISION'], parserVersion: 'parser/1',
      preprocessVersion: 'preprocess/1', modelVersion: 'model/1', promptVersion: 'prompt/1',
    }, {
      tenantId: TENANT_ID, jobId: JOB_ID, generation: 0, attemptNumber: 1, maxAttempts: 3,
      signal: new AbortController().signal, reportProgress: vi.fn(async () => undefined),
    })

    expect(assetStore).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: TENANT_ID, parseJobId: PARSE_JOB_ID, assetSha256: candidateSha,
      bytes: candidateBytes, contentType: 'image/jpeg',
    }), expect.anything())
    expect(result.evidence.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: 'ASSET_REFERENCE', locator: { type: 'PAGE', pageNumber: 1 }, method: `derived-asset;assetSha256=${candidateSha}` }),
    ]))
    const snapshot = evidenceStore.recordEvidenceResult.mock.calls[0]?.[1]?.resultSnapshot
    expect(JSON.stringify(snapshot)).not.toContain('base64')
    expect(JSON.stringify(snapshot)).not.toContain('5,6,7')
  })
})

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}
