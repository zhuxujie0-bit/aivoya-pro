// Import from the product subpath (not the barrel) so the browser bundle does not
// drag in server-only contracts modules (agent-runtime → node:crypto).
import { acceptedJobSchema } from '@aivoya/contracts/assets'
import { cursorPageSchema } from '@aivoya/contracts/cursor'
import { uploadViewSchema } from '@aivoya/contracts/uploads'
import {
  createProductRequestSchema,
  productFilePageSchema,
  productFileViewSchema,
  productImageProgressSchema,
  productParseJobListItemSchema,
  productParseJobViewSchema,
  productPageSchema,
  productViewSchema,
  knowledgeEntryPageSchema,
} from "@aivoya/contracts/products"
import type { KnowledgeEntryView, ProductFileView, ProductView } from "@aivoya/contracts/products"
import { z } from "zod"

export type ProductPage = z.output<typeof productPageSchema>
export type ProductFilePage = z.output<typeof productFilePageSchema>
export type ProductParseFailureReason =
  | 'TIMEOUT'
  | 'INPUT_INVALID'
  | 'PROVIDER_UNAVAILABLE'
  | 'OUTPUT_INVALID'
  | 'WORKER_UNAVAILABLE'
  | 'CANCELLED'
  | 'UNKNOWN'
export type ProductParseJobView = z.output<typeof productParseJobListItemSchema>

export type GrowthRunAgentStatus = 'pending' | 'running' | 'done' | 'failed' | 'unavailable'
export type GrowthRunStepStatus = 'pending' | 'running' | 'done' | 'failed'

export interface GrowthRunProductInput {
  /** canonical 产品 id。服务端把它落进运行记录，用来回答「这次跑的是哪个产品」。 */
  readonly productId?: string
  readonly productName: string
  readonly confidence: number
  readonly summary: string
  readonly knowledge: Readonly<{
    facts: readonly string[]
    advantages: readonly string[]
    benefits: readonly string[]
    roles: readonly string[]
    scenarios: readonly string[]
    limits: readonly string[]
    credibility: readonly string[]
  }>
}

export interface GrowthRunAgentView {
  readonly key: string
  readonly name: string
  readonly cnName: string
  readonly status: GrowthRunAgentStatus
  readonly summary?: string
  readonly error?: string
}

export interface GrowthRunView {
  readonly status: 'running' | 'done' | 'failed'
  readonly startedAt?: string
  readonly agents: readonly GrowthRunAgentView[]
  readonly error?: { readonly message?: string }
}

export interface GrowthRunStepRecord {
  readonly agentKey: string
  readonly status: GrowthRunStepStatus
  readonly summary: string | null
  readonly startedAt: string | null
  readonly finishedAt: string | null
}

export interface GrowthRunRecord {
  readonly id: string
  readonly productId: string | null
  readonly productName: string | null
  readonly status: 'running' | 'done' | 'failed'
  readonly startedAt: string
  readonly finishedAt: string | null
  readonly steps: readonly GrowthRunStepRecord[]
}

export interface GrowthRunAgentStats {
  readonly agentKey: string
  readonly running: number
  readonly succeededLast24Hours: number
  readonly failedLast24Hours: number
  readonly latest: {
    readonly status: GrowthRunStepStatus
    readonly summary: string | null
    readonly finishedAt: string | null
  } | null
}

export interface GrowthRunAgentStatsResponse {
  readonly agents: readonly GrowthRunAgentStats[]
  readonly today: {
    readonly executionCount: number
    readonly successRate: number | null
    readonly averageDurationMs: number | null
  }
  readonly running: number
}

export interface GrowthRunHistoryOptions extends ProductsClientOptions {
  readonly limit?: number
}

const productParseJobPageSchema = cursorPageSchema(productParseJobListItemSchema)
// Evidence v2 侧的 job 视图（ProductDetail 轮询单个 job 时使用）。
const productJobSchema = z.object({
  id: z.string().uuid(),
  type: z.string().min(1),
  status: z.enum(['ACCEPTED', 'QUEUED', 'RUNNING', 'SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED']),
  generation: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  progress: z.number().int().min(0).max(100),
  imageProgress: productImageProgressSchema.optional(),
  result: z.unknown().nullable(),
  errorCode: z.string().nullable(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
}).strict()
const growthRunViewSchema = z.object({
  ok: z.literal(true).optional(),
  status: z.enum(['running', 'done', 'failed']),
  startedAt: z.string().optional(),
  agents: z.array(z.object({
    key: z.string().min(1),
    name: z.string().min(1),
    cnName: z.string().min(1),
    status: z.enum(['pending', 'running', 'done', 'failed', 'unavailable']),
    output: z.unknown().optional(),
    summary: z.string().optional(),
    error: z.string().optional(),
  }).strict()),
  error: z.object({ message: z.string().optional() }).strict().optional(),
}).strict()
const growthRunHistorySchema = z.object({
  ok: z.literal(true),
  runs: z.array(z.object({
    id: z.string().min(1),
    productId: z.string().nullable(),
    productName: z.string().nullable(),
    status: z.enum(['running', 'done', 'failed']),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
    steps: z.array(z.object({
      agentKey: z.string().min(1),
      status: z.enum(['pending', 'running', 'done', 'failed']),
      summary: z.string().nullable(),
      startedAt: z.string().nullable(),
      finishedAt: z.string().nullable(),
    }).strict()),
  }).strict()),
}).strict()
const growthRunAgentStatsSchema = z.object({
  ok: z.literal(true),
  agents: z.array(z.object({
    agentKey: z.string().min(1),
    running: z.number().int().nonnegative(),
    succeededLast24Hours: z.number().int().nonnegative(),
    failedLast24Hours: z.number().int().nonnegative(),
    latest: z.object({
      status: z.enum(['pending', 'running', 'done', 'failed']),
      summary: z.string().nullable(),
      finishedAt: z.string().nullable(),
    }).strict().nullable(),
  }).strict()),
  today: z.object({
    executionCount: z.number().int().nonnegative(),
    successRate: z.number().min(0).max(1).nullable(),
    averageDurationMs: z.number().nonnegative().nullable(),
  }).strict(),
  running: z.number().int().nonnegative(),
}).strict()
const productDimensionScoresSchema = z.object({
  ok: z.literal(true),
  productId: z.string().min(1),
  calculatedAt: z.string().datetime({ offset: true }),
  overview: z.object({
    label: z.literal('产品简介 / 产品定位'),
    hasData: z.boolean(),
    items: z.array(z.object({
      id: z.string().min(1).optional(),
      title: z.string(),
      content: z.string(),
      sources: z.array(z.object({
        id: z.string().min(1).optional(),
        evidenceId: z.string().min(1).optional(),
        productFileId: z.string().min(1).optional(),
        fileName: z.string(),
        location: z.string(),
        createdAt: z.string().datetime({ offset: true }).nullable().optional(),
      }).strict()),
    }).strict()),
    // 基于同一批事实生成：summary 说「这是什么」，positioning 三条说「给谁用 / 什么场景 /
    // 订之前要知道什么」。模型不可用、事实太少或某条撑不起来时相应部分不返回。
    summary: z.object({
      zh: z.string().min(1),
      en: z.string().min(1),
      positioning: z.object({
        zh: z.object({ buyer: z.string(), scenario: z.string(), constraint: z.string() }).strict(),
        en: z.object({ buyer: z.string(), scenario: z.string(), constraint: z.string() }).strict(),
      }).strict().optional(),
    }).strict().optional(),
  }).strict(),
  materialSummary: z.object({
    total: z.number().int().nonnegative(),
    parsed: z.number().int().nonnegative(),
  }).strict(),
  dimensions: z.array(z.object({
    key: z.enum(['advantages', 'benefits', 'roles', 'scenarios', 'limits', 'credibility']),
    label: z.string(),
    score: z.number().min(0).max(100),
    hasData: z.boolean(),
    reason: z.string(),
    metrics: z.object({
      itemCount: z.number().int().nonnegative(),
      substantiveItemCount: z.number().int().nonnegative(),
      evidenceBackedItemCount: z.number().int().nonnegative(),
      preciseEvidenceItemCount: z.number().int().nonnegative(),
      sourceFileCount: z.number().int().nonnegative(),
      averageContentLength: z.number().nonnegative(),
    }).strict(),
  }).strict()),
}).strict()
const productProfileImageStateSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ready'), mimeType: z.string().nullable(), byteSize: z.number().int().nonnegative().nullable(), contentPath: z.string().min(1), updatedAt: z.string().datetime({ offset: true }) }).strict(),
  // startedAt 是可选的：这个字段是后加的，而部署里前端和 web server 是同一个包、
  // 但云端可能先滚到旧版本。缺了它环就退回不定态（只转不填），不会解析失败。
  z.object({ status: z.literal('pending'), message: z.string(), startedAt: z.string().datetime({ offset: true }).optional() }).strict(),
  // reason 只在「被中断」时出现：进程被部署重启杀掉，不是出图服务的问题，重试几乎必然成功。
  z.object({ status: z.literal('failed'), message: z.string(), reason: z.literal('interrupted').optional() }).strict(),
  z.object({ status: z.literal('empty'), message: z.string() }).strict(),
])
const productProfileImagesSchema = z.object({
  ok: z.literal(true),
  productId: z.string().min(1),
  avatar: productProfileImageStateSchema,
  cover: productProfileImageStateSchema,
}).strict()
export type ProductJob = z.output<typeof productJobSchema> & {
  readonly productFileId?: string
}
export type ProductDimensionScores = z.output<typeof productDimensionScoresSchema>
export type ProductProfileImageState = z.output<typeof productProfileImageStateSchema>
export type ProductProfileImages = z.output<typeof productProfileImagesSchema>
export type { ProductFileView, ProductView }

export interface ProductsClientOptions {
  readonly fetchImpl?: typeof fetch
  readonly apiBaseUrl?: string
  /** Optional browser-side upload progress callback, reported across all parts. */
  readonly onUploadProgress?: (progress: number) => void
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

export type ProductUploadErrorCode = 'UPLOAD_STORAGE_UNREACHABLE' | 'UPLOAD_COMPLETE_FAILED'

export class ProductUploadError extends Error {
  readonly code: ProductUploadErrorCode

  constructor(code: ProductUploadErrorCode, options?: ErrorOptions) {
    super(code, options)
    this.name = 'ProductUploadError'
    this.code = code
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

/** Read the evidence-backed six-dimension score projection for one product. */
export async function getProductDimensionScores(
  productId: string,
  options: ProductsClientOptions = {},
): Promise<ProductDimensionScores> {
  return request<ProductDimensionScores>(
    `/product-insights/${encodeURIComponent(productId)}/dimension-scores`,
    { method: 'GET', cache: 'no-store' },
    productDimensionScoresSchema.parse,
    options,
  )
}

/** Read the generated avatar and cover state for one product. */
export async function getProductProfileImages(
  productId: string,
  options: ProductsClientOptions = {},
): Promise<ProductProfileImages> {
  return request<ProductProfileImages>(
    `/product-profile-images/${encodeURIComponent(productId)}`,
    { method: 'GET', cache: 'no-store' },
    productProfileImagesSchema.parse,
    options,
  )
}

/** Start the explicitly user-confirmed growth workflow for one parsed product. */
export async function startGrowthRun(
  product: GrowthRunProductInput,
  options: ProductsClientOptions = {},
  idempotencyKey: string = crypto.randomUUID(),
): Promise<{ runId: string }> {
  return request<{ runId: string }>(
    '/growth-run/jobs',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({ product }),
    },
    (value) => {
      const body = z.object({ ok: z.literal(true), runId: z.string().min(1) }).strict().parse(value)
      return { runId: body.runId }
    },
    options,
  )
}

/** Read the live status of a growth workflow without collapsing failures into an empty state. */
export async function getGrowthRun(runId: string, options: ProductsClientOptions = {}): Promise<GrowthRunView> {
  return request<GrowthRunView>(
    `/growth-run/jobs/${encodeURIComponent(runId)}`,
    { method: 'GET', cache: 'no-store' },
    (value) => growthRunViewSchema.parse(value),
    options,
  )
}

/** Read tenant-scoped growth-run history; the first item is the most recent persisted run. */
export async function listGrowthRuns(
  options: GrowthRunHistoryOptions = {},
): Promise<{ runs: readonly GrowthRunRecord[] }> {
  const requestedLimit = Number.isFinite(options.limit) ? Math.trunc(options.limit as number) : 10
  const limit = Math.min(50, Math.max(1, requestedLimit))
  return request<{ runs: readonly GrowthRunRecord[] }>(
    `/growth-run/runs?limit=${limit}`,
    { method: 'GET', cache: 'no-store' },
    (value) => {
      const body = growthRunHistorySchema.parse(value)
      return { runs: body.runs }
    },
    options,
  )
}

/** Read tenant-scoped growth-run step statistics for the Agent center. */
export async function getGrowthRunAgentStats(
  options: ProductsClientOptions = {},
): Promise<GrowthRunAgentStatsResponse> {
  return request<GrowthRunAgentStatsResponse>(
    '/growth-run/agent-stats',
    { method: 'GET', cache: 'no-store' },
    (value) => {
      const body = growthRunAgentStatsSchema.parse(value)
      return {
        agents: body.agents,
        today: body.today,
        running: body.running,
      }
    },
    options,
  )
}

export async function updateProductName(
  productId: string,
  name: string,
  options: ProductsClientOptions = {},
): Promise<ProductView> {
  return request<ProductView>(
    `/products/${encodeURIComponent(productId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({ name }),
    },
    productViewSchema.parse,
    options,
  )
}

export async function archiveProduct(
  productId: string,
  options: ProductsClientOptions = {},
): Promise<ProductView> {
  return request<ProductView>(
    `/products/${encodeURIComponent(productId)}`,
    {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
    },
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

/** List the persisted, evidence-backed Knowledge entries for one canonical product. */
export async function listProductKnowledge(
  productId: string,
  options: ProductsClientOptions = {},
): Promise<{ items: KnowledgeEntryView[]; nextCursor: null }> {
  return listAllPages(`/products/${encodeURIComponent(productId)}/knowledge`, knowledgeEntryPageSchema.parse, options, { cache: 'no-store' })
}

/** List this product's parse jobs with their source file relation for reload-safe progress. */
export async function listProductParseJobs(
  productId: string,
  options: ProductsClientOptions = {},
): Promise<{ items: ProductParseJobView[]; nextCursor: null }> {
  return listAllPages(`/products/${encodeURIComponent(productId)}/parse-jobs`, productParseJobPageSchema.parse, options, { cache: 'no-store' })
}

export async function startProductFileParse(
  productId: string,
  fileId: string,
  options: ProductsClientOptions = {},
  idempotencyKey = crypto.randomUUID(),
) {
  return request(`/products/${encodeURIComponent(productId)}/files/${encodeURIComponent(fileId)}/parse`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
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

export async function getJob(jobId: string, options: ProductsClientOptions = {}) {
  return request(`/jobs/${encodeURIComponent(jobId)}`, { method: 'GET', cache: 'no-store' }, productParseJobViewSchema.parse, options)
}

/** Read one canonical background job, including the V2 immutable evidence snapshot on completion. */
export async function getProductJob(
  jobId: string,
  options: ProductsClientOptions = {},
  productId?: string,
): Promise<ProductJob> {
  if (productId) {
    const page = await listProductParseJobs(productId, options)
    const job = page.items.find((item) => item.id === jobId)
    if (!job) throw new ProductsApiError(404, { code: 'PRODUCT_PARSE_JOB_NOT_FOUND' })
    return job
  }
  return request<ProductJob>(
    `/jobs/${encodeURIComponent(jobId)}`,
    { method: "GET", cache: 'no-store' },
    productJobSchema.parse,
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
    `/products/${encodeURIComponent(productId)}/files/${encodeURIComponent(productFileId)}/parse`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": options.idempotencyKey ?? crypto.randomUUID(),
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
  idempotencyKey = crypto.randomUUID(),
): Promise<ProductView> {
  const body = createProductRequestSchema.parse(input)
  const product = await request<ProductView>("/products", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(body),
  }, productViewSchema.parse, options)
  return product
}

/**
 * 触发产品头像与封面的生成。
 *
 * 这个调用曾经挂在 `createProduct` 的副作用里，产品一建出来就跑——那时还没有任何
 * 解析结果，服务端只能拿产品名去猜，生成的图和产品对不上。现在改由调用方在
 * **首份资料解析完成之后**触发，服务端的 factsProvider 才取得到真实事实。
 *
 * `mode: "initial"` 在服务端是幂等的（`claimInitial` 抢不到就直接返回），所以
 * 追加资料重复调用不会重跑，也不会覆盖已有的图。
 *
 * 故意 best-effort：出图失败绝不能把一次成功的上传变成失败的操作。
 */
export async function requestProductProfileImages(
  product: { id: string; name: string },
  mode: "initial" | "manual" = "initial",
): Promise<void> {
  try {
    // 走浏览器原生 transport 而不是注入的产品 API transport：调用方的请求 mock
    // 应该只覆盖 canonical 产品接口，不该连带拦下这个视觉增强调用。
    await fetch(`/api/v1/product-profile-images/${encodeURIComponent(product.id)}/generate`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productName: product.name, mode }),
    })
  } catch {
    // 产品记录本身才是用户动作的真源，视觉增强是可选的。
  }
}

export async function createProductWithFile(
  input: { name: string; description?: string; file: File },
  options: ProductsClientOptions = {},
): Promise<{ product: ProductView; file: ProductFileView }> {
  const fetchImpl = options.fetchImpl ?? fetch
  const baseUrl = apiBaseUrl(options)
  const uploadId = await uploadGenericFile(input.file, fetchImpl, baseUrl)
  const product = await createProduct({ name: input.name, description: input.description }, options)
  const file = await request<ProductFileView>(`/products/${encodeURIComponent(product.id)}/files`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ uploadId }),
  }, productFileViewSchema.parse, options)
  return { product, file }
}

export async function createProductWithFileAndParse(
  input: { name: string; description?: string; file: File },
  options: ProductsClientOptions = {},
) {
  const operationKey = crypto.randomUUID()
  const uploadId = await uploadProductMaterial(input.file, options, `${operationKey}:upload`)
  const product = await createProduct({ name: input.name, description: input.description }, options, `${operationKey}:product`)
  const file = await attachProductFile(product.id, uploadId, options, `${operationKey}:attach`)
  const parseJob = await startProductFileParse(product.id, file.id, options, `${operationKey}:parse`)
  return { product, file, parseJob }
}

export async function uploadProductMaterial(
  file: File,
  options: ProductsClientOptions = {},
  idempotencyKey = crypto.randomUUID(),
): Promise<string> {
  return uploadGenericFile(file, options.fetchImpl ?? fetch, apiBaseUrl(options), idempotencyKey, options.onUploadProgress)
}

export async function attachProductFile(
  productId: string,
  uploadId: string,
  options: ProductsClientOptions = {},
  idempotencyKey = crypto.randomUUID(),
): Promise<ProductFileView> {
  return request(`/products/${encodeURIComponent(productId)}/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({ uploadId }),
  }, productFileViewSchema.parse, options)
}

async function uploadGenericFile(
  file: File,
  fetchImpl: typeof fetch,
  baseUrl: string,
  idempotencyKey = crypto.randomUUID(),
  onProgress?: (progress: number) => void,
): Promise<string> {
  const mimeType = declaredMimeType(file)
  const json = async (url: string, init: RequestInit) => {
    const response = await fetchImpl(url, { ...init, credentials: 'include' })
    if (!response.ok) throw new ProductsApiError(response.status, await response.json().catch(() => undefined))
    return response.json() as Promise<Record<string, unknown>>
  }
  const created = await json(`${baseUrl}/uploads`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({ originalName: file.name, declaredMimeType: mimeType, size: String(file.size) }),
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
    let response: Response
      try {
      const body = file.slice((number - 1) * partSize, Math.min(number * partSize, file.size))
      response = onProgress
        ? await putUploadPartWithProgress(url, mimeType, body, number - 1, partCount, onProgress)
        : await fetchImpl(url, { method: 'PUT', credentials: 'omit', headers: { 'Content-Type': mimeType }, body })
    } catch (error) {
      throw new ProductUploadError('UPLOAD_STORAGE_UNREACHABLE', { cause: error })
    }
    const etag = response.headers.get('etag')
    if (!response.ok) throw new ProductUploadError('UPLOAD_STORAGE_UNREACHABLE')
    if (!etag) throw new ProductUploadError('UPLOAD_COMPLETE_FAILED')
    parts.push({ partNumber: number, etag })
  }
  const completeUrl = `${baseUrl}/uploads/${encodeURIComponent(id)}/complete`
  const completeRequest: RequestInit = {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `${idempotencyKey}:complete` },
    body: JSON.stringify({ parts: parts.sort((a, b) => a.partNumber - b.partNumber) }),
  }
  try {
    await json(completeUrl, completeRequest)
  } catch {
    try {
      await json(completeUrl, completeRequest)
    } catch (replayError) {
      let state: z.output<typeof uploadViewSchema>
      try {
        state = uploadViewSchema.parse(await json(`${baseUrl}/uploads/${encodeURIComponent(id)}`, { method: 'GET' }))
      } catch (stateError) {
        throw new ProductUploadError('UPLOAD_COMPLETE_FAILED', { cause: stateError })
      }
      if (state.status !== 'COMPLETED') {
        throw new ProductUploadError('UPLOAD_COMPLETE_FAILED', { cause: replayError })
      }
    }
  }
  return id
}

function putUploadPartWithProgress(
  url: string,
  mimeType: string,
  body: Blob,
  completedParts: number,
  partCount: number,
  onProgress: (progress: number) => void,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('PUT', url)
    request.withCredentials = false
    request.setRequestHeader('Content-Type', mimeType)
    request.upload.onprogress = (event) => {
      const partProgress = event.lengthComputable && event.total > 0 ? event.loaded / event.total : 0
      onProgress(Math.min(1, (completedParts + partProgress) / Math.max(partCount, 1)))
    }
    request.onerror = () => reject(new TypeError('文件上传请求失败'))
    request.onabort = () => reject(new TypeError('文件上传请求已中断'))
    request.onload = () => {
      onProgress(Math.min(1, (completedParts + 1) / Math.max(partCount, 1)))
      resolve(new Response(null, {
        status: request.status,
        headers: request.getResponseHeader('etag') ? { etag: request.getResponseHeader('etag')! } : undefined,
      }))
    }
    request.send(body)
  })
}

function declaredMimeType(file: File): string {
  const extension = file.name.split('.').pop()?.toLowerCase()
  const canonical = ({
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  } as Record<string, string>)[extension ?? '']
  if (canonical) return canonical
  return file.type.trim().toLowerCase() || 'application/octet-stream'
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
  requestInit: RequestInit = {},
): Promise<{ items: T[]; nextCursor: null }> {
  const items: T[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  while (true) {
    const query = new URLSearchParams({ limit: '100', ...(cursor ? { cursor } : {}) })
    const page = await request(`${path}?${query}`, { method: 'GET', ...requestInit }, parse, options)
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
