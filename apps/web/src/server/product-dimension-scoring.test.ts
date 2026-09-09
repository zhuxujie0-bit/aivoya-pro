import { describe, expect, it } from "vitest"

import {
  calculateProductScoreProjection,
  PRODUCT_SCORE_DIMENSIONS,
  type ProductKnowledgeItem,
  type ProductKnowledgeSource,
} from "./product-dimension-scoring"

describe("product dimension scoring", () => {
  it("keeps facts outside the six radar dimensions and gives honest zeroes for missing data", () => {
    const result = calculateProductScoreProjection({
      productId: "11111111-1111-4111-8111-111111111111",
      materials: [],
      items: [item({ id: "fact-1", dimension: "facts", body: "适用于工业流体输送的高压泵。" })],
    }, "2026-09-07T00:00:00.000Z")

    expect(result.overview).toMatchObject({ hasData: true, items: [{ content: "适用于工业流体输送的高压泵。" }] })
    expect(result.dimensions.map(({ key }) => key)).toEqual(PRODUCT_SCORE_DIMENSIONS)
    expect(result.dimensions).not.toContainEqual(expect.objectContaining({ key: "facts" }))
    // 这个用例没有任何资料，所以六维确实无从评分。
    expect(result.dimensions).toEqual(expect.arrayContaining([
      expect.objectContaining({ score: 0, hasData: false, reason: expect.stringContaining("还没有已解析的资料") }),
    ]))
  })

  it("只要有已解析资料，六个维度一律给分——没有支撑是低分，不是缺口", () => {
    // 缺口会让客户以为系统没读这一块；实际是读了、资料里没写。这两件事对采购方
    // 的含义完全不同，所以有资料时不允许出现「暂无数据」的维度。
    const result = calculateProductScoreProjection({
      productId: "11111111-1111-4111-8111-111111111111",
      materials: [material("file-1")],
      items: [item({ id: "only", dimension: "advantages", body: "整机效率较同级高 8%", evidence: [evidence("file-1", 2)] })],
    }, "2026-09-07T00:00:00.000Z")

    expect(result.dimensions).toHaveLength(PRODUCT_SCORE_DIMENSIONS.length)
    expect(result.dimensions.every(({ hasData }) => hasData)).toBe(true)
    const unsupported = result.dimensions.filter(({ key }) => key !== "advantages")
    expect(unsupported.every(({ score }) => score === 0)).toBe(true)
    expect(unsupported[0]!.reason).toContain("没有支撑这一维度的内容")
    expect(result.dimensions.find(({ key }) => key === "advantages")!.score).toBeGreaterThan(0)
  })

  it("clearly separates one thin unsupported item from eight substantial precisely sourced items", () => {
    const low = calculateProductScoreProjection({
      productId: "11111111-1111-4111-8111-111111111111",
      materials: [material("file-1")],
      items: [item({ id: "low", dimension: "advantages", body: "稳定" })],
    })
    const high = calculateProductScoreProjection({
      productId: "11111111-1111-4111-8111-111111111111",
      materials: [material("file-1")],
      items: Array.from({ length: 8 }, (_, index) => item({
        id: `high-${index}`,
        dimension: "advantages",
        body: `该能力在额定工况下提供稳定输出，并通过材料规格、性能参数和验证流程形成可复核的产品优势。${"详细说明".repeat(20)}`,
        evidence: [{
          productFileId: "file-1",
          locator: { type: "PAGE", pageNumber: index + 1 },
          excerpt: "规格页原文",
        }],
      })),
    })

    const lowScore = low.dimensions.find(({ key }) => key === "advantages")!
    const highScore = high.dimensions.find(({ key }) => key === "advantages")!
    expect(lowScore.score).toBeLessThan(20)
    expect(highScore.score).toBeGreaterThanOrEqual(85)
    expect(highScore.score - lowScore.score).toBeGreaterThan(60)
    expect(highScore.metrics).toMatchObject({
      itemCount: 8,
      evidenceBackedItemCount: 8,
      preciseEvidenceItemCount: 8,
    })
  })

  it("is deterministic and independent of source ordering", () => {
    const source: ProductKnowledgeSource = {
      productId: "11111111-1111-4111-8111-111111111111",
      materials: [material("file-2"), material("file-1")],
      items: [
        item({ id: "b", dimension: "benefits", evidence: [evidence("file-2", 2), evidence("file-1", 1)] }),
        item({ id: "a", dimension: "advantages", evidence: [evidence("file-1", 3)] }),
      ],
    }
    const reordered: ProductKnowledgeSource = {
      ...source,
      materials: [...source.materials].reverse(),
      items: [...source.items].reverse().map((entry) => ({ ...entry, evidence: [...entry.evidence].reverse() })),
    }

    expect(calculateProductScoreProjection(source, "2026-09-07T00:00:00.000Z"))
      .toEqual(calculateProductScoreProjection(reordered, "2026-09-07T00:00:00.000Z"))
  })

  it("orders overview facts by latest source time and keeps duplicate filenames traceable by evidence id", () => {
    const source: ProductKnowledgeSource = {
      productId: "11111111-1111-4111-8111-111111111111",
      materials: [
        material("old-file", { fileName: "manual.pdf", createdAt: "2026-08-01T00:00:00.000Z" }),
        material("new-file", { fileName: "manual.pdf", createdAt: "2026-09-01T00:00:00.000Z" }),
      ],
      items: [
        item({ id: "fact-old", dimension: "facts", title: "旧事实", evidence: [{ id: "evidence-old", productFileId: "old-file", locator: { type: "PAGE", pageNumber: 1 }, excerpt: "old" }] }),
        item({ id: "fact-new", dimension: "facts", title: "新事实", evidence: [{ id: "evidence-new", productFileId: "new-file", locator: { type: "PAGE", pageNumber: 1 }, excerpt: "new" }] }),
      ],
    }

    const overview = calculateProductScoreProjection(source).overview.items

    expect(overview.map(({ title }) => title)).toEqual(["新事实", "旧事实"])
    expect(overview.map(({ id }) => id)).toEqual(["fact-new", "fact-old"])
    expect(overview[0]?.sources[0]).toMatchObject({
      id: "evidence-new",
      evidenceId: "evidence-new",
      productFileId: "new-file",
      fileName: "manual.pdf",
      createdAt: "2026-09-01T00:00:00.000Z",
    })
    expect(overview[1]?.sources[0]?.id).toBe("evidence-old")
  })

  it("uses stable content based ids and ordering when legacy facts have no timestamps", () => {
    const source: ProductKnowledgeSource = {
      productId: "11111111-1111-4111-8111-111111111111",
      materials: [material("same-file", { fileName: "manual.pdf" })],
      items: [
        item({ id: "fact-b", dimension: "facts", title: "B", evidence: [{ productFileId: "same-file", locator: { type: "PAGE", pageNumber: 2 }, excerpt: "b" }] }),
        item({ id: "fact-a", dimension: "facts", title: "A", evidence: [{ productFileId: "same-file", locator: { type: "PAGE", pageNumber: 1 }, excerpt: "a" }] }),
      ],
    }

    const first = calculateProductScoreProjection(source).overview.items
    const second = calculateProductScoreProjection({ ...source, items: [...source.items].reverse() }).overview.items

    expect(first.map(({ title }) => title)).toEqual(["A", "B"])
    expect(first.map(({ id }) => id)).toEqual(second.map(({ id }) => id))
    expect(first[0]?.sources[0]?.id).not.toBe(first[1]?.sources[0]?.id)
  })
})

function item(input: Partial<ProductKnowledgeItem> & Pick<ProductKnowledgeItem, "id" | "dimension">): ProductKnowledgeItem {
  return {
    versionId: `${input.id}-version`,
    versionNumber: 1,
    title: "知识条目",
    body: "一条可供销售使用的产品知识。",
    evidence: [],
    ...input,
  }
}

function material(id: string, overrides: Partial<{ fileName: string; createdAt: string }> = {}) {
  return { id, fileName: overrides.fileName ?? `${id}.pdf`, status: "PARSED", sha256: id.padEnd(64, "0"), ...overrides }
}

function evidence(productFileId: string, pageNumber: number) {
  return { productFileId, locator: { type: "PAGE", pageNumber }, excerpt: "证据原文" }
}
