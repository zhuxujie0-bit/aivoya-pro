import { prisma as defaultPrisma } from "../db"
import {
  handleCrmApiRequest,
  isCrmApiPath,
  type CrmActionRepository,
} from "./crm-api"
import { createPrismaCrmActionRepository } from "./crm-prisma-repository"
import {
  createDevelopmentActorResolver,
  type ActorResolver,
  type DevelopmentActorEnv,
} from "../request-actor"

export interface CrmRuntimeOptions {
  repository?: CrmActionRepository
  actorResolver?: ActorResolver
  env?: DevelopmentActorEnv
  /** Legacy fixed tenant/member for tests that don't wire an actor resolver. */
  tenantId?: string
  actorMemberId?: string | null
}

export function isCrmRuntimePath(pathname: string): boolean {
  return isCrmApiPath(pathname)
}

export function createCrmRuntime(options: CrmRuntimeOptions = {}) {
  const repository = options.repository ?? createPrismaCrmActionRepository(defaultPrisma)
  const actorMemberId = options.actorMemberId ?? null
  // Resolve the signed-in actor per request so lead-ownership reassignment can be
  // gated to admins. Tests may omit the resolver and rely on the fixed tenant below.
  const actorResolver = options.actorResolver ?? createDevelopmentActorResolver({
    NODE_ENV: "development",
    DEVELOPMENT_TENANT_ID: options.tenantId ?? "default",
    DEVELOPMENT_USER_ID: "development-user",
    DEVELOPMENT_USER_ROLE: "admin",
    ...options.env,
  })

  return {
    async handle(request: Request) {
      let tenantId = options.tenantId ?? "default"
      let actorRole: "admin" | "sales" | "viewer" | undefined
      try {
        const actor = await actorResolver.resolve(request)
        tenantId = actor.tenantId
        actorRole = actor.role
      } catch {
        // No authenticated actor — fall back to the legacy fixed tenant with no role
        // gate. GET reads still work; owner reassignment stays open only in this path.
      }
      return handleCrmApiRequest(request, { tenantId, actorMemberId, actorRole, repository })
    },
  }
}
