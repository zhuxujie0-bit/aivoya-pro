import type { PrismaClient } from "@prisma/client"

import { createPrismaProductDimensionScoreRepository } from "./product-dimension-score-repository"
import {
  createCanonicalProductKnowledgeSourceClient,
  handleProductInsightsRequest,
  isProductInsightsApiPath,
  type ProductKnowledgeSourceClient,
} from "./product-insights-api"
import type { ActorResolver } from "./request-actor"

export interface ProductInsightsRuntimeOptions {
  prisma: PrismaClient
  actorResolver: ActorResolver
  canonicalApiBaseUrl: string
  fetch?: typeof fetch
  source?: ProductKnowledgeSourceClient
  now?: () => Date
}

export function createProductInsightsRuntime(options: ProductInsightsRuntimeOptions) {
  const source = options.source ?? createCanonicalProductKnowledgeSourceClient({
    apiBaseUrl: options.canonicalApiBaseUrl,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  })
  const repository = createPrismaProductDimensionScoreRepository(options.prisma)
  return {
    handle(request: Request) {
      return handleProductInsightsRequest(request, {
        actorResolver: options.actorResolver,
        repository,
        source,
        ...(options.now ? { now: options.now } : {}),
      })
    },
  }
}

export { isProductInsightsApiPath }
