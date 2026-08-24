import {
  createSearchLeadsServerContext,
  handleSearchLeadsApiRequest,
  type SearchLeadsRepositoryFactory,
  type SearchLeadsFetch,
  type SearchLeadsServerEnv,
} from "./search-leads-api"
import { createPrismaSearchLeadsRepositoryFactory } from "./search-leads-prisma-repository"
import { createDevelopmentActorResolver, type ActorResolver, type DevelopmentActorEnv } from "./request-actor"
import { createMarketSearchStrategyRepository, type MarketSearchStrategyRepository } from "./market-search-strategy-prisma-repository"
import { prisma } from "./db"
import {
  createSearchOrchestrationShadowService,
  type SearchOrchestrationShadowRunner,
} from "./search-orchestration-shadow-service"

export interface SearchLeadsRuntimeOptions {
  env?: SearchLeadsServerEnv & DevelopmentActorEnv
  fetch?: SearchLeadsFetch
  now?: () => string
  actorResolver?: ActorResolver
  repositoryFactory?: SearchLeadsRepositoryFactory
  marketSearchStrategyRepository?: MarketSearchStrategyRepository
  /** Production composition injects the deployed worker-owned V2 boundary here. */
  shadowRunner?: SearchOrchestrationShadowRunner
}

export interface SearchLeadsRuntime {
  handle(request: Request): Promise<Response>
}

const SEARCH_LEADS_API_PREFIXES = [
  "/api/v1/search-jobs",
  "/api/v1/search-contacts",
  "/api/v1/leads",
  "/api/v1/provider-usage",
  "/api/v1/provider-credits",
  "/api/v1/companies",
]

const SHARED_SEARCH_CACHE_TENANT_ID = "__shared_search_cache__"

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
  // Search results must survive a web-server restart so another workspace can
  // reuse the provider result set. Tests can still inject the in-memory factory.
  const repositoryFactory = options.repositoryFactory ?? createPrismaSearchLeadsRepositoryFactory(prisma)
  const marketSearchStrategyRepository = options.marketSearchStrategyRepository ?? createMarketSearchStrategyRepository(prisma)
  // The worker process has no HTTP shadow endpoints yet. Do not infer a
  // runnable production bridge from environment variables: an injected runner
  // is required so enabling V2 cannot spend credits against an absent worker.
  const shadowRunner = options.shadowRunner

  return {
    async handle(request) {
      try {
        const actor = await actorResolver.resolve(request)
        const repository = repositoryFactory.forTenant(actor.tenantId)
        const sharedSearchRepository = repositoryFactory.forTenant(SHARED_SEARCH_CACHE_TENANT_ID)
        return handleSearchLeadsApiRequest(request, createSearchLeadsServerContext({
          actor,
          env: options.env,
          fetch: options.fetch,
          now: options.now,
          repository,
          sharedSearchRepository,
          marketSearchStrategyRepository,
          shadowService: createSearchOrchestrationShadowService({
            env: options.env ?? {},
            runner: shadowRunner,
            reportFailure: (jobId, error) => {
              if (options.env?.NODE_ENV !== "production") console.error(`[v2-shadow:${jobId}]`, error)
            },
          }),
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
