import { MeResponseSchema } from "@aivoya/contracts"

export interface RequestActor {
  tenantId: string
  userId: string
  role: "admin" | "sales" | "viewer"
  /** Canonical permission keys from /me. Optional: legacy call sites/tests omit it. */
  permissions?: readonly string[]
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

/**
 * 会话缺失或失效。名字保持 "AUTH_REQUIRED" 以兼容既有的按 message 断言的调用方，
 * 但给出可判定的类型：中间件的兜底 catch 曾把它和真正的服务故障归成一类，于是
 * 会话过期的客户看到的是「会话服务暂时不可用」而不是「请重新登录」。
 */
export class AuthRequiredError extends Error {
  constructor() {
    super("AUTH_REQUIRED")
    this.name = "AuthRequiredError"
  }
}

export function createAuthenticatedActorResolver(
  options: AuthenticatedActorResolverOptions,
): ActorResolver {
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis)
  const meUrl = new URL("/api/v1/me", ensureTrailingSlash(options.apiBaseUrl)).toString()

  return {
    async resolve(request) {
      const cookie = request.headers.get("cookie")
      // 桌面客户端走 Bearer（desktop_access），不带 cookie；/api/v1/me 两者都认，
      // 所以把 Authorization 也转发过去，否则桌面登录态会被判成未认证（401）。
      const authorization = request.headers.get("authorization")
      if (!cookie && !authorization) throw new AuthRequiredError()
      const response = await fetcher(meUrl, {
        method: "GET",
        headers: {
          Accept: "application/json",
          ...(cookie ? { Cookie: cookie } : {}),
          ...(authorization ? { Authorization: authorization } : {}),
        },
      })
      if (!response.ok) throw new AuthRequiredError()
      const current = MeResponseSchema.parse(await response.json())
      const role = resolveRequestActorRole(current.membership.roles, current.permissions)
      return {
        tenantId: current.tenant.id,
        userId: current.user.id,
        role,
        permissions: current.permissions,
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
    permissions: ["inbox.read", "inbox.manage"],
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

/**
 * Permission gate for web embedded endpoints. Admins hold everything; other
 * actors are checked against the canonical permission keys carried from /me.
 * Actors without a permissions array (legacy tests, dev resolver) fall back to
 * role: sales passes business keys, viewer passes nothing.
 */
export function actorCan(actor: RequestActor, permission: string): boolean {
  // Legacy/test actors without a role predate the permission model; production
  // actors always carry one (resolveRequestActorRole never returns undefined).
  if (!actor.role || actor.role === "admin") return true
  if (actor.permissions) return actor.permissions.includes(permission)
  return actor.role === "sales" && !ADMIN_ONLY_PERMISSIONS.has(permission)
}

const ADMIN_ONLY_PERMISSIONS = new Set([
  "member.read", "member.manage", "role.read", "role.manage",
  "integration.read", "integration.manage", "audit.read",
])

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
