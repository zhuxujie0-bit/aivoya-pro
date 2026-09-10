import { readFile } from "node:fs/promises"

import { describe, expect, it, vi } from "vitest"

import type { ProductDimensionScoreRepository } from "./product-dimension-score-repository"
import type { ProductKnowledgeSource, ProductScoreProjection } from "./product-dimension-scoring"
import {
  createCanonicalProductKnowledgeSourceClient,
  handleProductInsightsRequest,
  type ProductKnowledgeSourceClient,
} from "./product-insights-api"

const PRODUCT_ID = "11111111-1111-4111-8111-111111111111"

describe("product insights API", () => {
  it("persists on first read, reads database edits, and refreshes when parsed material composition changes", async () => {
    const repository = new MemoryRepository()
    let sourceValue = source()
    const sourceClient: ProductKnowledgeSourceClient = { async load() { return sourceValue } }
    let clock = 0
    const context = {
      repository,
      source: sourceClient,
      actorResolver: { async resolve() { return { tenantId: "tenant-a", userId: "user-a", role: "sales" as const } } },
      now: () => new Date(clock++ * 1000),
    }

    const first = await handleProductInsightsRequest(request(), context)
    const firstBody = await first.json()
    expect(first.status).toBe(200)
    expect(repository.replaceCalls).toBe(1)
    expect(firstBody.dimensions).toHaveLength(6)
    expect(firstBody.overview).toMatchObject({ label: "产品简介 / 产品定位", hasData: true })
    expect(JSON.stringify(firstBody)).not.toMatch(/FACTS|ADVANTAGES|AI_EXTRACTED|providerKey/u)

    repository.editScore("tenant-a", PRODUCT_ID, "advantages", 42)
    const secondBody = await (await handleProductInsightsRequest(request(), context)).json()
    expect(repository.replaceCalls).toBe(1)
    expect(secondBody.dimensions.find((item: { key: string }) => item.key === "advantages").score).toBe(42)

    sourceValue = {
      ...sourceValue,
      materials: [...sourceValue.materials, {
        id: "file-2",
        fileName: "新追加资料.pdf",
        status: "PARSED",
        sha256: "b".repeat(64),
      }],
    }
    const thirdBody = await (await handleProductInsightsRequest(request(), context)).json()
    expect(repository.replaceCalls).toBe(2)
    expect(thirdBody.dimensions.find((item: { key: string }) => item.key === "advantages").reason)
      .toContain("当前关联 2 份资料，2 份已完成解析")
  })

  it("enforces product.read before loading or returning a tenant-scoped projection", async () => {
    const load = vi.fn()
    const response = await handleProductInsightsRequest(request(), {
      repository: new MemoryRepository(),
      source: { load },
      actorResolver: {
        async resolve() {
          return { tenantId: "tenant-a", userId: "viewer-a", role: "viewer" as const, permissions: [] }
        },
      },
    })
    expect(response.status).toBe(403)
    expect(load).not.toHaveBeenCalled()
  })

  it("maps canonical dimensions and evidence locators without exposing internal values", async () => {
    const fetcher = vi.fn(async (url: URL | RequestInfo) => {
      const pathname = new URL(String(url)).pathname
      if (pathname.endsWith("/files")) {
        return Response.json({ items: [{
          id: "file-1", originalName: "规格书.pdf", status: "PARSED", sha256: "a".repeat(64), createdAt: "2026-09-01T00:00:00.000Z",
        }], nextCursor: null })
      }
      return Response.json({ items: [{
        id: "knowledge-1",
        dimension: "ADVANTAGES",
        currentVersion: {
          id: "version-1",
          versionNumber: 1,
          createdAt: "2026-09-02T00:00:00.000Z",
          title: "耐高压",
          body: "在额定工况下保持稳定输出。",
          evidence: [{
            id: "44444444-4444-4444-8444-444444444444",
            productFileId: "file-1",
            locator: { type: "PAGE", pageNumber: 3 },
            excerpt: "额定压力参数",
          }],
        },
      }], nextCursor: null })
    })
    const client = createCanonicalProductKnowledgeSourceClient({
      apiBaseUrl: "http://127.0.0.1:3355",
      fetch: fetcher as typeof fetch,
    })
    const loaded = await client.load(PRODUCT_ID, request({ Cookie: "aivoya_session=test" }))
    expect(loaded.items[0]).toMatchObject({ dimension: "advantages" })
    expect(loaded.materials[0]).toMatchObject({ createdAt: "2026-09-01T00:00:00.000Z" })
    expect(loaded.items[0]).toMatchObject({ versionCreatedAt: "2026-09-02T00:00:00.000Z" })
    expect(loaded.items[0]?.evidence[0]).toMatchObject({ id: "44444444-4444-4444-8444-444444444444" })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls.every((call) => (call[1] as RequestInit).headers instanceof Headers
      && ((call[1] as RequestInit).headers as Headers).get("cookie") === "aivoya_session=test")).toBe(true)
  })

  it("keeps every migration statement replay-safe", async () => {
    const migration = await readFile(new URL(
      "../../prisma/migrations/20260907153000_product_dimension_scores/migration.sql",
      import.meta.url,
    ), "utf8")
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS "ProductKnowledgeScoreProfile"/u)
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS "ProductDimensionScore"/u)
    expect(migration).not.toMatch(/CREATE (?:UNIQUE )?INDEX (?!IF NOT EXISTS)/u)
    expect(migration).not.toMatch(/ADD COLUMN (?!IF NOT EXISTS)/u)
  })
})

class MemoryRepository implements ProductDimensionScoreRepository {
  readonly values = new Map<string, ProductScoreProjection>()
  replaceCalls = 0

  async find(tenantId: string, productId: string) {
    return structuredClone(this.values.get(this.key(tenantId, productId)) ?? null)
  }

  async replace(tenantId: string, projection: ProductScoreProjection) {
    this.replaceCalls += 1
    this.values.set(this.key(tenantId, projection.productId), structuredClone(projection))
  }

  editScore(tenantId: string, productId: string, dimension: string, score: number) {
    const projection = this.values.get(this.key(tenantId, productId))!
    const item = projection.dimensions.find(({ key }) => key === dimension)!
    item.score = score
  }

  private key(tenantId: string, productId: string) {
    return `${tenantId}:${productId}`
  }
}

function source(): ProductKnowledgeSource {
  return {
    productId: PRODUCT_ID,
    materials: [{ id: "file-1", fileName: "规格书.pdf", status: "PARSED", sha256: "a".repeat(64) }],
    items: [
      {
        id: "fact-1",
        dimension: "facts",
        versionId: "fact-version-1",
        versionNumber: 1,
        title: "产品定位",
        body: "适用于工业流体输送的高压泵。",
        evidence: [{ productFileId: "file-1", locator: { type: "PAGE", pageNumber: 1 }, excerpt: "产品概述" }],
      },
      {
        id: "advantage-1",
        dimension: "advantages",
        versionId: "advantage-version-1",
        versionNumber: 1,
        title: "稳定性",
        body: "在额定工况下保持稳定输出。",
        evidence: [{ productFileId: "file-1", locator: { type: "PAGE", pageNumber: 2 }, excerpt: "性能参数" }],
      },
    ],
  }
}

function request(headers?: HeadersInit) {
  return new Request(`http://localhost/api/v1/product-insights/${PRODUCT_ID}/dimension-scores`, {
    method: "GET",
    headers,
  })
}
