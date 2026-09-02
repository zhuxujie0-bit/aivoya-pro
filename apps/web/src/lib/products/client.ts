// Import from the product subpath (not the barrel) so the browser bundle does not
// drag in server-only contracts modules (agent-runtime → node:crypto).
import { acceptedJobSchema } from "@aivoya/contracts/assets"
import { cursorPageSchema } from "@aivoya/contracts/cursor"
import { createProductRequestSchema, productFilePageSchema, productFileViewSchema, productPageSchema, productViewSchema } from "@aivoya/contracts/products"
import type { ProductFileView, ProductView } from "@aivoya/contracts/products"
import { z } from "zod"

export type ProductPage = z.output<typeof productPageSchema>
export type ProductFilePage = z.output<typeof productFilePageSchema>
const productJobSchema = z.object({
  id: z.string().uuid(),
  type: z.string().min(1),
  status: z.enum(['ACCEPTED', 'QUEUED', 'RUNNING', 'SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED']),
  generation: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  progress: z.number().int().min(0).max(100),
  result: z.unknown().nullable(),
  errorCode: z.string().nullable(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
}).strict()
const productJobPageSchema = cursorPageSchema(productJobSchema)
export type ProductJob = z.output<typeof productJobSchema>
export type ProductJobPage = z.output<typeof productJobPageSchema>
export type { ProductFileView, ProductView }

export interface ProductsClientOptions {
  readonly fetchImpl?: typeof fetch
}

export type ProductEvidenceParseRequest = {
  readonly supplementalProfiles?: readonly ('OCR' | 'VISION')[]
  readonly reasonCode?: ProductEvidenceReasonCode
}

export type ProductEvidenceReasonCode =
  | 'INITIAL_UPLOAD'
  | 'BASELINE'
  | 'USER_REQUESTED'
  | 'MANUAL_RETRY'
  | 'RETRY_AFTER_NEEDS_OCR'
  | 'RETRY_AFTER_NEEDS_VISION'
  | 'NEEDS_OCR'
  | 'NEEDS_VISION'

const productEvidenceParseRequestSchema = z.object({
  supplementalProfiles: z.array(z.enum(['OCR', 'VISION'])).max(2).default([])
    .superRefine((profiles, context) => {
      if (new Set(profiles).size !== profiles.length) {
        context.addIssue({ code: 'custom', message: 'supplementalProfiles must be unique' })
      }
    }),
  reasonCode: z.enum([
    'INITIAL_UPLOAD', 'BASELINE', 'USER_REQUESTED', 'MANUAL_RETRY',
    'RETRY_AFTER_NEEDS_OCR', 'RETRY_AFTER_NEEDS_VISION', 'NEEDS_OCR', 'NEEDS_VISION',
  ]).default('INITIAL_UPLOAD'),
}).strict()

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
  return request<ProductPage>("/api/v1/products", { method: "GET" }, productPageSchema.parse, options)
}

/** List one product's files (the content-asset generation request wants PARSED ones). */
export async function listProductFiles(
  productId: string,
  options: ProductsClientOptions = {},
): Promise<ProductFilePage> {
  return request<ProductFilePage>(
    `/api/v1/products/${encodeURIComponent(productId)}/files`,
    { method: "GET" },
    productFilePageSchema.parse,
    options,
  )
}

/** Read one canonical product (the detail page uses this for uploaded product ids). */
export async function getProduct(
  productId: string,
  options: ProductsClientOptions = {},
): Promise<ProductView> {
  return request<ProductView>(
    `/api/v1/products/${encodeURIComponent(productId)}`,
    { method: "GET" },
    productViewSchema.parse,
    options,
  )
}

/** Read one canonical background job, including the V2 immutable evidence snapshot on completion. */
export async function getProductJob(
  jobId: string,
  options: ProductsClientOptions = {},
): Promise<ProductJob> {
  return request<ProductJob>(
    `/api/v1/jobs/${encodeURIComponent(jobId)}`,
    { method: "GET" },
    productJobSchema.parse,
    options,
  )
}

/** List parse attempts for a product, preserving V1 history and V2 snapshots. */
export async function listProductParseJobs(
  productId: string,
  options: ProductsClientOptions = {},
): Promise<ProductJobPage> {
  return request<ProductJobPage>(
    `/api/v1/products/${encodeURIComponent(productId)}/parse-jobs`,
    { method: "GET" },
    productJobPageSchema.parse,
    options,
  )
}

/** Submit the canonical product-file parse request. The server adds the TEXT/TABLE/METADATA baseline. */
export async function parseProductFile(
  productId: string,
  productFileId: string,
  input: ProductEvidenceParseRequest = {},
  options: ProductsApiCommandOptions = {},
): Promise<{ jobId: string; status: 'ACCEPTED' }> {
  const body = productEvidenceParseRequestSchema.parse(input)
  return request<{ jobId: string; status: 'ACCEPTED' }>(
    `/api/v1/products/${encodeURIComponent(productId)}/files/${encodeURIComponent(productFileId)}/parse`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(options.idempotencyKey === undefined ? {} : { "Idempotency-Key": options.idempotencyKey }),
      },
      body: JSON.stringify(body),
    },
    acceptedJobSchema.parse,
    options,
  )
}

export interface ProductsApiCommandOptions extends ProductsClientOptions {
  readonly idempotencyKey?: string
}

/** Create a real product record. Requires the `product.manage` permission. */
export async function createProduct(
  input: { name: string; description?: string },
  options: ProductsClientOptions = {},
): Promise<ProductView> {
  const body = createProductRequestSchema.parse(input)
  return request<ProductView>("/api/v1/products", {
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
): Promise<{ product: ProductView; file: ProductFileView }> {
  const product = await createProduct({ name: input.name, description: input.description }, options)
  const fetchImpl = options.fetchImpl ?? fetch
  const uploadId = await uploadGenericFile(input.file, fetchImpl)
  const file = await request<ProductFileView>(`/api/v1/products/${encodeURIComponent(product.id)}/files`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ uploadId }),
  }, productFileViewSchema.parse, options)
  return { product, file }
}

async function uploadGenericFile(file: File, fetchImpl: typeof fetch): Promise<string> {
  const json = async (url: string, init: RequestInit) => {
    const response = await fetchImpl(url, { ...init, credentials: 'include' })
    if (!response.ok) throw new ProductsApiError(response.status, await response.json().catch(() => undefined))
    return response.json() as Promise<Record<string, unknown>>
  }
  const created = await json('/api/v1/uploads', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ originalName: file.name, declaredMimeType: file.type || 'application/octet-stream', size: String(file.size) }),
  })
  const id = String(created.id ?? created.uploadId ?? '')
  const partSize = Number(created.partSize)
  const partCount = Number(created.partCount)
  if (!id || !Number.isSafeInteger(partSize) || !Number.isSafeInteger(partCount)) throw new Error('上传初始化响应无效')
  const partNumbers = Array.from({ length: partCount }, (_, index) => index + 1)
  const signed = await json(`/api/v1/uploads/${encodeURIComponent(id)}/parts`, {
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
  await json(`/api/v1/uploads/${encodeURIComponent(id)}/complete`, {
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
  const response = await (options.fetchImpl ?? fetch)(`${apiBaseUrl()}${path}`, {
    ...init,
    credentials: "include",
  })
  const body = await response.json().catch(() => undefined)
  if (!response.ok) throw new ProductsApiError(response.status, body)
  return parse(body)
}

function apiBaseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "")
}
