import {
  createInMemorySearchLeadsRepositoryFactory,
  createSearchLeadsServerContext,
  handleSearchLeadsApiRequest,
  type SearchLeadsRepositoryFactory,
  type SearchLeadsFetch,
  type SearchLeadsServerEnv,
} from "./search-leads-api"
import { createDevelopmentActorResolver, type ActorResolver, type DevelopmentActorEnv } from "./request-actor"
import { createMarketSearchStrategyRepository, type MarketSearchStrategyRepository } from "./market-search-strategy-prisma-repository"
import { prisma } from "./db"

export interface SearchLeadsRuntimeOptions {
  env?: SearchLeadsServerEnv & DevelopmentActorEnv
  fetch?: SearchLeadsFetch
  now?: () => string
  actorResolver?: ActorResolver
  repositoryFactory?: SearchLeadsRepositoryFactory
  marketSearchStrategyRepository?: MarketSearchStrategyRepository
}

export interface SearchLeadsRuntime {
  handle(request: Request): Promise<Response>
}

const SEARCH_LEADS_API_PREFIXES = [
  "/api/v1/search-jobs",
  "/api/v1/search-contacts",
  "/api/v1/leads",
  "/api/v1/provider-usage",
]

export function isSearchLeadsApiPath(pathname: string): boolean {
  return SEARCH_LEADS_API_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

export function createSearchLeadsRuntime(options: SearchLeadsRuntimeOptions = {}): SearchLeadsRuntime {
  const actorResolver = options.actorResolver ?? createDevelopmentActorResolver({
    NODE_ENV: "development",
    DEVELOPMENT_TENANT_ID: "default",
    DEVELOPMENT_USER_ID: "development-user",
    DEVELOPMENT_USER_ROLE: "sales",
    ...options.env,
  })
  const repositoryFactory = options.repositoryFactory ?? createInMemorySearchLeadsRepositoryFactory()
  const marketSearchStrategyRepository = options.marketSearchStrategyRepository ?? createMarketSearchStrategyRepository(prisma)

  return {
    async handle(request) {
      try {
        const actor = await actorResolver.resolve(request)
        return handleSearchLeadsApiRequest(request, createSearchLeadsServerContext({
          actor,
          env: options.env,
          fetch: options.fetch,
          now: options.now,
          repository: repositoryFactory.forTenant(actor.tenantId),
          marketSearchStrategyRepository,
        }))
      } catch {
        return new Response(JSON.stringify({
          ok: false,
          error: {
            code: "unavailable",
            message: "客户搜索服务暂时不可用，请稍后重试。",
          },
        }), {
          status: 500,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        })
      }
    },
  }
}
