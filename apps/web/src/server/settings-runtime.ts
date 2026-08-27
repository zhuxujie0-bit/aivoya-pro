import type { PrismaClient } from "@prisma/client"

import { createPrismaClient, prisma as defaultPrisma } from "./db"
import { handleSettingsApiRequest, isSettingsApiPath } from "./settings-api"
import {
  createDevelopmentActorResolver,
  type ActorResolver,
  type DevelopmentActorEnv,
} from "./request-actor"

export { isSettingsApiPath } from "./settings-api"

export interface SettingsRuntimeOptions {
  env?: DevelopmentActorEnv & { DATABASE_URL?: string }
  actorResolver?: ActorResolver
  prisma?: PrismaClient
}

export interface SettingsRuntime {
  handle(request: Request): Promise<Response>
}

export function createSettingsRuntime(options: SettingsRuntimeOptions = {}): SettingsRuntime {
  const actorResolver = options.actorResolver ?? createDevelopmentActorResolver({
    NODE_ENV: "development",
    DEVELOPMENT_TENANT_ID: "default",
    DEVELOPMENT_USER_ID: "development-user",
    DEVELOPMENT_USER_ROLE: "sales",
    ...options.env,
  })

  let prisma = options.prisma
  const resolvePrisma = (): PrismaClient => {
    if (prisma) return prisma
    prisma = options.env?.DATABASE_URL?.trim()
      ? createPrismaClient(options.env.DATABASE_URL.trim())
      : defaultPrisma
    return prisma
  }

  return {
    async handle(request) {
      try {
        if (!isSettingsApiPath(new URL(request.url).pathname)) {
          return new Response(JSON.stringify({ ok: false, error: { message: "Not found." } }), {
            status: 404,
            headers: { "Content-Type": "application/json; charset=utf-8" },
          })
        }
        const actor = await actorResolver.resolve(request)
        return handleSettingsApiRequest(request, { actor, prisma: resolvePrisma() })
      } catch {
        return new Response(JSON.stringify({
          ok: false,
          error: {
            category: "unavailable",
            message: "设置服务暂时不可用，请稍后重试。",
            retryable: true,
          },
        }), {
          status: 500,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        })
      }
    },
  }
}
