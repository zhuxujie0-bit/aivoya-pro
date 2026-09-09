import { afterEach, describe, expect, it, vi } from "vitest"

import type { ProductScoreProjection } from "./product-dimension-scoring"
import {
  overviewSummaryCacheKey,
  resetOverviewSummaryCache,
  summarizeProductPositioning,
} from "./product-overview-summary"

afterEach(() => {
  resetOverviewSummaryCache()
  vi.restoreAllMocks()
})

function projection(overrides: Partial<ProductScoreProjection["overview"]> = {}): ProductScoreProjection {
  return {
    productId: "03aaa179-099c-4c94-8018-a49366ce5b25",
    sourceFingerprint: "fingerprint-a",
    algorithmVersion: 1,
    calculatedAt: "2026-09-09T00:00:00.000Z",
    overview: {
      label: "产品简介 / 产品定位",
      hasData: true,
      items: [
        { title: "额定电流", content: "额定电流为 240 A。", sources: [] },
        { title: "外形尺寸", content: "外形尺寸为 160 × 30 × 3 mm。", sources: [] },
      ],
      ...overrides,
    },
    materialSummary: { total: 1, parsed: 1 },
    dimensions: [],
  } as unknown as ProductScoreProjection
}

function completion(zh: string, en: string): Response {
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ zh, en }) } }],
  }), { status: 200, headers: { "Content-Type": "application/json" } })
}

const env = { OPENAI_API_KEY: "key", OPENAI_MODEL: "gpt-4.1-mini", OPENAI_BASE_URL: "https://api.openai.com" }

describe("product positioning summary", () => {
  it("returns both languages from one model call", async () => {
    const fetchImpl = vi.fn(async () => completion("这是一款室内低压绝缘铜母排组件。", "An indoor low-voltage insulated copper busbar assembly."))
    const result = await summarizeProductPositioning({
      cacheKey: "k1", productName: "BX-240", projection: projection(), env, fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(result).toEqual({
      zh: "这是一款室内低压绝缘铜母排组件。",
      en: "An indoor low-voltage insulated copper busbar assembly.",
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it("does not pay for the same knowledge twice", async () => {
    // 缓存键含知识指纹：同一份知识反复浏览只应付一次费。
    const fetchImpl = vi.fn(async () => completion("中文", "English"))
    const args = {
      cacheKey: "same-fingerprint", productName: "BX-240", projection: projection(), env,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }
    await summarizeProductPositioning(args)
    await summarizeProductPositioning(args)
    await summarizeProductPositioning(args)

    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it("keys the cache on the knowledge fingerprint, not just the product", () => {
    const before = overviewSummaryCacheKey("tenant-a", projection())
    const after = overviewSummaryCacheKey("tenant-a", {
      ...projection(), sourceFingerprint: "fingerprint-b",
    } as ProductScoreProjection)

    expect(before).not.toBe(after)
  })

  it("stays silent rather than inventing a positioning without facts", async () => {
    const fetchImpl = vi.fn()
    const result = await summarizeProductPositioning({
      cacheKey: "k2", productName: "BX-240", projection: projection({ items: [] }), env,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(result).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("stays silent when no model key is configured", async () => {
    const fetchImpl = vi.fn()
    const result = await summarizeProductPositioning({
      cacheKey: "k3", productName: "BX-240", projection: projection(), env: {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(result).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("survives a model failure without breaking the score response", async () => {
    const fetchImpl = vi.fn(async () => { throw new Error("network down") })
    vi.spyOn(console, "warn").mockImplementation(() => {})

    const result = await summarizeProductPositioning({
      cacheKey: "k4", productName: "BX-240", projection: projection(), env,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(result).toBeNull()
    // 失败也要留痕：否则「这栏怎么一直空着」无从查起。
    expect(console.warn).toHaveBeenCalled()
  })

  it("rejects a half-filled response instead of showing one language", async () => {
    const fetchImpl = vi.fn(async () => completion("只有中文", ""))
    const result = await summarizeProductPositioning({
      cacheKey: "k5", productName: "BX-240", projection: projection(), env,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(result).toBeNull()
  })
})
