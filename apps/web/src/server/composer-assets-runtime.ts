import type { PrismaClient } from "@prisma/client"
import { createComposerAssetsHandler, isComposerAssetsApiPath, type ComposerAssetEnv } from "./composer-assets-api"
import type { ActorResolver } from "./request-actor"

export { isComposerAssetsApiPath } from "./composer-assets-api"

export function createComposerAssetsRuntime(input: {
  prisma: PrismaClient
  actorResolver: ActorResolver
  env: ComposerAssetEnv
}) {
  return {
    async handle(request: Request): Promise<Response> {
      if (!isComposerAssetsApiPath(new URL(request.url).pathname)) return new Response(null, { status: 404 })
      const actor = await input.actorResolver.resolve(request)
      return createComposerAssetsHandler({ prisma: input.prisma, actor, env: input.env })(request)
    },
  }
}
