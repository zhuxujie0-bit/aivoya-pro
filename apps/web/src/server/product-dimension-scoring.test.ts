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
    expect(result.dimensions).toEqual(expect.arrayContaining([
      expect.objectContaining({ score: 0, hasData: false, reason: expect.stringContaining("暂无") }),
    ]))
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

function material(id: string) {
  return { id, fileName: `${id}.pdf`, status: "PARSED", sha256: id.padEnd(64, "0") }
}

function evidence(productFileId: string, pageNumber: number) {
  return { productFileId, locator: { type: "PAGE", pageNumber }, excerpt: "证据原文" }
}
