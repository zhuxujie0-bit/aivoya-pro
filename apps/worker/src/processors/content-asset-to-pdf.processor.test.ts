import { randomUUID } from 'node:crypto'

import {
  CONTENT_ASSET_WORKFLOW_JOB_TYPE,
  type ContentAssetWorkflowArtifact,
  type ContentAssetWorkflowJobResult,
} from '@aivoya/contracts'
import { describe, expect, test, vi } from 'vitest'

import {
  buildCanonicalContentAssetManifest,
  type ContentAssetPipelineInput,
  type ContentAssetPipelineResult,
} from '../content-assets/index.js'
import { ContentAssetToPdfProcessor } from './content-asset-to-pdf.processor.js'
import { createProcessorRegistry } from './processor-registry.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const jobId = '22222222-2222-4222-8222-222222222222'
const workflowRunId = jobId
const generatedImageArtifactId = '44444444-4444-4444-8444-444444444444'
const manifestArtifactId = '55555555-5555-4555-8555-555555555555'
const zhPdfArtifactId = '66666666-6666-4666-8666-666666666666'
const enPdfArtifactId = '77777777-7777-4777-8777-777777777777'

const input = {
  schemaVersion: 'content-asset-workflow-runtime-input/2',
  inputMode: 'VISUAL_REFERENCE',
  tenantId,
  jobId,
  workflowRunId,
  jobGeneration: 0,
  attemptNumber: 1,
  workflowVersion: 'content-asset-workflow/1',
  inputFingerprint: '1'.repeat(64),
  uploads: [],
  imageGeneration: {
    prompt: 'loaded only inside the server process',
    promptProfileVersion: 'visual-reference-image/2',
    providerProfileVersion: 'r11/1',
  },
  regionalCopy: {
    promptProfileVersion: 'regional/1',
    modelProfileVersion: 'deepseek/1',
    regionProfileVersions: { 'zh-CN': 'zh/1', 'en-US': 'en/1' },
  },
} as unknown as ContentAssetPipelineInput

const posterArtifacts = [
  {
    locale: 'zh-CN' as const,
    objectKey: `content-assets/${tenantId}/${jobId}/poster-image:zh-CN`,
    sha256: '9'.repeat(64),
    byteSize: '2048',
    mimeType: 'image/png' as const,
    filename: 'poster-zh-CN.png',
  },
  {
    locale: 'en-US' as const,
    objectKey: `content-assets/${tenantId}/${jobId}/poster-image:en-US`,
    sha256: 'a'.repeat(64),
    byteSize: '2049',
    mimeType: 'image/png' as const,
    filename: 'poster-en-US.png',
  },
]

function success(): ContentAssetPipelineResult {
  return {
    status: 'SUCCEEDED',
    manifest: buildCanonicalContentAssetManifest({
      jobId,
      workflowVersion: 'content-asset-workflow/1',
      inputFingerprint: '1'.repeat(64),
      artifacts: manifestArtifacts(),
    }),
    posterArtifacts,
  }
}

function context(progress: number[]) {
  return {
    tenantId,
    jobId,
    generation: 0,
    attemptNumber: 1,
    maxAttempts: 1,
    signal: new AbortController().signal,
    reportProgress: async (value: number) => { progress.push(value) },
  }
}

describe('ContentAssetToPdfProcessor', () => {
  test('loads a canonical workflow run and returns its bilingual PDF/manifest result', async () => {
    const progress: number[] = []
    const source = { load: vi.fn(async () => input) }
    const pipelineResult = success()
    const pipeline = { run: vi.fn(async () => pipelineResult) }
    const expectedPayload: ContentAssetWorkflowJobResult = {
      manifestArtifactId,
      manifestFingerprint: '8'.repeat(64),
      generatedImageArtifactId,
      pdfArtifacts: [
        { locale: 'zh-CN', artifactId: zhPdfArtifactId, contentFingerprint: '6'.repeat(64) },
        { locale: 'en-US', artifactId: enPdfArtifactId, contentFingerprint: '7'.repeat(64) },
      ],
    }
    const completion = { buildSuccessResult: vi.fn(async () => expectedPayload) }
    const processor = new ContentAssetToPdfProcessor({ source, pipeline, completion })

    const result = await processor.execute({ workflowRunId }, context(progress))

    expect(source.load).toHaveBeenCalledWith({
      tenantId, jobId, generation: 0, attemptNumber: 1, workflowRunId,
    })
    expect(pipeline.run).toHaveBeenCalledWith(input, { signal: expect.any(AbortSignal) })
    expect(result.type).toBe(CONTENT_ASSET_WORKFLOW_JOB_TYPE)
    expect(completion.buildSuccessResult).toHaveBeenCalledWith({
      tenantId,
      jobId,
      manifest: pipelineResult.status === 'SUCCEEDED' ? pipelineResult.manifest : undefined,
    })
    // The poster PNGs are not something buildSuccessResult (packages/database) knows how to produce
    // — they are written straight to object storage by the pipeline itself (see pipeline.ts) — so
    // the processor folds pipelineResult.posterArtifacts into buildSuccessResult's own payload.
    expect(result.payload).toEqual({ ...expectedPayload, posterArtifacts })
    expect(progress).toEqual([5, 95])
  })

  test('fails closed before loading persistence for malformed job input', async () => {
    const source = { load: vi.fn(async () => input) }
    const processor = new ContentAssetToPdfProcessor({
      source,
      pipeline: { run: async () => success() },
      completion: { buildSuccessResult: async () => { throw new Error('must not complete') } },
    })

    await expect(processor.execute({ workflowRunId: randomUUID(), extra: true }, context([])))
      .rejects.toMatchObject({ code: 'JOB_INPUT_INVALID', retryable: false })
    expect(source.load).not.toHaveBeenCalled()
  })

  test('maps a terminal pipeline stage failure to a non-retryable canonical job failure', async () => {
    const pipelineResult = {
      status: 'FAILED' as const,
      failedStage: 'IMAGE_GENERATION' as const,
      errorCode: 'PROVIDER_RATE_LIMITED',
      retryable: false,
    }
    const processor = new ContentAssetToPdfProcessor({
      source: { load: async () => input },
      pipeline: { run: async () => pipelineResult },
      completion: { buildSuccessResult: async () => { throw new Error('must not complete') } },
    })

    await expect(processor.execute({ workflowRunId }, context([])))
      .rejects.toMatchObject({ code: 'PROVIDER_RATE_LIMITED', retryable: false })
  })

  test('preserves deterministic render retryability for JobRunner without making paid failures retryable', async () => {
    const processor = new ContentAssetToPdfProcessor({
      source: { load: async () => input },
      pipeline: { run: async () => ({
        status: 'FAILED',
        failedStage: 'PDF_ZH_CN',
        errorCode: 'CONTENT_ASSET_RENDER_FAILED',
        retryable: true,
      }) },
      completion: { buildSuccessResult: async () => { throw new Error('must not complete') } },
    })

    await expect(processor.execute({ workflowRunId }, context([])))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_RENDER_FAILED', retryable: true })
  })

  test('registers the supplied canonical workflow processor in production', () => {
    const processor = new ContentAssetToPdfProcessor({
      source: { load: async () => input },
      pipeline: { run: async () => success() },
      completion: {
        buildSuccessResult: async () => ({
          manifestArtifactId,
          manifestFingerprint: '8'.repeat(64),
          generatedImageArtifactId,
          pdfArtifacts: [
            { locale: 'zh-CN', artifactId: zhPdfArtifactId, contentFingerprint: '6'.repeat(64) },
            { locale: 'en-US', artifactId: enPdfArtifactId, contentFingerprint: '7'.repeat(64) },
          ],
        }),
      },
    })

    expect(createProcessorRegistry('production', { contentAssetWorkflow: processor })
      .get(CONTENT_ASSET_WORKFLOW_JOB_TYPE)).toBe(processor)
  })
})

function manifestArtifacts(): ContentAssetWorkflowArtifact[] {
  return [
    manifestArtifact(generatedImageArtifactId, 'GENERATED_IMAGE', null, '3'),
    manifestArtifact(randomUUID(), 'BROCHURE_SPEC', 'zh-CN', '4'),
    manifestArtifact(randomUUID(), 'BROCHURE_SPEC', 'en-US', '5'),
    manifestArtifact(randomUUID(), 'HTML', 'zh-CN', '6'),
    manifestArtifact(randomUUID(), 'HTML', 'en-US', '7'),
    manifestArtifact(zhPdfArtifactId, 'PDF', 'zh-CN', '6'),
    manifestArtifact(enPdfArtifactId, 'PDF', 'en-US', '7'),
  ]
}

function manifestArtifact(
  artifactId: string,
  kind: 'GENERATED_IMAGE' | 'BROCHURE_SPEC' | 'HTML' | 'PDF',
  locale: 'zh-CN' | 'en-US' | null,
  hashLetter: string,
): ContentAssetWorkflowArtifact {
  return {
    artifactId,
    jobId,
    artifactKey: kind === 'GENERATED_IMAGE'
      ? 'generated-image'
      : `${kind.toLowerCase()}:${locale ?? 'global'}:${artifactId}`,
    kind,
    locale,
    checkpointStep: kind === 'GENERATED_IMAGE'
      ? 'IMAGE_GENERATION'
      : `${kind}_${locale === 'zh-CN' ? 'ZH_CN' : 'EN_US'}` as ContentAssetWorkflowArtifact['checkpointStep'],
    schemaVersion: `${kind.toLowerCase()}/1`,
    artifactVersion: '1',
    contentFingerprint: hashLetter.repeat(64),
    sha256: hashLetter.repeat(64),
    filename: `${kind.toLowerCase()}.bin`,
    mimeType: 'application/octet-stream',
    byteSize: '1',
    storageProvider: 'fixture',
    objectKey: `fixture/${artifactId}`,
    uploadId: null,
    provenance: { providerId: null, modelId: null, modelVersion: null, profileVersion: null,
      templateVersion: null, promptFingerprint: null },
    sources: [],
    createdAt: '2026-08-24T00:00:00.000Z',
  }
}
