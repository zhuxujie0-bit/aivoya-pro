export interface RequestActor {
  tenantId: string
  userId: string
  role: "admin" | "sales"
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

export function createDevelopmentActorResolver(env: DevelopmentActorEnv): ActorResolver {
  const actor = developmentActorFromEnv(env)
  return { async resolve() { return actor } }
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

function required(value: string | undefined, name: string): string {
  const normalized = value?.trim()
  if (!normalized) throw new Error(`${name} must be configured for the development actor`)
  return normalized
}

function developmentRole(value: string | undefined): RequestActor["role"] {
  if (value === "admin" || value === "sales") return value
  throw new Error("DEVELOPMENT_USER_ROLE must be admin or sales")
}
