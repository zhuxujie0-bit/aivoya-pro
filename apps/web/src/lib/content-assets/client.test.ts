import { describe, expect, it, vi } from 'vitest'

import {
  ContentAssetClientError,
  createBrowserContentAssetWorkflowPort,
  mapContentAssetJobPresentation,
} from './client'

const uploadId = '11111111-1111-4111-8111-111111111111'
const jobId = '22222222-2222-4222-8222-222222222222'
const now = '2026-08-24T10:00:00.000Z'
const apiBaseUrl = 'http://127.0.0.1:3355/api/v1'

describe('browser content asset workflow port', () => {
  it('uploads verified image parts before creating one tenant-free idempotent workflow job', async () => {
    const requests: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input)
      requests.push({ url, init })
      if (url === `${apiBaseUrl}/content-assets/uploads` && init.method === 'POST') {
        return json({ uploadId, partSize: '4', partCount: 2, expiresAt: now }, 201)
      }
      if (url === `${apiBaseUrl}/content-assets/uploads/${uploadId}/parts`) {
        return json({ parts: [
          { partNumber: 1, url: 'https://storage.invalid/part-1', expiresAt: now },
          { partNumber: 2, url: 'https://storage.invalid/part-2', expiresAt: now },
        ] })
      }
      if (url.startsWith('https://storage.invalid/part-')) {
        const part = url.endsWith('1') ? '1' : '2'
        return new Response(null, { status: 200, headers: { ETag: `"etag-${part}"` } })
      }
      if (url === `${apiBaseUrl}/content-assets/uploads/${uploadId}/complete`) {
        return json({
          id: uploadId,
          originalName: 'product.png',
          declaredMimeType: 'image/png',
          detectedMimeType: 'image/png',
          declaredSize: '8',
          verifiedSize: '8',
          sha256: 'a'.repeat(64),
          status: 'COMPLETED',
          partSize: '4',
          partCount: 2,
          expiresAt: now,
          completedAt: now,
          createdAt: now,
        })
      }
      if (url === `${apiBaseUrl}/content-assets/jobs`) {
        return json(job('ACCEPTED'), 202)
      }
      throw new Error(`Unexpected request: ${init.method} ${url}`)
    })
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl })
    const progress: string[] = []

    const created = await port.start(
      [new File([new Uint8Array(8)], 'product.png', { type: 'image/png' })],
      'content-operation-1',
      { onProgress: (update) => progress.push(`${update.stage}:${update.completedFiles}`) },
    )

    expect(created).toMatchObject({ jobId, status: 'ACCEPTED' })
    expect(progress).toEqual(['UPLOADING:0', 'UPLOADING:1', 'CREATING_JOB:1'])
    const createUpload = requests.find(({ url }) => url === `${apiBaseUrl}/content-assets/uploads`)!
    expect(JSON.parse(String(createUpload.init.body))).toEqual({
      originalName: 'product.png',
      declaredMimeType: 'image/png',
      size: '8',
    })
    expect(new Headers(createUpload.init.headers).get('Idempotency-Key')).toBe('content-operation-1:upload:0')

    const uploadedParts = requests.filter(({ url }) => url.startsWith('https://storage.invalid/part-'))
    expect(uploadedParts.map(({ init }) => (init.body as Blob).size)).toEqual([4, 4])
    expect(uploadedParts.every(({ init }) => init.credentials === 'omit')).toBe(true)

    const completed = requests.find(({ url }) => url.endsWith('/complete'))!
    expect(JSON.parse(String(completed.init.body))).toEqual({ parts: [
      { partNumber: 1, etag: '"etag-1"' },
      { partNumber: 2, etag: '"etag-2"' },
    ] })

    const createJob = requests.find(({ url }) => url === `${apiBaseUrl}/content-assets/jobs`)!
    expect(JSON.parse(String(createJob.init.body))).toEqual({ sourceUploadIds: [uploadId] })
    expect(new Headers(createJob.init.headers).get('Idempotency-Key')).toBe('content-operation-1')
    expect(String(createJob.init.body)).not.toMatch(/tenant|provider|apiKey/iu)
  })

  it('rejects invalid image selections before issuing network requests', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl })

    await expect(port.start([], 'empty')).rejects.toEqual(
      expect.objectContaining({ code: 'CONTENT_ASSET_IMAGE_COUNT_INVALID' }),
    )
    await expect(port.start([
      new File(['not an image'], 'notes.txt', { type: 'text/plain' }),
    ], 'bad-type')).rejects.toEqual(
      expect.objectContaining({ code: 'CONTENT_ASSET_IMAGE_TYPE_UNSUPPORTED' }),
    )
    await expect(port.start(Array.from({ length: 9 }, (_, index) => (
      new File(['x'], `${index}.png`, { type: 'image/png' })
    )), 'too-many')).rejects.toBeInstanceOf(ContentAssetClientError)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('fails closed without a canonical API base URL', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl: '   ', fetchImpl })

    await expect(port.start([
      new File(['x'], 'product.png', { type: 'image/png' }),
    ], 'not-configured')).rejects.toEqual(
      expect.objectContaining({ code: 'CONTENT_ASSET_API_NOT_CONFIGURED' }),
    )
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('loads canonical job state and maps it explicitly for presentation', async () => {
    const fetchImpl = vi.fn(async () => json(job('SUCCEEDED')))
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl })

    await expect(port.getJob(jobId)).resolves.toMatchObject({ status: 'SUCCEEDED' })
    expect(mapContentAssetJobPresentation('ACCEPTED')).toBe('QUEUED')
    expect(mapContentAssetJobPresentation('QUEUED')).toBe('QUEUED')
    expect(mapContentAssetJobPresentation('RUNNING')).toBe('RUNNING')
    expect(mapContentAssetJobPresentation('SUCCEEDED')).toBe('COMPLETED')
    expect(mapContentAssetJobPresentation('DEAD')).toBe('FAILED')
    expect(mapContentAssetJobPresentation('CANCELLED')).toBe('FAILED')
    expect(mapContentAssetJobPresentation('BLOCKED')).toBe('FAILED')
    expect(port.artifactContentUrl('70000000-0000-4000-8000-000000000003')).toBe(
      `${apiBaseUrl}/content-assets/artifacts/70000000-0000-4000-8000-000000000003/content`,
    )
  })

  it('persists completed upload ids before Job POST and replays without uploading after a lost response', async () => {
    const storage = new MemoryStorage()
    let uploadCreates = 0
    let jobPosts = 0
    const observedJobRequests: Array<{ key: string | null; body: string }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input)
      if (url === `${apiBaseUrl}/content-assets/uploads`) {
        uploadCreates += 1
        return json({ uploadId, partSize: '8', partCount: 1, expiresAt: now }, 201)
      }
      if (url === `${apiBaseUrl}/content-assets/uploads/${uploadId}/parts`) {
        return json({ parts: [{
          partNumber: 1,
          url: 'https://storage.invalid/recovery-part',
          expiresAt: now,
        }] })
      }
      if (url === 'https://storage.invalid/recovery-part') {
        return new Response(null, { status: 200, headers: { ETag: 'recovery-etag' } })
      }
      if (url === `${apiBaseUrl}/content-assets/uploads/${uploadId}/complete`) {
        return json({ id: uploadId, status: 'COMPLETED' })
      }
      if (url === `${apiBaseUrl}/content-assets/jobs`) {
        jobPosts += 1
        observedJobRequests.push({
          key: new Headers(init.headers).get('Idempotency-Key'),
          body: String(init.body),
        })
        if (jobPosts === 1) throw new TypeError('connection reset after server commit')
        return json(job('ACCEPTED'), 202)
      }
      throw new Error(`Unexpected request: ${init.method} ${url}`)
    })
    const firstPort = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })

    await expect(firstPort.start([
      new File([new Uint8Array(8)], 'product.png', { type: 'image/png' }),
    ], 'recoverable-operation')).rejects.toThrow('connection reset after server commit')
    expect(storage.getItem('aivoya.content-asset.pending-submission')).toContain(uploadId)
    expect(firstPort.hasPendingIntent()).toBe(true)

    const restoredPort = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })
    await expect(restoredPort.resumePending()).resolves.toMatchObject({ jobId, status: 'ACCEPTED' })
    expect(uploadCreates).toBe(1)
    expect(jobPosts).toBe(2)
    expect(observedJobRequests).toEqual([
      { key: 'recoverable-operation', body: JSON.stringify({ sourceUploadIds: [uploadId] }) },
      { key: 'recoverable-operation', body: JSON.stringify({ sourceUploadIds: [uploadId] }) },
    ])

    restoredPort.clearPendingIntent()
    expect(storage.getItem('aivoya.content-asset.pending-submission')).toBeNull()
    expect(restoredPort.hasPendingIntent()).toBe(false)
  })
})

function job(status: 'ACCEPTED' | 'SUCCEEDED') {
  return {
    jobId,
    status,
    progress: status === 'SUCCEEDED' ? 100 : 0,
    statusMessage: status === 'SUCCEEDED' ? '内容资产已生成' : '任务已接收',
    errorCode: null,
    checkpoints: [],
    artifacts: status === 'SUCCEEDED' ? [
      {
        artifactId: '70000000-0000-4000-8000-000000000003',
        kind: 'PDF',
        locale: 'en-US',
        filename: 'brochure-en-US.pdf',
        mimeType: 'application/pdf',
        byteSize: '7',
        contentPath: '/api/v1/content-assets/artifacts/70000000-0000-4000-8000-000000000003/content',
      },
    ] : [],
    createdAt: now,
    updatedAt: now,
  }
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

class MemoryStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }
}
