// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

import { createProductWithFile, getProductJob, parseProductFile } from './client'

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'
const FILE_ID = '22222222-2222-4222-8222-222222222222'
const JOB_ID = '33333333-3333-4333-8333-333333333333'
const NOW = '2026-09-02T08:00:00.000Z'

const completedJob = {
  id: JOB_ID,
  type: 'product.prepare-evidence.v2',
  status: 'SUCCEEDED',
  generation: 0,
  attempts: 1,
  progress: 100,
  errorCode: null,
  createdAt: NOW,
  updatedAt: NOW,
  result: {
    productId: PRODUCT_ID,
    productFileId: FILE_ID,
    sourceFileSha256: 'a'.repeat(64),
    businessOutcome: 'PARTIAL',
    profiles: ['METADATA', 'TABLE', 'TEXT'],
    blockCount: 1,
    schemaVersion: 'product-hard-evidence/1',
    tenantId: '44444444-4444-4444-8444-444444444444',
    parseJobId: '55555555-5555-4555-8555-555555555555',
    profileVersions: { TEXT: 'native-extractor/1' },
    blocks: [],
    fingerprint: 'b'.repeat(64),
  },
}

describe('web product evidence client', () => {
  it('returns the exact attached ProductFile so parsing never guesses from list order', async () => {
    const uploadId = '66666666-6666-4666-8666-666666666666'
    const responses = [
      Response.json({
        id: PRODUCT_ID, name: '产品图', description: null, status: 'ACTIVE', version: 1,
        knowledgePointCount: 0, sourceFileCount: 0, createdAt: NOW, updatedAt: NOW,
      }),
      Response.json({ id: uploadId, partSize: 5, partCount: 1 }),
      Response.json({ parts: [{ partNumber: 1, url: 'https://storage.test/part' }] }),
      new Response(null, { status: 200, headers: { etag: '"etag-1"' } }),
      Response.json({ id: uploadId }),
      Response.json({
        id: FILE_ID, productId: PRODUCT_ID, originalName: 'product.jpg', mimeType: 'image/jpeg',
        size: '5', sha256: 'a'.repeat(64), kind: 'IMAGE', status: 'READY', createdAt: NOW,
      }),
    ]
    const fetchImpl = vi.fn(async () => responses.shift()!)

    const result = await createProductWithFile({
      name: '产品图',
      file: new File([new Uint8Array(5)], 'product.jpg', { type: 'image/jpeg' }),
    }, { fetchImpl })

    expect(result.product.id).toBe(PRODUCT_ID)
    expect(result.file.id).toBe(FILE_ID)
  })

  it('posts the V2 parse request with only the allowlisted supplemental profiles', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ jobId: JOB_ID, status: 'ACCEPTED' }))

    await parseProductFile(PRODUCT_ID, FILE_ID, {
      supplementalProfiles: ['OCR'],
      reasonCode: 'USER_REQUESTED',
    }, { fetchImpl, idempotencyKey: 'parse-v2' })

    expect(fetchImpl).toHaveBeenCalledWith(
      `/api/v1/products/${PRODUCT_ID}/files/${FILE_ID}/parse`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ supplementalProfiles: ['OCR'], reasonCode: 'USER_REQUESTED' }),
        headers: expect.objectContaining({ 'Idempotency-Key': 'parse-v2' }),
      }),
    )
  })

  it('reads a V2 job with its immutable hard evidence snapshot', async () => {
    const fetchImpl = vi.fn(async () => Response.json(completedJob))

    await expect(getProductJob(JOB_ID, { fetchImpl })).resolves.toMatchObject({
      type: 'product.prepare-evidence.v2',
      status: 'SUCCEEDED',
      result: expect.objectContaining({
        businessOutcome: 'PARTIAL',
        schemaVersion: 'product-hard-evidence/1',
      }),
    })
  })
})
