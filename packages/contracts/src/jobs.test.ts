import { describe, expect, it } from 'vitest'

import { fixedContentAssetJobResultSchema, jobListItemSchema, jobListQuerySchema } from './jobs.js'

const base = {
  generationRecordId: '11111111-1111-4111-8111-111111111111',
  objectKey: 'content-assets/tenant/job/factory-tour.mp4',
  mimeType: 'video/mp4',
  sha256: 'a'.repeat(64),
  byteSize: '24',
  filename: 'factory-tour-aivo.mp4',
}

describe('fixedContentAssetJobResultSchema provider provenance', () => {
  it('accepts a provider-generated FACTORY_TOUR only with normalized Aivo provenance', () => {
    expect(fixedContentAssetJobResultSchema.parse({
      ...base,
      generationType: 'FACTORY_TOUR',
      truthLabel: 'PROVIDER_GENERATED',
      provenance: {
        providerId: 'aivo-public-api',
        operation: 'storyboard',
        operationId: 'aivo-operation-1',
        modelId: 'fal-ai/kling-video/v2.1/master/image-to-video',
        profileVersion: 'factory-tour-aivo-storyboard/1',
        requestFingerprint: 'b'.repeat(64),
        requestKeyHash: 'c'.repeat(64),
        generationParameters: { aspectRatio: '16:9', duration: 8 },
      },
      media: { durationMs: 8_040, width: 160, height: 90, codec: 'h264' },
    })).toMatchObject({ truthLabel: 'PROVIDER_GENERATED' })
  })

  it('rejects a provider-generated label without its evidence and rejects provider provenance on DIGITAL_HUMAN', () => {
    expect(fixedContentAssetJobResultSchema.safeParse({
      ...base, generationType: 'FACTORY_TOUR', truthLabel: 'PROVIDER_GENERATED',
    }).success).toBe(false)
    expect(fixedContentAssetJobResultSchema.safeParse({
      ...base,
      generationType: 'DIGITAL_HUMAN',
      truthLabel: 'OFFLINE_FIXTURE',
      provenance: {
        providerId: 'aivo-public-api', operation: 'storyboard', operationId: 'wrong', modelId: 'wrong',
        profileVersion: 'wrong', requestFingerprint: 'b'.repeat(64), requestKeyHash: 'c'.repeat(64),
        generationParameters: { aspectRatio: '16:9', duration: 8 },
      },
      media: { durationMs: 8_040, width: 160, height: 90, codec: 'h264' },
    }).success).toBe(false)
  })

  it('keeps the accepted DIGITAL_HUMAN fixture result valid without provider provenance', () => {
    expect(fixedContentAssetJobResultSchema.parse({
      ...base,
      generationType: 'DIGITAL_HUMAN',
      truthLabel: 'OFFLINE_FIXTURE',
      filename: 'spokesperson-360-argb-aio-v2.mp4',
    })).not.toHaveProperty('provenance')
  })
})

describe('job list read contract', () => {
  it('bounds recent reads to fifty and excludes unsafe payload fields', () => {
    expect(jobListQuerySchema.safeParse({ limit: 51 }).success).toBe(false)
    expect(jobListQuerySchema.parse({ limit: '50' })).toEqual({ limit: 50 })
    expect(jobListItemSchema.safeParse({
      id: '11111111-1111-4111-8111-111111111111', type: 'product.parse.v1', status: 'RUNNING', progress: 10,
      errorCode: null, createdAt: '2026-09-08T10:00:00.000Z', updatedAt: '2026-09-08T10:00:00.000Z',
      productId: null, productName: null, productFileId: null, sourceFileName: null, assetId: null, input: { secret: true },
    }).success).toBe(false)
    expect(jobListItemSchema.parse({
      id: '11111111-1111-4111-8111-111111111111', type: 'product.parse.v1', status: 'SUCCEEDED', progress: 100,
      errorCode: null, createdAt: '2026-09-08T10:00:00.000Z', updatedAt: '2026-09-08T10:01:00.000Z',
      productId: '22222222-2222-4222-8222-222222222222', productName: '智能传感器',
      productFileId: '33333333-3333-4333-8333-333333333333', sourceFileName: 'manual.pdf', assetId: null,
    })).toMatchObject({ productName: '智能传感器', sourceFileName: 'manual.pdf' })
  })
})
