import { describe, expect, it, vi } from 'vitest'
import type { ProductFileView, ProductView } from '@aivoya/contracts/products'

import { createProductWithFile, listProductFiles, listProducts, removeProductFile, startProductFileParse } from './client'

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
const json = (value: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } })

describe('canonical product client', () => {
  it('uploads and attaches without starting the P2 legacy parse path automatically', async () => {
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
    await createProductWithFile({ name: product.name, file: new File(['data'], 'manual.pdf', { type: 'application/pdf' }) }, { apiBaseUrl: base, fetchImpl })
    expect(calls.at(-1)).toMatchObject({ url: `${base}/products/${productId}/files`, method: 'POST', body: { uploadId } })
    expect(calls.some(({ url }) => url.endsWith('/parse'))).toBe(false)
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
})
