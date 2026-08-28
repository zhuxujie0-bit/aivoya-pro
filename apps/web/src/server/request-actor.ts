import { MeResponseSchema } from "@aivoya/contracts"

export interface RequestActor {
  tenantId: string
  userId: string
  role: "admin" | "sales" | "viewer"
}

export interface ActorResolver {
  resolve(request: Request): Promise<RequestActor>
}

export interface DevelopmentActorEnv {
  NODE_ENV?: string
  DEVELOPMENT_TENANT_ID?: string
  DEVELOPMENT_USER_ID?: string
  DEVELOPMENT_USER_ROLE?: string
}

export interface AuthenticatedActorResolverOptions {
  apiBaseUrl: string
  fetch?: typeof fetch
}

export function createAuthenticatedActorResolver(
  options: AuthenticatedActorResolverOptions,
): ActorResolver {
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis)
  const meUrl = new URL("/api/v1/me", ensureTrailingSlash(options.apiBaseUrl)).toString()

  return {
    async resolve(request) {
      const cookie = request.headers.get("cookie")
      if (!cookie) throw new Error("AUTH_REQUIRED")
      const response = await fetcher(meUrl, {
        method: "GET",
        headers: { Accept: "application/json", Cookie: cookie },
      })
      if (!response.ok) throw new Error("AUTH_REQUIRED")
      const current = MeResponseSchema.parse(await response.json())
      const role = resolveRequestActorRole(current.membership.roles, current.permissions)
      return {
        tenantId: current.tenant.id,
        userId: current.user.id,
        role,
      }
    },
  }
}

export function createDevelopmentActorResolver(env: DevelopmentActorEnv): ActorResolver {
  const actor = developmentActorFromEnv(env)
  return { async resolve() { return actor } }
}

export function tenantAutomationActor(tenantId: string): RequestActor {
  const normalized = tenantId.trim()
  if (!normalized) throw new Error("tenantId is required for tenant automation")
  return {
    tenantId: normalized,
    userId: "system:inbox-automation",
    role: "sales",
  }
}

export function developmentActorFromEnv(env: DevelopmentActorEnv): RequestActor {
  if (env.NODE_ENV === "production") {
    throw new Error("Production requires an authenticated actor resolver")
  }
  return {
    tenantId: required(env.DEVELOPMENT_TENANT_ID, "DEVELOPMENT_TENANT_ID"),
    userId: required(env.DEVELOPMENT_USER_ID, "DEVELOPMENT_USER_ID"),
    role: developmentRole(env.DEVELOPMENT_USER_ROLE),
  }
}

export function hasInboxReplyRole(actor: RequestActor): boolean {
  return actor.role === "admin" || actor.role === "sales"
}

function resolveRequestActorRole(
  roles: readonly string[],
  permissions: readonly string[],
): RequestActor["role"] {
  if (roles.some((role) => role === "admin" || role === "tenant_admin" || role.endsWith("_admin"))) return "admin"
  if (permissions.includes("inbox.manage")) return "sales"
  return "viewer"
}

function required(value: string | undefined, name: string): string {
  const normalized = value?.trim()
  if (!normalized) throw new Error(`${name} must be configured for the development actor`)
  return normalized
}

function developmentRole(value: string | undefined): RequestActor["role"] {
  if (value === "admin" || value === "sales" || value === "viewer") return value
  throw new Error("DEVELOPMENT_USER_ROLE must be admin, sales, or viewer")
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith("/") ? value : `${value}/`
}
