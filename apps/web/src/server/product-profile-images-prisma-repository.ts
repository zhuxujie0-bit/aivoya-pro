import type { PrismaClient } from "@prisma/client"
import type {
  ProductProfileImageKind,
  ProductProfileImageRecord,
  ProductProfileImageRepository,
} from "./product-profile-images"

export function createPrismaProductProfileImageRepository(
  client: PrismaClient,
): ProductProfileImageRepository {
  return {
    async list(tenantId, productId) {
      const rows = await client.productProfileImage.findMany({
        where: { tenantId, productId },
        orderBy: { kind: "asc" },
      })
      return rows.map(toRecord)
    },
    async claimInitial(input) {
      const result = await client.productProfileImage.createMany({
        data: (['avatar', 'cover'] as const).map((kind) => ({
          tenantId: input.tenantId,
          productId: input.productId,
          kind,
          status: "GENERATING",
          prompt: input.prompts[kind],
        })),
        skipDuplicates: true,
      })
      return result.count === 2
    },
    async prepareManual(input) {
      for (const kind of ['avatar', 'cover'] as const) {
        await client.productProfileImage.upsert({
          where: { tenantId_productId_kind: { tenantId: input.tenantId, productId: input.productId, kind } },
          create: {
            tenantId: input.tenantId,
            productId: input.productId,
            kind,
            status: "GENERATING",
            prompt: input.prompts[kind],
          },
          update: {
            status: "GENERATING",
            prompt: input.prompts[kind],
            objectKey: null,
            mimeType: null,
            byteSize: null,
            errorCode: null,
          },
        })
      }
    },
    async markReady(input) {
      await client.productProfileImage.updateMany({
        where: { tenantId: input.tenantId, productId: input.productId, kind: input.kind },
        data: {
          status: "READY",
          objectKey: input.objectKey,
          mimeType: input.mimeType,
          byteSize: input.byteSize,
          errorCode: null,
        },
      })
    },
    async markFailed(input) {
      await client.productProfileImage.updateMany({
        where: { tenantId: input.tenantId, productId: input.productId, kind: input.kind },
        data: { status: "FAILED", errorCode: input.errorCode },
      })
    },
    async expireStaleGenerations(input) {
      // 条件更新即是全部的并发控制：真在跑的任务若先写了 READY/FAILED，这里匹配不到，不会误伤；
      // 多个请求同时回收同一行也只会有一次生效。
      await client.productProfileImage.updateMany({
        where: {
          tenantId: input.tenantId,
          productId: input.productId,
          status: "GENERATING",
          updatedAt: { lt: input.staleBefore },
        },
        data: { status: "FAILED", errorCode: "IMAGE_GENERATION_INTERRUPTED" },
      })
    },
  }
}

function toRecord(row: {
  id: string
  tenantId: string
  productId: string
  kind: string
  status: string
  prompt: string
  objectKey: string | null
  mimeType: string | null
  byteSize: number | null
  errorCode: string | null
  createdAt: Date
  updatedAt: Date
}): ProductProfileImageRecord {
  return {
    ...row,
    kind: row.kind as ProductProfileImageKind,
    status: row.status as ProductProfileImageRecord["status"],
  }
}
