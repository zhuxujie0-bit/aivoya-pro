import { describe, expect, it, vi } from 'vitest'

import {
  ContentAssetClientError,
  createBrowserContentAssetWorkflowPort,
  mapContentAssetJobPresentation,
  userFacingError,
  type ContentAssetGenerationSubmission,
} from './client'

const productId = '11111111-1111-4111-8111-111111111111'
const otherProductId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const fileId = '33333333-3333-4333-8333-333333333333'
const secondFileId = '44444444-4444-4444-8444-444444444444'
const jobId = '22222222-2222-4222-8222-222222222222'
const now = '2026-08-24T10:00:00.000Z'
const apiBaseUrl = 'http://127.0.0.1:3355/api/v1'

const submission: ContentAssetGenerationSubmission = {
  productId,
  sourceFileIds: [fileId],
  generationType: 'PRODUCT_MANUAL',
}

describe('browser content asset workflow port', () => {
  it('explains that a product needs usable product imagery', () => {
    expect(userFacingError(new ContentAssetClientError('CONTENT_ASSET_REFERENCE_IMAGE_REQUIRED')))
      .toBe('该产品还没有可用的产品图片，请先上传含图片的资料')
  })

  it('maps fixed-generation configuration codes and hides unknown raw API messages', () => {
    expect(userFacingError(new ContentAssetClientError('DIGITAL_HUMAN_CONFIG_MISSING')))
      .toBe('数字人功能需要额外服务配置，暂未开通')
    expect(userFacingError(new ContentAssetClientError('AIVO_FACTORY_TOUR_PUBLIC_STORAGE_NOT_CONFIGURED')))
      .toBe('工厂巡礼功能需要额外素材存储配置，暂未开通')
    expect(userFacingError(new ContentAssetClientError('UNEXPECTED_PROVIDER_CODE', 'HTTP 400')))
      .toBe('生成失败（错误码 UNEXPECTED_PROVIDER_CODE）')
  })

  it('parses an API error body code before choosing user-facing copy', async () => {
    const fetchImpl = vi.fn(async () => json({
      code: 'DIGITAL_HUMAN_CONFIG_MISSING',
      message: 'HTTP 400',
    }, 400))
    const port = createBrowserContentAssetWorkflowPort({
      apiBaseUrl,
      fetchImpl,
      storage: new MemoryStorage(),
    })

    const error = await port.start({
      productId,
      generationType: 'DIGITAL_HUMAN',
    }, 'digital-human-config').catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: 'DIGITAL_HUMAN_CONFIG_MISSING', status: 400 })
    expect(userFacingError(error)).toBe('数字人功能需要额外服务配置，暂未开通')
  })

  it.each([400, 422])(
    'clears a pending intent after a definitive HTTP %s submission rejection',
    async (status) => {
      const storage = new MemoryStorage()
      const fetchImpl = vi.fn(async () => json({ code: 'CONTENT_ASSET_GROUNDED_KNOWLEDGE_REQUIRED' }, status))
      const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })

      await expect(port.start(submission, `definitive-${status}`)).rejects.toMatchObject({ status })

      expect(port.hasPendingIntent(productId)).toBe(false)
      expect(storage.getItem(`aivoya.content-asset.pending-submission:${productId}`)).toBeNull()
    },
  )

  it.each([
    ['FACTORY_TOUR_PROVIDER_NOT_CONFIGURED', 503],
    ['DIGITAL_HUMAN_HEYGEN_NOT_CONFIGURED', 400],
  ] as const)('allows another generation type after fresh pre-commit availability rejection %s', async (code, status) => {
    const storage = new MemoryStorage()
    const fetchImpl = vi.fn(async () => json({ code }, status))
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })
    await expect(port.start(submission, 'unavailable-fresh')).rejects.toMatchObject({ code, status })
    expect(port.hasPendingIntent(productId)).toBe(false)
  })

  it.each([400, 401, 403, 404, 408, 409, 422, 429, 500, 502, 503])(
    'keeps the pending intent when HTTP %s does not prove the submission was unaccepted',
    async (status) => {
      const storage = new MemoryStorage()
      const fetchImpl = vi.fn(async () => json({ code: `HTTP_${status}` }, status))
      const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })

      await expect(port.start(submission, `uncertain-${status}`)).rejects.toMatchObject({ status })

      expect(port.hasPendingIntent(productId)).toBe(true)
      expect(storage.getItem(`aivoya.content-asset.pending-submission:${productId}`))
        .toContain(`uncertain-${status}`)
    },
  )

  it('keeps the pending intent when a successful submission response is lost while parsing', async () => {
    const storage = new MemoryStorage()
    const fetchImpl = vi.fn(async () => new Response('not-json', { status: 202 }))
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })

    await expect(port.start(submission, 'accepted-response-lost'))
      .rejects.toMatchObject({ code: 'API_RESPONSE_INVALID' })

    expect(port.hasPendingIntent(productId)).toBe(true)
  })

  it('preserves an uncertain accepted request when a later replay receives a validation error', async () => {
    const storage = new MemoryStorage()
    let attempts = 0
    const fetchImpl = vi.fn(async () => {
      attempts += 1
      if (attempts === 1) throw new TypeError('response lost after submit')
      return json({ code: 'CONTENT_ASSET_GROUNDED_KNOWLEDGE_REQUIRED' }, 400)
    })
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })

    await expect(port.start(submission, 'recover-then-reject')).rejects.toThrow('response lost after submit')
    expect(port.hasPendingIntent(productId)).toBe(true)

    await expect(port.resumePending(productId)).rejects.toMatchObject({ status: 400 })
    expect(port.hasPendingIntent(productId)).toBe(true)
    await expect(port.start(submission, 'different-operation')).rejects.toMatchObject({ code: 'CONTENT_ASSET_PENDING_SUBMISSION_EXISTS' })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it.each([
    { productId, generationType: 'PRODUCT_MANUAL' as const },
    { productId, sourceFileIds: [], generationType: 'PRODUCT_MANUAL' as const },
  ])('omits source ids for automatic selection and preserves a byte-identical pending replay', async (automaticSubmission) => {
    const storage = new MemoryStorage()
    const bodies: string[] = []
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      bodies.push(String(init.body))
      if (bodies.length === 1) throw new TypeError('response lost')
      return json(job('ACCEPTED'), 202)
    })
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })

    await expect(port.start(automaticSubmission, 'automatic-operation')).rejects.toThrow('response lost')
    await expect(port.resumePending(productId)).resolves.toMatchObject({ jobId, status: 'ACCEPTED' })

    const expected = JSON.stringify({
      productId,
      generationType: 'PRODUCT_MANUAL',
      parameters: { locale: 'en-US' },
    })
    expect(bodies).toEqual([expected, expected])
  })

  it('creates one idempotent generation for a product and its parsed files, leaking no tenant/provider details', async () => {
    const requests: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input)
      requests.push({ url, init })
      if (url === `${apiBaseUrl}/content-assets/generations` && init.method === 'POST') {
        return json(job('ACCEPTED'), 202)
      }
      throw new Error(`Unexpected request: ${init.method} ${url}`)
    })
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl })

    const created = await port.start(submission, 'content-operation-1')

    expect(created).toMatchObject({ jobId, status: 'ACCEPTED' })
    expect(requests).toHaveLength(1)
    const createGeneration = requests[0]!
    expect(JSON.parse(String(createGeneration.init.body))).toEqual({
      productId,
      sourceFileIds: [fileId],
      generationType: 'PRODUCT_MANUAL',
      parameters: { locale: 'en-US' },
    })
    expect(new Headers(createGeneration.init.headers).get('Idempotency-Key')).toBe('content-operation-1')
    expect(createGeneration.init.credentials).toBe('include')
    expect(String(createGeneration.init.body)).not.toMatch(/tenant|provider|apiKey/iu)
  })

  it('rejects invalid submissions before issuing network requests', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl })

    await expect(port.start({ ...submission, productId: 'not-a-uuid' }, 'bad-product')).rejects.toEqual(
      expect.objectContaining({ code: 'CONTENT_ASSET_PRODUCT_REQUIRED' }),
    )
    await expect(port.start(
      { ...submission, sourceFileIds: [fileId, fileId] },
      'duplicate-files',
    )).rejects.toEqual(
      expect.objectContaining({ code: 'CONTENT_ASSET_SOURCE_FILES_INVALID' }),
    )
    await expect(port.start(
      { ...submission, sourceFileIds: [fileId, secondFileId, productId] },
      'too-many-files',
    )).rejects.toBeInstanceOf(ContentAssetClientError)
    await expect(port.start(
      { ...submission, generationType: 'LIVE' as never },
      'bad-type',
    )).rejects.toEqual(
      expect.objectContaining({ code: 'CONTENT_ASSET_GENERATION_TYPE_INVALID' }),
    )
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('fails closed without a canonical API base URL', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl: '   ', fetchImpl })

    await expect(port.start(submission, 'not-configured')).rejects.toEqual(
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
    expect(mapContentAssetJobPresentation('CANCELLED')).toBe('CANCELLED')
    expect(mapContentAssetJobPresentation('BLOCKED')).toBe('FAILED')
    expect(port.artifactContentUrl('70000000-0000-4000-8000-000000000003')).toBe(
      `${apiBaseUrl}/content-assets/artifacts/70000000-0000-4000-8000-000000000003/content`,
    )
    expect(port.posterContentUrl(jobId, 'zh-CN')).toBe(
      `${apiBaseUrl}/content-assets/jobs/${jobId}/poster/zh-CN`,
    )
  })

  it('posts to the cancel endpoint and parses the returned job view', async () => {
    const fetchImpl = vi.fn(async () => json({ ...job('SUCCEEDED'), status: 'CANCELLED' }))
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl })

    await expect(port.cancelJob(jobId)).resolves.toMatchObject({ status: 'CANCELLED' })
    expect(fetchImpl).toHaveBeenCalledWith(
      `${apiBaseUrl}/content-assets/jobs/${jobId}/cancel`,
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    )
  })

  it('persists the submission before the POST and replays it byte-identical after a lost response', async () => {
    const storage = new MemoryStorage()
    let generationPosts = 0
    const observedRequests: Array<{ key: string | null; body: string }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input)
      if (url === `${apiBaseUrl}/content-assets/generations`) {
        generationPosts += 1
        observedRequests.push({
          key: new Headers(init.headers).get('Idempotency-Key'),
          body: String(init.body),
        })
        if (generationPosts === 1) throw new TypeError('connection reset after server commit')
        return json(job('ACCEPTED'), 202)
      }
      throw new Error(`Unexpected request: ${init.method} ${url}`)
    })
    const firstPort = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })

    await expect(firstPort.start(submission, 'recoverable-operation'))
      .rejects.toThrow('connection reset after server commit')
    const productPendingKey = `aivoya.content-asset.pending-submission:${productId}`
    expect(storage.getItem(productPendingKey)).toContain(productId)
    expect(firstPort.hasPendingIntent(productId)).toBe(true)
    expect(firstPort.hasPendingIntent(otherProductId)).toBe(false)

    const restoredPort = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })
    await expect(restoredPort.resumePending(otherProductId)).resolves.toBeNull()
    await expect(restoredPort.resumePending(productId)).resolves.toMatchObject({ jobId, status: 'ACCEPTED' })
    expect(generationPosts).toBe(2)
    const expectedBody = JSON.stringify({
      productId,
      sourceFileIds: [fileId],
      generationType: 'PRODUCT_MANUAL',
      parameters: { locale: 'en-US' },
    })
    expect(observedRequests).toEqual([
      { key: 'recoverable-operation', body: expectedBody },
      { key: 'recoverable-operation', body: expectedBody },
    ])

    restoredPort.clearPendingIntent(productId)
    expect(storage.getItem(productPendingKey)).toBeNull()
    expect(restoredPort.hasPendingIntent(productId)).toBe(false)
  })

  it('discards a legacy pending submission that predates the fixed English locale', async () => {
    const storage = new MemoryStorage()
    storage.setItem('aivoya.content-asset.pending-submission', JSON.stringify({
      version: 2,
      operationKey: 'legacy-operation',
      productId,
      sourceFileIds: [fileId],
      generationType: 'POSTER',
    }))
    const fetchImpl = vi.fn(async () => json(job('ACCEPTED'), 202))
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })

    await expect(port.resumePending(otherProductId)).resolves.toBeNull()
    expect(storage.getItem('aivoya.content-asset.pending-submission')).toBeNull()
    expect(storage.getItem(`aivoya.content-asset.pending-submission:${productId}`)).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()

    await expect(port.resumePending(productId)).resolves.toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('drops a per-product version-3 pending request instead of changing its idempotent body', async () => {
    const storage = new MemoryStorage()
    storage.setItem(`aivoya.content-asset.pending-submission:${productId}`, JSON.stringify({
      version: 3,
      operationKey: 'pre-english-operation',
      productId,
      generationType: 'PRODUCT_MANUAL',
    }))
    const fetchImpl = vi.fn<typeof fetch>()
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })

    await expect(port.resumePending(productId)).resolves.toBeNull()
    expect(storage.getItem(`aivoya.content-asset.pending-submission:${productId}`)).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('drops a persisted version-1 upload-based submission instead of replaying it against the new route', async () => {
    const storage = new MemoryStorage()
    // What the retired flow persisted: upload ids, meaningless to POST /generations.
    storage.setItem('aivoya.content-asset.pending-submission', JSON.stringify({
      version: 1,
      operationKey: 'stale-upload-operation',
      sourceUploadIds: ['55555555-5555-4555-8555-555555555555'],
    }))
    const fetchImpl = vi.fn<typeof fetch>()
    const port = createBrowserContentAssetWorkflowPort({ apiBaseUrl, fetchImpl, storage })

    await expect(port.resumePending(productId)).resolves.toBeNull()
    expect(port.hasPendingIntent(productId)).toBe(false)
    expect(storage.getItem('aivoya.content-asset.pending-submission')).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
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
    posterArtifacts: status === 'SUCCEEDED' ? [
      { locale: 'zh-CN', filename: 'poster-zh-CN.png', byteSize: '100' },
      { locale: 'en-US', filename: 'poster-en-US.png', byteSize: '101' },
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
