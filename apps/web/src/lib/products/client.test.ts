import { describe, expect, it, vi } from 'vitest'
import type { ProductFileView, ProductView } from '@aivoya/contracts/products'

import {
  createProductWithFile,
  createProductWithFileAndParse,
  archiveProduct,
  getProductDimensionScores,
  getProductProfileImages,
  getJob,
  getProductJob,
  ProductUploadError,
  parseProductFile,
  listProductFiles,
  listProductKnowledge,
  listProductParseJobs,
  listProducts,
  removeProductFile,
  startProductFileParse,
  startGrowthRun,
  getGrowthRun,
  updateProductName,
  uploadProductMaterial,
} from './client'

const productId = '11111111-1111-4111-8111-111111111111'
const fileId = '22222222-2222-4222-8222-222222222222'
const uploadId = '33333333-3333-4333-8333-333333333333'
const now = '2026-09-01T08:00:00.000Z'
const base = 'https://api.test/api/v1'

const product: ProductView = {
  id: productId, name: '真实产品', description: null, status: 'ACTIVE',
  knowledgePointCount: 0, sourceFileCount: 1, version: 1, createdAt: now, updatedAt: now,
}
const productFile: ProductFileView = {
  id: fileId, productId, originalName: 'manual.pdf', mimeType: 'application/pdf',
  size: '4', sha256: 'a'.repeat(64), kind: 'DOCUMENT', status: 'READY', createdAt: now,
}
const knowledgeEntry = {
  id: '44444444-4444-4444-8444-444444444444',
  productId,
  dimension: 'FACTS' as const,
  status: 'ACTIVE' as const,
  version: 1,
  currentVersion: {
    id: '55555555-5555-4555-8555-555555555555',
    versionNumber: 1,
    title: '额定功率',
    body: '风扇额定功率为 9W。',
    confidence: 94,
    origin: 'AI_EXTRACTED' as const,
    actorId: '66666666-6666-4666-8666-666666666666',
    evidenceCount: 1,
    restoredFromVersionId: null,
    createdAt: now,
    evidence: [{
      id: '77777777-7777-4777-8777-777777777777',
      productFileId: fileId,
      locator: { type: 'PAGE' as const, pageNumber: 2 },
      excerpt: '风扇额定功率：9W',
      confidence: 92,
    }],
  },
  createdAt: now,
  updatedAt: now,
}
const json = (value: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } })

describe('canonical product client', () => {
  it('reads the evidence-backed dimension score projection with strict response validation', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      expect(String(input)).toBe(`${base}/product-insights/${productId}/dimension-scores`)
      expect(init).toMatchObject({ method: 'GET', cache: 'no-store', credentials: 'include' })
      return json({
        ok: true,
        productId,
        calculatedAt: now,
        overview: {
          label: '产品简介 / 产品定位',
          hasData: true,
          items: [{ title: '产品定位', content: '用于工业散热。', sources: [{ fileName: 'manual.pdf', location: '第 2 页' }] }],
        },
        materialSummary: { total: 2, parsed: 1 },
        dimensions: ['advantages', 'benefits', 'roles', 'scenarios', 'limits', 'credibility'].map((key) => ({
          key, label: key, score: 72, hasData: key !== 'limits', reason: '真实理由',
          metrics: { itemCount: 1, substantiveItemCount: 1, evidenceBackedItemCount: 1, preciseEvidenceItemCount: 1, sourceFileCount: 1, averageContentLength: 20 },
        })),
      })
    })

    const result = await getProductDimensionScores(productId, { apiBaseUrl: base, fetchImpl })
    expect(result).toMatchObject({
      productId,
      overview: { items: [{ title: '产品定位', sources: [{ fileName: 'manual.pdf', location: '第 2 页' }] }] },
    })
    expect(result.dimensions[0]).toMatchObject({ key: 'advantages', hasData: true })
    expect(result.dimensions[4]).toMatchObject({ key: 'limits', hasData: false })
  })

  it('reads ready, pending and empty generated-image states without exposing internal codes', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(`${base}/product-profile-images/${productId}`)
      return json({
        ok: true,
        productId,
        avatar: { status: 'ready', mimeType: 'image/png', byteSize: 12, contentPath: `/api/v1/product-profile-images/${productId}/avatar/content`, updatedAt: now },
        cover: { status: 'empty', message: '产品视觉素材暂未生成。' },
      })
    })

    await expect(getProductProfileImages(productId, { apiBaseUrl: base, fetchImpl })).resolves.toMatchObject({
      avatar: { status: 'ready', contentPath: `/api/v1/product-profile-images/${productId}/avatar/content` },
      cover: { status: 'empty' },
    })
  })

  it('starts and polls a growth workflow through the dedicated endpoints', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input)
      if (url === `${base}/growth-run/jobs`) {
        expect(init.method).toBe('POST')
        expect(JSON.parse(String(init.body))).toMatchObject({
          product: { productName: product.name, knowledge: { facts: ['evidence-backed fact'] } },
        })
        return json({ ok: true, runId: 'growth-run-1' }, 202)
      }
      if (url === `${base}/growth-run/jobs/growth-run-1`) {
        return json({
          ok: true,
          status: 'running',
          agents: [{ key: 'xiwei', name: 'Product Analysis', cnName: '析微', status: 'done' }],
        })
      }
      return json({ code: 'NOT_FOUND' }, 404)
    })
    const input = {
      productName: product.name,
      confidence: 94,
      summary: 'Evidence-backed product',
      knowledge: {
        facts: ['evidence-backed fact'], advantages: [], benefits: [], roles: [],
        scenarios: [], limits: [], credibility: [],
      },
    } as const

    await expect(startGrowthRun(input, { apiBaseUrl: base, fetchImpl }, 'growth-key'))
      .resolves.toEqual({ runId: 'growth-run-1' })
    await expect(getGrowthRun('growth-run-1', { apiBaseUrl: base, fetchImpl }))
      .resolves.toMatchObject({ status: 'running', agents: [{ key: 'xiwei', status: 'done' }] })
  })

  it('uploads and attaches without starting a parse job automatically', async () => {
    const calls: Array<{ url: string; method: string; body?: unknown }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input); const method = init.method ?? 'GET'
      calls.push({ url, method, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
      if (url === `${base}/products`) return json(product, 201)
      if (url === `${base}/uploads`) return json({ id: uploadId, partSize: 4, partCount: 1 }, 201)
      if (url.endsWith('/parts')) return json({ parts: [{ partNumber: 1, url: 'https://storage.test/part-1' }] })
      if (url === 'https://storage.test/part-1') return new Response(null, { status: 200, headers: { etag: 'etag-1' } })
      if (url.endsWith('/complete')) return json({ id: uploadId })
      if (url === `${base}/products/${productId}/files`) return json(productFile, 201)
      return json({ code: 'NOT_FOUND' }, 404)
    })

    await createProductWithFile(
      { name: product.name, file: new File(['data'], 'manual.pdf', { type: 'application/pdf' }) },
      { apiBaseUrl: base, fetchImpl },
    )

    expect(calls.at(-1)).toMatchObject({
      url: `${base}/products/${productId}/files`, method: 'POST', body: { uploadId },
    })
    expect(calls.some(({ url }) => url.endsWith('/parse'))).toBe(false)
  })

  it('uses multipart upload, attaches the canonical ProductFile, and starts its real parse job', async () => {
    const calls: Array<{ url: string; method: string; body?: unknown }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input); const method = init.method ?? 'GET'
      calls.push({ url, method, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
      if (url === `${base}/products`) return json(product, 201)
      if (url === `${base}/uploads`) return json({ id: uploadId, partSize: 4, partCount: 1 }, 201)
      if (url.endsWith('/parts')) return json({ parts: [{ partNumber: 1, url: 'https://storage.test/part-1' }] })
      if (url === 'https://storage.test/part-1') return new Response(null, { status: 200, headers: { etag: 'etag-1' } })
      if (url.endsWith('/complete')) return json({ id: uploadId })
      if (url === `${base}/products/${productId}/files`) return json(productFile, 201)
      if (url === `${base}/products/${productId}/files/${fileId}/parse`) {
        return json({ jobId: '55555555-5555-4555-8555-555555555555', status: 'ACCEPTED' }, 202)
      }
      return json({ code: 'NOT_FOUND' }, 404)
    })
    const result = await createProductWithFileAndParse(
      { name: product.name, file: new File(['data'], 'manual.doc', { type: 'application/x-tika-msoffice' }) },
      { apiBaseUrl: base, fetchImpl },
    )
    expect(result).toMatchObject({ product, file: productFile, parseJob: { status: 'ACCEPTED' } })
    expect(calls.slice(-2)).toEqual([
      expect.objectContaining({ url: `${base}/products/${productId}/files`, method: 'POST', body: { uploadId } }),
      expect.objectContaining({ url: `${base}/products/${productId}/files/${fileId}/parse`, method: 'POST' }),
    ])
    expect(calls.some(({ url }) => url.includes('/product-analysis/jobs'))).toBe(false)
    expect(calls.find(({ url }) => url === `${base}/uploads`)?.body).toMatchObject({
      originalName: 'manual.doc', declaredMimeType: 'application/msword',
    })
    expect(calls.findIndex(({ url }) => url === `${base}/uploads`))
      .toBeLessThan(calls.findIndex(({ url }) => url === `${base}/products`))
  })

  it('classifies a browser PUT network failure as inaccessible public storage', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `${base}/uploads`) return json({ id: uploadId, partSize: 4, partCount: 1 }, 201)
      if (url.endsWith('/parts')) return json({ parts: [{ partNumber: 1, url: 'https://storage.test/part-1' }] })
      throw new TypeError('secret DNS failure for storage.test')
    })

    await expect(uploadProductMaterial(
      new File(['data'], 'manual.pdf', { type: 'application/pdf' }),
      { apiBaseUrl: base, fetchImpl },
      'upload-key',
    )).rejects.toMatchObject<ProductUploadError>({ code: 'UPLOAD_STORAGE_UNREACHABLE' })
  })

  it('classifies a missing ETag as upload completion failure', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `${base}/uploads`) return json({ id: uploadId, partSize: 4, partCount: 1 }, 201)
      if (url.endsWith('/parts')) return json({ parts: [{ partNumber: 1, url: 'https://storage.test/part-1' }] })
      return new Response(null, { status: 200 })
    })

    await expect(uploadProductMaterial(
      new File(['data'], 'manual.pdf', { type: 'application/pdf' }),
      { apiBaseUrl: base, fetchImpl },
      'upload-key',
    )).rejects.toMatchObject<ProductUploadError>({ code: 'UPLOAD_COMPLETE_FAILED' })
  })

  it('classifies a non-successful complete response after safe replay recovery fails', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `${base}/uploads`) return json({ id: uploadId, partSize: 4, partCount: 1 }, 201)
      if (url.endsWith('/parts')) return json({ parts: [{ partNumber: 1, url: 'https://storage.test/part-1' }] })
      if (url === 'https://storage.test/part-1') return new Response(null, { status: 200, headers: { etag: 'etag-1' } })
      if (url.endsWith('/complete')) return json({ code: 'STORAGE_INTERNAL_VALUE' }, 503)
      return json({
        id: uploadId, originalName: 'manual.pdf', declaredMimeType: 'application/pdf', detectedMimeType: null,
        declaredSize: '4', verifiedSize: null, sha256: null, status: 'FAILED', partSize: '4', partCount: 1,
        expiresAt: now, completedAt: null, createdAt: now,
      })
    })

    await expect(uploadProductMaterial(
      new File(['data'], 'manual.pdf', { type: 'application/pdf' }),
      { apiBaseUrl: base, fetchImpl },
      'upload-key',
    )).rejects.toMatchObject<ProductUploadError>({ code: 'UPLOAD_COMPLETE_FAILED' })
  })

  it('polls the canonical job resource and validates PARSED completion payloads', async () => {
    const jobId = '55555555-5555-4555-8555-555555555555'
    const fetchImpl = vi.fn(async () => json({
      id: jobId, type: 'product.parse.v1', status: 'SUCCEEDED', generation: 0,
      attempts: 1, progress: 100, errorCode: null, createdAt: now, updatedAt: now,
      result: { productId, productFileId: fileId, knowledgeVersionCount: 3 },
    }))

    await expect(getJob(jobId, { apiBaseUrl: base, fetchImpl })).resolves.toMatchObject({
      status: 'SUCCEEDED', result: { productFileId: fileId, knowledgeVersionCount: 3 },
    })
    expect(fetchImpl).toHaveBeenCalledWith(`${base}/jobs/${jobId}`, expect.objectContaining({ credentials: 'include', cache: 'no-store' }))
  })

  it('recovers a lost complete response without signing or uploading parts again or duplicating Product', async () => {
    const calls: Array<{ url: string; method: string; headers?: HeadersInit; body?: unknown }> = []
    let completeCalls = 0
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input); const method = init.method ?? 'GET'
      calls.push({ url, method, headers: init.headers, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
      if (url === `${base}/uploads` && method === 'POST') return json({ id: uploadId, partSize: 4, partCount: 1 }, 201)
      if (url === `${base}/uploads/${uploadId}/parts`) return json({ parts: [{ partNumber: 1, url: 'https://storage.test/recovery-part' }] })
      if (url === 'https://storage.test/recovery-part') return new Response(null, { status: 200, headers: { etag: 'etag-recovery' } })
      if (url === `${base}/uploads/${uploadId}/complete`) {
        completeCalls += 1
        if (completeCalls === 1) throw new TypeError('response lost after server commit')
        return json({ code: 'UPLOAD_STATE_CONFLICT' }, 409)
      }
      if (url === `${base}/uploads/${uploadId}` && method === 'GET') return json({
        id: uploadId, originalName: 'manual.pdf', declaredMimeType: 'application/pdf', detectedMimeType: 'application/pdf',
        declaredSize: '4', verifiedSize: '4', sha256: 'a'.repeat(64), status: 'COMPLETED',
        partSize: '4', partCount: 1, expiresAt: now, completedAt: now, createdAt: now,
      })
      if (url === `${base}/products`) return json(product, 201)
      if (url === `${base}/products/${productId}/files`) return json(productFile, 201)
      if (url === `${base}/products/${productId}/files/${fileId}/parse`) {
        return json({ jobId: '55555555-5555-4555-8555-555555555555', status: 'ACCEPTED' }, 202)
      }
      return json({ code: 'NOT_FOUND' }, 404)
    })

    await expect(createProductWithFileAndParse(
      { name: product.name, file: new File(['data'], 'manual.pdf', { type: 'application/pdf' }) },
      { apiBaseUrl: base, fetchImpl },
    )).resolves.toMatchObject({ product, file: productFile })

    expect(calls.filter(({ url }) => url.endsWith('/parts'))).toHaveLength(1)
    expect(calls.filter(({ url }) => url === 'https://storage.test/recovery-part')).toHaveLength(1)
    const completes = calls.filter(({ url }) => url.endsWith('/complete'))
    expect(completes).toHaveLength(2)
    expect(completes[0]?.headers).toEqual(completes[1]?.headers)
    expect(completes[0]?.body).toEqual(completes[1]?.body)
    expect(calls.filter(({ url }) => url === `${base}/products`)).toHaveLength(1)
  })

  it('follows product cursors to null with limit 100 and configured API base', async () => {
    const urls: string[] = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input); urls.push(url)
      return url.includes('cursor=next') ? json({ items: [{ ...product, id: '44444444-4444-4444-8444-444444444444' }], nextCursor: null })
        : json({ items: [product], nextCursor: 'next' })
    })
    const page = await listProducts({ apiBaseUrl: base, fetchImpl })
    expect(page.items).toHaveLength(2)
    expect(page.nextCursor).toBeNull()
    expect(urls).toEqual([`${base}/products?limit=100`, `${base}/products?limit=100&cursor=next`])
  })

  it('follows all file pages and starts an explicit parse command', async () => {
    const urls: string[] = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input); urls.push(url)
      if (url.endsWith('/parse')) return json({ jobId: '55555555-5555-4555-8555-555555555555', status: 'ACCEPTED' }, 202)
      return url.includes('cursor=next') ? json({ items: [{ ...productFile, id: '66666666-6666-4666-8666-666666666666' }], nextCursor: null })
        : json({ items: [productFile], nextCursor: 'next' })
    })
    await expect(listProductFiles(productId, { apiBaseUrl: base, fetchImpl })).resolves.toMatchObject({ items: [productFile, expect.any(Object)], nextCursor: null })
    await expect(startProductFileParse(productId, fileId, { apiBaseUrl: base, fetchImpl })).resolves.toMatchObject({ status: 'ACCEPTED' })
    expect(urls).toEqual([
      `${base}/products/${productId}/files?limit=100`,
      `${base}/products/${productId}/files?limit=100&cursor=next`,
      `${base}/products/${productId}/files/${fileId}/parse`,
    ])
  })

  it('lists parse jobs with productFileId for in-flight mapping and preserves server progress', async () => {
    const job = {
      id: '55555555-5555-4555-8555-555555555555', type: 'product.parse.v1', productFileId: fileId,
      status: 'RUNNING', generation: 0, attempts: 1, progress: 17, errorCode: null,
      createdAt: now, updatedAt: now, result: null,
    }
    const fetchImpl = vi.fn(async () => json({ items: [job], nextCursor: null }))

    await expect(listProductParseJobs(productId, { apiBaseUrl: base, fetchImpl })).resolves.toMatchObject({
      items: [{ productFileId: fileId, status: 'RUNNING', progress: 17 }], nextCursor: null,
    })
    expect(fetchImpl).toHaveBeenCalledWith(
      `${base}/products/${productId}/parse-jobs?limit=100`,
      expect.objectContaining({ credentials: 'include', cache: 'no-store' }),
    )
  })

  it('accepts the privacy-safe parse failure reason inside the evidence-v2 result envelope', async () => {
    const failedJob = {
      id: '55555555-5555-4555-8555-555555555555', type: 'product.prepare-evidence.v2', productFileId: fileId,
      status: 'DEAD', generation: 0, attempts: 1, progress: 0, errorCode: 'PRODUCT_PARSE_FAILED',
      createdAt: now, updatedAt: now, result: { productId, productFileId: fileId, failureReason: 'TIMEOUT' },
    }
    const fetchImpl = vi.fn(async () => json({ items: [failedJob], nextCursor: null }))

    await expect(listProductParseJobs(productId, { apiBaseUrl: base, fetchImpl })).resolves.toMatchObject({
      items: [{ errorCode: 'PRODUCT_PARSE_FAILED', result: { failureReason: 'TIMEOUT' } }],
    })
  })

  it('loads persisted knowledge entries with their current evidence from the canonical endpoint', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(`${base}/products/${productId}/knowledge?limit=100`)
      return json({ items: [knowledgeEntry], nextCursor: null })
    })

    await expect(listProductKnowledge(productId, { apiBaseUrl: base, fetchImpl })).resolves.toEqual({
      items: [knowledgeEntry],
      nextCursor: null,
    })
  })

  it('removes a product-file association through the configured API base with an idempotency key', async () => {
    const fetchImpl = vi.fn(async () => json({ ...productFile, status: 'DELETED' }))

    await expect(removeProductFile(productId, fileId, { apiBaseUrl: base, fetchImpl }))
      .resolves.toMatchObject({ id: fileId, status: 'DELETED' })

    expect(fetchImpl).toHaveBeenCalledWith(
      `${base}/products/${productId}/files/${fileId}`,
      expect.objectContaining({
        method: 'DELETE',
        credentials: 'include',
        headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
      }),
    )
  })

  it('updates a product name with the canonical PATCH request shape', async () => {
    const fetchImpl = vi.fn(async () => json(product))

    await expect(updateProductName(productId, '新产品名', { apiBaseUrl: base, fetchImpl }))
      .resolves.toEqual(product)

    expect(fetchImpl).toHaveBeenCalledWith(
      `${base}/products/${productId}`,
      expect.objectContaining({
        method: 'PATCH',
        credentials: 'include',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          'Idempotency-Key': expect.any(String),
        }),
        body: JSON.stringify({ name: '新产品名' }),
      }),
    )
  })

  it('archives a product with an idempotent DELETE request', async () => {
    const fetchImpl = vi.fn(async () => json({ ...product, status: 'ARCHIVED' }))

    await expect(archiveProduct(productId, { apiBaseUrl: base, fetchImpl }))
      .resolves.toMatchObject({ id: productId, status: 'ARCHIVED' })

    expect(fetchImpl).toHaveBeenCalledWith(
      `${base}/products/${productId}`,
      expect.objectContaining({
        method: 'DELETE',
        credentials: 'include',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          'Idempotency-Key': expect.any(String),
        }),
      }),
    )
  })
})

// ——以下用例来自 evidence v2 链（#129/#131），按融合后的调用顺序（先上传后建产品）适配。
describe('web product evidence client', () => {
  const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'
  const FILE_ID = '22222222-2222-4222-8222-222222222222'
  const JOB_ID = '33333333-3333-4333-8333-333333333333'
  const NOW = '2026-09-02T08:00:00.000Z'

  it('returns the exact attached ProductFile so parsing never guesses from list order', async () => {
    const uploadId = '66666666-6666-4666-8666-666666666666'
    const responses = [
      Response.json({ id: uploadId, partSize: 5, partCount: 1 }),
      Response.json({ parts: [{ partNumber: 1, url: 'https://storage.test/part' }] }),
      new Response(null, { status: 200, headers: { etag: '"etag-1"' } }),
      Response.json({ id: uploadId }),
      Response.json({
        id: PRODUCT_ID, name: '产品图', description: null, status: 'ACTIVE', version: 1,
        knowledgePointCount: 0, sourceFileCount: 0, createdAt: NOW, updatedAt: NOW,
      }),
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
    const fetchImpl = vi.fn(async () => Response.json({
      id: JOB_ID, type: 'product.prepare-evidence.v2', status: 'SUCCEEDED',
      generation: 0, attempts: 1, progress: 100, errorCode: null, createdAt: NOW, updatedAt: NOW,
      result: {
        productId: PRODUCT_ID, productFileId: FILE_ID, sourceFileSha256: 'a'.repeat(64),
        businessOutcome: 'PARTIAL', profiles: ['METADATA', 'TABLE', 'TEXT'], blockCount: 1,
        schemaVersion: 'product-hard-evidence/1', tenantId: '44444444-4444-4444-8444-444444444444',
        parseJobId: '55555555-5555-4555-8555-555555555555', profileVersions: { TEXT: 'native-extractor/1' },
        blocks: [], fingerprint: 'b'.repeat(64),
      },
    }))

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
