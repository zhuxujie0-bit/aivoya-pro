import {
  createGrowthRunContext,
  handleGrowthRunRequest,
  isGrowthRunApiPath,
  type GrowthRunContext,
  type GrowthRunEnv,
} from "./growth-run-api"
import type { PrismaClient } from "@prisma/client"
import type { ActorResolver } from "./request-actor"
import type { GrowthRunQuota } from "./growth-run-quota"

export type GrowthRunRuntimeEnv = GrowthRunEnv

export interface GrowthRunRuntimeOptions {
  env?: GrowthRunRuntimeEnv
  fetch?: typeof fetch
  now?: () => string
  actorResolver: ActorResolver
  quota: GrowthRunQuota
  prisma?: PrismaClient
}

export interface GrowthRunRuntime {
  handle(request: Request): Promise<Response>
}

export { isGrowthRunApiPath }

export function createGrowthRunRuntime(options: GrowthRunRuntimeOptions): GrowthRunRuntime {
  const env = options.env ?? {}
  const context: GrowthRunContext = createGrowthRunContext({
    env: {
      ...(env.OPENAI_API_KEY ? { OPENAI_API_KEY: env.OPENAI_API_KEY } : {}),
      ...(env.OPENAI_MODEL ? { OPENAI_MODEL: env.OPENAI_MODEL } : {}),
      ...(env.OPENAI_BASE_URL ? { OPENAI_BASE_URL: env.OPENAI_BASE_URL } : {}),
      ...(env.WORKER_FIND_CUSTOMERS ? { WORKER_FIND_CUSTOMERS: env.WORKER_FIND_CUSTOMERS } : {}),
      ...(env.AIVO_API_BASE_URL ? { AIVO_API_BASE_URL: env.AIVO_API_BASE_URL } : {}),
    },
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.now ? { now: options.now } : {}),
    actorResolver: options.actorResolver,
    quota: options.quota,
    ...(options.prisma ? { prisma: options.prisma } : {}),
  })
  return {
    handle(request) {
      return handleGrowthRunRequest(request, context)
    },
  }
}
