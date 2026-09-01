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
      let tenantId: string
      let actorRole: "admin" | "sales" | "viewer"
      try {
        const actor = await actorResolver.resolve(request)
        tenantId = actor.tenantId
        actorRole = actor.role
      } catch {
        // Authentication is a precondition, not a best-effort enrichment. This used to
        // swallow the failure and continue against a fixed "default" tenant with no
        // role, which made `context.actorRole && ...` short-circuit — an unauthenticated
        // request reached the workspace-member roster and lead-ownership reassignment.
        return unauthorized()
      }
      return handleCrmApiRequest(request, { tenantId, actorMemberId, actorRole, repository })
    },
  }
}

function unauthorized(): Response {
  return new Response(
    JSON.stringify({ ok: false, error: { code: "unauthorized", message: "请先登录。" } }),
    { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } },
  )
}
