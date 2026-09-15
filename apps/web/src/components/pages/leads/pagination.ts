import { anchoredPaginationWindow, type PaginationWindowItem } from '../../ui/pagination-window'

export const LEADS_PAGE_SIZE_OPTIONS = [20, 50, 100] as const

export type LeadsPageSize = (typeof LEADS_PAGE_SIZE_OPTIONS)[number]
export type LeadPageTab = 'pool' | 'all' | 'pending' | 'risk'
export type LeadPageView = 'square' | 'mine'
export type LeadRelationFilter = 'searched' | 'claimed' | 'imported'
export type LeadPageSortKey = 'priority' | 'company' | 'recent'
export type LeadPageSortDirection = 'asc' | 'desc'
export type LeadPageVerification = 'phone' | 'email' | 'customs'

export interface LeadPageQuery {
  page: number
  pageSize: LeadsPageSize
  q: string
  tab: LeadPageTab
  view: LeadPageView
  relation?: LeadRelationFilter
  /** Restrict to members of this Customer Group (owned by the caller). Empty = no group filter. */
  group?: string
  country: string[]
  stage: string[]
  source: string[]
  verify: LeadPageVerification[]
  scoreBand: 'all' | 'high' | 'mid' | 'low'
  sort: LeadPageSortKey
  dir: LeadPageSortDirection
}

export interface LeadPageMeta {
  page: number
  pageSize: LeadsPageSize
  total: number
  totalPages: number
  startItem: number
  endItem: number
}

export interface LeadPageQueryInput {
  page: number
  pageSize: LeadsPageSize
  search: string
  tab: LeadPageTab
  view: LeadPageView
  relation?: LeadRelationFilter
  group?: string
  countries: ReadonlySet<string>
  stages: ReadonlySet<string>
  sources: ReadonlySet<string>
  verifReq: ReadonlySet<number>
  scoreBand: LeadPageQuery['scoreBand']
  sort: LeadPageSortKey
  dir: LeadPageSortDirection
}

const VERIFICATION_QUERY_VALUES: Record<number, LeadPageVerification> = {
  0: 'phone',
  1: 'email',
  2: 'customs',
}

export function parseLeadPageSize(value: string): LeadsPageSize {
  if (value === '100') return 100
  if (value === '50') return 50
  return 20
}

/** Build the stable, server-facing query object used by the Leads page. */
export function buildLeadPageQuery(input: LeadPageQueryInput): LeadPageQuery {
  return {
    page: Math.max(1, Math.trunc(input.page) || 1),
    pageSize: input.pageSize,
    q: input.search.trim(),
    tab: input.tab,
    view: input.view,
    relation: input.relation,
    group: input.group?.trim() || undefined,
    country: [...input.countries].sort(),
    stage: [...input.stages].sort(),
    source: [...input.sources].sort(),
    verify: [...input.verifReq]
      .sort((left, right) => left - right)
      .map((index) => VERIFICATION_QUERY_VALUES[index])
      .filter((value): value is LeadPageVerification => Boolean(value)),
    scoreBand: input.scoreBand,
    sort: input.sort,
    dir: input.dir,
  }
}

/** Serialize repeated filters using the API's repeated-query-parameter contract. */
export function serializeLeadPageQuery(query: LeadPageQuery): string {
  const params = new URLSearchParams()
  params.set('page', String(query.page))
  params.set('pageSize', String(query.pageSize))
  if (query.q) params.set('q', query.q)
  params.set('tab', query.tab)
  params.set('view', query.view)
  if (query.relation) params.set('relation', query.relation)
  if (query.group) params.set('group', query.group)
  query.country.forEach((value) => params.append('country', value))
  query.stage.forEach((value) => params.append('stage', value))
  query.source.forEach((value) => params.append('source', value))
  query.verify.forEach((value) => params.append('verify', value))
  params.set('scoreBand', query.scoreBand)
  params.set('sort', query.sort)
  params.set('dir', query.dir)
  return params.toString()
}

export function normalizeLeadPageMeta(value: Partial<LeadPageMeta> | undefined, fallbackPageSize: LeadsPageSize): LeadPageMeta {
  const total = Math.max(0, Number(value?.total) || 0)
  const pageSize = parseLeadPageSize(String(value?.pageSize ?? fallbackPageSize))
  const totalPages = Math.max(1, Number(value?.totalPages) || Math.ceil(total / pageSize))
  const page = Math.min(Math.max(1, Number(value?.page) || 1), totalPages)
  return {
    page,
    pageSize,
    total,
    totalPages,
    startItem: total === 0 ? 0 : Math.max(1, Number(value?.startItem) || ((page - 1) * pageSize) + 1),
    endItem: total === 0 ? 0 : Math.min(total, Number(value?.endItem) || page * pageSize),
  }
}

export function paginationItems(currentPage: number, totalPages: number, radius = 2): PaginationWindowItem[] {
  void radius
  return anchoredPaginationWindow(currentPage, totalPages)
}
