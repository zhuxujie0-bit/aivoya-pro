import type { XiweiKnowledge } from "./product-analysis-api"
import {
  calculateProductScoreProjection,
  type ProductKnowledgeEvidence,
  type ProductKnowledgeItem,
  type ProductKnowledgeMaterial,
  type ProductKnowledgeSource,
  type ProductScoreProjection,
} from "./product-dimension-scoring"
import type { ProductDimensionScoreRepository } from "./product-dimension-score-repository"
import {
  overviewSummaryCacheKey,
  summarizeProductPositioning,
  type ProductOverviewSummary,
  type ProductOverviewSummaryEnv,
} from "./product-overview-summary"
import { actorCan, type ActorResolver } from "./request-actor"

const PRODUCT_INSIGHTS_PREFIX = "/api/v1/product-insights"
const PRODUCT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const DIMENSION_MAP: Record<string, keyof XiweiKnowledge> = {
  FACTS: "facts",
  ADVANTAGES: "advantages",
  BENEFITS: "benefits",
  ROLES: "roles",
  SCENARIOS: "scenarios",
  LIMITS: "limits",
  CREDIBILITY: "credibility",
}

export interface ProductKnowledgeSourceClient {
  load(productId: string, request: Request): Promise<ProductKnowledgeSource>
}

export interface ProductInsightsContext {
  actorResolver: ActorResolver
  repository: ProductDimensionScoreRepository
  source: ProductKnowledgeSourceClient
  now?: () => Date
  /** 缺省时不生成定位短文，接口其余部分照常工作。 */
  summaryEnv?: ProductOverviewSummaryEnv
  summaryFetch?: typeof fetch
}

export interface ProductInsightsDto {
  ok: true
  productId: string
  calculatedAt: string
  overview: ProductScoreProjection["overview"] & { summary?: ProductOverviewSummary }
  materialSummary: ProductScoreProjection["materialSummary"]
  dimensions: ProductScoreProjection["dimensions"]
}

export function isProductInsightsApiPath(pathname: string): boolean {
  return pathname === PRODUCT_INSIGHTS_PREFIX || pathname.startsWith(`${PRODUCT_INSIGHTS_PREFIX}/`)
}

export async function handleProductInsightsRequest(
  request: Request,
  context: ProductInsightsContext,
): Promise<Response> {
  const pathname = new URL(request.url).pathname.replace(/\/+$/u, "")
  const match = pathname.match(/^\/api\/v1\/product-insights\/([^/]+)\/dimension-scores$/u)
  if (!match) return json({ ok: false, error: { message: "产品评分接口不存在。" } }, 404)
  if (request.method !== "GET") return json({ ok: false, error: { message: "仅支持读取产品评分。" } }, 405)

  const productId = decodeURIComponent(match[1]!)
  if (!PRODUCT_ID_PATTERN.test(productId)) {
    return json({ ok: false, error: { message: "产品标识格式不正确。" } }, 400)
  }

  let actor
  try {
    actor = await context.actorResolver.resolve(request)
  } catch {
    return json({ ok: false, error: { message: "请先登录。" } }, 401)
  }
  if (!actorCan(actor, "product.read")) {
    return json({ ok: false, error: { message: "当前账号无权查看产品评分。" } }, 403)
  }

  try {
    const projection = await refreshProjection({
      tenantId: actor.tenantId,
      productId,
      request,
      context,
    })
    // 定位短文按知识指纹缓存，知识没变就不再调模型。写不出来时这一栏留空，
    // 事实清单照常展示——绝不因为少一段话就让整个评分接口失败。
    const summary = context.summaryEnv && context.summaryFetch
      ? await summarizeProductPositioning({
        cacheKey: overviewSummaryCacheKey(actor.tenantId, projection),
        productName: productId,
        projection,
        env: context.summaryEnv,
        fetchImpl: context.summaryFetch,
      })
      : null
    return json(toDto(projection, summary), 200, { "Cache-Control": "no-store" })
  } catch (error) {
    if (error instanceof ProductKnowledgeSourceError) {
      if (error.status === 401) return json({ ok: false, error: { message: "请先登录。" } }, 401)
      if (error.status === 403) return json({ ok: false, error: { message: "当前账号无权查看该产品。" } }, 403)
      if (error.status === 404) return json({ ok: false, error: { message: "未找到该产品。" } }, 404)
    }
    console.warn("[product-insights] refresh failed:", error)
    return json({ ok: false, error: { message: "产品评分暂不可用，请稍后重试。" } }, 502)
  }
}

export function createCanonicalProductKnowledgeSourceClient(options: {
  apiBaseUrl: string
  fetch?: typeof fetch
}): ProductKnowledgeSourceClient {
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis)
  return {
    async load(productId, request) {
      const [materials, items] = await Promise.all([
        listAllCanonicalPages(
          options.apiBaseUrl,
          `/api/v1/products/${encodeURIComponent(productId)}/files`,
          request,
          fetcher,
          parseMaterial,
        ),
        listAllCanonicalPages(
          options.apiBaseUrl,
          `/api/v1/products/${encodeURIComponent(productId)}/knowledge`,
          request,
          fetcher,
          parseKnowledgeItem,
        ),
      ])
      return { productId, materials, items }
    },
  }
}

const refreshes = new Map<string, Promise<ProductScoreProjection>>()

async function refreshProjection(input: {
  tenantId: string
  productId: string
  request: Request
  context: ProductInsightsContext
}): Promise<ProductScoreProjection> {
  const key = `${input.tenantId}\u0000${input.productId}`
  const active = refreshes.get(key)
  if (active) return active
  const refresh = (async () => {
    // Loading the canonical source on every read is also the authorization check.
    // The persisted score is only replaced when that deterministic source changes.
    const source = await input.context.source.load(input.productId, input.request)
    const calculated = calculateProductScoreProjection(
      source,
      (input.context.now ?? (() => new Date()))().toISOString(),
    )
    const stored = await input.context.repository.find(input.tenantId, input.productId)
    if (stored?.sourceFingerprint === calculated.sourceFingerprint) return stored
    await input.context.repository.replace(input.tenantId, calculated)
    const persisted = await input.context.repository.find(input.tenantId, input.productId)
    if (!persisted) throw new Error("Persisted product score could not be read back")
    return persisted
  })()
  refreshes.set(key, refresh)
  try {
    return await refresh
  } finally {
    if (refreshes.get(key) === refresh) refreshes.delete(key)
  }
}

async function listAllCanonicalPages<T>(
  apiBaseUrl: string,
  pathname: string,
  request: Request,
  fetcher: typeof fetch,
  parseItem: (value: unknown) => T,
): Promise<T[]> {
  const items: T[] = []
  let cursor: string | null = null
  for (let pageNumber = 0; pageNumber < 100; pageNumber += 1) {
    const url = new URL(pathname, ensureTrailingSlash(apiBaseUrl))
    url.searchParams.set("limit", "100")
    if (cursor) url.searchParams.set("cursor", cursor)
    const response = await fetcher(url, { method: "GET", headers: canonicalHeaders(request) })
    if (!response.ok) throw new ProductKnowledgeSourceError(response.status)
    const body = record(await response.json())
    if (!body || !Array.isArray(body.items)) throw new ProductKnowledgeSourceError(502)
    items.push(...body.items.map(parseItem))
    if (body.nextCursor === null) return items
    if (typeof body.nextCursor !== "string" || !body.nextCursor) throw new ProductKnowledgeSourceError(502)
    cursor = body.nextCursor
  }
  throw new ProductKnowledgeSourceError(502)
}

function parseMaterial(value: unknown): ProductKnowledgeMaterial {
  const item = requiredRecord(value)
  return {
    id: requiredString(item.id),
    fileName: requiredString(item.originalName),
    status: requiredString(item.status),
    sha256: requiredString(item.sha256),
    createdAt: optionalString(item.createdAt),
  }
}

function parseKnowledgeItem(value: unknown): ProductKnowledgeItem {
  const item = requiredRecord(value)
  const currentVersion = requiredRecord(item.currentVersion)
  const dimension = DIMENSION_MAP[requiredString(item.dimension)]
  if (!dimension) throw new ProductKnowledgeSourceError(502)
  const rawEvidence = currentVersion.evidence
  if (!Array.isArray(rawEvidence)) throw new ProductKnowledgeSourceError(502)
  return {
    id: requiredString(item.id),
    dimension,
    versionId: requiredString(currentVersion.id),
    versionNumber: requiredNumber(currentVersion.versionNumber),
    versionCreatedAt: optionalString(currentVersion.createdAt),
    title: requiredString(currentVersion.title),
    body: requiredString(currentVersion.body),
    evidence: rawEvidence.map(parseEvidence),
  }
}

function parseEvidence(value: unknown): ProductKnowledgeEvidence {
  const item = requiredRecord(value)
  return {
    id: optionalString(item.id),
    productFileId: requiredString(item.productFileId),
    locator: item.locator,
    excerpt: requiredString(item.excerpt),
  }
}

function canonicalHeaders(request: Request): Headers {
  const headers = new Headers({ Accept: "application/json" })
  for (const name of ["cookie", "authorization"] as const) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  return headers
}

function toDto(projection: ProductScoreProjection, summary: ProductOverviewSummary | null): ProductInsightsDto {
  return {
    ok: true,
    productId: projection.productId,
    calculatedAt: projection.calculatedAt,
    overview: summary ? { ...projection.overview, summary } : projection.overview,
    materialSummary: projection.materialSummary,
    dimensions: projection.dimensions,
  }
}

class ProductKnowledgeSourceError extends Error {
  readonly status: number

  constructor(status: number) {
    super("Canonical product knowledge is unavailable")
    this.status = status
  }
}

function requiredRecord(value: unknown): Record<string, unknown> {
  const parsed = record(value)
  if (!parsed) throw new ProductKnowledgeSourceError(502)
  return parsed
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function requiredString(value: unknown): string {
  if (typeof value !== "string" || !value) throw new ProductKnowledgeSourceError(502)
  return value
}

function requiredNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new ProductKnowledgeSourceError(502)
  return value
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith("/") ? value : `${value}/`
}

function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  })
}
