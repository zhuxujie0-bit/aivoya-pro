import type { PrismaClient } from "@prisma/client"

import { prisma as defaultPrisma } from "../db"
import {
  handleCustomerGroupsApiRequest,
  isCustomerGroupsApiPath,
  type CustomerGroupRepository,
} from "./customer-groups-api"
import { createPrismaCustomerGroupRepository } from "./customer-groups-prisma-repository"
import {
  createDevelopmentActorResolver,
  type ActorResolver,
  type DevelopmentActorEnv,
} from "../request-actor"

export interface CustomerGroupsRuntimeOptions {
  /** Web-DB Prisma client. Defaults to the shared client; dev server passes `webPrismaClient`. */
  prisma?: PrismaClient
  repository?: CustomerGroupRepository
  actorResolver?: ActorResolver
  env?: DevelopmentActorEnv
  /** Legacy fixed tenant/user for tests that don't wire an actor resolver. */
  tenantId?: string
  userId?: string
}

export function isCustomerGroupsRuntimePath(pathname: string): boolean {
  return isCustomerGroupsApiPath(pathname)
}

export function createCustomerGroupsRuntime(options: CustomerGroupsRuntimeOptions = {}) {
  const repository = options.repository ?? createPrismaCustomerGroupRepository(options.prisma ?? defaultPrisma)
  // Groups are private per user, so the actor's userId — not just the tenant — gates every route.
  const actorResolver = options.actorResolver ?? createDevelopmentActorResolver({
    NODE_ENV: "development",
    DEVELOPMENT_TENANT_ID: options.tenantId ?? "default",
    DEVELOPMENT_USER_ID: options.userId ?? "development-user",
    DEVELOPMENT_USER_ROLE: "admin",
    ...options.env,
  })

  return {
    async handle(request: Request) {
      let tenantId: string
      let userId: string
      try {
        const actor = await actorResolver.resolve(request)
        tenantId = actor.tenantId
        userId = actor.userId
      } catch {
        return unauthorized()
      }
      return handleCustomerGroupsApiRequest(request, { tenantId, userId, repository })
    },
  }
}

function unauthorized(): Response {
  return new Response(
    JSON.stringify({ ok: false, error: { code: "unauthorized", message: "请先登录。" } }),
    { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } },
  )
}
