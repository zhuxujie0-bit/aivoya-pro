import { describe, expect, it } from "vitest"

import {
  createQualificationV2ProductReadRepository,
  mapProductProfile,
  type QualificationV2ProductReadTransaction,
} from "./qualification-v2-product-read-repository"

describe("Qualification V2 product read repository", () => {
  it("uses a read-only transaction and emits canonical knowledge evidence ids", async () => {
    const statements: string[] = []
    const transaction: QualificationV2ProductReadTransaction = {
      async $executeRawUnsafe(query) { statements.push(query) },
      product: { async findFirst() { return productRow() } },
      knowledgeEntry: { async findMany() { return knowledgeRows() } },
    }
    const repository = createQualificationV2ProductReadRepository({
      async $transaction(callback) { return callback(transaction) },
    })

    const result = await repository.getProductProfile({ tenantId: "tenant-a", productId: "product-a" })

    expect(statements).toEqual(["SET TRANSACTION READ ONLY"])
    expect(result?.profile.canonicalNames).toEqual({ value: ["Servo Motor"], evidenceKeys: ["product:product-a:name"] })
    expect(result?.evidence.find(({ canonicalId }) => canonicalId === "ev-canonical")).toMatchObject({
      key: "knowledge-evidence:ev-canonical",
      confidence: 0.92,
    })
  })

  it("does not infer structured qualification claims from unstructured knowledge prose", () => {
    const result = mapProductProfile(productRow(), knowledgeRows())

    expect(result.profile.hsCodes).toBeUndefined()
    expect(result.profile.technicalCapabilities).toBeUndefined()
    expect(result.profile.certifications).toBeUndefined()
    expect(result.profile.profileVersion).toMatch(/^product-v3:knowledge-[a-f0-9]{16}$/)
  })
})

function productRow() {
  return { id: "product-a", tenantId: "tenant-a", name: "Servo Motor", description: "IEC compliant motor", version: 3, updatedAt: new Date("2026-07-01T00:00:00.000Z") }
}

function knowledgeRows() {
  return [{
    id: "entry-a",
    dimension: "FACTS",
    currentVersionNumber: 2,
    versions: [{
      id: "version-a",
      title: "Technical facts",
      body: "IEC 60034; HS 8501",
      confidence: 92,
      createdAt: new Date("2026-07-02T00:00:00.000Z"),
      evidence: [{
        id: "ev-canonical",
        tenantId: "tenant-a",
        excerpt: "IEC 60034",
        confidence: 92,
        createdAt: new Date("2026-07-02T00:00:00.000Z"),
        productFileId: "file-a",
      }],
    }],
  }]
}
