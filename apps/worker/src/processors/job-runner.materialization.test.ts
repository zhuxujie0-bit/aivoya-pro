import type { FixedContentAssetJobResult, JobEnvelope } from '@aivoya/contracts'
import type { NodeConfig } from '@aivoya/config'
import type { Prisma } from '@aivoya/database'
import { describe, expect, it, vi } from 'vitest'

import { JobRunner } from './job-runner.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const jobId = '22222222-2222-4222-8222-222222222222'
const generationRecordId = '33333333-3333-4333-8333-333333333333'
const actorId = '44444444-4444-4444-8444-444444444444'
const productId = '55555555-5555-4555-8555-555555555555'
const zhPdfId = '66666666-6666-4666-8666-666666666666'
const enPdfId = '77777777-7777-4777-8777-777777777777'
const sha = 'a'.repeat(64)

const payload = {
  manifestArtifactId: '88888888-8888-4888-8888-888888888888',
  manifestFingerprint: 'b'.repeat(64),
  generatedImageArtifactId: '99999999-9999-4999-8999-999999999999',
  pdfArtifacts: [
    { locale: 'zh-CN' as const, artifactId: zhPdfId, contentFingerprint: sha },
    { locale: 'en-US' as const, artifactId: enPdfId, contentFingerprint: 'c'.repeat(64) },
  ],
}

const fixedPayload = {
  generationRecordId,
  generationType: 'DIGITAL_HUMAN' as const,
  truthLabel: 'PROVIDER_GENERATED' as const,
  objectKey: `content-assets/${tenantId}/${jobId}/live/digital-human/video-123.mp4`,
  storageProvider: 's3-compatible' as const,
  mimeType: 'video/mp4',
  sha256: 'e'.repeat(64),
  byteSize: '13092116',
  filename: 'digital-human.mp4',
  videoId: 'video-123',
  executionBinding: { jobId, generationRecordId, generation: 0 },
  provenance: liveProvenance(),
}

function subject() {
  return new JobRunner(
    new Map(),
    {} as NodeConfig['reliability'],
    {} as never,
  ) as unknown as {
    materializeContentAsset(tx: Prisma.TransactionClient, envelope: JobEnvelope, value: typeof payload): Promise<void>
    materializeFixedContentAsset(
      tx: Prisma.TransactionClient,
      envelope: JobEnvelope,
      value: FixedContentAssetJobResult,
    ): Promise<void>
  }
}

function fixedTransaction() {
  return {
    generationRecord: {
      findUnique: vi.fn(async () => ({
        id: generationRecordId,
        status: 'RUNNING',
        requestSnapshot: frozenSnapshot('DIGITAL_HUMAN', 'UNVERIFIED'),
        createdById: actorId,
        _count: { inputs: 1 },
      })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    contentAssetVersion: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async () => ({})),
    },
    contentAsset: { create: vi.fn(async () => ({})) },
    backgroundJob: { update: vi.fn(async () => ({})) },
  }
}

function transaction() {
  return {
    generationRecord: {
      findUnique: vi.fn(async () => ({
        id: generationRecordId,
        status: 'RUNNING',
        requestSnapshot: {
          request: {
            productId,
            sourceFileIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
            generationType: 'PRODUCT_MANUAL',
            parameters: { locale: 'zh-CN', targetMarket: '中国' },
          },
        },
        createdById: actorId,
        _count: { inputs: 1 },
      })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    contentAssetWorkflowArtifact: {
      findFirst: vi.fn(async () => ({
        id: zhPdfId,
        filename: 'manual-zh-CN.pdf',
        mimeType: 'application/pdf',
        byteSize: 1024n,
        sha256: sha,
        objectKey: `content-assets/${tenantId}/${jobId}/manual-zh-CN.pdf`,
        contentFingerprint: sha,
      })),
      // Default fixture: every model-generating checkpoint of this run used a configured paid
      // provider (no 'local-placeholder-' providerId), so the derived truthLabel is PROVIDER_GENERATED.
      findMany: vi.fn(async () => ([
        { providerId: 'openai-vision' },
        { providerId: 'aivo-internal' },
        { providerId: 'openai-copy' },
        { providerId: 'openai-copy' },
      ])),
    },
    contentAssetVersion: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async () => ({})),
    },
    contentAsset: { create: vi.fn(async () => ({})) },
    backgroundJob: { update: vi.fn(async () => ({})) },
  }
}

describe('JobRunner content asset materialization', () => {
  it('atomically links the verified workflow PDF to canonical content records', async () => {
    const tx = transaction()
    const envelope: JobEnvelope = {
      jobId,
      tenantId,
      generation: 0,
      type: 'content.asset.workflow.v1',
      schemaVersion: 1,
    }

    await subject().materializeContentAsset(tx as unknown as Prisma.TransactionClient, envelope, payload)

    expect(tx.contentAsset.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      tenantId,
      productId,
      kind: 'DOCUMENT',
      status: 'DRAFT',
    }) })
    expect(tx.contentAssetVersion.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      tenantId,
      generationRecordId,
      objectKey: `content-assets/${tenantId}/${jobId}/manual-zh-CN.pdf`,
      mimeType: 'application/pdf',
      sha256: sha,
    }) })
    expect(tx.generationRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: generationRecordId, status: 'RUNNING' }),
      data: expect.objectContaining({ status: 'SUCCEEDED', responseHash: sha }),
    }))
    expect(tx.backgroundJob.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { result: expect.objectContaining({ contentAssetId: expect.any(String) }) },
    }))
  })

  it('records truthLabel PROVIDER_GENERATED when every model-generating checkpoint used a configured paid provider', async () => {
    const tx = transaction()
    const envelope: JobEnvelope = { jobId, tenantId, generation: 0, type: 'content.asset.workflow.v1', schemaVersion: 1 }

    await subject().materializeContentAsset(tx as unknown as Prisma.TransactionClient, envelope, payload)

    expect(tx.contentAssetWorkflowArtifact.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        tenantId,
        workflowRunId: jobId,
        kind: { in: ['EVIDENCE_BUNDLE', 'GENERATED_IMAGE', 'REGIONAL_COPY'] },
      }),
    }))
    expect(tx.generationRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        responseSnapshot: expect.objectContaining({ truthLabel: 'PROVIDER_GENERATED' }),
      }),
    }))
  })

  it('records truthLabel LOCAL_PLACEHOLDER when any model-generating checkpoint fell back to the local placeholder port', async () => {
    const tx = transaction()
    tx.contentAssetWorkflowArtifact.findMany = vi.fn(async () => ([
      { providerId: 'openai-vision' },
      // Only the image port lacked a configured key — a partially-real run still must not be
      // presented as fully PROVIDER_GENERATED.
      { providerId: 'local-placeholder-image' },
      { providerId: 'openai-copy' },
      { providerId: 'openai-copy' },
    ]))
    const envelope: JobEnvelope = { jobId, tenantId, generation: 0, type: 'content.asset.workflow.v1', schemaVersion: 1 }

    await subject().materializeContentAsset(tx as unknown as Prisma.TransactionClient, envelope, payload)

    expect(tx.generationRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        responseSnapshot: expect.objectContaining({ truthLabel: 'LOCAL_PLACEHOLDER' }),
      }),
    }))
  })

  it('materializes the composed poster PNG as a canonical poster, trusting payload.posterArtifacts directly', async () => {
    const tx = transaction()
    tx.generationRecord.findUnique = vi.fn(async () => ({
      id: generationRecordId,
      status: 'RUNNING',
      requestSnapshot: { request: { productId, generationType: 'POSTER', parameters: { locale: 'zh-CN' } } },
      createdById: actorId,
      _count: { inputs: 1 },
    }))
    // Unlike PRODUCT_MANUAL, the poster is not a ContentAssetWorkflowArtifact row (see pipeline.ts),
    // so materialization must never look one up for it.
    tx.contentAssetWorkflowArtifact.findFirst = vi.fn(async () => {
      throw new Error('must not query contentAssetWorkflowArtifact for a POSTER request')
    })
    const posterPayload = {
      ...payload,
      posterArtifacts: [
        {
          locale: 'zh-CN' as const,
          objectKey: `content-assets/${tenantId}/${jobId}/poster-image:zh-CN`,
          sha256: sha,
          byteSize: '2048',
          mimeType: 'image/png' as const,
          filename: 'poster-zh-CN.png',
        },
        {
          locale: 'en-US' as const,
          objectKey: `content-assets/${tenantId}/${jobId}/poster-image:en-US`,
          sha256: 'd'.repeat(64),
          byteSize: '2049',
          mimeType: 'image/png' as const,
          filename: 'poster-en-US.png',
        },
      ],
    }

    await subject().materializeContentAsset(tx as unknown as Prisma.TransactionClient, {
      jobId,
      tenantId,
      generation: 0,
      type: 'content.asset.workflow.v1',
      schemaVersion: 1,
    }, posterPayload)

    expect(tx.contentAsset.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      productId,
      kind: 'POSTER',
    }) })
    expect(tx.contentAssetVersion.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      title: '产品海报',
      language: 'zh-CN',
      mimeType: 'image/png',
      sha256: sha,
      objectKey: `content-assets/${tenantId}/${jobId}/poster-image:zh-CN`,
      size: 2048n,
    }) })
  })

  it('fails closed when a POSTER job succeeds with no poster for the requested locale', async () => {
    const tx = transaction()
    tx.generationRecord.findUnique = vi.fn(async () => ({
      id: generationRecordId,
      status: 'RUNNING',
      requestSnapshot: { request: { productId, generationType: 'POSTER', parameters: { locale: 'zh-CN' } } },
      createdById: actorId,
      _count: { inputs: 1 },
    }))

    await expect(subject().materializeContentAsset(tx as unknown as Prisma.TransactionClient, {
      jobId,
      tenantId,
      generation: 0,
      type: 'content.asset.workflow.v1',
      schemaVersion: 1,
    }, payload)).rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INCOMPLETE' })
    expect(tx.contentAsset.create).not.toHaveBeenCalled()
  })

  it('fails closed when the PDF fingerprint and stored digest disagree', async () => {
    const tx = transaction()
    tx.contentAssetWorkflowArtifact.findFirst = vi.fn(async () => ({
      id: zhPdfId,
      filename: 'manual-zh-CN.pdf',
      mimeType: 'application/pdf',
      byteSize: 1024n,
      sha256: 'd'.repeat(64),
      objectKey: 'content-assets/tampered.pdf',
      contentFingerprint: sha,
    }))

    await expect(subject().materializeContentAsset(tx as unknown as Prisma.TransactionClient, {
      jobId,
      tenantId,
      generation: 0,
      type: 'content.asset.workflow.v1',
      schemaVersion: 1,
    }, payload)).rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INVALID' })
    expect(tx.contentAsset.create).not.toHaveBeenCalled()
  })
})

describe('JobRunner fixed content asset materialization (FACTORY_TOUR/DIGITAL_HUMAN)', () => {
  const fixedEnvelope: JobEnvelope = {
    jobId,
    tenantId,
    generation: 0,
    type: 'content.asset.fixed-generation.v1',
    schemaVersion: 1,
  }

  it('materializes provider DIGITAL_HUMAN and preserves storage/video/script/Knowledge/provider provenance', async () => {
    const tx = fixedTransaction()

    await subject().materializeFixedContentAsset(tx as unknown as Prisma.TransactionClient, fixedEnvelope, fixedPayload)

    expect(tx.contentAsset.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      tenantId,
      productId,
      kind: 'DIGITAL_HUMAN',
      status: 'DRAFT',
    }) })
    expect(tx.contentAssetVersion.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      tenantId,
      generationRecordId,
      title: '数字人产品讲解',
      objectKey: fixedPayload.objectKey,
      mimeType: 'video/mp4',
      sha256: fixedPayload.sha256,
      size: 13092116n,
    }) })
    expect(tx.generationRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: generationRecordId, status: 'RUNNING' }),
      data: expect.objectContaining({
        status: 'SUCCEEDED',
        responseHash: fixedPayload.sha256,
        inputTokens: 10,
        outputTokens: 5,
        responseSnapshot: expect.objectContaining({
          truthLabel: 'PROVIDER_GENERATED',
          generationType: 'DIGITAL_HUMAN',
          videoId: 'video-123',
          executionBinding: { jobId, generationRecordId, generation: 0 },
          provenance: liveProvenance(),
          objectStorage: {
            providerId: 's3-compatible', objectKey: fixedPayload.objectKey,
            mimeType: 'video/mp4', sha256: fixedPayload.sha256, byteSize: fixedPayload.byteSize,
          },
        }),
      }),
    }))
    expect(tx.backgroundJob.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { result: expect.objectContaining({
        truthLabel: 'PROVIDER_GENERATED',
        videoId: 'video-123',
        contentAssetId: expect.any(String),
        contentAssetVersionId: expect.any(String),
      }) },
    }))
  })

  it('materializes provider-generated FACTORY_TOUR with normalized Aivo provenance', async () => {
    const tx = fixedTransaction()
    tx.generationRecord.findUnique = vi.fn(async () => ({
      id: generationRecordId,
      status: 'RUNNING',
      requestSnapshot: frozenSnapshot('FACTORY_TOUR', 'PROVIDER_GENERATED'),
      createdById: actorId,
      _count: { inputs: 1 },
    }))
    const factoryTourPayload: FixedContentAssetJobResult = {
      generationRecordId,
      generationType: 'FACTORY_TOUR' as const,
      truthLabel: 'PROVIDER_GENERATED' as const,
      objectKey: `content-assets/${tenantId}/${jobId}/factory-tour.mp4`,
      mimeType: 'video/mp4',
      sha256: fixedPayload.sha256,
      filename: 'factory-tour-aivo.mp4',
      byteSize: '24000',
      provenance: {
        providerId: 'aivo-public-api' as const,
        operation: 'storyboard' as const,
        operationId: 'aivo-operation-1',
        modelId: 'fal-ai/kling-video/v2.1/master/image-to-video',
        profileVersion: 'factory-tour-aivo-storyboard/1' as const,
        requestFingerprint: 'f'.repeat(64),
        requestKeyHash: '1'.repeat(64),
        generationParameters: { aspectRatio: '16:9' as const, duration: 8 as const },
      },
      media: { durationMs: 8_040, width: 160, height: 90, codec: 'h264' },
    }

    await subject().materializeFixedContentAsset(tx as unknown as Prisma.TransactionClient, fixedEnvelope, factoryTourPayload)

    expect(tx.contentAsset.create).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: 'VIDEO' }) })
    expect(tx.contentAssetVersion.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      title: '工厂巡礼',
      size: 24000n,
      durationMs: 8_040,
      width: 160,
      height: 90,
      changeNote: 'Provider-generated Aivo storyboard factory tour',
    }) })
    expect(tx.generationRecord.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        responseSnapshot: expect.objectContaining({
          truthLabel: 'PROVIDER_GENERATED',
          generationType: 'FACTORY_TOUR',
          provenance: factoryTourPayload.provenance,
        }),
      }),
    }))
  })

  it('never materializes a ContentAsset when a second attempt finds a version already recorded (fail closed, no overwrite)', async () => {
    const tx = fixedTransaction()
    tx.contentAssetVersion.findUnique = vi.fn(async () => ({ id: 'existing-version' }))

    await expect(subject().materializeFixedContentAsset(tx as unknown as Prisma.TransactionClient, fixedEnvelope, fixedPayload))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_MATERIALIZATION_CONFLICT' })
    expect(tx.contentAsset.create).not.toHaveBeenCalled()
    expect(tx.contentAssetVersion.create).not.toHaveBeenCalled()
  })

  it('fails closed when the frozen requestSnapshot generationType disagrees with the processor result', async () => {
    const tx = fixedTransaction()
    tx.generationRecord.findUnique = vi.fn(async () => ({
      id: generationRecordId,
      status: 'RUNNING',
      requestSnapshot: frozenSnapshot('FACTORY_TOUR', 'PROVIDER_GENERATED'),
      createdById: actorId,
      _count: { inputs: 1 },
    }))

    await expect(subject().materializeFixedContentAsset(tx as unknown as Prisma.TransactionClient, fixedEnvelope, fixedPayload))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INVALID' })
    expect(tx.contentAsset.create).not.toHaveBeenCalled()
  })
})

function frozenSnapshot(
  generationType: 'FACTORY_TOUR' | 'DIGITAL_HUMAN',
  truthLabel: 'PROVIDER_GENERATED' | 'UNVERIFIED',
) {
  const sourceFileIds = generationType === 'FACTORY_TOUR'
    ? ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']
    : ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']
  return {
    schemaVersion: 'content-asset-generation-request/1',
    request: { productId, sourceFileIds, generationType },
    sourceFiles: sourceFileIds.map((id, index) => ({
      id,
      uploadId: `cccccccc-cccc-4ccc-8ccc-ccccccccccc${index}`,
      objectKey: `products/source-${index}.png`, originalName: `source-${index}.png`,
      mimeType: 'image/png', size: '1024', sha256: String(index + 1).repeat(64), kind: 'IMAGE',
    })),
    knowledgeVersionIds: ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'],
    evidenceIds: ['dddddddd-dddd-4ddd-8ddd-dddddddddddd'],
    truthLabel,
  }
}

function liveProvenance() {
  const knowledgeVersionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const evidenceId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  return {
    schemaVersion: 'digital-human-live-provenance/1' as const,
    knowledge: [{
      entryId: 'entry-one', versionId: knowledgeVersionId, versionNumber: 1,
      confidence: 90, origin: 'AI_EXTRACTED', evidenceIds: [evidenceId], contentSha256: '1'.repeat(64),
    }],
    script: {
      text: 'Grounded script.', wordCount: 127, scriptSha256: '2'.repeat(64),
      knowledgeVersionIds: [knowledgeVersionId],
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' },
      profileVersion: 'digital-human-script/en-grounded/2' as const,
      promptFingerprint: '3'.repeat(64), tokenUsage: { inputTokens: 10, outputTokens: 5 },
      sentences: [{
        text: 'Grounded script.', knowledgeVersionIds: [knowledgeVersionId],
        supportingSpan: 'Grounded script.', supportingSpanSha256: '4'.repeat(64),
      }],
    },
    speech: {
      providerId: 'heygen', apiVersion: 'v3', modelId: null,
      profileVersion: 'heygen-voice-speech/1', voiceId: 'voice-01', audioUrlSha256: '5'.repeat(64),
    },
    render: {
      providerId: 'heygen', apiVersion: 'v3', modelId: null,
      profileVersion: 'heygen-image-avatar/1', videoId: 'video-123',
      avatarImageUrl: 'https://assets.example/avatar.png', aspectRatio: '16:9' as const,
      resolution: '720p' as const,
    },
  }
}
