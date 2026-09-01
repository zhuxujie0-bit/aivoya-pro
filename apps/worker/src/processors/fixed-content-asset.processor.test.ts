import { createHash, randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import type { FixedContentAssetObjectStorePort } from '../content-assets/fixed/index.js'
import { FixedContentAssetProcessor } from './fixed-content-asset.processor.js'
import type { ProcessorContext } from './job-processor.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const jobId = '22222222-2222-4222-8222-222222222222'
const generationRecordId = '33333333-3333-4333-8333-333333333333'
const productId = '55555555-5555-4555-8555-555555555555'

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

function generationRow(generationType: 'FACTORY_TOUR' | 'DIGITAL_HUMAN') {
  return {
    id: generationRecordId,
    requestSnapshot: {
      schemaVersion: 'content-asset-generation-request/1',
      request: { productId, sourceFileIds: [randomUUID()], generationType },
      truthLabel: 'OFFLINE_FIXTURE',
    },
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

function subject(objects: FixedContentAssetObjectStorePort, generation: unknown = generationRow('FACTORY_TOUR')) {
  const tx = { generationRecord: { findFirst: vi.fn(async () => generation) } }
  const processor = new FixedContentAssetProcessor({
    objects,
    runTransaction: async (_ctx, callback) => callback(tx as never),
  })
  return { processor, tx }
}

describe('FixedContentAssetProcessor', () => {
  it('resolves FACTORY_TOUR to the OFFLINE_FIXTURE, writes it, and returns a verified descriptor', async () => {
    const objects = fakeObjectStore()
    const { processor, tx } = subject(objects, generationRow('FACTORY_TOUR'))

    const result = await processor.execute({ generationRecordId }, context())

    expect(tx.generationRecord.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId, id: generationRecordId, backgroundJobId: jobId },
    }))
    expect(result.type).toBe('content.asset.fixed-generation.v1')
    expect(result.payload.generationType).toBe('FACTORY_TOUR')
    expect(result.payload.truthLabel).toBe('OFFLINE_FIXTURE')
    expect(result.payload.mimeType).toBe('video/mp4')
    expect(result.payload.sha256).toMatch(/^[a-f0-9]{64}$/u)
    expect(Number(result.payload.byteSize)).toBeGreaterThan(0)
    expect(objects.put).toHaveBeenCalledTimes(1)
    expect(objects.get).toHaveBeenCalledTimes(1)
  })

  it('resolves DIGITAL_HUMAN to the accepted build-v2 replay, never labeling it LIVE', async () => {
    const objects = fakeObjectStore()
    const { processor } = subject(objects, generationRow('DIGITAL_HUMAN'))

    const result = await processor.execute({ generationRecordId }, context())

    expect(result.payload.generationType).toBe('DIGITAL_HUMAN')
    expect(result.payload.truthLabel).toBe('OFFLINE_FIXTURE')
    expect(result.payload.truthLabel).not.toBe('LIVE')
    // The module refuses to serve anything but the exact human-reviewed cut (see
    // content-assets/modules/digital-human/), so the descriptor must match its byte identity.
    expect(result.payload.filename).toBe('spokesperson-360-argb-aio-v2.mp4')
    expect(result.payload.byteSize).toBe('13092116')
    expect(result.payload.sha256).toBe('7ce33aac6ebbaf388b106eff0e73fe9de61467110c716cde2dd5faae51fc721c')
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
