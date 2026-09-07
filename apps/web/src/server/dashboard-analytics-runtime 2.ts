import type { PrismaClient } from "@prisma/client"

import {
  handleDashboardAnalyticsRequest,
  isDashboardAnalyticsApiPath,
} from "./dashboard-analytics-api"
import type { ActorResolver } from "./request-actor"

export interface DashboardAnalyticsRuntimeOptions {
  prisma: PrismaClient
  actorResolver: ActorResolver
}

export function createDashboardAnalyticsRuntime(options: DashboardAnalyticsRuntimeOptions) {
  return {
    handle(request: Request) {
      return handleDashboardAnalyticsRequest(request, {
        prisma: options.prisma,
        actorResolver: options.actorResolver,
      })
    },
  }
}

export { isDashboardAnalyticsApiPath }
