import { PrismaClient } from "@prisma/client"
import { PrismaPg } from "@prisma/adapter-pg"

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

function isPostgresUrl(url: string): boolean {
  return /^postgres(?:ql)?:\/\//i.test(url)
}

export function createPrismaClient(databaseUrl: string): PrismaClient {
  const url = databaseUrl.trim()
  if (!url) throw new Error("DATABASE_URL must be configured for PostgreSQL")
  if (!isPostgresUrl(url)) throw new Error("DATABASE_URL must use a PostgreSQL URL")
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) })
}

export function databaseUrlFromEnvironment(env: NodeJS.ProcessEnv = process.env): string {
  const configured = configuredWebDatabaseUrlFromEnvironment(env)
  if (!configured) throw new Error("DATABASE_URL must be configured for PostgreSQL")
  return configured
}

export function configuredWebDatabaseUrlFromEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const configured = env.DATABASE_URL?.trim() || env.WEB_DATABASE_URL?.trim()
  if (!configured) return undefined
  if (!isPostgresUrl(configured)) throw new Error("DATABASE_URL must use a PostgreSQL URL")
  return configured
}

export function createLazyPrismaClient(createClient: () => PrismaClient): PrismaClient {
  let client: PrismaClient | undefined
  const resolveClient = (): PrismaClient => {
    if (!client) client = createClient()
    return client
  }
  return new Proxy({} as PrismaClient, {
    get(_target, property) {
      const resolved = resolveClient()
      const value = Reflect.get(resolved, property)
      return typeof value === "function" ? value.bind(resolved) : value
    },
  })
}

let defaultClient: PrismaClient | undefined

function defaultPrismaClient(): PrismaClient {
  if (defaultClient) return defaultClient
  defaultClient = globalForPrisma.prisma ?? createPrismaClient(databaseUrlFromEnvironment())
  if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = defaultClient
  return defaultClient
}

// Importing a repository must not bind WEB_DATABASE_URL before Vite has loaded its
// mode-specific environment. The proxy preserves existing Prisma call sites and
// constructs the default client only on its first actual use.
export const prisma = createLazyPrismaClient(defaultPrismaClient)
