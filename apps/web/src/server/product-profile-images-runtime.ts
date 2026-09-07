import type { PrismaClient } from "@prisma/client"
import type { ActorResolver } from "./request-actor"
import { actorCan } from "./request-actor"
import { createPrismaProductProfileImageRepository } from "./product-profile-images-prisma-repository"
import {
  createProductProfileImagesContext,
  createS3ProductProfileImageObjectStore,
  handleProductProfileImagesRequest,
  type ProductProfileImagesEnvironment,
  type ProductProfileImageObjectStore,
  type ProductProfileImageRepository,
} from "./product-profile-images"
import { createPrismaProductDimensionScoreRepository } from "./product-dimension-score-repository"

export { isProductProfileImagesApiPath } from "./product-profile-images"

export function createProductProfileImagesRuntime(input: Readonly<{
  prisma: PrismaClient
  actorResolver: ActorResolver
  env: ProductProfileImagesEnvironment
  repository?: ProductProfileImageRepository
  objectStore?: ProductProfileImageObjectStore
  generator?: import("@aivoya/media-engine").ImageGenerator
}>) {
  const repository = input.repository ?? createPrismaProductProfileImageRepository(input.prisma)
  const objectStore = input.objectStore ?? createS3ProductProfileImageObjectStore(input.env)
  const scores = createPrismaProductDimensionScoreRepository(input.prisma)
  return {
    async handle(request: Request): Promise<Response> {
      const actor = await input.actorResolver.resolve(request)
      if (!actorCan(actor, "product.read")) {
        return new Response(JSON.stringify({ ok: false, error: { message: "当前账号无权查看产品视觉素材。" } }), {
          status: 403, headers: { "Content-Type": "application/json; charset=utf-8" },
        })
      }
      if (request.method === "POST" && !actorCan(actor, "product.manage")) {
        return new Response(JSON.stringify({ ok: false, error: { message: "当前账号无权生成产品视觉素材。" } }), {
          status: 403, headers: { "Content-Type": "application/json; charset=utf-8" },
        })
      }
      const context = createProductProfileImagesContext({
        repository,
        objectStore,
        ...(input.generator ? { generator: input.generator } : {}),
        tenantId: actor.tenantId,
        env: input.env,
        factsProvider: async (productId) => {
          const projection = await scores.find(actor.tenantId, productId)
          return projection?.overview.items.map(({ title, content }) => `${title}：${content}`) ?? []
        },
      })
      return handleProductProfileImagesRequest(request, context)
    },
  }
}
