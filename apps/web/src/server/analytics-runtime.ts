import type { PrismaClient } from "@prisma/client"

import { handleAnalyticsRequest, isAnalyticsApiPath } from "./analytics-api"
import type { ActorResolver } from "./request-actor"

export interface AnalyticsRuntimeOptions {
  prisma: PrismaClient
  actorResolver: ActorResolver
}

export function createAnalyticsRuntime(options: AnalyticsRuntimeOptions) {
  return {
    handle(request: Request) {
      return handleAnalyticsRequest(request, {
        prisma: options.prisma,
        actorResolver: options.actorResolver,
      })
    },
  }
}

export { isAnalyticsApiPath }
