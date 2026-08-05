import {
  createInMemorySearchLeadsRepository,
  createSearchLeadsServerContext,
  handleSearchLeadsApiRequest,
  type SearchLeadsFetch,
  type SearchLeadsRepository,
  type SearchLeadsServerEnv,
} from "./search-leads-api"

export interface SearchLeadsRuntimeOptions {
  env?: SearchLeadsServerEnv
  fetch?: SearchLeadsFetch
  now?: () => string
  repository?: SearchLeadsRepository
}

export interface SearchLeadsRuntime {
  handle(request: Request): Promise<Response>
}

const SEARCH_LEADS_API_PREFIXES = [
  "/api/v1/search-jobs",
  "/api/v1/leads",
  "/api/v1/provider-usage",
]

export function isSearchLeadsApiPath(pathname: string): boolean {
  return SEARCH_LEADS_API_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

export function createSearchLeadsRuntime(options: SearchLeadsRuntimeOptions = {}): SearchLeadsRuntime {
  const repository = options.repository ?? createInMemorySearchLeadsRepository()

  return {
    handle(request) {
      return handleSearchLeadsApiRequest(request, createSearchLeadsServerContext({
        env: options.env,
        fetch: options.fetch,
        now: options.now,
        repository,
      }))
    },
  }
}
