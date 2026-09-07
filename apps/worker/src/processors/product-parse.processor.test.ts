import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { LlmProviderError, type LlmProvider, type ObjectStorageProvider } from '@aivoya/provider-sdk'
import type { ContextPack } from '@aivoya/memory'
import { describe, expect, it, vi } from 'vitest'

import type { ExtractedDocument } from '../extractors/extractor.types.js'
import { ProductParseProcessor } from './product-parse.processor.js'

const encoder = new TextEncoder()

function materialFixture(name: string): Uint8Array {
  const encoded = readFileSync(new URL(`../../../../test/fixtures/product-materials/${name}.b64`, import.meta.url), 'utf8')
  return Buffer.from(encoded.trim(), 'base64')
}

describe('ProductParseProcessor', () => {
  it('wraps Xiwei execution in Run Journal, captures Context, and records the final outcome', async () => {
    const fixture = createFixture()
    const run = {
      id: randomUUID(), tenantId: fixture.tenantId, agentId: 'xiwei', actorId: fixture.actorId,
      profileVersion: '2.0.0', tuningVersion: '1.0.0',
    }
    const runPipeline = {
      start: vi.fn(async () => run), captureContext: vi.fn(async () => undefined),
      complete: vi.fn(async () => undefined), load: vi.fn(async () => null),
    }
    const processor = new ProductParseProcessor({ ...fixture.dependencies, runPipeline })

    await processor.execute({ parseJobId: fixture.parseJobId }, context(fixture))

    expect(runPipeline.start).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: fixture.tenantId, agentId: 'xiwei', actorId: fixture.actorId,
      jobId: fixture.jobId, entityType: 'product', entityId: fixture.productId,
      inputRefs: [expect.objectContaining({
        kind: 'product-file', id: fixture.productFileId,
        contentHash: expect.stringMatching(/^[a-f0-9]{64}$/), capturedAt: expect.any(String),
      })],
    }))
    expect(runPipeline.captureContext).toHaveBeenCalledWith(run, expect.objectContaining({ agentId: 'xiwei' }))
    expect(runPipeline.complete).toHaveBeenCalledWith(run, expect.objectContaining({
      status: 'SUCCEEDED', outcome: 'SUCCESS', signals: {},
      outputRefs: [expect.objectContaining({ kind: 'product', id: fixture.productId })],
    }))
  })

  it('closes the Xiwei Run as an important failure without replacing the business error', async () => {
    const fixture = createFixture({ evidence: [{ segmentId: 'missing', confidence: 93 }] })
    const run = { id: randomUUID(), tenantId: fixture.tenantId, agentId: 'xiwei', actorId: fixture.actorId,
      profileVersion: '2.0.0', tuningVersion: '1.0.0' }
    const runPipeline = {
      start: vi.fn(async () => run), captureContext: vi.fn(async () => undefined),
      complete: vi.fn(async () => undefined), load: vi.fn(async () => null),
    }
    const processor = new ProductParseProcessor({ ...fixture.dependencies, runPipeline })

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, context(fixture)))
      .rejects.toMatchObject({ code: 'PARSE_INVALID_EVIDENCE' })
    expect(runPipeline.complete).toHaveBeenCalledWith(run, expect.objectContaining({
      status: 'FAILED', outcome: 'FAILURE', error: expect.objectContaining({ code: 'PARSE_INVALID_EVIDENCE' }), signals: {},
    }))
  })

  it('continues product parsing when Run Journal startup is unavailable', async () => {
    const fixture = createFixture()
    const runPipeline = {
      start: vi.fn(async () => { throw new Error('journal unavailable') }),
      captureContext: vi.fn(), complete: vi.fn(), load: vi.fn(async () => null),
    }
    const processor = new ProductParseProcessor({ ...fixture.dependencies, runPipeline })

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, context(fixture)))
      .resolves.toMatchObject({ type: 'product.parse.v1' })
    expect(fixture.knowledgeStore.commitExtraction).toHaveBeenCalledOnce()
    expect(runPipeline.complete).not.toHaveBeenCalled()
  })

  it('does not replace committed business success when Summary or Reflection fails', async () => {
    const fixture = createFixture()
    const run = { id: randomUUID(), tenantId: fixture.tenantId, agentId: 'xiwei', actorId: fixture.actorId,
      profileVersion: '2.0.0', tuningVersion: '1.0.0' }
    const runPipeline = {
      start: vi.fn(async () => run), captureContext: vi.fn(async () => undefined),
      complete: vi.fn(async () => { throw new Error('reflection unavailable') }), load: vi.fn(async () => null),
    }
    const processor = new ProductParseProcessor({ ...fixture.dependencies, runPipeline })

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, context(fixture)))
      .resolves.toMatchObject({ type: 'product.parse.v1' })
    expect(fixture.knowledgeStore.commitExtraction).toHaveBeenCalledOnce()
  })

  it('extracts grounded knowledge with strict schema and reports every stage', async () => {
    const fixture = createFixture()
    const processor = new ProductParseProcessor(fixture.dependencies)
    const progress: number[] = []

    const result = await processor.execute({ parseJobId: fixture.parseJobId }, {
      tenantId: fixture.tenantId,
      jobId: fixture.jobId,
      generation: 0,
      attemptNumber: 1,
      maxAttempts: 3,
      signal: new AbortController().signal,
      reportProgress: async (value) => { progress.push(value) },
    })

    expect(result).toEqual({
      type: 'product.parse.v1',
      payload: {
        productId: fixture.productId,
        productFileId: fixture.productFileId,
        knowledgeVersionCount: 1,
      },
    })
    expect(progress).toEqual([5, 25, 45, 60, 85, 95])
    expect(fixture.statuses).toEqual(['PROCESSING'])
    expect(fixture.storage.getObject).toHaveBeenCalledWith(
      { key: fixture.objectKey },
      expect.objectContaining({ tenantId: fixture.tenantId, requestId: fixture.jobId }),
    )
    expect(fixture.extractors.extract).toHaveBeenCalledWith(
      expect.objectContaining({ verifiedMimeType: 'text/plain' }),
      expect.any(AbortSignal),
    )
    const completion = fixture.llm.completeStructured.mock.calls[0]![0]
    expect(completion.schemaName).toBe('product_knowledge_extraction_v1')
    expect(completion.jsonSchema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: { entries: {
        type: 'array',
        items: {
          required: ['dimension', 'title', 'body', 'confidence', 'evidence'],
        },
      } },
    })
    expect(completion.messages).toHaveLength(2)
    const prompt = completion.messages[1]!.content
    expect(prompt).toContain('segment-000001')
    expect(prompt).toContain('Grounded source text')
    expect(prompt).toContain('Test product')
    expect(prompt).toContain('Bounded product description')
    expect(prompt).not.toContain(fixture.objectKey)
    expect(prompt).not.toContain('lineStart')
    expect(fixture.knowledgeStore.commitExtraction).toHaveBeenCalledOnce()
    expect(fixture.knowledgeStore.commitExtraction).toHaveBeenCalledWith(expect.anything(), {
      tenantId: fixture.tenantId,
      actorId: fixture.actorId,
      requestId: fixture.jobId,
    }, {
      parseJobId: fixture.parseJobId,
      productId: fixture.productId,
      productFileId: fixture.productFileId,
      entries: [{
        dimension: 'FACTS',
        title: 'Grounded fact',
        body: 'A fact based on the source.',
        confidence: 91,
        evidence: [{
          locator: { type: 'WHOLE_FILE' },
          excerpt: 'Grounded source text',
          confidence: 93,
        }],
      }],
    })
  })

  it('persists configured server-side provider/model/adapter provenance in the parse result', async () => {
    const fixture = createFixture()
    const processor = new ProductParseProcessor({
      ...fixture.dependencies,
      providerProvenance: {
        providerKey: 'openai-compatible', model: 'gpt-5.6-luna',
        adapterVersion: 'openai-compatible/chat-completions-v1',
      },
    })

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, context(fixture))).resolves.toMatchObject({
      payload: { providerProvenance: {
        providerKey: 'openai-compatible', model: 'gpt-5.6-luna',
        adapterVersion: 'openai-compatible/chat-completions-v1',
      } },
    })
  })

  it('turns raster bytes into visual evidence before committing image-backed Knowledge', async () => {
    const fixture = createFixture({
      fileMimeType: 'image/png',
      extracted: {
        mimeType: 'image/png', segments: [],
        visuals: [{
          id: 'visual-000001', mimeType: 'image/png', bytes: materialFixture('product.png'),
          locator: { type: 'VISUAL', visualNumber: 1 },
        }],
      },
      visualModelValue: { observations: [{ visualIndex: 0, text: 'Visible gear teeth and circular bore' }] },
      modelValue: { entries: [modelEntry({
        body: 'The image visibly shows an industrial gear.',
        evidence: [{ segmentId: 'visual-segment-000001', confidence: 96 }],
      })] },
    })

    const result = await new ProductParseProcessor(fixture.dependencies).execute(
      { parseJobId: fixture.parseJobId }, context(fixture),
    )

    expect(result.payload.visionProvenance).toEqual({
      providerKey: 'openai-compatible-vision', model: 'gpt-5.6-luna',
      profileVersion: 'product-image-evidence/1', adapterVersion: 'openai-compatible/chat-completions-v1',
    })
    expect(fixture.visionLlm.completeStructured).toHaveBeenCalledOnce()
    expect(fixture.llm.completeStructured).toHaveBeenCalledOnce()
    expect(fixture.knowledgeStore.commitExtraction).toHaveBeenCalledWith(expect.anything(), expect.anything(),
      expect.objectContaining({ entries: [expect.objectContaining({ evidence: [{
        locator: { type: 'WHOLE_FILE' },
        excerpt: 'Image visual evidence: Visible gear teeth and circular bore',
        confidence: 96,
      }] })] }))
  })

  it('fails closed for raster input when the dedicated Luna vision provider is absent', async () => {
    const fixture = createFixture({
      fileMimeType: 'image/png',
      extracted: {
        mimeType: 'image/png', segments: [],
        visuals: [{ id: 'visual-000001', mimeType: 'image/png', bytes: Uint8Array.of(137, 80, 78, 71), locator: { type: 'VISUAL', visualNumber: 1 } }],
      },
    })
    const { visionProvider, ...dependencies } = fixture.dependencies
    expect(visionProvider).toBeDefined()
    await expect(new ProductParseProcessor(dependencies).execute(
      { parseJobId: fixture.parseJobId }, context(fixture),
    )).rejects.toMatchObject({ code: 'PRODUCT_VISION_PROVIDER_REQUIRED' })
    expect(fixture.llm.completeStructured).not.toHaveBeenCalled()
  })

  it('retains Word paragraph/table and Excel cell locators in canonical Knowledge evidence', async () => {
    const fixture = createFixture({
      extracted: {
        mimeType: 'application/msword',
        segments: [
          { id: 'segment-000001', text: 'Paragraph fact', locator: { type: 'PARAGRAPH', paragraphNumber: 3 } },
          { id: 'segment-000002', text: 'Table fact', locator: { type: 'TABLE', tableNumber: 2 } },
          { id: 'segment-000003', text: '42', locator: { type: 'CELL', sheetName: 'Products', cell: 'B7' } },
        ],
      },
      modelValue: { entries: [
        modelEntry({ evidence: [{ segmentId: 'segment-000001', confidence: 90 }] }),
        modelEntry({ title: 'Table', evidence: [{ segmentId: 'segment-000002', confidence: 91 }] }),
        modelEntry({ title: 'Cell', evidence: [{ segmentId: 'segment-000003', confidence: 92 }] }),
      ] },
    })

    await new ProductParseProcessor(fixture.dependencies).execute(
      { parseJobId: fixture.parseJobId }, context(fixture),
    )

    const committed = fixture.knowledgeStore.commitExtraction.mock.calls[0]![2]
    expect(committed.entries.map((entry: { evidence: Array<{ locator: unknown }> }) => entry.evidence[0]!.locator)).toEqual([
      { type: 'PARAGRAPH', paragraphNumber: 3 },
      { type: 'TABLE', tableNumber: 2 },
      { type: 'SHEET_CELL', sheetName: 'Products', cellRange: 'B7' },
    ])
  })

  it('uses recalled correction guidance to drive a current-evidence decision check', async () => {
    const memoryRecordId = randomUUID()
    const sourceEventId = randomUUID()
    const fixture = createFixture({
      memories: [{
        id: 'hindsight-unit-1',
        bankId: 'private-bank',
        sourceRecordId: memoryRecordId,
        sourceEventId,
        evidenceRefs: [`knowledge-evidence:${randomUUID()}`],
        type: 'experience',
        text: 'When a tolerance expression appears, identify the controlled field and confirm the value from current product Evidence; never transfer a prior numeric value.',
        score: 0.99,
      }],
      modelValue: {
        entries: [modelEntry({
          title: 'Controlled tolerance',
          body: 'The controlled dimension tolerance is ±0.02 mm.',
        })],
        decisionTrace: [{
          kind: 'TOLERANCE_EVIDENCE_CONFIRMATION',
          field: 'controlled dimension tolerance',
          appliedMemoryIds: [memoryRecordId],
          evidenceSegmentIds: ['segment-000001'],
          outcome: 'CONFIRMED',
        }],
      },
      segmentText: 'Drawing note: controlled dimension tolerance ±0.02 mm.',
    })
    const processor = new ProductParseProcessor(fixture.dependencies)

    const result = await processor.execute({ parseJobId: fixture.parseJobId }, context(fixture))

    expect(result.decisionTrace).toEqual([{
      kind: 'TOLERANCE_EVIDENCE_CONFIRMATION',
      field: 'controlled dimension tolerance',
      appliedMemoryIds: [memoryRecordId],
      evidenceSegmentIds: ['segment-000001'],
      outcome: 'CONFIRMED',
    }])
    expect(fixture.memoryRuntime.prepare).toHaveBeenCalledWith(expect.objectContaining({
      agentId: 'xiwei',
      tenantId: fixture.tenantId,
      taskId: fixture.jobId,
      entity: { type: 'product', id: fixture.productId },
    }))
    const prompt = fixture.llm.completeStructured.mock.calls[0]![0].messages[1]!.content
    expect(prompt).toContain('currentEvidenceSegments')
    expect(prompt).toContain('historicalExperienceGuidance')
    expect(prompt).toContain(memoryRecordId)
    expect(prompt).toContain(sourceEventId)
    expect(prompt).toContain('never transfer a prior numeric value')
  })

  it('returns no learned decision check when no Experience is recalled', async () => {
    const fixture = createFixture({
      modelValue: { entries: [modelEntry()], decisionTrace: [] },
    })
    const processor = new ProductParseProcessor(fixture.dependencies)

    const result = await processor.execute({ parseJobId: fixture.parseJobId }, context(fixture))

    expect(result.decisionTrace ?? []).toEqual([])
    const prompt = fixture.llm.completeStructured.mock.calls[0]![0].messages[1]!.content
    expect(prompt).toContain('"historicalExperienceGuidance":[]')
    expect(fixture.llm.completeStructured.mock.calls[0]![0].jsonSchema)
      .toMatchObject({ properties: { decisionTrace: { maxItems: 0 } } })
  })

  it('injects one guidance item when Hindsight returns Experience and Observation for the same source memory', async () => {
    const sourceRecordId = randomUUID()
    const recalled = {
      bankId: 'private-bank',
      sourceRecordId,
      sourceEventId: randomUUID(),
      evidenceRefs: [],
      text: 'Confirm tolerance fields from current Evidence rather than transferring old values.',
      score: 0.99,
    }
    const fixture = createFixture({ memories: [
      { ...recalled, id: 'experience-unit', type: 'experience' },
      { ...recalled, id: 'observation-unit', type: 'observation', score: 0.98 },
    ] })
    const processor = new ProductParseProcessor(fixture.dependencies)

    await processor.execute({ parseJobId: fixture.parseJobId }, context(fixture))

    const prompt = JSON.parse(fixture.llm.completeStructured.mock.calls[0]![0].messages[1]!.content)
    expect(prompt.historicalExperienceGuidance).toEqual([expect.objectContaining({ memoryId: sourceRecordId })])
    expect(fixture.llm.completeStructured.mock.calls[0]![0].jsonSchema).toMatchObject({
      properties: { decisionTrace: {
        maxItems: 1,
        items: { properties: { appliedMemoryIds: { items: { enum: [sourceRecordId] } } } },
      } },
    })
  })

  it('rejects a decision path that claims an un-recalled memory or non-current Evidence', async () => {
    const fixture = createFixture({
      modelValue: {
        entries: [modelEntry()],
        decisionTrace: [{
          kind: 'TOLERANCE_EVIDENCE_CONFIRMATION',
          field: 'tolerance',
          appliedMemoryIds: [randomUUID()],
          evidenceSegmentIds: ['segment-999999'],
          outcome: 'CONFIRMED',
        }],
      },
    })
    const processor = new ProductParseProcessor(fixture.dependencies)

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, context(fixture)))
      .rejects.toMatchObject({ code: 'PARSE_INVALID_EVIDENCE', retryable: false })
    expect(fixture.knowledgeStore.commitExtraction).not.toHaveBeenCalled()
  })

  it.each([
    ['unknown citation', [{ segmentId: 'segment-999999', confidence: 90 }]],
    ['entry without evidence', []],
  ])('rejects %s without committing and marks the file failed', async (_case, evidence) => {
    const fixture = createFixture({ evidence })
    const processor = new ProductParseProcessor(fixture.dependencies)

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, context(fixture)))
      .rejects.toMatchObject({ code: 'PARSE_INVALID_EVIDENCE', retryable: false })
    expect(fixture.knowledgeStore.commitExtraction).not.toHaveBeenCalled()
    expect(fixture.statuses).toEqual(['PROCESSING', 'FAILED'])
  })

  it('keeps the file processing when a provider timeout is retryable', async () => {
    const fixture = createFixture()
    fixture.llm.completeStructured.mockRejectedValue(new LlmProviderError('LLM_TIMEOUT', true))
    const processor = new ProductParseProcessor(fixture.dependencies)

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, context(fixture)))
      .rejects.toMatchObject({ code: 'LLM_TIMEOUT', retryable: true })
    expect(fixture.statuses).toEqual(['PROCESSING'])
    expect(fixture.knowledgeStore.commitExtraction).not.toHaveBeenCalled()
  })

  it('marks the file failed when a retryable provider error exhausts the final attempt', async () => {
    const fixture = createFixture()
    fixture.llm.completeStructured.mockRejectedValue(new LlmProviderError('LLM_TIMEOUT', true))
    const processor = new ProductParseProcessor(fixture.dependencies)

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, {
      ...context(fixture),
      attemptNumber: 3,
      maxAttempts: 3,
    })).rejects.toMatchObject({ code: 'LLM_TIMEOUT', retryable: true })
    expect(fixture.statuses).toEqual(['PROCESSING', 'FAILED'])
    expect(fixture.knowledgeStore.commitExtraction).not.toHaveBeenCalled()
  })

  it.each([
    ['empty entries', { entries: [] }],
    ['oversized title', { entries: [modelEntry({ title: 't'.repeat(241) })] }],
    ['oversized body', { entries: [modelEntry({ body: 'b'.repeat(20_001) })] }],
    ['fractional confidence', { entries: [modelEntry({ confidence: 90.5 })] }],
    ['out-of-range confidence', { entries: [modelEntry({ confidence: 101 })] }],
    ['too many entries', { entries: Array.from({ length: 1001 }, () => modelEntry()) }],
    ['too much evidence', { entries: [modelEntry({
      evidence: Array.from({ length: 1001 }, () => ({ segmentId: 'segment-000001', confidence: 90 })),
    })] }],
  ])('rejects invalid model output before commit: %s', async (_case, value) => {
    const fixture = createFixture()
    fixture.llm.completeStructured.mockResolvedValue({ value, usage: { inputTokens: 1, outputTokens: 1 } })
    const processor = new ProductParseProcessor(fixture.dependencies)

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, context(fixture)))
      .rejects.toMatchObject({ code: 'PARSE_INVALID_EVIDENCE', retryable: false })
    expect(fixture.knowledgeStore.commitExtraction).not.toHaveBeenCalled()
    expect(fixture.statuses).toEqual(['PROCESSING', 'FAILED'])
  })

  it('truncates evidence excerpts deterministically to the persistence boundary', async () => {
    const fixture = createFixture({ segmentText: 'x'.repeat(10_000) })
    const processor = new ProductParseProcessor(fixture.dependencies)

    await processor.execute({ parseJobId: fixture.parseJobId }, context(fixture))

    const commit = fixture.knowledgeStore.commitExtraction.mock.calls[0]![2]
    expect(commit.entries[0].evidence[0].excerpt).toHaveLength(4000)
  })

  it('maps direct locators unchanged and preserves archive member provenance around the inner locator', async () => {
    const fixture = createFixture()
    fixture.extractors.extract.mockResolvedValue({
      mimeType: 'application/zip',
      segments: [
        { id: 'segment-000001', text: 'page', locator: { type: 'PAGE', pageNumber: 2 } },
        { id: 'segment-000002', text: 'slide', locator: { type: 'SLIDE', slideNumber: 3 } },
        { id: 'segment-000003', text: 'cell', locator: { type: 'CELL', sheetName: 'Specs', cell: 'B4' } },
        {
          id: 'segment-000004',
          text: 'archived page',
          locator: { type: 'ARCHIVE_ENTRY', path: 'nested/source.pdf', locator: { type: 'PAGE', pageNumber: 9 } },
        },
        {
          id: 'segment-000005',
          text: 'archived cell',
          locator: {
            type: 'ARCHIVE_ENTRY',
            path: 'nested/specs.xlsx',
            locator: { type: 'CELL', sheetName: 'Data', cell: 'C7' },
          },
        },
        {
          id: 'segment-000006',
          text: 'archived paragraph',
          locator: {
            type: 'ARCHIVE_ENTRY',
            path: 'nested/manual.docx',
            locator: { type: 'PARAGRAPH', paragraphNumber: 4 },
          },
        },
        {
          id: 'segment-000007',
          text: 'archived table',
          locator: {
            type: 'ARCHIVE_ENTRY',
            path: 'nested/manual.docx',
            locator: { type: 'TABLE', tableNumber: 2 },
          },
        },
      ],
    })
    fixture.llm.completeStructured.mockResolvedValue({
      value: { entries: [modelEntry({
        evidence: [1, 2, 3, 4, 5, 6, 7].map((number) => ({
          segmentId: `segment-${String(number).padStart(6, '0')}`,
          confidence: 90,
        })),
      })] },
      usage: { inputTokens: 1, outputTokens: 1 },
    })
    const processor = new ProductParseProcessor(fixture.dependencies)

    await processor.execute({ parseJobId: fixture.parseJobId }, context(fixture))

    const locators = fixture.knowledgeStore.commitExtraction.mock.calls[0]![2]
      .entries[0].evidence.map(({ locator }) => locator)
    expect(locators).toEqual([
      { type: 'PAGE', pageNumber: 2 },
      { type: 'SLIDE', slideNumber: 3 },
      { type: 'SHEET_CELL', sheetName: 'Specs', cellRange: 'B4' },
      {
        type: 'ARCHIVE_ENTRY',
        path: 'nested/source.pdf',
        locator: { type: 'PAGE', pageNumber: 9 },
      },
      {
        type: 'ARCHIVE_ENTRY',
        path: 'nested/specs.xlsx',
        locator: { type: 'SHEET_CELL', sheetName: 'Data', cellRange: 'C7' },
      },
      {
        type: 'ARCHIVE_ENTRY',
        path: 'nested/manual.docx',
        locator: { type: 'PARAGRAPH', paragraphNumber: 4 },
      },
      {
        type: 'ARCHIVE_ENTRY',
        path: 'nested/manual.docx',
        locator: { type: 'TABLE', tableNumber: 2 },
      },
    ])
  })

  it('does not regress an already parsed file to processing during replay', async () => {
    const fixture = createFixture({ fileStatus: 'PARSED' })
    fixture.knowledgeStore.commitExtraction.mockResolvedValue({
      productId: fixture.productId,
      productFileId: fixture.productFileId,
      knowledgeVersionCount: 1,
      versionIds: [randomUUID()],
      replayed: true,
    })
    const processor = new ProductParseProcessor(fixture.dependencies)

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, context(fixture))).resolves.toMatchObject({
      payload: { knowledgeVersionCount: 1 },
    })
    expect(fixture.statuses).toEqual([])
  })

  it('does not commit or fail the file when the running attempt fence is stale', async () => {
    const fixture = createFixture({ fenceOwned: false })
    const processor = new ProductParseProcessor(fixture.dependencies)

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, context(fixture)))
      .rejects.toMatchObject({ code: 'JOB_EXECUTION_STALE', retryable: false })
    expect(fixture.knowledgeStore.commitExtraction).not.toHaveBeenCalled()
    expect(fixture.statuses).toEqual(['PROCESSING'])
  })

  it('does not let an obsolete final attempt mark the file failed after a provider error', async () => {
    const fixture = createFixture({ fenceOwned: false })
    fixture.llm.completeStructured.mockRejectedValue(new LlmProviderError('LLM_TIMEOUT', true))
    const processor = new ProductParseProcessor(fixture.dependencies)

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, {
      ...context(fixture),
      attemptNumber: 3,
      maxAttempts: 3,
    })).rejects.toMatchObject({ code: 'LLM_TIMEOUT', retryable: true })
    expect(fixture.statuses).toEqual(['PROCESSING'])
  })

  it('rejects a parse source that does not belong to the claimed background job', async () => {
    const fixture = createFixture({ backgroundJobId: randomUUID() })
    const processor = new ProductParseProcessor(fixture.dependencies)

    await expect(processor.execute({ parseJobId: fixture.parseJobId }, context(fixture)))
      .rejects.toMatchObject({ code: 'PRODUCT_PARSE_SOURCE_INVALID', retryable: false })
    expect(fixture.storage.getObject).not.toHaveBeenCalled()
    expect(fixture.statuses).toEqual([])
  })

})

function context(fixture: ReturnType<typeof createFixture>) {
  return {
    tenantId: fixture.tenantId,
    jobId: fixture.jobId,
    generation: 0,
    attemptNumber: 1,
    maxAttempts: 3,
    signal: new AbortController().signal,
    reportProgress: vi.fn(async () => undefined),
  }
}

function createFixture(overrides: {
  evidence?: Array<{ segmentId: string; confidence: number }>
  backgroundJobId?: string
  segmentText?: string
  fileStatus?: 'READY' | 'PROCESSING' | 'PARSED' | 'FAILED' | 'DELETED'
  fenceOwned?: boolean
  memories?: ContextPack['memories']
  modelValue?: unknown
  visualModelValue?: unknown
  extracted?: ExtractedDocument
  fileMimeType?: string
} = {}) {
  const tenantId = randomUUID()
  const actorId = randomUUID()
  const jobId = randomUUID()
  const parseJobId = randomUUID()
  const productId = randomUUID()
  const productFileId = randomUUID()
  const objectKey = `tenants/${tenantId}/uploads/source.txt`
  const statuses: string[] = []
  let fileStatus = overrides.fileStatus ?? 'READY'
  const extracted: ExtractedDocument = overrides.extracted ?? {
    mimeType: 'text/plain',
    segments: [{
      id: 'segment-000001',
      text: overrides.segmentText ?? 'Grounded source text',
      locator: { type: 'TEXT', lineStart: 1, lineEnd: 1 },
    }],
  }
  const storage = {
    getObject: vi.fn(async () => new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('Grounded source text'))
        controller.close()
      },
    })),
  } as unknown as ObjectStorageProvider & { getObject: ReturnType<typeof vi.fn> }
  const extractors = { extract: vi.fn(async () => extracted) }
  const llm = {
    completeStructured: vi.fn(async () => ({
      value: overrides.modelValue ?? {
        entries: [{
          dimension: 'FACTS',
          title: 'Grounded fact',
          body: 'A fact based on the source.',
          confidence: 91,
          evidence: overrides.evidence ?? [{ segmentId: 'segment-000001', confidence: 93 }],
        }],
        },
      usage: { inputTokens: 10, outputTokens: 10 },
    })),
  } as unknown as LlmProvider & { completeStructured: ReturnType<typeof vi.fn> }
  const visionLlm = {
    completeStructured: vi.fn(async (input: { parse(value: unknown): unknown }) => ({
      value: input.parse(overrides.visualModelValue ?? { observations: [{ visualIndex: 0, text: 'Visible product' }] }),
      usage: { inputTokens: 10, outputTokens: 10 },
    })),
  } as unknown as LlmProvider & { completeStructured: ReturnType<typeof vi.fn> }
  const visionProvider = {
    llm: visionLlm,
    identity: {
      providerKey: 'openai-compatible-vision', model: 'gpt-5.6-luna',
      profileVersion: 'product-image-evidence/1', adapterVersion: 'openai-compatible/chat-completions-v1',
    },
    budget: { maxTransportBytes: 4_096, maxDimension: 512, jpegQuality: 75 },
  }
  const memoryRuntime = {
    prepare: vi.fn(async (): Promise<ContextPack> => ({
      tenantId,
      agentId: 'xiwei',
      taskId: jobId,
      entity: { type: 'product', id: productId },
      goal: 'Extract evidence-grounded product knowledge.',
      workingMemory: [],
      businessFacts: [],
      memories: overrides.memories ?? [],
      estimatedTokens: 100,
      maxTokens: 2_048,
    })),
  }
  const knowledgeStore = {
    commitExtraction: vi.fn(async () => ({
      productId,
      productFileId,
      knowledgeVersionCount: 1,
      versionIds: [randomUUID()],
      replayed: false,
    })),
  }
  const source = {
    id: parseJobId,
    tenantId,
    productId,
    productFileId,
    backgroundJobId: overrides.backgroundJobId ?? jobId,
    requestedById: actorId,
    product: { name: 'Test product', description: 'Bounded product description' },
    productFile: {
      id: productFileId,
      productId,
      objectKey,
      mimeType: overrides.fileMimeType ?? 'text/plain',
      status: fileStatus,
      deletedAt: null,
    },
  }
  const tx = {
    $queryRaw: vi.fn(async () => overrides.fenceOwned === false ? [] : [{ id: jobId }]),
    parseJob: { findUnique: vi.fn(async () => source) },
    productFile: {
      updateMany: vi.fn(async ({ where, data }: { where: { status?: unknown }; data: { status: string } }) => {
        const matches = typeof where.status === 'string'
          ? where.status === fileStatus
          : isStatusFilter(where.status) && where.status.in.includes(fileStatus)
        if (matches) {
          fileStatus = data.status as typeof fileStatus
          statuses.push(data.status)
        }
        return { count: matches ? 1 : 0 }
      }),
    },
  }
  const runTransaction = vi.fn(async (_transactionContext, callback) => callback(tx))
  return {
    tenantId, actorId, jobId, parseJobId, productId, productFileId, objectKey,
    statuses, storage, extractors, llm, visionLlm, knowledgeStore, memoryRuntime,
    dependencies: { storage, extractors, llm, visionProvider, knowledgeStore, memoryRuntime, runTransaction },
  }
}

function modelEntry(overrides: Record<string, unknown> = {}) {
  return {
    dimension: 'FACTS',
    title: 'Grounded fact',
    body: 'A fact based on the source.',
    confidence: 91,
    evidence: [{ segmentId: 'segment-000001', confidence: 93 }],
    ...overrides,
  }
}

function isStatusFilter(value: unknown): value is { in: string[] } {
  return typeof value === 'object' && value !== null && 'in' in value && Array.isArray(value.in)
}
