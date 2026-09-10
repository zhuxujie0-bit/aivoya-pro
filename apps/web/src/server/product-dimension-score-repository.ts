import { createHash, randomUUID } from "node:crypto"

import type { Prisma, PrismaClient } from "@prisma/client"

import {
  PRODUCT_SCORE_DIMENSIONS,
  productDimensionLabel,
  type ProductDimensionScoreResult,
  type ProductOverviewItem,
  type ProductScoreProjection,
} from "./product-dimension-scoring"

export interface ProductDimensionScoreRepository {
  find(tenantId: string, productId: string): Promise<ProductScoreProjection | null>
  replace(tenantId: string, projection: ProductScoreProjection): Promise<void>
}

export function createPrismaProductDimensionScoreRepository(
  prisma: PrismaClient,
): ProductDimensionScoreRepository {
  return {
    async find(tenantId, productId) {
      const [profile, rows] = await Promise.all([
        prisma.productKnowledgeScoreProfile.findUnique({
          where: { tenantId_productId: { tenantId, productId } },
        }),
        prisma.productDimensionScore.findMany({ where: { tenantId, productId } }),
      ])
      if (!profile || rows.length !== PRODUCT_SCORE_DIMENSIONS.length) return null
      const rowByDimension = new Map(rows.map((row) => [row.dimension, row]))
      const dimensions: ProductDimensionScoreResult[] = []
      const algorithmVersion = rows[0]?.algorithmVersion
      if (!algorithmVersion || rows.some((row) => row.algorithmVersion !== algorithmVersion)) return null
      for (const key of PRODUCT_SCORE_DIMENSIONS) {
        const row = rowByDimension.get(key)
        if (!row || row.sourceFingerprint !== profile.sourceFingerprint) return null
        dimensions.push({
          key,
          label: productDimensionLabel(key),
          score: row.score,
          hasData: row.hasData,
          reason: row.reason,
          metrics: {
            itemCount: row.itemCount,
            substantiveItemCount: row.substantiveItemCount,
            evidenceBackedItemCount: row.evidenceBackedItemCount,
            preciseEvidenceItemCount: row.preciseEvidenceItemCount,
            sourceFileCount: row.sourceFileCount,
            averageContentLength: row.averageContentLength,
          },
        })
      }
      const facts = parseOverviewItems(profile.facts)
      if (!facts) return null
      return {
        productId,
        sourceFingerprint: profile.sourceFingerprint,
        algorithmVersion,
        calculatedAt: profile.calculatedAt.toISOString(),
        overview: {
          label: "产品简介 / 产品定位",
          hasData: facts.length > 0,
          items: facts,
        },
        materialSummary: {
          total: profile.materialCount,
          parsed: profile.parsedMaterialCount,
        },
        dimensions,
      }
    },

    async replace(tenantId, projection) {
      const calculatedAt = new Date(projection.calculatedAt)
      await prisma.$transaction(async (transaction) => {
        await transaction.productKnowledgeScoreProfile.upsert({
          where: { tenantId_productId: { tenantId, productId: projection.productId } },
          create: {
            id: randomUUID(),
            tenantId,
            productId: projection.productId,
            sourceFingerprint: projection.sourceFingerprint,
            facts: jsonValue(projection.overview.items),
            materialCount: projection.materialSummary.total,
            parsedMaterialCount: projection.materialSummary.parsed,
            calculatedAt,
          },
          update: {
            sourceFingerprint: projection.sourceFingerprint,
            facts: jsonValue(projection.overview.items),
            materialCount: projection.materialSummary.total,
            parsedMaterialCount: projection.materialSummary.parsed,
            calculatedAt,
          },
        })
        for (const dimension of projection.dimensions) {
          const values = {
            score: dimension.score,
            hasData: dimension.hasData,
            itemCount: dimension.metrics.itemCount,
            substantiveItemCount: dimension.metrics.substantiveItemCount,
            evidenceBackedItemCount: dimension.metrics.evidenceBackedItemCount,
            preciseEvidenceItemCount: dimension.metrics.preciseEvidenceItemCount,
            sourceFileCount: dimension.metrics.sourceFileCount,
            averageContentLength: dimension.metrics.averageContentLength,
            reason: dimension.reason,
            sourceFingerprint: projection.sourceFingerprint,
            algorithmVersion: projection.algorithmVersion,
            calculatedAt,
          }
          await transaction.productDimensionScore.upsert({
            where: {
              tenantId_productId_dimension: {
                tenantId,
                productId: projection.productId,
                dimension: dimension.key,
              },
            },
            create: {
              id: randomUUID(),
              tenantId,
              productId: projection.productId,
              dimension: dimension.key,
              ...values,
            },
            update: values,
          })
        }
      })
    },
  }
}

function parseOverviewItems(value: Prisma.JsonValue): ProductOverviewItem[] | null {
  if (!Array.isArray(value)) return null
  const items: ProductOverviewItem[] = []
  for (const [index, candidate] of value.entries()) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null
    const title = candidate.title
    const content = candidate.content
    const rawSources = candidate.sources
    if (typeof title !== "string" || typeof content !== "string" || !Array.isArray(rawSources)) return null
    const itemId = typeof candidate.id === "string" && candidate.id
      ? candidate.id
      : stableLegacyOverviewId("item", { index, title, content })
    const sources: ProductOverviewItem["sources"] = []
    for (const [sourceIndex, source] of rawSources.entries()) {
      if (!source || typeof source !== "object" || Array.isArray(source)
        || typeof source.fileName !== "string" || typeof source.location !== "string") return null
      const sourceRecord = source as Record<string, unknown>
      const sourceId = typeof sourceRecord.id === "string" && sourceRecord.id
        ? sourceRecord.id
        : stableLegacyOverviewId("source", { itemId, sourceIndex, source: { fileName: source.fileName, location: source.location } })
      sources.push({
        id: sourceId,
        evidenceId: typeof sourceRecord.evidenceId === "string" && sourceRecord.evidenceId ? sourceRecord.evidenceId : sourceId,
        ...(typeof sourceRecord.productFileId === "string" ? { productFileId: sourceRecord.productFileId } : {}),
        fileName: source.fileName,
        location: source.location,
        createdAt: typeof sourceRecord.createdAt === "string" ? sourceRecord.createdAt : null,
      })
    }
    items.push({ id: itemId, title, content, sources })
  }
  return items
}

function stableLegacyOverviewId(kind: string, value: unknown): string {
  return createHash("sha256").update(JSON.stringify({ kind, value })).digest("hex")
}

function jsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}
