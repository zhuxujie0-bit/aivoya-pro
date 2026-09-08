import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import type { NodeConfig } from '@aivoya/config'
import {
  CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS,
  contentAssetWorkflowRequestSchema,
} from '@aivoya/contracts'
import {
  canonicalValueHash,
  ContentAssetWorkflowStoreError,
  contentGenerationPeriodKey,
  TEST_JOB_ENTITLEMENT_KEY,
  TEST_JOB_PERIOD_KEY,
} from '@aivoya/database'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ContentAssetWorkflowError } from './content-asset-workflow.port.js'
import { ProductionContentAssetWorkflow } from './production-content-asset-workflow.js'

const state = vi.hoisted(() => ({ tx: {} as Record<string, unknown> }))

vi.mock('@aivoya/database', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aivoya/database')>(),
  withTenantTransaction: async (_context: unknown, callback: (tx: unknown) => unknown) => callback(state.tx),
}))

const tenantId = '11111111-1111-4111-8111-111111111111'
const actorId = '22222222-2222-4222-8222-222222222222'
const productId = '33333333-3333-4333-8333-333333333333'
const imageFileId = '44444444-4444-4444-8444-444444444444'
const secondImageFileId = '12121212-1212-4212-8212-121212121212'
const pdfFileId = '55555555-5555-4555-8555-555555555555'
const imageUploadId = '66666666-6666-4666-8666-666666666666'
const pdfUploadId = '77777777-7777-4777-8777-777777777777'
const jobId = '88888888-8888-4888-8888-888888888888'
const knowledgeVersionId = '99999999-9999-4999-8999-999999999999'
const evidenceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const inputFingerprint = 'b'.repeat(64)
const parseJobId = 'abababab-abab-4bab-8bab-abababababab'
const evidenceAssetSha256 = '1'.repeat(64)

function config(
  aivoProvider: 'mock' | 'live' = 'live',
  overrides: Readonly<{
    nodeEnv?: 'development' | 'test' | 'production'
    appEnv?: 'development' | 'test' | 'production'
    aivoBaseUrl?: string
  }> = {},
): NodeConfig {
  return {
    nodeEnv: overrides.nodeEnv ?? 'test',
    appEnv: overrides.appEnv ?? 'test',
    reliability: {
      outboxBatchSize: 10,
      outboxLeaseMs: 30_000,
      outboxMaxAttempts: 3,
      outboxMaxAgeHours: 24,
      outboxMaxDelayMs: 60_000,
    },
    storage: {
      bucket: 'test',
      endpoint: 'http://127.0.0.1:9000',
      publicEndpoint: 'https://media.example.com',
      region: 'us-east-1',
      accessKeyId: 'test',
      secretAccessKey: 'test',
      forcePathStyle: true,
    },
    aivoMedia: {
      provider: aivoProvider,
      baseUrl: overrides.aivoBaseUrl ?? 'https://aivo.example.com',
      serviceToken: 'test-aivo-token',
      publicInputHosts: ['media.example.com'],
      publicOutputHosts: ['videos.example.com'],
      pollIntervalMs: 3_000,
      maxPollAttempts: 600,
      maxDownloadBytes: 262_144_000,
    },
  } as NodeConfig
}

const productFileRows = [
  {
    id: pdfFileId, uploadId: pdfUploadId, objectKey: 'products/manual.pdf',
    originalName: 'manual.pdf', sha256: 'c'.repeat(64), mimeType: 'application/pdf',
    size: 1_024n, kind: 'DOCUMENT',
  },
  {
    id: imageFileId, uploadId: imageUploadId, objectKey: 'products/hero.png',
    originalName: 'hero.png', sha256: 'd'.repeat(64), mimeType: 'image/png',
    size: 2_048n, kind: 'IMAGE',
  },
  {
    id: secondImageFileId, uploadId: '13131313-1313-4313-8313-131313131313',
    objectKey: 'products/detail.jpg', originalName: 'detail.jpg',
    sha256: 'e'.repeat(64), mimeType: 'image/jpeg', size: 3_072n, kind: 'IMAGE',
  },
]

const manyProductFileRows = Array.from({ length: 10 }, (_, index) => ({
  id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  uploadId: `20000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  objectKey: `products/source-${index + 1}.png`,
  originalName: `source-${index + 1}.png`,
  sha256: String(index).repeat(64),
  mimeType: 'image/png',
  size: BigInt(index + 1),
  kind: 'IMAGE',
}))

const manyEvidenceRows = manyProductFileRows.map((file, index) => ({
  id: `30000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  productFileId: file.id,
  knowledgeVersion: {
    id: `40000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    versionNumber: 1,
    entry: { productId, status: 'ACTIVE', deletedAt: null, currentVersionNumber: 1 },
  },
}))

/** Backing store mutated by test-specific overrides; a fresh object per test via `tx()`. */
function tx(overrides: Readonly<{
  evidence?: readonly unknown[]
  files?: typeof productFileRows
  parseJobs?: readonly unknown[]
}> = {}) {
  const files = overrides.files ?? productFileRows
  return {
    product: { findFirst: vi.fn(async () => ({ id: productId })) },
    productFile: { findMany: vi.fn(async ({ where }: { where: { id?: { in: readonly string[] } } }) =>
      where.id ? files.filter((file) => where.id!.in.includes(file.id)) : files) },
    parseJob: { findMany: vi.fn(async () => overrides.parseJobs ?? []) },
    knowledgeEvidence: { findMany: vi.fn(async () => overrides.evidence ?? [{
      id: evidenceId,
      knowledgeVersion: {
        id: knowledgeVersionId,
        versionNumber: 2,
        entry: { productId, status: 'ACTIVE', deletedAt: null, currentVersionNumber: 2 },
      },
    }]) },
    generationRecord: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async () => ({})),
    },
    generationInput: { createMany: vi.fn(async () => ({ count: 1 })) },
    backgroundJob: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: data.id,
        tenantId: data.tenantId,
        type: data.type,
        businessKey: data.businessKey,
        status: data.status,
        progress: 0,
        errorCode: null,
        result: null,
        createdAt: new Date('2026-08-28T00:00:00.000Z'),
        updatedAt: new Date('2026-08-28T00:00:00.000Z'),
      })),
    },
    contentAssetWorkflowRun: { findUnique: vi.fn(async () => null) },
    $executeRaw: vi.fn(async () => undefined),
  }
}

type Tx = ReturnType<typeof tx>

function subject(
  headObject = vi.fn(async () => ({ ContentType: 'image/jpeg', ContentLength: 3 })),
  aivoProvider: 'mock' | 'live' = 'live',
  configOverrides: Parameters<typeof config>[1] = {},
) {
  const workflow = new ProductionContentAssetWorkflow(config(aivoProvider, configOverrides))
  const createOrReplay = vi.fn(async (_tx: unknown, input: {
    inputMode: 'VISUAL_REFERENCE' | 'TEXT_GROUNDED'
    sourceUploadIds: readonly string[]
    evidenceAssets?: readonly { assetSha256: string }[]
  }) => {
    contentAssetWorkflowRequestSchema.parse({
      inputMode: input.inputMode,
      sourceUploadIds: input.sourceUploadIds,
      ...(input.evidenceAssets?.length
        ? { evidenceAssetSha256s: input.evidenceAssets.map(({ assetSha256 }) => assetSha256) }
        : {}),
    })
    return { replayed: false, jobId, inputFingerprint }
  })
  const getView = vi.fn(async () => ({
    jobId,
    tenantId,
    status: 'ACCEPTED',
    generation: 0,
    attempts: 0,
    progress: 0,
    workflowVersion: 'content-asset-workflow/1',
    inputFingerprint,
    errorCode: null,
    result: null,
    checkpoints: CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS.map((step, index) => ({
      checkpointId: `${String(index + 1).padStart(8, '0')}-0000-4000-8000-000000000000`,
      jobId,
      step,
      status: 'PENDING',
      jobGeneration: 0,
      attemptNumber: 0,
      resourceVersion: 0,
      inputFingerprint: null,
      outputFingerprint: null,
      provider: null,
      providerOperationId: null,
      failureCode: null,
      startedAt: null,
      finishedAt: null,
      updatedAt: '2026-08-28T00:00:00.000Z',
    })),
    artifacts: [],
    createdAt: '2026-08-28T00:00:00.000Z',
    updatedAt: '2026-08-28T00:00:00.000Z',
  }))
  const reserve = vi.fn(async () => ({}))
  const reserveFromCandidates = vi.fn(async () => ({}))
  const enqueue = vi.fn(async () => undefined)
  const append = vi.fn(async () => undefined)
  Object.assign(workflow as object, {
    store: { createOrReplay, getView },
    quota: { reserve, reserveFromCandidates },
    outbox: { enqueue },
    events: { append },
    s3: { send: headObject },
  })
  return { workflow, createOrReplay, getView, reserve, reserveFromCandidates, enqueue, append, headObject }
}

describe('ProductionContentAssetWorkflow manual pipeline (PRODUCT_MANUAL/POSTER) is unaffected', () => {
  beforeEach(() => { state.tx = tx() })

  it.each(['CONTENT_ASSET_WORKFLOW_NOT_FOUND', 'CONTENT_ASSET_WORKFLOW_INCOMPLETE'])(
    'keeps post-commit %s readback failure retryable with the original operation key', async code => {
      const { workflow, createOrReplay, getView, reserveFromCandidates } = subject()
      getView.mockRejectedValueOnce(new ContentAssetWorkflowStoreError(code))
      const request = { productId, generationType: 'PRODUCT_MANUAL' as const }
      const options = { idempotencyKey: 'accepted-readback-failure', signal: new AbortController().signal }
      await expect(workflow.createJob({ tenantId, actorId, requestId: jobId }, request, options))
        .rejects.toMatchObject({ code: 'CONTENT_ASSET_SUBMISSION_READBACK_UNAVAILABLE', status: 503 })
      expect(createOrReplay).toHaveBeenCalledTimes(1)
      expect(reserveFromCandidates).toHaveBeenCalledTimes(1)
      await expect(workflow.createJob({ tenantId, actorId, requestId: jobId }, request, options))
        .resolves.toMatchObject({ body: { jobId } })
    },
  )

  it('reads a tenant-owned locale poster only from the persisted result object key', async () => {
    const bytes = Buffer.from([137, 80, 78, 71])
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const posterObjectKey = `content-assets/${tenantId}/${jobId}/poster-image:zh-CN`
    const workflowResult = {
      manifestArtifactId: '10101010-1010-4010-8010-101010101010',
      manifestFingerprint: '1'.repeat(64),
      generatedImageArtifactId: '20202020-2020-4020-8020-202020202020',
      pdfArtifacts: [
        {
          locale: 'zh-CN' as const,
          artifactId: '30303030-3030-4030-8030-303030303030',
          contentFingerprint: '2'.repeat(64),
        },
        {
          locale: 'en-US' as const,
          artifactId: '40404040-4040-4040-8040-404040404040',
          contentFingerprint: '3'.repeat(64),
        },
      ],
      posterArtifacts: [
        {
          locale: 'zh-CN' as const,
          objectKey: posterObjectKey,
          sha256,
          byteSize: String(bytes.byteLength),
          mimeType: 'image/png' as const,
          filename: 'poster-zh-CN.png',
        },
        {
          locale: 'en-US' as const,
          objectKey: `content-assets/${tenantId}/${jobId}/poster-image:en-US`,
          sha256: '4'.repeat(64),
          byteSize: '5',
          mimeType: 'image/png' as const,
          filename: 'poster-en-US.png',
        },
      ],
    }
    const currentTx = tx()
    currentTx.backgroundJob.findFirst = vi.fn(async ({ where }: {
      where: { tenantId: string; id: string; type: string }
    }) => where.tenantId === tenantId ? { result: workflowResult } : null)
    state.tx = currentTx
    const getObject = vi.fn(async () => ({ Body: Readable.from([bytes]) }))
    const { workflow } = subject(getObject)

    const poster = await workflow.getPoster(
      { tenantId, actorId, requestId: jobId },
      jobId,
      'zh-CN',
      new AbortController().signal,
    )
    const chunks: Buffer[] = []
    for await (const chunk of poster.stream) chunks.push(Buffer.from(chunk))

    expect(Buffer.concat(chunks)).toEqual(bytes)
    expect(poster).toMatchObject({
      locale: 'zh-CN', filename: 'poster-zh-CN.png', byteSize: '4', mimeType: 'image/png',
    })
    expect(getObject).toHaveBeenCalledWith(
      expect.objectContaining({ input: { Bucket: 'test', Key: posterObjectKey } }),
      expect.objectContaining({ abortSignal: expect.any(AbortSignal) }),
    )
    await expect(workflow.getPoster(
      { tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', actorId, requestId: jobId },
      jobId,
      'zh-CN',
      new AbortController().signal,
    )).rejects.toMatchObject({ code: 'CONTENT_ASSET_POSTER_NOT_FOUND', status: 404 })
  })

  it('resolves every current PARSED non-deleted product file in stable order and freezes more than eight sources', async () => {
    state.tx = tx({ files: manyProductFileRows, evidence: manyEvidenceRows })
    const { workflow, createOrReplay } = subject()
    const request = { productId, generationType: 'PRODUCT_MANUAL' as const }

    await workflow.createJob({ tenantId, actorId, requestId: jobId }, request, {
      idempotencyKey: 'automatic-all-files',
      signal: new AbortController().signal,
    })

    const currentTx = state.tx as Tx
    expect(currentTx.productFile.findMany).toHaveBeenCalledWith({
      where: { tenantId, productId, status: 'PARSED', deletedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true, uploadId: true, objectKey: true, originalName: true,
        mimeType: true, size: true, sha256: true, kind: true,
      },
    })
    const resolvedSourceFileIds = manyProductFileRows.map(({ id }) => id)
    expect(createOrReplay).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      sourceUploadIds: manyProductFileRows.map(({ uploadId }) => uploadId),
      generationRequest: { ...request, sourceFileIds: resolvedSourceFileIds, inputMode: 'VISUAL_REFERENCE' },
    }))
    expect(currentTx.generationRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        requestSnapshot: expect.objectContaining({
          sourceSelection: 'AUTO_ALL_PARSED',
          resolvedSourceCount: 10,
          request: { ...request, sourceFileIds: resolvedSourceFileIds, inputMode: 'VISUAL_REFERENCE' },
          sourceFiles: manyProductFileRows.map((file) => ({ ...file, size: String(file.size) })),
        }),
      }),
    })
    expect(currentTx.generationInput.createMany).toHaveBeenCalledWith({
      data: manyEvidenceRows.map(({ knowledgeVersion }, ordinal) => ({
        tenantId,
        generationRecordId: expect.any(String),
        knowledgeVersionId: knowledgeVersion.id,
        ordinal,
      })),
    })
  })

  it('fails clearly when automatic selection finds zero eligible files', async () => {
    state.tx = tx({ files: [] })
    const { workflow } = subject()

    await expect(workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      generationType: 'POSTER',
    }, {
      idempotencyKey: 'automatic-no-files',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({
      code: 'CONTENT_ASSET_SOURCE_FILE_NOT_AVAILABLE',
      status: 400,
    })
  })

  it('falls back to unique derived images from each source file latest succeeded parse job', async () => {
    const olderSha = '2'.repeat(64)
    state.tx = tx({
      files: [productFileRows[0]!],
      parseJobs: [
        {
          id: parseJobId,
          productFileId: pdfFileId,
          resultSnapshot: { blocks: [
            { category: 'ASSET_REFERENCE', method: `derived-asset;assetSha256=${evidenceAssetSha256}` },
            { category: 'ASSET_REFERENCE', method: `derived-asset;assetSha256=${evidenceAssetSha256}` },
          ] },
        },
        {
          id: 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
          productFileId: pdfFileId,
          resultSnapshot: { blocks: [
            { category: 'ASSET_REFERENCE', method: `derived-asset;assetSha256=${olderSha}` },
          ] },
        },
      ],
    })
    const { workflow, createOrReplay, headObject } = subject()

    await workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      sourceFileIds: [pdfFileId],
      generationType: 'POSTER',
    }, {
      idempotencyKey: 'derived-evidence-image',
      signal: new AbortController().signal,
    })

    expect((state.tx as Tx).parseJob.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        tenantId,
        productId,
        productFileId: { in: [pdfFileId] },
        backgroundJob: { status: 'SUCCEEDED' },
      }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }))
    expect(headObject).toHaveBeenCalledTimes(1)
    expect(createOrReplay).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      sourceUploadIds: [],
      evidenceAssets: [expect.objectContaining({
        parseJobId,
        assetSha256: evidenceAssetSha256,
        mimeType: 'image/jpeg',
        byteSize: 3n,
        objectKey: `tenants/${tenantId}/product-evidence/${parseJobId}/assets/${evidenceAssetSha256}`,
      })],
      generationRequest: {
        productId,
        sourceFileIds: [pdfFileId],
        generationType: 'POSTER',
        inputMode: 'VISUAL_REFERENCE',
        evidenceAssetSha256s: [evidenceAssetSha256],
      },
    }))
    expect((state.tx as Tx).generationRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        requestSnapshot: expect.objectContaining({
          request: expect.objectContaining({ evidenceAssetSha256s: [evidenceAssetSha256] }),
        }),
      }),
    })
  })

  it('keeps the reference-image 400 when neither uploads nor derived evidence images are available', async () => {
    state.tx = tx({ files: [productFileRows[0]!], parseJobs: [] })
    const { workflow, createOrReplay } = subject()

    await expect(workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      sourceFileIds: [pdfFileId],
      generationType: 'POSTER',
    }, {
      idempotencyKey: 'no-reference-image',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_REFERENCE_IMAGE_REQUIRED', status: 400 })
    expect(createOrReplay).not.toHaveBeenCalled()
  })

  it('accepts a PRODUCT_MANUAL with frozen grounded Knowledge and no reference image', async () => {
    state.tx = tx({ files: [productFileRows[0]!], parseJobs: [] })
    const { workflow, createOrReplay, reserveFromCandidates } = subject()

    const result = await workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      sourceFileIds: [pdfFileId],
      generationType: 'PRODUCT_MANUAL',
    }, {
      idempotencyKey: 'text-grounded-manual',
      signal: new AbortController().signal,
    })

    expect(result).toMatchObject({ replayed: false, body: { jobId } })
    expect(createOrReplay).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      inputMode: 'TEXT_GROUNDED',
      sourceUploadIds: [],
      evidenceAssets: [],
      generationRequest: expect.objectContaining({ inputMode: 'TEXT_GROUNDED' }),
    }))
    expect((state.tx as Tx).generationRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        requestSnapshot: expect.objectContaining({
          inputMode: 'TEXT_GROUNDED',
          knowledgeVersionIds: [knowledgeVersionId],
          evidenceIds: [evidenceId],
        }),
      }),
    })
    expect(reserveFromCandidates).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      candidates: [
        { entitlementKey: TEST_JOB_ENTITLEMENT_KEY, periodKey: contentGenerationPeriodKey() },
        { entitlementKey: TEST_JOB_ENTITLEMENT_KEY, periodKey: TEST_JOB_PERIOD_KEY },
      ],
      amount: 1n,
      operationKey: `job:${jobId}:g0:reserve`,
    })
  })

  it('rejects a text-only manual without grounded Knowledge before creating a job', async () => {
    state.tx = tx({ files: [productFileRows[0]!], parseJobs: [], evidence: [] })
    const { workflow, createOrReplay } = subject()

    await expect(workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      sourceFileIds: [pdfFileId],
      generationType: 'PRODUCT_MANUAL',
    }, {
      idempotencyKey: 'text-grounded-without-knowledge',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_GROUNDED_KNOWLEDGE_REQUIRED', status: 400 })
    expect(createOrReplay).not.toHaveBeenCalled()
  })

  it('replays an automatic TEXT_GROUNDED request from its frozen snapshot without rebinding later files', async () => {
    const currentTx = tx({ files: manyProductFileRows })
    currentTx.contentAssetWorkflowRun.findUnique = vi.fn(async () => ({
      backgroundJobId: jobId,
      inputFingerprint,
    }))
    currentTx.generationRecord.findUnique = vi.fn(async () => ({
      id: '50000000-0000-4000-8000-000000000001',
      requestHash: inputFingerprint,
      requestSnapshot: {
        schemaVersion: 'content-asset-generation-request/1',
        sourceSelection: 'AUTO_ALL_PARSED',
        resolvedSourceCount: 1,
        inputMode: 'TEXT_GROUNDED',
        request: {
          productId,
          sourceFileIds: [pdfFileId],
          generationType: 'PRODUCT_MANUAL',
          inputMode: 'TEXT_GROUNDED',
        },
        sourceFiles: productFileRows
          .filter(({ id }) => id === pdfFileId)
          .map(({ id, sha256, mimeType }) => ({ id, sha256, mimeType })),
        knowledgeVersionIds: [knowledgeVersionId],
        evidenceIds: [evidenceId],
        truthLabel: 'UNVERIFIED',
      },
    }))
    currentTx.productFile.findMany = vi.fn(async () => {
      throw new Error('automatic replay must not query the changed current file set')
    })
    state.tx = currentTx
    const { workflow, createOrReplay } = subject()

    const result = await workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      generationType: 'PRODUCT_MANUAL',
    }, {
      idempotencyKey: 'automatic-existing-request',
      signal: new AbortController().signal,
    })

    expect(result).toMatchObject({ replayed: true, body: { jobId } })
    expect(currentTx.productFile.findMany).not.toHaveBeenCalled()
    expect(currentTx.generationInput.createMany).not.toHaveBeenCalled()
    expect(createOrReplay).not.toHaveBeenCalled()
  })

  it('rejects an automatic replay whose immutable generation hash no longer matches its workflow run', async () => {
    const currentTx = tx()
    currentTx.contentAssetWorkflowRun.findUnique = vi.fn(async () => ({
      backgroundJobId: jobId,
      inputFingerprint,
    }))
    currentTx.generationRecord.findUnique = vi.fn(async () => ({
      requestHash: 'f'.repeat(64),
      requestSnapshot: {
        sourceSelection: 'AUTO_ALL_PARSED',
        resolvedSourceCount: 2,
        request: {
          productId,
          sourceFileIds: [pdfFileId, imageFileId],
          generationType: 'PRODUCT_MANUAL',
        },
        sourceFiles: productFileRows.map(({ id, sha256, mimeType }) => ({ id, sha256, mimeType })),
      },
    }))
    state.tx = currentTx
    const { workflow } = subject()

    await expect(workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      generationType: 'PRODUCT_MANUAL',
    }, {
      idempotencyKey: 'automatic-tampered-history',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_IDEMPOTENCY_CONFLICT', status: 409 })
  })

  it('freezes selected ProductFiles and current grounded knowledge before enqueue', async () => {
    const { workflow, createOrReplay } = subject()
    const request = {
      productId,
      sourceFileIds: [pdfFileId, imageFileId],
      generationType: 'PRODUCT_MANUAL' as const,
      parameters: { locale: 'zh-CN', targetMarket: '中国' },
    }

    await workflow.createJob({ tenantId, actorId, requestId: jobId }, request, {
      idempotencyKey: 'fixed-generation',
      signal: new AbortController().signal,
    })

    expect(createOrReplay).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      sourceUploadIds: [imageUploadId],
      generationRequest: { ...request, inputMode: 'VISUAL_REFERENCE' },
    }))
    expect((state.tx as Tx).generationRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        backgroundJobId: jobId,
        requestHash: inputFingerprint,
        requestSnapshot: expect.objectContaining({
          sourceFiles: [
            {
              id: pdfFileId, uploadId: pdfUploadId, objectKey: 'products/manual.pdf',
              originalName: 'manual.pdf', sha256: 'c'.repeat(64), mimeType: 'application/pdf',
              size: '1024', kind: 'DOCUMENT',
            },
            {
              id: imageFileId, uploadId: imageUploadId, objectKey: 'products/hero.png',
              originalName: 'hero.png', sha256: 'd'.repeat(64), mimeType: 'image/png',
              size: '2048', kind: 'IMAGE',
            },
          ],
          knowledgeVersionIds: [knowledgeVersionId],
          evidenceIds: [evidenceId],
        }),
      }),
    })
    expect((state.tx as Tx).generationInput.createMany).toHaveBeenCalledWith({
      data: [{ tenantId, generationRecordId: expect.any(String), knowledgeVersionId, ordinal: 0 }],
    })
  })
})

describe('ProductionContentAssetWorkflow fixed generation boundary (FACTORY_TOUR / DIGITAL_HUMAN)', () => {
  beforeEach(() => { state.tx = tx() })

  it('rejects DIGITAL_HUMAN with its specific missing configuration code before enqueue', async () => {
    const workflow = new ProductionContentAssetWorkflow({
      ...config(),
      digitalHumanAvailability: {
        ready: false,
        errorCode: 'DIGITAL_HUMAN_CDN_HOST_ALLOWLIST_NOT_CONFIGURED',
      },
    })

    await expect(workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      sourceFileIds: [pdfFileId],
      generationType: 'DIGITAL_HUMAN',
    }, {
      idempotencyKey: 'digital-human-missing-cdn',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({
      code: 'DIGITAL_HUMAN_CDN_HOST_ALLOWLIST_NOT_CONFIGURED',
      status: 400,
    })
  })

  it('keeps an automatically sourced fixed type on the dedicated fixed-generation path', async () => {
    state.tx = tx({ files: [...productFileRows, {
      id: '14141414-1414-4414-8414-141414141414',
      uploadId: '15151515-1515-4515-8515-151515151515',
      objectKey: 'products/extra.webp', originalName: 'extra.webp',
      sha256: 'f'.repeat(64), mimeType: 'image/webp', size: 4_096n, kind: 'IMAGE',
    }] })
    const { workflow, createOrReplay } = subject()

    const result = await workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      generationType: 'FACTORY_TOUR',
    }, {
      idempotencyKey: 'factory-tour-fixed-generation',
      signal: new AbortController().signal,
    })

    expect(result.replayed).toBe(false)
    expect(typeof result.body.jobId).toBe('string')
    expect(createOrReplay).not.toHaveBeenCalled()
    expect((state.tx as Tx).productFile.findMany).toHaveBeenCalledWith({
      where: { tenantId, productId, status: 'PARSED', deletedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true, uploadId: true, objectKey: true, originalName: true,
        mimeType: true, size: true, sha256: true, kind: true,
      },
    })
    expect((state.tx as Tx).generationRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        requestSnapshot: expect.objectContaining({
          sourceSelection: 'AUTO_ALL_PARSED',
          request: { productId, sourceFileIds: [imageFileId, secondImageFileId], generationType: 'FACTORY_TOUR' },
          sourceFiles: [
            {
              id: imageFileId, uploadId: imageUploadId, objectKey: 'products/hero.png',
              originalName: 'hero.png', sha256: 'd'.repeat(64), mimeType: 'image/png',
              size: '2048', kind: 'IMAGE',
            },
            {
              id: secondImageFileId, uploadId: '13131313-1313-4313-8313-131313131313',
              objectKey: 'products/detail.jpg', originalName: 'detail.jpg',
              sha256: 'e'.repeat(64), mimeType: 'image/jpeg', size: '3072', kind: 'IMAGE',
            },
          ],
          truthLabel: 'PROVIDER_GENERATED',
        }),
      }),
    })
  })

  it('FACTORY_TOUR freezes selected ProductFiles and current grounded knowledge, and never calls createOrReplay', async () => {
    const { workflow, createOrReplay, enqueue, append, reserveFromCandidates } = subject()
    const currentTx = state.tx as Tx
    const request = {
      productId,
      sourceFileIds: [imageFileId, secondImageFileId],
      generationType: 'FACTORY_TOUR' as const,
    }

    const result = await workflow.createJob({ tenantId, actorId, requestId: jobId }, request, {
      idempotencyKey: 'factory-tour-freeze',
      signal: new AbortController().signal,
    })

    // createJob() mints its own BackgroundJob id internally (independent of context.requestId), so
    // pull the id it actually generated out of the backgroundJob.create call rather than assuming it
    // matches the fixed `jobId` test constant (which is only ever used as requestId/correlationId here).
    expect(createOrReplay).not.toHaveBeenCalled()
    expect(currentTx.backgroundJob.create).toHaveBeenCalledTimes(1)
    const createCall = (currentTx.backgroundJob.create as ReturnType<typeof vi.fn>).mock.calls[0]![0] as {
      data: Record<string, unknown>
    }
    const createdJobId = createCall.data.id as string
    expect(typeof createdJobId).toBe('string')
    expect(result.body.jobId).toBe(createdJobId)
    expect(createCall.data).toMatchObject({
      id: createdJobId,
      tenantId,
      type: 'content.asset.fixed-generation.v1',
      status: 'ACCEPTED',
      requestedById: actorId,
    })
    expect(currentTx.generationRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        backgroundJobId: createdJobId,
        requestSnapshot: expect.objectContaining({
          sourceFiles: [
            {
              id: imageFileId, uploadId: imageUploadId, objectKey: 'products/hero.png',
              originalName: 'hero.png', sha256: 'd'.repeat(64), mimeType: 'image/png',
              size: '2048', kind: 'IMAGE',
            },
            {
              id: secondImageFileId, uploadId: '13131313-1313-4313-8313-131313131313',
              objectKey: 'products/detail.jpg', originalName: 'detail.jpg',
              sha256: 'e'.repeat(64), mimeType: 'image/jpeg', size: '3072', kind: 'IMAGE',
            },
          ],
          knowledgeVersionIds: [knowledgeVersionId],
          evidenceIds: [evidenceId],
          truthLabel: 'PROVIDER_GENERATED',
        }),
      }),
    })
    expect(currentTx.generationInput.createMany).toHaveBeenCalledWith({
      data: [{ tenantId, generationRecordId: expect.any(String), knowledgeVersionId, ordinal: 0 }],
    })
    expect(enqueue).toHaveBeenCalledWith(currentTx, expect.objectContaining({
      tenantId,
      backgroundJobId: createdJobId,
      eventType: 'content.asset.fixed-generation.v1',
    }))
    expect(append).toHaveBeenCalledWith(currentTx, expect.objectContaining({
      name: 'job.accepted',
      aggregateId: createdJobId,
    }))
    expect(reserveFromCandidates).toHaveBeenCalled()
    expect(result.replayed).toBe(false)
  })

  it('DIGITAL_HUMAN does not require a reference image and freezes live inputs as UNVERIFIED', async () => {
    const { workflow, createOrReplay } = subject()
    const currentTx = state.tx as Tx
    const request = {
      productId,
      sourceFileIds: [pdfFileId], // PDF only, no image — PRODUCT_MANUAL/POSTER would reject this
      generationType: 'DIGITAL_HUMAN' as const,
    }

    const result = await workflow.createJob({ tenantId, actorId, requestId: jobId }, request, {
      idempotencyKey: 'digital-human-no-image',
      signal: new AbortController().signal,
    })

    expect(createOrReplay).not.toHaveBeenCalled()
    expect(result.replayed).toBe(false)
    const call = (currentTx.generationRecord.create as ReturnType<typeof vi.fn>).mock.calls[0]![0] as {
      data: { requestSnapshot: { truthLabel: string } }
    }
    expect(call.data.requestSnapshot.truthLabel).toBe('UNVERIFIED')
    expect(call.data.requestSnapshot).toMatchObject({
      sourceFiles: [{
        id: pdfFileId, uploadId: pdfUploadId, objectKey: 'products/manual.pdf',
        originalName: 'manual.pdf', mimeType: 'application/pdf', size: '1024',
        sha256: 'c'.repeat(64), kind: 'DOCUMENT',
      }],
      knowledgeVersionIds: [knowledgeVersionId],
      evidenceIds: [evidenceId],
    })
  })

  it('AUTO DIGITAL_HUMAN freezes every parsed source instead of applying the public max-two limit', async () => {
    const { workflow } = subject()

    await workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      generationType: 'DIGITAL_HUMAN',
    }, {
      idempotencyKey: 'digital-human-auto-all',
      signal: new AbortController().signal,
    })

    expect((state.tx as Tx).generationRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        requestSnapshot: expect.objectContaining({
          sourceSelection: 'AUTO_ALL_PARSED',
          resolvedSourceCount: productFileRows.length,
          request: {
            productId,
            sourceFileIds: productFileRows.map(({ id }) => id),
            generationType: 'DIGITAL_HUMAN',
          },
          sourceFiles: productFileRows.map((file) => ({ ...file, size: String(file.size) })),
          truthLabel: 'UNVERIFIED',
        }),
      }),
    })
  })

  it('rejects FACTORY_TOUR before enqueue when the selected files are not two supported images', async () => {
    const { workflow, enqueue } = subject()

    await expect(workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      sourceFileIds: [pdfFileId, imageFileId],
      generationType: 'FACTORY_TOUR',
    }, {
      idempotencyKey: 'factory-tour-insufficient-images',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'FACTORY_TOUR_IMAGES_REQUIRED', status: 400 })
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('rejects FACTORY_TOUR before enqueue when the Aivo provider is intentionally mock/unconfigured', async () => {
    const { workflow, enqueue } = subject(undefined, 'mock')

    await expect(workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      sourceFileIds: [imageFileId, secondImageFileId],
      generationType: 'FACTORY_TOUR',
    }, {
      idempotencyKey: 'factory-tour-provider-mock',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'FACTORY_TOUR_PROVIDER_NOT_CONFIGURED', status: 503 })
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('allows an HTTP loopback Aivo endpoint only outside production', async () => {
    const development = subject(undefined, 'live', {
      nodeEnv: 'development',
      appEnv: 'development',
      aivoBaseUrl: 'http://127.0.0.1:3101',
    })

    await expect(development.workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      sourceFileIds: [imageFileId, secondImageFileId],
      generationType: 'FACTORY_TOUR',
    }, {
      idempotencyKey: 'factory-tour-loopback-development',
      signal: new AbortController().signal,
    })).resolves.toMatchObject({ replayed: false })
    expect(development.enqueue).toHaveBeenCalledOnce()

    const production = subject(undefined, 'live', {
      nodeEnv: 'production',
      appEnv: 'production',
      aivoBaseUrl: 'http://127.0.0.1:3101',
    })
    await expect(production.workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      sourceFileIds: [imageFileId, secondImageFileId],
      generationType: 'FACTORY_TOUR',
    }, {
      idempotencyKey: 'factory-tour-loopback-production',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'FACTORY_TOUR_PROVIDER_NOT_CONFIGURED', status: 503 })
    expect(production.enqueue).not.toHaveBeenCalled()
  })

  it('still requires at least one grounded KnowledgeVersion for FACTORY_TOUR', async () => {
    state.tx = tx({ evidence: [] })
    const { workflow } = subject()

    const error = await workflow.createJob({ tenantId, actorId, requestId: jobId }, {
      productId,
      sourceFileIds: [imageFileId, secondImageFileId],
      generationType: 'FACTORY_TOUR',
    }, {
      idempotencyKey: 'factory-tour-no-knowledge',
      signal: new AbortController().signal,
    }).catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(ContentAssetWorkflowError)
    expect(error).toMatchObject({ code: 'CONTENT_ASSET_GROUNDED_KNOWLEDGE_REQUIRED' })
  })

  it('replays the same Idempotency-Key without creating a duplicate BackgroundJob', async () => {
    const request = {
      productId,
      sourceFileIds: [imageFileId, secondImageFileId],
      generationType: 'FACTORY_TOUR' as const,
    }
    const sourceFiles = [
      {
        id: imageFileId, uploadId: imageUploadId, objectKey: 'products/hero.png',
        originalName: 'hero.png', sha256: 'd'.repeat(64), mimeType: 'image/png',
        size: '2048', kind: 'IMAGE',
      },
      {
        id: secondImageFileId, uploadId: '13131313-1313-4313-8313-131313131313',
        objectKey: 'products/detail.jpg', originalName: 'detail.jpg',
        sha256: 'e'.repeat(64), mimeType: 'image/jpeg', size: '3072', kind: 'IMAGE',
      },
    ]
    const expectedFingerprint = canonicalValueHash({
      schemaVersion: 'fixed-content-asset-input/2',
      request,
      sourceFiles,
      knowledgeVersionIds: [knowledgeVersionId],
      truthLabel: 'PROVIDER_GENERATED',
      executionProfile: 'factory-tour-aivo-storyboard/1',
    })
    const currentTx = tx()
    currentTx.backgroundJob.findUnique = vi.fn(async () => ({
      id: jobId,
      status: 'ACCEPTED',
      progress: 0,
      errorCode: null,
      result: null,
      createdAt: new Date('2026-08-28T00:00:00.000Z'),
      updatedAt: new Date('2026-08-28T00:00:00.000Z'),
      generationRecord: { requestHash: expectedFingerprint },
    }))
    state.tx = currentTx
    const { workflow, createOrReplay } = subject()

    const result = await workflow.createJob({ tenantId, actorId, requestId: jobId }, request, {
      idempotencyKey: 'factory-tour-replay',
      signal: new AbortController().signal,
    })

    expect(result.replayed).toBe(true)
    expect(result.body.jobId).toBe(jobId)
    expect(currentTx.backgroundJob.create).not.toHaveBeenCalled()
    expect(createOrReplay).not.toHaveBeenCalled()
  })

  it('rejects replay of an Idempotency-Key whose fingerprint no longer matches (409 conflict)', async () => {
    const request = {
      productId,
      sourceFileIds: [imageFileId, secondImageFileId],
      generationType: 'FACTORY_TOUR' as const,
    }
    const currentTx = tx()
    currentTx.backgroundJob.findUnique = vi.fn(async () => ({
      id: jobId,
      status: 'ACCEPTED',
      progress: 0,
      errorCode: null,
      result: null,
      createdAt: new Date('2026-08-28T00:00:00.000Z'),
      updatedAt: new Date('2026-08-28T00:00:00.000Z'),
      generationRecord: { requestHash: 'f'.repeat(64) }, // stale/mismatched fingerprint
    }))
    state.tx = currentTx
    const { workflow } = subject()

    const error = await workflow.createJob({ tenantId, actorId, requestId: jobId }, request, {
      idempotencyKey: 'factory-tour-conflict',
      signal: new AbortController().signal,
    }).catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(ContentAssetWorkflowError)
    expect(error).toMatchObject({ code: 'CONTENT_ASSET_IDEMPOTENCY_CONFLICT', status: 409 })
  })
})
