// Import from the product subpath (not the barrel) so the browser bundle does not
// drag in server-only contracts modules (agent-runtime → node:crypto).
import { acceptedJobSchema } from '@aivoya/contracts/assets'
import { createProductRequestSchema, productFilePageSchema, productFileViewSchema, productPageSchema, productViewSchema } from "@aivoya/contracts/products"
import type { ProductFileView, ProductView } from "@aivoya/contracts/products"
import type { z } from "zod"

export type ProductPage = z.output<typeof productPageSchema>
export type ProductFilePage = z.output<typeof productFilePageSchema>
export type { ProductFileView, ProductView }

export interface ProductsClientOptions {
  readonly fetchImpl?: typeof fetch
  readonly apiBaseUrl?: string
}

export class ProductsApiError extends Error {
  readonly status: number
  readonly body: unknown

  constructor(status: number, body: unknown) {
    super(`Products API request failed with HTTP ${status}`)
    this.name = "ProductsApiError"
    this.status = status
    this.body = body
  }
}

/** List the current tenant's products (real DB data behind session/tenant guards). */
export async function listProducts(options: ProductsClientOptions = {}): Promise<ProductPage> {
  return listAllPages('/products', productPageSchema.parse, options)
}

export async function getProduct(productId: string, options: ProductsClientOptions = {}): Promise<ProductView> {
  return request<ProductView>(
    `/products/${encodeURIComponent(productId)}`,
    { method: 'GET' },
    productViewSchema.parse,
    options,
  )
}

/** List one product's files (the content-asset generation request wants PARSED ones). */
export async function listProductFiles(
  productId: string,
  options: ProductsClientOptions = {},
): Promise<ProductFilePage> {
  return listAllPages(`/products/${encodeURIComponent(productId)}/files`, productFilePageSchema.parse, options)
}

export async function startProductFileParse(productId: string, fileId: string, options: ProductsClientOptions = {}) {
  return request(`/products/${encodeURIComponent(productId)}/files/${encodeURIComponent(fileId)}/parse`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
  }, acceptedJobSchema.parse, options)
}

/** Remove only this product's association; the original upload bytes remain intact. */
export async function removeProductFile(
  productId: string,
  fileId: string,
  options: ProductsClientOptions = {},
): Promise<ProductFileView> {
  return request(`/products/${encodeURIComponent(productId)}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE', headers: { 'Idempotency-Key': crypto.randomUUID() },
  }, productFileViewSchema.parse, options)
}

/** Create a real product record. Requires the `product.manage` permission. */
export async function createProduct(
  input: { name: string; description?: string },
  options: ProductsClientOptions = {},
): Promise<ProductView> {
  const body = createProductRequestSchema.parse(input)
  return request<ProductView>("/products", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  }, productViewSchema.parse, options)
}

export async function createProductWithFile(
  input: { name: string; description?: string; file: File },
  options: ProductsClientOptions = {},
): Promise<ProductView> {
  const product = await createProduct({ name: input.name, description: input.description }, options)
  const fetchImpl = options.fetchImpl ?? fetch
  const baseUrl = apiBaseUrl(options)
  const uploadId = await uploadGenericFile(input.file, fetchImpl, baseUrl)
  const response = await fetchImpl(`${baseUrl}/products/${encodeURIComponent(product.id)}/files`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ uploadId }),
  })
  if (!response.ok) throw new ProductsApiError(response.status, await response.json().catch(() => undefined))
  return product
}

async function uploadGenericFile(file: File, fetchImpl: typeof fetch, baseUrl: string): Promise<string> {
  const json = async (url: string, init: RequestInit) => {
    const response = await fetchImpl(url, { ...init, credentials: 'include' })
    if (!response.ok) throw new ProductsApiError(response.status, await response.json().catch(() => undefined))
    return response.json() as Promise<Record<string, unknown>>
  }
  const created = await json(`${baseUrl}/uploads`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ originalName: file.name, declaredMimeType: file.type || 'application/octet-stream', size: String(file.size) }),
  })
  const id = String(created.id ?? created.uploadId ?? '')
  const partSize = Number(created.partSize)
  const partCount = Number(created.partCount)
  if (!id || !Number.isSafeInteger(partSize) || !Number.isSafeInteger(partCount)) throw new Error('上传初始化响应无效')
  const partNumbers = Array.from({ length: partCount }, (_, index) => index + 1)
  const signed = await json(`${baseUrl}/uploads/${encodeURIComponent(id)}/parts`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ partNumbers }),
  })
  const rawParts = Array.isArray(signed.parts) ? signed.parts as Array<Record<string, unknown>> : []
  const parts: Array<{ partNumber: number; etag: string }> = []
  for (const part of rawParts) {
    const number = Number(part.partNumber); const url = String(part.url ?? '')
    const response = await fetchImpl(url, { method: 'PUT', credentials: 'omit', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file.slice((number - 1) * partSize, Math.min(number * partSize, file.size)) })
    const etag = response.headers.get('etag')
    if (!response.ok || !etag) throw new Error('文件分片上传失败')
    parts.push({ partNumber: number, etag })
  }
  await json(`${baseUrl}/uploads/${encodeURIComponent(id)}/complete`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ parts: parts.sort((a, b) => a.partNumber - b.partNumber) }),
  })
  return id
}

async function request<T>(
  path: string,
  init: RequestInit,
  parse: (value: unknown) => T,
  options: ProductsClientOptions,
): Promise<T> {
  const response = await (options.fetchImpl ?? fetch)(`${apiBaseUrl(options)}${path}`, {
    ...init,
    credentials: "include",
  })
  const body = await response.json().catch(() => undefined)
  if (!response.ok) throw new ProductsApiError(response.status, body)
  return parse(body)
}

async function listAllPages<T>(
  path: string,
  parse: (value: unknown) => { items: T[]; nextCursor: string | null },
  options: ProductsClientOptions,
): Promise<{ items: T[]; nextCursor: null }> {
  const items: T[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  while (true) {
    const query = new URLSearchParams({ limit: '100', ...(cursor ? { cursor } : {}) })
    const page = await request(`${path}?${query}`, { method: 'GET' }, parse, options)
    items.push(...page.items)
    if (!page.nextCursor) return { items, nextCursor: null }
    if (seen.has(page.nextCursor)) throw new ProductsApiError(502, { code: 'REPEATED_CURSOR' })
    seen.add(page.nextCursor)
    cursor = page.nextCursor
  }
}

function apiBaseUrl(options: ProductsClientOptions): string {
  return (options.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '') || '/api/v1'
}
