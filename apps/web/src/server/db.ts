import { PrismaClient } from "@prisma/client"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaPg } from "@prisma/adapter-pg"

// Prisma 7 requires a driver adapter. We pick it from the DATABASE_URL scheme:
// postgres:// uses the pg adapter (server database); file: uses libSQL (local
// SQLite file, no server needed — used by the test suites).
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

const LIBSQL_URL_PREFIXES = ["file:", "libsql:", "http:", "https:", "ws:", "wss:"] as const

function isLibSqlUrl(url: string): boolean {
  return LIBSQL_URL_PREFIXES.some((prefix) => url.startsWith(prefix))
}

export function createPrismaClient(databaseUrl: string): PrismaClient {
  const url = databaseUrl.trim()
  if (!url) throw new Error("DATABASE_URL must be configured for Prisma")
  const adapter = /^postgres(ql)?:\/\//i.test(url)
    ? new PrismaPg({ connectionString: url })
    : new PrismaLibSql({ url })
  return new PrismaClient({ adapter })
}

export function databaseUrlFromEnvironment(env: NodeJS.ProcessEnv = process.env): string {
  const configured = configuredWebDatabaseUrlFromEnvironment(env)
  if (configured) return configured
  if (env.NODE_ENV === "production") throw new Error("Production requires WEB_DATABASE_URL for Prisma")
  return "file:./dev.db"
}

export function configuredWebDatabaseUrlFromEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const explicit = env.WEB_DATABASE_URL?.trim()
  if (explicit) {
    if (!isLibSqlUrl(explicit)) {
      throw new Error("WEB_DATABASE_URL must use a libSQL-compatible URL")
    }
    return explicit
  }

  const legacy = env.DATABASE_URL?.trim()
  return legacy && isLibSqlUrl(legacy) ? legacy : undefined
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
