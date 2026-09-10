import type { PrismaClient } from "@prisma/client"

import { createPrismaProductDimensionScoreRepository } from "./product-dimension-score-repository"
import {
  createCanonicalProductKnowledgeSourceClient,
  handleProductInsightsRequest,
  isProductInsightsApiPath,
  type ProductKnowledgeSourceClient,
} from "./product-insights-api"
import type { ProductOverviewSummaryEnv } from "./product-overview-summary"
import type { ActorResolver } from "./request-actor"

export interface ProductInsightsRuntimeOptions {
  prisma: PrismaClient
  actorResolver: ActorResolver
  canonicalApiBaseUrl: string
  fetch?: typeof fetch
  source?: ProductKnowledgeSourceClient
  now?: () => Date
  /** 定位短文用的模型配置；缺省时这一栏留空，接口其余部分不受影响。 */
  summaryEnv?: ProductOverviewSummaryEnv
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
        ...(options.summaryEnv && options.fetch
          ? { summaryEnv: options.summaryEnv, summaryFetch: options.fetch }
          : {}),
      })
    },
  }
}

export { isProductInsightsApiPath }
