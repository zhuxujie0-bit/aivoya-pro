import { expect, test } from 'vitest'

import type { UploadView } from '@aivoya/contracts'

const sourceA = '11111111-1111-4111-8111-111111111111'
const sourceB = '22222222-2222-4222-8222-222222222222'
const sourceC = '33333333-3333-4333-8333-333333333333'
const shaA = 'a'.repeat(64)

function upload(overrides: Partial<UploadView> & Pick<UploadView, 'id'>): UploadView {
  return {
    id: overrides.id,
    originalName: `${overrides.id}.jpeg`,
    declaredMimeType: 'image/jpeg',
    detectedMimeType: 'image/jpeg',
    declaredSize: '1024',
    verifiedSize: '1024',
    sha256: 'b'.repeat(64),
    status: 'COMPLETED',
    partSize: '5242880',
    partCount: 1,
    expiresAt: '2026-08-25T00:00:00.000Z',
    completedAt: '2026-08-24T00:00:00.000Z',
    createdAt: '2026-08-24T00:00:00.000Z',
    ...overrides,
  }
}

test('accepts a valid completed image while rejecting duplicate and incomplete members independently', async () => {
  const { admitContentAssetImageBatch } = await import('./content-asset-image-batch.js')

  const result = admitContentAssetImageBatch([
    upload({ id: sourceA, sha256: shaA }),
    upload({ id: sourceB, sha256: shaA }),
    upload({ id: sourceC, status: 'ABORTED', sha256: null, verifiedSize: null, completedAt: null }),
  ])

  expect(result.accepted.map(({ sourceId }) => sourceId)).toEqual([sourceA])
  expect(result.rejected).toEqual([
    { sourceId: sourceB, code: 'DUPLICATE_SHA256' },
    { sourceId: sourceC, code: 'UPLOAD_NOT_COMPLETED' },
  ])
})

test('rejects an empty batch or a batch larger than eight before per-file admission', async () => {
  const { admitContentAssetImageBatch } = await import('./content-asset-image-batch.js')

  expect(() => admitContentAssetImageBatch([])).toThrowError('CONTENT_ASSET_IMAGE_BATCH_INVALID')
  expect(() => admitContentAssetImageBatch(Array.from({ length: 9 }, (_, index) => upload({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    sha256: index.toString(16).padStart(64, '0'),
  })))).toThrowError('CONTENT_ASSET_IMAGE_BATCH_INVALID')
})

test('accepts an image at 60 MiB and rejects one byte above the limit', async () => {
  const { admitContentAssetImageBatch } = await import('./content-asset-image-batch.js')

  const result = admitContentAssetImageBatch([
    upload({ id: sourceA, verifiedSize: String(60 * 1024 * 1024), sha256: shaA }),
    upload({ id: sourceB, verifiedSize: String(60 * 1024 * 1024 + 1), sha256: 'c'.repeat(64) }),
  ])

  expect(result.accepted.map(({ sourceId }) => sourceId)).toEqual([sourceA])
  expect(result.rejected).toEqual([{ sourceId: sourceB, code: 'IMAGE_TOO_LARGE' }])
})
