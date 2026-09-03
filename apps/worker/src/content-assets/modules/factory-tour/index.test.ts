import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  AIVO_FACTORY_TOUR_PROFILE_VERSION,
  createAivoFactoryTourModule,
  type AivoStoryboardVideoProvider,
  type FactoryTourProviderOperationCheckpoint,
} from './index.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const productId = '22222222-2222-4222-8222-222222222222'
const jobId = '33333333-3333-4333-8333-333333333333'
const generationRecordId = '44444444-4444-4444-8444-444444444444'
const signal = new AbortController().signal
const sourceFiles = [
  { id: '55555555-5555-4555-8555-555555555555', objectKey: 'products/front.png', mimeType: 'image/png', sha256: 'a'.repeat(64) },
  { id: '66666666-6666-4666-8666-666666666666', objectKey: 'products/line.jpg', mimeType: 'image/jpeg', sha256: 'b'.repeat(64) },
]

function provider(): AivoStoryboardVideoProvider & {
  submit: ReturnType<typeof vi.fn>
  poll: ReturnType<typeof vi.fn>
  download: ReturnType<typeof vi.fn>
} {
  return {
    submit: vi.fn(async () => ({ operationId: 'aivo-operation-1' })),
    poll: vi.fn(async () => ({
      outputUrl: 'https://fal.media/factory-tour.mp4',
      mimeType: 'video/mp4' as const,
      modelId: 'fal-ai/kling-video/v2.1/master/image-to-video',
      generationParameters: { aspectRatio: '16:9' as const, duration: 8 as const },
    })),
    download: vi.fn(async () => ({
      bytes: new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]),
      mimeType: 'video/mp4' as const,
    })),
  }
}

const inspectOutput = vi.fn(async () => ({
  durationMs: 8_040,
  width: 160,
  height: 90,
  codec: 'h264',
}))

function execution(overrides: Partial<{
  operationCheckpoint: FactoryTourProviderOperationCheckpoint | null
  persistProviderOperation: (checkpoint: FactoryTourProviderOperationCheckpoint) => Promise<FactoryTourProviderOperationCheckpoint>
}> = {}) {
  return {
    tenantId,
    productId,
    jobId,
    generationRecordId,
    sourceSigningDate: new Date('2026-09-01T08:00:00.000Z'),
    sourceFiles,
    operationCheckpoint: null,
    persistProviderOperation: vi.fn(async (checkpoint) => checkpoint),
    signal,
    ...overrides,
  }
}

describe('Aivo FACTORY_TOUR module', () => {
  beforeEach(() => vi.clearAllMocks())
  it('signs tenant-authorized source objects, persists submit before polling, and returns provider provenance', async () => {
    const aivo = provider()
    const signSource = vi.fn(async ({ objectKey }: { objectKey: string }) => ({
      url: `https://media.example.com/${objectKey}?signed=1`,
    }))
    const module = createAivoFactoryTourModule({ provider: aivo, signSource, inspectOutput })
    const input = execution()

    const output = await module.generate(input)

    expect(module.isFixedFixture).toBe(false)
    expect(signSource).toHaveBeenCalledTimes(2)
    expect(aivo.submit).toHaveBeenCalledTimes(1)
    expect(input.persistProviderOperation).toHaveBeenCalledTimes(1)
    expect(aivo.poll).toHaveBeenCalledWith({ workspaceId: tenantId, operationId: 'aivo-operation-1', signal })
    expect(output).toMatchObject({
      mimeType: 'video/mp4',
      filename: 'factory-tour-aivo.mp4',
      truthLabel: 'PROVIDER_GENERATED',
      provenance: {
        providerId: 'aivo-public-api',
        operation: 'storyboard',
        operationId: 'aivo-operation-1',
        modelId: 'fal-ai/kling-video/v2.1/master/image-to-video',
        profileVersion: AIVO_FACTORY_TOUR_PROFILE_VERSION,
        requestFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u),
        requestKeyHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        generationParameters: { aspectRatio: '16:9', duration: 8 },
      },
      media: { durationMs: 8_040, width: 160, height: 90, codec: 'h264' },
    })
    expect(aivo.submit).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: tenantId,
      imageUrls: [
        'https://media.example.com/products/front.png?signed=1',
        'https://media.example.com/products/line.jpg?signed=1',
      ],
      aspectRatio: '16:9',
      duration: 8,
      model: 'auto',
      idempotencyKey: expect.stringMatching(/^aivoya-ft-[a-f0-9]{64}$/u),
      metadata: {
        profileVersion: AIVO_FACTORY_TOUR_PROFILE_VERSION,
        requestFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u),
      },
    }))
  })

  it('recovers a persisted Aivo operation without another paid submit', async () => {
    const firstProvider = provider()
    const signSource = vi.fn(async ({ objectKey }: { objectKey: string }) => ({
      url: `https://media.example.com/${objectKey}?signed=stable`,
    }))
    const firstModule = createAivoFactoryTourModule({ provider: firstProvider, signSource, inspectOutput })
    let checkpoint: FactoryTourProviderOperationCheckpoint | null = null
    await firstModule.generate(execution({
      persistProviderOperation: async (value) => {
        checkpoint = value
        return value
      },
    }))
    expect(checkpoint).not.toBeNull()

    const recoveredProvider = provider()
    const recoveredModule = createAivoFactoryTourModule({ provider: recoveredProvider, signSource, inspectOutput })
    const output = await recoveredModule.generate(execution({
      operationCheckpoint: checkpoint,
      persistProviderOperation: async () => { throw new Error('must not persist twice') },
    }))

    expect(recoveredProvider.submit).not.toHaveBeenCalled()
    expect(recoveredProvider.poll).toHaveBeenCalledWith({
      workspaceId: tenantId, operationId: 'aivo-operation-1', signal,
    })
    expect(output.provenance?.operationId).toBe('aivo-operation-1')
    expect(signSource).toHaveBeenCalledTimes(2)
  })

  it('fails closed when a durable operation checkpoint belongs to a different request', async () => {
    const aivo = provider()
    const module = createAivoFactoryTourModule({
      provider: aivo,
      signSource: async ({ objectKey }) => ({ url: `https://media.example.com/${objectKey}?signed=1` }),
      inspectOutput,
    })

    await expect(module.generate(execution({
      operationCheckpoint: {
        operationId: 'aivo-operation-1',
        requestFingerprint: 'f'.repeat(64),
        requestKeyHash: 'e'.repeat(64),
        profileVersion: AIVO_FACTORY_TOUR_PROFILE_VERSION,
      },
    }))).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_OPERATION_CONFLICT', retryable: false })
    expect(aivo.submit).not.toHaveBeenCalled()
    expect(aivo.poll).not.toHaveBeenCalled()
  })

  it('rejects provider generation parameters that disagree with the fixed 8s 16:9 profile', async () => {
    const aivo = provider()
    aivo.poll.mockResolvedValueOnce({
      outputUrl: 'https://fal.media/factory-tour.mp4',
      mimeType: 'video/mp4',
      modelId: 'model-1',
      generationParameters: { aspectRatio: '9:16', duration: 4 },
    })
    const module = createAivoFactoryTourModule({
      provider: aivo,
      signSource: async ({ objectKey }) => ({ url: `https://media.example.com/${objectKey}?signed=1` }),
      inspectOutput,
    })

    await expect(module.generate(execution())).rejects.toMatchObject({
      code: 'AIVO_FACTORY_TOUR_PROVIDER_PARAMETERS_MISMATCH', retryable: false,
    })
    expect(aivo.download).not.toHaveBeenCalled()
    expect(inspectOutput).not.toHaveBeenCalled()
  })
})
