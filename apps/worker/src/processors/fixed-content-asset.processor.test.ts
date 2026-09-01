import { createHash, randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import type { FixedContentAssetObjectStorePort } from '../content-assets/fixed/index.js'
import { createDigitalHumanModule } from '../content-assets/modules/digital-human/index.js'
import { HeyGenV3ProviderError } from '../content-assets/modules/digital-human/heygen-v3.js'
import { DigitalHumanLiveGenerationError } from '../content-assets/modules/digital-human/live-core.js'
import { FixedContentAssetProcessor } from './fixed-content-asset.processor.js'
import { JobBlockedError } from './job-errors.js'
import type { ProcessorContext } from './job-processor.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const jobId = '22222222-2222-4222-8222-222222222222'
const generationRecordId = '33333333-3333-4333-8333-333333333333'
const productId = '55555555-5555-4555-8555-555555555555'
const sourceFileId = '66666666-6666-4666-8666-666666666666'
const uploadId = '77777777-7777-4777-8777-777777777777'
const knowledgeVersionId = '88888888-8888-4888-8888-888888888888'
const evidenceId = '99999999-9999-4999-8999-999999999999'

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
    backgroundJob: { requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
    inputs: [{ knowledgeVersionId, ordinal: 0 }],
    requestSnapshot: {
      schemaVersion: 'content-asset-generation-request/1',
      request: { productId, sourceFileIds: [sourceFileId], generationType },
      sourceFiles: [{
        id: sourceFileId, uploadId, objectKey: 'products/manual.pdf', originalName: 'manual.pdf',
        mimeType: 'application/pdf', size: '1024', sha256: 'a'.repeat(64), kind: 'DOCUMENT',
      }],
      knowledgeVersionIds: [knowledgeVersionId],
      evidenceIds: [evidenceId],
      truthLabel: generationType === 'DIGITAL_HUMAN' ? 'UNVERIFIED' : 'OFFLINE_FIXTURE',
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
      return { objectKey, storageProvider: 's3-compatible' as const }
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
  digitalOverrides: Readonly<{
    generate?: ReturnType<typeof vi.fn>
    loadRecovery?: ReturnType<typeof vi.fn>
  }> = {},
) {
  const tx = { generationRecord: { findFirst: vi.fn(async () => generation) } }
  const generate = digitalOverrides.generate ?? vi.fn(async () => ({
    bytes: new Uint8Array([0, 1, 2, 3]), mimeType: 'video/mp4' as const,
    filename: 'digital-human.mp4', videoId: 'video-123', provenance: liveProvenance(),
  }))
  const loadRecovery = digitalOverrides.loadRecovery ?? vi.fn(async () => null)
  const processor = new FixedContentAssetProcessor({
    objects,
    runTransaction: async (_ctx, callback) => callback(tx as never),
    digitalHuman: {
      module: createDigitalHumanModule({ generate }),
      recovery: { load: loadRecovery },
    },
  })
  return { processor, tx, generate, loadRecovery }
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

  it('routes DIGITAL_HUMAN only to live generation with frozen Knowledge and no fixture fallback', async () => {
    const objects = fakeObjectStore()
    const { processor, generate, loadRecovery } = subject(objects, generationRow('DIGITAL_HUMAN'))

    const result = await processor.execute({ generationRecordId }, context())

    expect(result.payload.generationType).toBe('DIGITAL_HUMAN')
    expect(result.payload.truthLabel).toBe('PROVIDER_GENERATED')
    expect(result.payload).toMatchObject({
      videoId: 'video-123', storageProvider: 's3-compatible', provenance: liveProvenance(),
    })
    expect(loadRecovery).toHaveBeenCalledWith({
      tenantId, generationRecordId, backgroundJobId: jobId, jobGeneration: 0,
    })
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({
      tenantId, productId, requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      executionBinding: { jobId, generationRecordId, generation: 0 },
      attemptNumber: 1,
      knowledgeVersionIds: [knowledgeVersionId], evidenceIds: [evidenceId],
    }))
    expect(result.payload.objectKey).toContain('/live/digital-human/')
    expect(result.payload.filename).toBe('digital-human.mp4')
    expect(result.payload.byteSize).toBe('4')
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

  it('refuses a snapshot whose frozen Knowledge ids drift from canonical GenerationInput rows', async () => {
    const generation = {
      ...generationRow('DIGITAL_HUMAN'),
      inputs: [{ knowledgeVersionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', ordinal: 0 }],
    }
    const { processor, generate } = subject(fakeObjectStore(), generation)

    await expect(processor.execute({ generationRecordId }, context())).rejects.toMatchObject({
      code: 'CONTENT_ASSET_GENERATION_STATE_INVALID', retryable: false,
    })
    expect(generate).not.toHaveBeenCalled()
  })

  it('the returned sha256 is the real sha256 of the bytes written, not a placeholder', async () => {
    const objects = fakeObjectStore()
    const { processor } = subject(objects, generationRow('FACTORY_TOUR'))

    const result = await processor.execute({ generationRecordId }, context())
    const putCall = (objects.put as ReturnType<typeof vi.fn>).mock.calls[0]![0]
    const expected = createHash('sha256').update(putCall.content).digest('hex')

    expect(result.payload.sha256).toBe(expected)
  })

  it('resumes a recorded video on a later attempt without creating a new live submission', async () => {
    const recovery = recoveryState()
    const generate = vi.fn(async (input: { resume?: unknown }) => {
      expect(input.resume).toEqual(recovery)
      return {
        bytes: new Uint8Array([4, 5, 6]), mimeType: 'video/mp4' as const,
        filename: 'digital-human.mp4', videoId: 'video-123', provenance: liveProvenance(),
      }
    })
    const { processor } = subject(fakeObjectStore(), generationRow('DIGITAL_HUMAN'), {
      generate, loadRecovery: vi.fn(async () => recovery),
    })

    const retryContext = { ...context(), attemptNumber: 2 }
    await expect(processor.execute({ generationRecordId }, retryContext)).resolves.toMatchObject({
      payload: { truthLabel: 'PROVIDER_GENERATED', videoId: 'video-123' },
    })
    expect(generate).toHaveBeenCalledOnce()
  })

  it('retries a transient failure before video submission without writing output bytes', async () => {
    const objects = fakeObjectStore()
    const { processor } = subject(objects, generationRow('DIGITAL_HUMAN'), {
      generate: vi.fn(async () => {
        throw new HeyGenV3ProviderError('HEYGEN_UNAVAILABLE', 'speech', true)
      }),
    })

    await expect(processor.execute({ generationRecordId }, context())).rejects.toMatchObject({
      code: 'HEYGEN_UNAVAILABLE', retryable: true,
    })
    expect(objects.put).not.toHaveBeenCalled()
  })

  it('blocks manual reconciliation after submit-unknown and never writes an object', async () => {
    const objects = fakeObjectStore()
    const { processor } = subject(objects, generationRow('DIGITAL_HUMAN'), {
      generate: vi.fn(async () => {
        throw new HeyGenV3ProviderError('HEYGEN_SUBMISSION_UNKNOWN', 'video_submit', false)
      }),
    })

    await expect(processor.execute({ generationRecordId }, context())).rejects.toBeInstanceOf(JobBlockedError)
    await expect(processor.execute({ generationRecordId }, context())).rejects.toMatchObject({
      code: 'HEYGEN_SUBMISSION_UNKNOWN', blocked: true,
    })
    expect(objects.put).not.toHaveBeenCalled()
  })

  it('blocks after recovery-record failure and preserves the safe submitted video identity', async () => {
    const objects = fakeObjectStore()
    const { processor } = subject(objects, generationRow('DIGITAL_HUMAN'), {
      generate: vi.fn(async () => {
        throw new DigitalHumanLiveGenerationError(
          'DIGITAL_HUMAN_RECOVERY_RECORD_FAILED', false, recoveryState(),
        )
      }),
    })

    const error = await processor.execute({ generationRecordId }, context()).catch((caught: unknown) => caught)
    expect(error).toMatchObject({
      code: 'DIGITAL_HUMAN_RECOVERY_RECORD_FAILED', blocked: true,
      message: expect.stringContaining('video_id=video-123'),
    })
    expect(String(error)).toContain(`job_id=${jobId}`)
    expect(objects.put).not.toHaveBeenCalled()
  })

  it.each([
    ['DIGITAL_HUMAN_PROVIDER_ERROR', 'poll retry'],
    ['DIGITAL_HUMAN_DOWNLOAD_ERROR', 'download retry'],
  ] as const)('keeps recorded video %s retryable for durable resume (%s)', async (code) => {
    const { processor } = subject(fakeObjectStore(), generationRow('DIGITAL_HUMAN'), {
      generate: vi.fn(async () => { throw new DigitalHumanLiveGenerationError(code, true, recoveryState()) }),
      loadRecovery: vi.fn(async () => recoveryState()),
    })

    await expect(processor.execute({ generationRecordId }, context())).rejects.toMatchObject({
      code, retryable: true,
    })
  })
})

function recoveryState() {
  return {
    schemaVersion: 'digital-human-recovery/1' as const,
    tenantId, productId, requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    executionBinding: { jobId, generationRecordId, generation: 0 },
    submittedAttemptNumber: 1, videoId: 'video-123', provenance: liveProvenance(),
  }
}

function liveProvenance() {
  return {
    schemaVersion: 'digital-human-live-provenance/1' as const,
    knowledge: [{
      entryId: 'entry-one', versionId: knowledgeVersionId, versionNumber: 1,
      confidence: 90, origin: 'AI_EXTRACTED', evidenceIds: [evidenceId], contentSha256: 'b'.repeat(64),
    }],
    script: {
      text: 'Grounded script.', wordCount: 127, scriptSha256: 'c'.repeat(64),
      knowledgeVersionIds: [knowledgeVersionId],
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' },
      profileVersion: 'digital-human-script/en-grounded/2' as const,
      promptFingerprint: 'd'.repeat(64), tokenUsage: { inputTokens: 10, outputTokens: 5 },
      sentences: [{
        text: 'Grounded script.', knowledgeVersionIds: [knowledgeVersionId],
        supportingSpan: 'Grounded script.', supportingSpanSha256: 'e'.repeat(64),
      }],
    },
    speech: {
      providerId: 'heygen', apiVersion: 'v3', modelId: null,
      profileVersion: 'heygen-voice-speech/1', voiceId: 'voice-01', audioUrlSha256: 'f'.repeat(64),
    },
    render: {
      providerId: 'heygen', apiVersion: 'v3', modelId: null,
      profileVersion: 'heygen-image-avatar/1', videoId: 'video-123',
      avatarImageUrl: 'https://assets.example/avatar.png', aspectRatio: '16:9' as const,
      resolution: '720p' as const,
    },
  }
}
