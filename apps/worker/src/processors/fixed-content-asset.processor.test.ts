import { createHash } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import type { FixedContentAssetObjectStorePort } from '../content-assets/fixed/index.js'
import { digitalHumanModule } from '../content-assets/modules/digital-human/index.js'
import type {
  ContentAssetFixedGenerationInput,
  ContentAssetFixedModule,
} from '../content-assets/modules/types.js'
import { FixedContentAssetProcessor } from './fixed-content-asset.processor.js'
import type { ProcessorContext } from './job-processor.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const jobId = '22222222-2222-4222-8222-222222222222'
const generationRecordId = '33333333-3333-4333-8333-333333333333'
const productId = '55555555-5555-4555-8555-555555555555'
const sourceFileA = '66666666-6666-4666-8666-666666666666'
const sourceFileB = '77777777-7777-4777-8777-777777777777'
const sourceFiles = [
  { id: sourceFileA, objectKey: 'products/front.png', mimeType: 'image/png', sha256: 'a'.repeat(64) },
  { id: sourceFileB, objectKey: 'products/line.jpg', mimeType: 'image/jpeg', sha256: 'b'.repeat(64) },
]

function context(): ProcessorContext {
  return {
    tenantId,
    jobId,
    generation: 0,
    attemptNumber: 1,
    maxAttempts: 3,
    signal: new AbortController().signal,
    reportProgress: vi.fn(async () => undefined),
  }
}

function generationRow(
  generationType: 'FACTORY_TOUR' | 'DIGITAL_HUMAN',
  operation: null | Readonly<{
    operationId: string
    requestFingerprint: string
    requestKeyHash: string
    profileVersion: string
  }> = null,
) {
  return {
    id: generationRecordId,
    startedAt: new Date('2026-09-01T08:00:00.000Z'),
    providerKey: generationType === 'FACTORY_TOUR' ? 'aivo-public-api' : 'local-offline-fixture',
    model: generationType === 'FACTORY_TOUR' ? 'factory-tour-aivo-storyboard/1' : 'digital-human-accepted-v2',
    providerOperationId: operation?.operationId ?? null,
    providerRequestFingerprint: operation?.requestFingerprint ?? null,
    providerRequestKeyHash: operation?.requestKeyHash ?? null,
    providerProfileVersion: operation?.profileVersion ?? null,
    requestSnapshot: {
      schemaVersion: 'content-asset-generation-request/1',
      request: {
        productId,
        sourceFileIds: generationType === 'FACTORY_TOUR' ? [sourceFileA, sourceFileB] : [sourceFileA],
        generationType,
      },
      truthLabel: generationType === 'FACTORY_TOUR' ? 'PROVIDER_GENERATED' : 'OFFLINE_FIXTURE',
    },
  }
}

function factoryTourModule(
  generate: (input: ContentAssetFixedGenerationInput) => ReturnType<ContentAssetFixedModule['generate']>,
): ContentAssetFixedModule {
  return {
    contentType: 'FACTORY_TOUR',
    assetKind: 'VIDEO',
    jobType: 'content.asset.fixed-generation.v1',
    isFixedFixture: false,
    artifactKey: 'factory-tour.mp4',
    changeNote: 'Provider-generated Aivo storyboard factory tour',
    titleFor: () => '工厂巡礼',
    generate,
  }
}

function providerOutput() {
  return {
    bytes: new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]),
    mimeType: 'video/mp4',
    filename: 'factory-tour-aivo.mp4',
    truthLabel: 'PROVIDER_GENERATED' as const,
    provenance: {
      providerId: 'aivo-public-api' as const,
      operation: 'storyboard' as const,
      operationId: 'aivo-operation-1',
      modelId: 'model-1',
      profileVersion: 'factory-tour-aivo-storyboard/1',
      requestFingerprint: 'c'.repeat(64),
      requestKeyHash: 'd'.repeat(64),
      generationParameters: { aspectRatio: '16:9' as const, duration: 8 as const },
    },
    media: { durationMs: 8_040, width: 160, height: 90, codec: 'h264' },
  }
}

/** In-memory fake standing in for the S3/MinIO adapter — put() stores bytes keyed by objectKey, get() returns them. */
function fakeObjectStore(overrides: Partial<FixedContentAssetObjectStorePort> = {}): FixedContentAssetObjectStorePort {
  const stored = new Map<string, Uint8Array>()
  return {
    put: vi.fn(async ({ tenantId: t, jobId: j, artifactKey, content }) => {
      const objectKey = `content-assets/${t}/${j}/${artifactKey}`
      stored.set(objectKey, content)
      return { objectKey }
    }),
    get: vi.fn(async ({ objectKey }) => {
      const bytes = stored.get(objectKey)
      if (!bytes) throw new Error('CONTENT_ASSET_OBJECT_MISSING')
      return bytes
    }),
    ...overrides,
  }
}

function subject(
  objects: FixedContentAssetObjectStorePort,
  generation: unknown = generationRow('FACTORY_TOUR'),
  factoryModule: ContentAssetFixedModule = factoryTourModule(async () => providerOutput()),
) {
  const tx = {
    generationRecord: {
      findFirst: vi.fn(async () => generation),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    productFile: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: readonly string[] } } }) =>
        sourceFiles.filter(({ id }) => where.id.in.includes(id))),
    },
  }
  const processor = new FixedContentAssetProcessor({
    objects,
    moduleFor: (type) => type === 'FACTORY_TOUR' ? factoryModule : digitalHumanModule,
    runTransaction: async (_ctx, callback) => callback(tx as never),
  })
  return { processor, tx }
}

describe('FixedContentAssetProcessor', () => {
  it('loads tenant-authorized ProductFiles, durably records Aivo operation identity, and returns provider provenance', async () => {
    const objects = fakeObjectStore()
    const generate = vi.fn(async (input: ContentAssetFixedGenerationInput) => {
      await input.persistProviderOperation({
        operationId: 'aivo-operation-1',
        requestFingerprint: 'c'.repeat(64),
        requestKeyHash: 'd'.repeat(64),
        profileVersion: 'factory-tour-aivo-storyboard/1',
      })
      return providerOutput()
    })
    const { processor, tx } = subject(objects, generationRow('FACTORY_TOUR'), factoryTourModule(generate))

    const result = await processor.execute({ generationRecordId }, context())

    expect(tx.generationRecord.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId, id: generationRecordId, backgroundJobId: jobId },
    }))
    expect(tx.productFile.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        tenantId,
        productId,
        id: { in: [sourceFileA, sourceFileB] },
        status: 'PARSED',
        deletedAt: null,
      }),
    }))
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({
      tenantId,
      productId,
      jobId,
      generationRecordId,
      sourceSigningDate: new Date('2026-09-01T08:00:00.000Z'),
      sourceFiles,
      operationCheckpoint: null,
    }))
    expect(tx.generationRecord.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId,
        id: generationRecordId,
        status: 'RUNNING',
        providerOperationId: null,
      },
      data: {
        providerOperationId: 'aivo-operation-1',
        providerRequestFingerprint: 'c'.repeat(64),
        providerRequestKeyHash: 'd'.repeat(64),
        providerProfileVersion: 'factory-tour-aivo-storyboard/1',
      },
    })
    expect(result.type).toBe('content.asset.fixed-generation.v1')
    expect(result.payload.generationType).toBe('FACTORY_TOUR')
    expect(result.payload.truthLabel).toBe('PROVIDER_GENERATED')
    expect(result.payload.provenance).toEqual(providerOutput().provenance)
    expect(result.payload.mimeType).toBe('video/mp4')
    expect(result.payload.sha256).toMatch(/^[a-f0-9]{64}$/u)
    expect(Number(result.payload.byteSize)).toBeGreaterThan(0)
    expect(objects.put).toHaveBeenCalledTimes(1)
    expect(objects.get).toHaveBeenCalledTimes(1)
  })

  it('passes a durable Aivo operation checkpoint to the module and never rewrites it during recovery', async () => {
    const checkpoint = {
      operationId: 'aivo-operation-1',
      requestFingerprint: 'c'.repeat(64),
      requestKeyHash: 'd'.repeat(64),
      profileVersion: 'factory-tour-aivo-storyboard/1',
    }
    const generate = vi.fn(async (input: ContentAssetFixedGenerationInput) => {
      expect(input.operationCheckpoint).toEqual(checkpoint)
      return providerOutput()
    })
    const { processor, tx } = subject(
      fakeObjectStore(),
      generationRow('FACTORY_TOUR', checkpoint),
      factoryTourModule(generate),
    )

    await processor.execute({ generationRecordId }, context())

    expect(generate).toHaveBeenCalledTimes(1)
    expect(tx.generationRecord.updateMany).not.toHaveBeenCalled()
  })

  it('fails closed when durable FACTORY_TOUR provider identity is corrupt', async () => {
    const wrongProvider = { ...generationRow('FACTORY_TOUR'), providerKey: 'local-offline-fixture' }
    await expect(subject(fakeObjectStore(), wrongProvider).processor.execute({ generationRecordId }, context()))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_PROVIDER_OPERATION_INVALID' })
  })

  it('resolves DIGITAL_HUMAN to the accepted build-v2 replay, never labeling it LIVE', async () => {
    const objects = fakeObjectStore()
    const { processor, tx } = subject(objects, generationRow('DIGITAL_HUMAN'))

    const result = await processor.execute({ generationRecordId }, context())

    expect(result.payload.generationType).toBe('DIGITAL_HUMAN')
    expect(result.payload.truthLabel).toBe('OFFLINE_FIXTURE')
    expect(result.payload.truthLabel).not.toBe('LIVE')
    // The module refuses to serve anything but the exact human-reviewed cut (see
    // content-assets/modules/digital-human/), so the descriptor must match its byte identity.
    expect(result.payload.filename).toBe('spokesperson-360-argb-aio-v2.mp4')
    expect(result.payload.byteSize).toBe('13092116')
    expect(result.payload.sha256).toBe('7ce33aac6ebbaf388b106eff0e73fe9de61467110c716cde2dd5faae51fc721c')
    expect(tx.productFile.findMany).not.toHaveBeenCalled()
  })

  it('fails closed when the object read back does not match what was written (integrity check before returning)', async () => {
    const objects = fakeObjectStore({
      get: vi.fn(async () => new Uint8Array([1, 2, 3])), // deliberately wrong bytes
    })
    const { processor } = subject(objects, generationRow('FACTORY_TOUR'))

    await expect(processor.execute({ generationRecordId }, context()))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_OBJECT_INTEGRITY_FAILED' })
  })

  it('rejects an input that does not match fixedContentAssetJobInputSchema', async () => {
    const objects = fakeObjectStore()
    const { processor } = subject(objects)

    await expect(processor.execute({ generationRecordId: 'not-a-uuid' }, context())).rejects.toThrow()
  })

  it('fails closed when no GenerationRecord is found for this tenant/job', async () => {
    const objects = fakeObjectStore()
    const { processor } = subject(objects, null)

    await expect(processor.execute({ generationRecordId }, context()))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_GENERATION_NOT_FOUND' })
  })

  it('the returned sha256 is the real sha256 of the bytes written, not a placeholder', async () => {
    const objects = fakeObjectStore()
    const { processor } = subject(objects, generationRow('DIGITAL_HUMAN'))

    const result = await processor.execute({ generationRecordId }, context())
    const putCall = (objects.put as ReturnType<typeof vi.fn>).mock.calls[0]![0]
    const expected = createHash('sha256').update(putCall.content).digest('hex')

    expect(result.payload.sha256).toBe(expected)
  })
})
