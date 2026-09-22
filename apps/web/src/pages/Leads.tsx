import { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import {
  ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Loader2, MailCheck, Megaphone, Phone, Send, ShieldCheck, Ship, Sparkles, Target, Upload, UserPlus, Settings2 } from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { toast } from 'sonner'
import {
  EmptyState, FilterBar, PageHeader, SectionCard, useCountUp, type FilterChip,
} from '@/components/shared'
import { Button } from '@/components/ui/button'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Toaster } from '@/components/ui/sonner'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { fmtNum } from '@/data/mock'
import { cn } from '@/lib/utils'
import {
  ALL_STAGES,
  getLeadPresentation,
  type Lead, type LeadSource, type LeadStageEx, type LocalizedLeadText, type ScoreBand,
} from '@/components/pages/leads/leads-data'
import { LeadsTable, type LeadClaimState, type SortKey, type SortState } from '@/components/pages/leads/LeadsTable'
import { BatchBar } from '@/components/pages/leads/BatchBar'
import { MultiSelect } from '@/components/pages/leads/MultiSelect'
import { ImportCsvDialog } from '@/components/pages/leads/ImportCsvDialog'
import { ManualCustomerDialog } from '@/components/pages/leads/ManualCustomerDialog'
import { AddToGroupDialog } from '@/components/pages/leads/AddToGroupDialog'
import { ManageGroupsDialog } from '@/components/pages/leads/ManageGroupsDialog'
import {
  enrichTask3CompanySocials,
  fetchTask3CompanyTradeDetail,
  claimTask3Lead,
  contactsFromTask3Lead,
  getTask3LeadDetail,
  listTask3Leads,
  normalizeTask3ApiBaseUrl,
  refreshTask3LeadContacts,
  updateTask3LeadContactEmail,
  releaseTask3Lead,
  verifyTask3Leads,
  type CompanySocialLinksDto,
  type CompanyTradeDetailDto,
  type LeadPoolSummaryDto,
} from '@/lib/search-leads/client'
import { fetchLeadPoolSummary, getLocalLeadPageErrorKey, listTask3LeadPage, type LeadPageFacets } from '@/components/pages/leads/lead-page-client'
import type { AudienceLead } from '@/components/pages/campaigns/useAudienceLeads'
import { assignLeadOwner, listWorkspaceMembers } from '@/lib/crm/client'
import { listCustomerGroups, type CustomerGroupSummary } from '@/lib/crm/groups-client'
import { useWorkspaceSession } from '@/lib/team/use-workspace-session'
import type { WorkspaceMemberDto } from '@/server/crm/crm-api'
import { getLeadDrawerSourceProvenance, task3LeadToLead, leadRecordToDisplayResult } from '@/components/pages/leads/task3-leads-adapter'
import { CompanyDrawer, type BuyerDossierPresentation, type SearchResultPresentation } from '@/components/pages/search/CompanyDrawer'
import {
  task3DisplayResultsToCustomers,
  task3DisplayResultsToProfiles,
  task3DisplayResultsToDossiers,
  hasTradeStats,
  type Task3DisplayResult,
} from '@/components/pages/search/task3-real-data-workflow'
import { VOYA_IMPORTED_LEAD_TOTAL, VOYA_VISIBLE_LEAD_LIMIT } from '@/components/pages/leads/voya-lead-library'
import {
  LEADS_PAGE_SIZE_OPTIONS,
  buildLeadPageQuery,
  normalizeLeadPageMeta,
  paginationItems,
  parseLeadPageSize,
  type LeadPageMeta,
  type LeadsPageSize,
  type LeadPageView,
  type LeadRelationFilter,
} from '@/components/pages/leads/pagination'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'
import { evaluateCampaignEmailEligibility } from '@/lib/campaign-eligibility'
import { invalidateResourceCache, readResourceCache, writeResourceCache } from '@/lib/cache/resource-cache'

const LEADS_CACHE_PREFIX = 'leads:page:'
const LEADS_SUMMARY_CACHE_PREFIX = 'leads:summary:'

/**
 * listTask3LeadPage 的响应形状；缓存里存的就是它。
 * Task3ApiResponse 的 ok 是普通 boolean 而非字面量判别，所以没法用 Extract 取"成功分支"——
 * 调用点已经先判过 response.ok，这里只需要同一个对象类型。
 */
type SuccessfulLeadPage = Awaited<ReturnType<typeof listTask3LeadPage>>

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

/** 「发内容」把线索带进新建活动向导：映射为受众行形态（邮箱验证态在三元组第 2 位）。 */
function toPreselectLead(lead: Lead): AudienceLead {
  return {
    id: lead.id,
    company: lead.company,
    contactName: lead.contact.name,
    contactTitle: lead.contact.title,
    country: lead.country === '—' ? '' : lead.country,
    website: '',
    priority: lead.scores.priority,
    verified: lead.verification[1] === 'pass',
    email: lead.email?.address ?? '',
  }
}

/**
 * 单一列表的归属筛选。后端的 view / relation 枚举语义原样保留（square = 全部可见
 * 线索池, mine = 与我有关系的线索; relation 仍可细分「我搜到的 / 我认领的 / 我导入的」）,
 * 界面上只留「全部 / 我的客户」两项——「我导入的」是 relation 的一个切片,
 * 与归属这个维度不同层,放在同一行会让人以为它和「我的客户」互斥。
 */
type LeadScope = 'all' | 'mine'

const SCOPE_VIEW: Record<LeadScope, LeadPageView> = {
  all: 'square',
  mine: 'mine',
}

const SCOPE_RELATION: Record<LeadScope, LeadRelationFilter | undefined> = {
  all: undefined,
  mine: undefined,
}

const SCOPE_OPTIONS: readonly { key: LeadScope; labelKey: TranslationKey }[] = [
  { key: 'all', labelKey: 'leads.all' },
  { key: 'mine', labelKey: 'leads.myLeads' },
]

const EMPTY_SUMMARY: LeadPoolSummaryDto = {
  leadCount: 0,
  companyCount: 0,
  pendingCount: 0,
  highRiskCount: 0,
  fullyVerifiedCount: 0,
  fullyVerifiedRate: 0,
  verificationPassRate: 0,
  averageCredibility: 0,
  averagePriority: 0,
  highPriorityCount: 0,
}

const VERIF_FILTERS = [
  { idx: 0, labelKey: 'leads.phoneVerification', icon: Phone },
  { idx: 1, labelKey: 'leads.emailVerification', icon: MailCheck },
  { idx: 2, labelKey: 'leads.customsVerification', icon: Ship },
] as const

const STAGE_LABEL_KEYS: Record<LeadStageEx, TranslationKey> = {
  [originalText('新发现')]: 'leads.stageNew',
  [originalText('已验证')]: 'leads.stageVerified',
  [originalText('已触达')]: 'leads.stageContacted',
  [originalText('已回复')]: 'leads.stageReplied',
  [originalText('询盘中')]: 'leads.stageInquiry',
  [originalText('成交')]: 'leads.stageWon',
  [originalText('高风险')]: 'leads.stageHighRisk',
}

const SOURCE_LABEL_KEYS: Record<LeadSource, TranslationKey> = {
  [originalText('搜索')]: 'leads.sourceSearch',
  [originalText('导入')]: 'leads.sourceImport',
  [originalText('转介绍')]: 'leads.sourceReferral',
  [originalText('买家情报')]: 'leads.sourceBuyerIntelligence',
  [originalText('手动添加')]: 'leads.sourceManual',
  [originalText('桌面端导入')]: 'leads.sourceDesktopImport',
  [originalText('海外线索')]: 'leads.sourceOverseas',
}

// 评分区间筛选的筛选条标签。随 scoreBand 一起停用——评分没有可信的评价机制之前不对外筛。
// 文案键仍留在字典里，恢复时把这段和 scoreBand 的 useState 一并放回即可。
// const SCORE_BAND_LABEL_KEYS: Record<Exclude<ScoreBand, 'all'>, TranslationKey> = {
//   high: 'leads.priorityAtLeast80',
//   mid: 'leads.priorityChip60To79',
//   low: 'leads.priorityChipBelow60',
// }

const DRAWER_SOURCE_LABEL_KEYS = new Map<string, TranslationKey>([
  ['importyeti', 'search.sourceBuyerSignals'],
  ['outscraper', 'search.providerCompanyVerification'],
  ['apollo', 'search.sourceContactEnrichment'],
  ['zerobounce', 'search.providerEmailVerification'],
  ['openai', 'search.providerAiAnalysis'],
  ['google', 'search.sourcePublicVerification'],
  ['linkedin', 'search.providerLinkedInSearch'],
  ['mock', 'search.providerDemoData'],
  ['manual', 'search.providerManualMode'],
])

/** 迷你统计（leads.md §1：caption + mono 数值，count-up 600ms） */
function MiniStat({ label, value, suffix = '', decimals = 0 }: { label: string; value: number; suffix?: string; decimals?: number }) {
  const { ref, value: v } = useCountUp<HTMLSpanElement>(value, { duration: 600, decimals })
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-caption text-sand-500">{label}</span>
      <span ref={ref} className="font-mono text-body-sm font-semibold text-sand-900">
        {decimals ? v.toFixed(decimals) : fmtNum(Math.round(v))}
        {suffix}
      </span>
    </div>
  )
}

function toggleInSet<T>(set: ReadonlySet<T>, v: T): Set<T> {
  const next = new Set(set)
  if (next.has(v)) next.delete(v)
  else next.add(v)
  return next
}

export default function Leads() {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  // Start empty and show only real persisted leads (loaded from the database
  // below); no seeded demo/mock leads.
  const [leads, setLeads] = useState<Lead[]>(() => [])
  const [summary, setSummary] = useState<LeadPoolSummaryDto>(EMPTY_SUMMARY)
  const [pageMeta, setPageMeta] = useState<LeadPageMeta>(() => normalizeLeadPageMeta(undefined, 20))
  // 首屏真实线索还在拉取时不要先渲染「空状态」——否则会闪一下「还没有符合条件的线索」再出数据。
  const [leadsLoading, setLeadsLoading] = useState(true)
  const [scope, setScope] = useState<LeadScope>('all')
  const [facets, setFacets] = useState<LeadPageFacets>({ countries: [] })
  // Customer Groups (task 8): private, per-user named groups. `groupFilter` narrows the table to
  // one group; `addToGroupTarget` holds the leads the "Add to group" dialog is operating on.
  const [groupFilter, setGroupFilter] = useState<string | undefined>()
  const [groups, setGroups] = useState<CustomerGroupSummary[]>([])
  const [groupsLoaded, setGroupsLoaded] = useState(false)
  const [addToGroupTarget, setAddToGroupTarget] = useState<Lead[] | null>(null)
  const [manageGroupsOpen, setManageGroupsOpen] = useState(false)
  const [claiming, setClaiming] = useState<ReadonlySet<string>>(new Set())
  /** 待确认的「取消认领」目标：反向切换必须先弹确认,正向不弹。 */
  const [releaseTarget, setReleaseTarget] = useState<Lead | null>(null)
  const [search, setSearch] = useState('')
  const [verifReq, setVerifReq] = useState<ReadonlySet<number>>(new Set())
  // 评分区间筛选（高 ≥80 / 中 60–79 / 低 <60）暂不开放：三维评分还没有可信的评价机制，
  // 按一个说不清来源的分数筛客户没有意义。这里固定为 'all'，后端筛选能力保持原样，
  // 等评分标准定下来，把它改回 useState 并在 FilterBar 里加一个下拉即可。
  const scoreBand: ScoreBand = 'all'
  const [countries, setCountries] = useState<ReadonlySet<string>>(new Set())
  const [stages, setStages] = useState<ReadonlySet<string>>(new Set())
  const [sources, setSources] = useState<ReadonlySet<string>>(new Set())
  // 默认按导入时间倒序——刚导入的一批必须在第一页第一屏。
  const [sort, setSort] = useState<SortState>({ key: 'recent', dir: 'desc' })
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  /** 置 true 可让下一次视图变化不清空选择——给「先选中、再改视图去呈现它」的流程用。 */
  const keepSelectionOnNextViewChange = useRef(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [drawerLead, setDrawerLead] = useState<Lead | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [verifying, setVerifying] = useState<ReadonlySet<string>>(new Set())
  const [importOpen, setImportOpen] = useState(false)
  const [manualCustomerOpen, setManualCustomerOpen] = useState(false)
  // 说明性内容，销售看一次就够，不该每次打开都占掉八分之一屏——默认折叠，展开交互保留。
  const [explainerOpen, setExplainerOpen] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<LeadsPageSize>(20)
  const [debouncedSearch, setDebouncedSearch] = useState('')
  // 工作区成员（可被分配的销售）——仅在管理员打开分配弹窗时惰性拉取。
  const [members, setMembers] = useState<WorkspaceMemberDto[]>([])
  const [membersLoaded, setMembersLoaded] = useState(false)
  /** 待分配的目标线索：行内入口传单条,批量条传已选集合;null = 弹窗关闭。 */
  const [assignTarget, setAssignTarget] = useState<Lead[] | null>(null)
  const [assigning, setAssigning] = useState(false)
  const countryOptions = useMemo(() => {
    const options: string[] = []
    const seen = new Set<string>()
    for (const country of facets.countries) {
      if (country && !seen.has(country)) {
        options.push(country)
        seen.add(country)
      }
    }
    return options
  }, [facets.countries])
  const rawLeadsRef = useRef<Map<string, unknown>>(new Map())
  const handledDeepLinkRef = useRef<string | null>(null)
  const leadApiConfig = useMemo(() => ({ apiBaseUrl: normalizeTask3ApiBaseUrl(import.meta.env.VITE_API_BASE_URL) }), [])
  const deepLinkedLeadId = searchParams.get('leadId')?.trim() ?? ''

  useEffect(() => {
    if (!deepLinkedLeadId || handledDeepLinkRef.current === deepLinkedLeadId) return
    handledDeepLinkRef.current = deepLinkedLeadId
    let cancelled = false
    void getTask3LeadDetail(deepLinkedLeadId, leadApiConfig)
      .then((response) => {
        if (cancelled) return
        const raw = response.ok ? response.lead : undefined
        if (!raw) {
          toast.error(tRef.current('leads.conversationLeadUnavailable'))
          return
        }
        const lead = task3LeadToLead(raw)
        rawLeadsRef.current.set(lead.id, raw)
        setDrawerLead(lead)
        setDrawerOpen(true)
        // 单一列表下不再切换归属筛选:「全部」本来就包含深链进来的这条,
        // 切到「我的客户」反而可能把它筛掉。
        // 深链会顺手把搜索词改成这家公司（好让它出现在列表里），那次视图变化是本意图的一部分，
        // 不该触发「视图一变就清空选择」——给它一次豁免。
        keepSelectionOnNextViewChange.current = true
        setSelected((current) => new Set(current).add(lead.id))
        setSearch(lead.company)
        setDebouncedSearch(lead.company)
        setPage(1)
      })
      .catch(() => {
        if (!cancelled) toast.error(tRef.current('leads.conversationLeadUnavailable'))
      })
    return () => { cancelled = true }
  }, [deepLinkedLeadId, leadApiConfig])

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(search), 300)
    return () => window.clearTimeout(timeout)
  }, [search])

  // 分配仅管理员可用（服务端 PUT /owner 亦二次校验）。会话响应式读取——
  // AppLayout 挂载后用 /me 刷新会话时,分配入口即时出现,不再需要刷新页面。
  // 可分配成员在首次打开分配弹窗时惰性拉取——绝不在挂载时请求,避免污染线索加载。
  const workspaceSession = useWorkspaceSession()
  const canAssign = workspaceSession?.role === 'admin'
  const assignOpen = assignTarget !== null
  useEffect(() => {
    if (!assignOpen || membersLoaded) return
    let cancelled = false
    void (async () => {
      const result = await listWorkspaceMembers(leadApiConfig)
      if (cancelled) return
      if (result.ok) setMembers(result.members.filter((member) => member.status === 'active'))
      setMembersLoaded(true)
    })()
    return () => { cancelled = true }
  }, [assignOpen, membersLoaded, leadApiConfig])

  // Customer groups are the caller's own, so they load lazily the first time the group filter or
  // the "Add to group" dialog is opened — same "never fetch at mount" rule as the member roster.
  const loadGroups = useCallback(async () => {
    const result = await listCustomerGroups(leadApiConfig)
    // 类型上 ok:true 就一定带 groups，但那是编译期的承诺，运行时拿到的是网络对面的 JSON。
    // 少了这个字段就会 setGroups(undefined)，下面筛选器里的 groups.map() 直接抛错，
    // 整个客户库白屏——一个分组列表的异常响应不该有这种杀伤力。
    if (result.ok) setGroups(Array.isArray(result.groups) ? result.groups : [])
    setGroupsLoaded(true)
  }, [leadApiConfig])
  const ensureGroupsLoaded = useCallback(() => {
    if (!groupsLoaded) void loadGroups()
  }, [groupsLoaded, loadGroups])
  const addToGroupOpen = addToGroupTarget !== null
  // 进页面即拉分组：筛选器和「管理分组」入口都要靠它才能显示。
  // 原来只在打开「加入分组」弹窗时才加载，于是没走过那个弹窗的人
  // 既看不到分组筛选项、也永远看不到管理入口。分组列表很小（每人自己的几个），
  // 提前拉一次的代价可以忽略。
  useEffect(() => {
    ensureGroupsLoaded()
  }, [ensureGroupsLoaded])

  const leadPageQuery = useMemo(() => buildLeadPageQuery({
    page,
    pageSize,
    search: debouncedSearch,
    tab: 'pool',
    view: SCOPE_VIEW[scope],
    relation: SCOPE_RELATION[scope],
    group: groupFilter,
    countries,
    stages,
    sources,
    verifReq,
    scoreBand,
    sort: sort.key,
    dir: sort.dir,
  }), [page, pageSize, debouncedSearch, scope, groupFilter, countries, stages, sources, verifReq, scoreBand, sort])

  // 可见集合一变，选择就清空。
  //
  // 选中的是「行」，不是「查询」：筛选/搜索/翻页把一行移出视野后，它既看不见也点不掉，
  // 而批量操作只作用于当前可见的选中行（selectedLeads 从 leads 里过滤），于是会出现
  // 「批量条说 2 家、实际只处理 1 家」这种沉默地少做——用户无从察觉。
  // 与其保留一份看不见、也对不上的选择，不如让它随视图一起重置：显示的数 = 会被操作的数。
  // 排序不改变集合内容（只改顺序），故不在此列。
  // 跳过首次挂载：进页面时可能已带着选择，那是初始状态而非视图变化。
  // 另有豁免：某些流程会「主动改视图以呈现它刚选中的那条」（如 ?leadId= 深链），
  // 那次变化是意图的一部分，由 keepSelectionOnNextViewChange 放行一次。
  const viewScopeMounted = useRef(false)
  useEffect(() => {
    if (!viewScopeMounted.current) {
      viewScopeMounted.current = true
      return
    }
    if (keepSelectionOnNextViewChange.current) {
      keepSelectionOnNextViewChange.current = false
      return
    }
    setSelected((prev) => (prev.size === 0 ? prev : new Set()))
  }, [debouncedSearch, scope, groupFilter, countries, stages, sources, verifReq, scoreBand, page, pageSize])

  /**
   * 把一份成功响应铺进页面状态。缓存回放与网络返回共用同一条路径，两者行为不会分叉
   * ——尤其是 rawLeadsRef 的填充：漏了它，从缓存渲染出来的列表点进详情会是空的。
   */
  const applyLeadPage = useCallback((response: SuccessfulLeadPage) => {
    response.leads.forEach((record) => {
      const id = (record as { id?: unknown })?.id
      if (typeof id === 'string') rawLeadsRef.current.set(id, record)
    })
    setLeads(response.leads.map(task3LeadToLead))
    // summary 不再随列表返回（它要全表扫描，会把整页拖住）——由下面那个 effect 另取。
    setFacets(response.facets ?? { countries: [] })
    setPageMeta(normalizeLeadPageMeta(response.page, pageSize))
  }, [pageSize])

  /**
   * 重新取当前这一页。
   *
   * `force` 用于**写操作之后**（认领、保存、批量操作）：那些路径调用本函数是为了看到刚写进去的
   * 结果，若还命中缓存就等于什么都没刷新——列表上看不到自己刚保存的客户。所以它会先把
   * 整个 leads 前缀的缓存清掉，任何筛选组合下的旧页面都不再有效。
   */
  const refreshLeadPage = useCallback((force = false) => {
    const controller = new AbortController()
    let ignored = false
    // 筛选条件全都进 key：换一组筛选就是另一份资源，不能互相顶替。
    const cacheKey = `${LEADS_CACHE_PREFIX}${JSON.stringify(leadPageQuery)}`
    if (force) invalidateResourceCache(LEADS_CACHE_PREFIX)
    const cached = force ? undefined : readResourceCache<SuccessfulLeadPage>(cacheKey)
    if (cached) {
      // 切回本页时首帧直接出列表，而不是又转一次"正在加载客户…"——
      // 云端单次往返实测 1.1–2.0 秒，这一下就是用户等待的全部。
      applyLeadPage(cached.value)
      setLeadsLoading(false)
      if (cached.fresh) return () => { ignored = true; controller.abort() }
    } else {
      setLeadsLoading(true)
    }
    void listTask3LeadPage(leadPageQuery, { ...leadApiConfig, signal: controller.signal })
      .then((response) => {
        if (ignored || controller.signal.aborted) return
        if (!response.ok) {
          // 失败照常提示。缓存只负责让切回来更快，不改变"加载失败要说出来"这件事——
          // 静默会让用户把一份旧数据当成当前状态。
          const localErrorKey = getLocalLeadPageErrorKey(response.error)
          toast.error(tRef.current('leads.realDataLoadFailed'), {
            description: localErrorKey
              ? tRef.current(localErrorKey)
              : response.error?.message || tRef.current('leads.confirmBackendStarted'),
          })
          return
        }
        writeResourceCache(cacheKey, response)
        applyLeadPage(response)
      })
      .catch((error) => {
        if (ignored || controller.signal.aborted) return
        toast.error(tRef.current('leads.realDataLoadFailed'), { description: error instanceof Error ? error.message : tRef.current('leads.confirmBackendStarted') })
      })
      .finally(() => {
        if (!ignored && !controller.signal.aborted) setLeadsLoading(false)
      })
    return () => {
      ignored = true
      controller.abort()
    }
  }, [applyLeadPage, leadApiConfig, leadPageQuery])

  useEffect(() => refreshLeadPage(), [refreshLeadPage])

  /*
    全库统计单独取，跟列表解耦。

    它要全表扫描 Lead 并对每行做三次 EXISTS 子查询，成本比"取 20 行"高一个数量级；
    原来两者捆在一个响应里并行，结果整页都要等最慢的那个——用户等的从来不是那几个数字。
    现在列表先到先渲染，数字后到后补；取不到就保持上一次的值，不弹错误打断阅读。
  */
  useEffect(() => {
    const controller = new AbortController()
    const cacheKey = `${LEADS_SUMMARY_CACHE_PREFIX}${JSON.stringify(leadPageQuery)}`
    const cached = readResourceCache<LeadPoolSummaryDto>(cacheKey)
    if (cached) setSummary(cached.value)
    if (cached?.fresh) return () => controller.abort()
    void fetchLeadPoolSummary(leadPageQuery, { ...leadApiConfig, signal: controller.signal })
      .then((next) => {
        if (controller.signal.aborted || next === null) return
        writeResourceCache(cacheKey, next)
        setSummary(next)
      })
    return () => controller.abort()
  }, [leadApiConfig, leadPageQuery])

  const pageNumbers = useMemo(
    () => paginationItems(pageMeta.page, pageMeta.totalPages, 2),
    [pageMeta.page, pageMeta.totalPages],
  )
  // Reuse the search CompanyDrawer for the Lead Pool by shaping the selected
  // lead into the same view-models the search page renders.
  // lead into the same view-models the search page renders.
  const drawerDisplay = useMemo(() => {
    if (!drawerLead) return null
    const raw = rawLeadsRef.current.get(drawerLead.id)
      ?? { id: drawerLead.id, company: { name: drawerLead.company, country: drawerLead.country }, contact: { fullName: drawerLead.contact.name, title: drawerLead.contact.title, email: drawerLead.email?.address }, scores: drawerLead.scores, stage: drawerLead.stage, evidence: [] }
    return leadRecordToDisplayResult(raw)
  }, [drawerLead])
  const drawerCustomer = useMemo(() => (drawerDisplay ? task3DisplayResultsToCustomers([drawerDisplay])[0] ?? null : null), [drawerDisplay])
  const drawerProfiles = useMemo(() => (drawerDisplay ? task3DisplayResultsToProfiles([drawerDisplay]) : undefined), [drawerDisplay])
  const drawerDossiers = useMemo(() => (drawerDisplay ? task3DisplayResultsToDossiers([drawerDisplay]) : undefined), [drawerDisplay])
  const drawerPresentations = useMemo<ReadonlyMap<string, SearchResultPresentation> | undefined>(() => {
    if (!drawerDisplay || !drawerCustomer) return undefined
    const provenance = getLeadDrawerSourceProvenance(drawerDisplay)
    return new Map([[drawerCustomer.id, {
      countryLabel: provenance?.rawCountry === 'United States' ? t('leads.countryUnitedStates') : undefined,
      primaryContactTitle: provenance?.missingContactTitle ? t('leads.procurementOrOwner') : undefined,
    }]])
  }, [drawerCustomer, drawerDisplay, t])
  const drawerDossierPresentations = useMemo<ReadonlyMap<string, BuyerDossierPresentation> | undefined>(
    () => drawerDisplay ? leadDrawerDossierPresentations(drawerDisplay, t) : undefined,
    [drawerDisplay, t],
  )

  const loadTradeDetail = useCallback(async (slug: string, options?: { force?: boolean }): Promise<CompanyTradeDetailDto | null> => {
    if (!slug) return null
    try {
      const result = await fetchTask3CompanyTradeDetail(slug, leadApiConfig, options)
      return result.ok && result.detail ? result.detail : null
    } catch {
      return null
    }
  }, [leadApiConfig])

  const enrichSocials = useCallback(async (input: { domain: string; name?: string; force?: boolean }): Promise<CompanySocialLinksDto | null> => {
    const result = await enrichTask3CompanySocials(input, leadApiConfig, { force: input.force })
    if (!result.ok) throw new Error(result.error?.message || tRef.current('leads.socialEnrichmentFailed'))
    return result.socials ?? null
  }, [leadApiConfig])
  const refreshContacts = useCallback(async (leadId: string, options?: { force?: boolean }) => {
    const result = await refreshTask3LeadContacts(leadId, leadApiConfig, options)
    if (!result.ok) throw new Error(result.error?.message || tRef.current('leads.contactRefreshFailed'))
    await refreshLeadPage(true)
    return { contacts: result.contacts ?? [], totalContacts: result.totalContacts ?? result.contacts?.length ?? 0, skipped: result.skipped, charged: result.charged }
  }, [leadApiConfig, refreshLeadPage])
  const loadContacts = useCallback(async (leadId: string) => {
    const result = await getTask3LeadDetail(leadId, leadApiConfig)
    if (!result.ok) throw new Error(result.error?.message || tRef.current('leads.contactLoadFailed'))
    const contacts = contactsFromTask3Lead(result.lead)
    return { contacts, totalContacts: contacts.length }
  }, [leadApiConfig])
  const updateContactEmail = useCallback(async (leadId: string, email: string) => {
    const result = await updateTask3LeadContactEmail(leadId, email, leadApiConfig)
    if (!result.ok) {
      toast.error(tRef.current('leads.contactEmailUpdateFailed'), { description: result.error?.message })
      return false
    }
    // 验证状态被重置，列表里的「已验证」徽章也要跟着变，所以重拉一页。
    toast.success(tRef.current('leads.contactEmailUpdated'))
    await refreshLeadPage(true)
    return true
  }, [leadApiConfig, refreshLeadPage])
  const [jumpValue, setJumpValue] = useState('')
  const goToPage = (target: number) => {
    setPage(Math.min(Math.max(1, target), pageMeta.totalPages))
  }
  const submitJump = () => {
    const target = Number(jumpValue)
    if (Number.isFinite(target) && target >= 1) goToPage(Math.trunc(target))
    setJumpValue('')
  }

  // 这些 chip 不再渲染成独立的一排：那排里「国家 Canada」和「分组 canada」长得一模一样，
  // 看不出谁是国家、谁是自己建的分组。改成 Excel 列头筛选那个模型——每个筛选器自己显示
  // 选中值（国家: Canada / 分组 canada · 2 / 验证图标高亮），归属一目了然，也不多占一行。
  // 仍然计算它，是因为 hasFilter 要靠它判断「当前是否处于筛选态」（控制重置与空态文案）。
  const chips: FilterChip[] = useMemo(() => {
    const out: FilterChip[] = []
    for (const f of VERIF_FILTERS) {
      if (verifReq.has(f.idx)) {
        out.push({ key: `v${f.idx}`, label: t(f.labelKey), onRemove: () => setVerifReq((s) => toggleInSet(s, f.idx)) })
      }
    }
    for (const c of countries) out.push({ key: `c-${c}`, label: c, onRemove: () => setCountries((s) => toggleInSet(s, c)) })
    for (const s of stages) out.push({ key: `s-${s}`, label: displayStage(s, t), onRemove: () => setStages((prev) => toggleInSet(prev, s)) })
    for (const s of sources) out.push({ key: `src-${s}`, label: t('leads.sourceFilter', { source: displaySource(s, t) }), onRemove: () => setSources((prev) => toggleInSet(prev, s)) })
    if (groupFilter) {
      const active = groups.find((group) => group.id === groupFilter)
      if (active) out.push({ key: `grp-${active.id}`, label: active.name, onRemove: () => setGroupFilter(undefined) })
    }
    return out
  }, [verifReq, countries, stages, sources, groupFilter, groups, t])

  const hasFilter = chips.length > 0 || search.trim() !== '' || scope !== 'all'
  const resetFilters = () => {
    setSearch('')
    setScope('all')
    setVerifReq(new Set())
    setCountries(new Set())
    setStages(new Set())
    setSources(new Set())
    setGroupFilter(undefined)
    setPage(1)
  }

  /* ---------- 排序 / 选择 ---------- */
  const onSort = (key: SortKey) => {
    setSort((prev) => ({ key, dir: prev.key === key && prev.dir === 'desc' ? 'asc' : 'desc' }))
    setPage(1)
  }

  const toggleSelectAll = () => {
    setSelected((prev) => {
      const allSelected = leads.length > 0 && leads.every((l) => prev.has(l.id))
      if (allSelected) {
        const next = new Set(prev)
        leads.forEach((lead) => next.delete(lead.id))
        return next
      }
      return new Set([...prev, ...leads.map((l) => l.id)])
    })
  }

  /* ---------- 真实三级验证：everify 邮箱 + pverify 电话 + ImportYeti 海关 ---------- */
  const runVerification = async (ids: ReadonlySet<string>) => {
    if (ids.size === 0) {
      toast.info(tRef.current('leads.selectLeadsToVerify'), { description: tRef.current('leads.selectLeadsToVerifyHint') })
      return
    }
    if (verifying.size > 0) return
    if (ids.size > 100) {
      toast.warning(tRef.current('leads.verificationLimit'), { description: tRef.current('leads.verificationLimitHint') })
      return
    }

    setVerifying(new Set(ids))
    try {
      const response = await verifyTask3Leads([...ids], {
        apiBaseUrl: normalizeTask3ApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
        idempotencyKey: `lead-verify-${Date.now()}`,
      })
      if (!response.ok) throw new Error(response.error?.message || tRef.current('leads.verificationServiceUnavailable'))

      const summary = response.summary
      if (summary.failed > 0 || summary.partial > 0) {
        toast.warning(tRef.current('leads.verificationPartiallyCompleted'), {
          description: tRef.current('leads.verificationPartialSummary', { completed: summary.completed, partial: summary.partial, failed: summary.failed }),
        })
      } else {
        toast.success(tRef.current('leads.verificationCompleted'), {
          description: tRef.current(summary.completed === 1 ? 'leads.verificationOneCompletedSummary' : 'leads.verificationCompletedSummary', { count: summary.completed }),
        })
      }
      setSelected(new Set())
      refreshLeadPage(true)
    } catch (error) {
      toast.error(tRef.current('leads.verificationFailed'), {
        description: error instanceof Error ? error.message : tRef.current('leads.verificationFailedHint'),
      })
    } finally {
      setVerifying(new Set())
    }
  }

  /* ---------- 行/抽屉/批量操作 ---------- */
  const openDrawer = (lead: Lead) => {
    setDrawerLead(lead)
    setDrawerOpen(true)
  }

  const startEmailCampaign = (lead: Lead) => {
    const eligibility = evaluateCampaignEmailEligibility({
      email: lead.email?.address,
      verified: lead.email?.smtp === true,
      knownInvalid: lead.email?.format === false,
    })
    if (!eligibility.eligible) {
      openDrawer(lead)
      toast.info(t('cx-discovery.emailRequiredForCampaign'), {
        description: t('cx-discovery.emailRequiredNextStep'),
      })
      return
    }
    navigate('/campaigns', { state: { openWizard: true, preselectLeads: [toPreselectLead(lead)] } })
  }

  const exportLeads = (list: readonly Lead[], name: string) => {
    const header = t('leads.exportHeader')
    // 导出不再带可信度 / 成熟度 / 优先级三列。导出的表格会被转发、会被拿去做判断，
    // 页面上都已经不展示的分数，落到文件里反而更容易被当成结论——这个出口一并关掉。
    // 分数照常算、照常存库，等评分体系立起来再把列加回来即可。
    const rows = list.map((l) =>
      [l.company, l.country, l.role, l.contact.name, l.contact.title, l.stage].join(','),
    )
    const blob = new Blob([`\ufeff${header}\n${rows.join('\n')}\n`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    URL.revokeObjectURL(url)
  }

  const removeLeads = (ids: ReadonlySet<string>) => {
    const confirmed = window.confirm(t('leads.removeConfirmation'))
    if (!confirmed) return
    void (async () => {
      let released = 0
      for (const id of ids) {
        const result = await releaseTask3Lead(id, `lead-release-${id}-${Date.now()}`, leadApiConfig)
        if (result.ok) released += 1
      }
      if (released !== ids.size) {
        toast.error(tRef.current('leads.partialRemovalFailed'), { description: tRef.current('leads.removedCountFraction', { released, total: ids.size }) })
      } else {
        toast.success(tRef.current(released === 1 ? 'leads.removedOneLead' : 'leads.removedLeads', { count: released }), { description: tRef.current('leads.leadsRemainInSquare') })
      }
      setSelected(new Set())
      refreshLeadPage(true)
    })()
  }

  const claimLead = async (lead: Lead) => {
    if (claiming.has(lead.id)) return
    setClaiming((current) => new Set(current).add(lead.id))
    try {
      const result = await claimTask3Lead(lead.id, `lead-claim-${lead.id}-${Date.now()}`, leadApiConfig)
      if (!result.ok) {
        if (result.error?.code === 'LEAD_ALREADY_CLAIMED') {
          toast.info(tRef.current('leads.leadAlreadyClaimed'))
          refreshLeadPage(true)
          return
        }
        throw new Error(result.error?.message || tRef.current('leads.claimFailed'))
      }
      toast.success(tRef.current('leads.claimSucceeded'), { description: tRef.current('leads.companyAddedToMyLeads', { company: displayLeadText(lead.company, getLeadPresentation(lead)?.company, tRef.current) }) })
      refreshLeadPage(true)
    } catch (error) {
      toast.error(tRef.current('leads.claimFailed'), { description: error instanceof Error ? error.message : tRef.current('leads.tryAgainLater') })
    } finally {
      setClaiming((current) => {
        const next = new Set(current)
        next.delete(lead.id)
        return next
      })
    }
  }

  /*
   * 认领是双向的：正向直接执行,反向（取消认领）必须先过一次确认。
   * 走的是行内「移出我的客户」已经在用的 /release 接口,不新增后端形态。
   */
  const releaseLead = async (lead: Lead) => {
    if (claiming.has(lead.id)) return
    setClaiming((current) => new Set(current).add(lead.id))
    try {
      const result = await releaseTask3Lead(lead.id, `lead-release-${lead.id}-${Date.now()}`, leadApiConfig)
      if (!result.ok) throw new Error(result.error?.message || tRef.current('leads.releaseFailed'))
      toast.success(tRef.current('leads.released'), { description: tRef.current('leads.companyRemovedFromMyLeads', { company: displayLeadText(lead.company, getLeadPresentation(lead)?.company, tRef.current) }) })
      refreshLeadPage(true)
    } catch (error) {
      toast.error(tRef.current('leads.releaseFailed'), { description: error instanceof Error ? error.message : tRef.current('leads.tryAgainLater') })
    } finally {
      setClaiming((current) => {
        const next = new Set(current)
        next.delete(lead.id)
        return next
      })
    }
  }

  // Auto-sync live (task3) leads into the pool on a ~12-minute cadence (in the 10–15 min range),
  // silently — the manual "Sync live data" button was removed. A stable interval that always
  // calls the latest closure via a ref, so changing filters never resets the timer.
  const autoSyncLeads = useCallback(async () => {
    try {
      const response = await listTask3Leads(leadApiConfig)
      if (response.ok) refreshLeadPage()
    } catch {
      // Background sync: stay silent on failure — the next tick retries.
    }
  }, [leadApiConfig, refreshLeadPage])
  const autoSyncRef = useRef(autoSyncLeads)
  useLayoutEffect(() => { autoSyncRef.current = autoSyncLeads }, [autoSyncLeads])
  useEffect(() => {
    const AUTO_SYNC_MS = 12 * 60 * 1000
    const id = window.setInterval(() => { void autoSyncRef.current() }, AUTO_SYNC_MS)
    return () => window.clearInterval(id)
  }, [])

  const selectedLeads = leads.filter((lead) => selected.has(lead.id))
  const buyerIntelligenceLeads: Lead[] = []
  const voyaLeads: Lead[] = []

  // Assign the target leads (single row or batch selection) to one member via the
  // guarded owner endpoint. Each call is idempotent (per lead + member), so a
  // partial failure can be safely retried.
  async function assignSelectedTo(member: WorkspaceMemberDto) {
    const targets = assignTarget ?? []
    if (targets.length === 0) return
    setAssigning(true)
    let ok = 0
    let failed = 0
    for (const lead of targets) {
      const result = await assignLeadOwner(
        {
          leadId: lead.id,
          ownerMemberId: member.id,
          idempotencyKey: `assign-${lead.id}-${member.id}`,
        },
        leadApiConfig,
      )
      if (result.ok) ok += 1
      else failed += 1
    }
    setAssigning(false)
    setAssignTarget(null)
    setSelected(new Set())
    if (failed === 0) {
      toast.success(tRef.current('leads.assigned'), { description: tRef.current(ok === 1 ? 'leads.assignedOneLeadToMember' : 'leads.assignedLeadsToMember', { count: ok, member: member.displayName }) })
    } else if (ok === 0) {
      toast.error(tRef.current('leads.assignmentFailed'), { description: tRef.current('leads.assignmentFailedHint') })
    } else {
      toast.warning(tRef.current('leads.assignmentPartiallySucceeded'), { description: tRef.current('leads.assignmentSummary', { succeeded: ok, failed }) })
    }
    // 重拉当前页,让「归属」列立即反映新归属。
    if (ok > 0) refreshLeadPage()
  }

  const onRowAction = (action: 'recheck' | 'campaign' | 'export' | 'remove', lead: Lead) => {
    if (action === 'recheck') runVerification(new Set([lead.id]))
    // 「加入活动」始终打开活动向导（把该线索预选进去）；不因缺邮箱而跳转到客户详情。
    if (action === 'campaign') navigate('/campaigns', { state: { openWizard: true, preselectLeads: [toPreselectLead(lead)] } })
    if (action === 'export') {
      exportLeads([lead], t('leads.businessCardFilename', { id: lead.id }))
      toast.success(tRef.current('leads.businessCardExported'), { description: displayLeadText(lead.company, getLeadPresentation(lead)?.company, tRef.current) })
    }
    if (action === 'remove') removeLeads(new Set([lead.id]))
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: EASE }}
    >
      <Toaster position="top-right" />

      {/*
        Section 0 — PageHeader
        副标题原本还带一个「平均优先级」。三维评分目前没有可信的评价机制，
        对外给出平均分只会让人以为它有依据，所以先不展示；summary 仍照常返回。
      */}
      <PageHeader
        title={t('leads.title')}
        description={t('leads.headerSummary', { verified: fmtNum(summary.fullyVerifiedCount), total: fmtNum(summary.leadCount) })}
        actions={
          <>
            <Button variant="outline" onClick={() => setManualCustomerOpen(true)}>
              <UserPlus size={14} />
              {t('leads.addCustomer')}
            </Button>
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload size={14} />
              {t('leads.importCsv')}
            </Button>
            {/*
              页头只保留「往库里加客户」的两个入口。原来的「同步真实数据」「批量验证」
              「运行三级验证」都是对已选行的批量动作,批量条里已经有,放在页头反而
              让人以为它们作用于整页。
            */}
          </>
        }
      />

      {buyerIntelligenceLeads.length > 0 && (
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.04, ease: EASE }}
          className="mb-4 rounded-lg border border-pine-200 bg-white p-4 shadow-card"
          aria-label={t('leads.buyerIntelligenceNextStep')}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-pine-50 text-pine-700">
              <Sparkles size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-body-sm font-semibold text-sand-900">{t(buyerIntelligenceLeads.length === 1 ? 'leads.savedOneBuyerIntelligenceLead' : 'leads.savedBuyerIntelligenceLeads', { count: buyerIntelligenceLeads.length })}</p>
              <p className="mt-0.5 text-caption text-sand-600">
                {t('leads.buyerIntelligenceDescription')}
              </p>
            </div>
            <Button variant="outline" className="cursor-pointer border-sand-300 text-sand-700" onClick={() => setSources(new Set([originalText('买家情报')]))}>
              {t('leads.onlyBuyerIntelligence')}
            </Button>
            <Button className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => navigate('/campaigns')}>
              <Megaphone size={14} />
              {t('leads.createOutreach')}
            </Button>
          </div>
        </motion.section>
      )}

      {voyaLeads.length > 0 && (
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.06, ease: EASE }}
          className="mb-4 rounded-lg border border-info/20 bg-white p-4 shadow-card"
          aria-label={t('leads.voyaLeadLibrary')}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-info-bg text-info">
              <Sparkles size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-body-sm font-semibold text-sand-900">{t('leads.voyaLibraryImported')}</p>
              <p className="mt-0.5 text-caption text-sand-600">
                {t('leads.voyaLibraryDescription', { visible: fmtNum(VOYA_VISIBLE_LEAD_LIMIT), total: fmtNum(VOYA_IMPORTED_LEAD_TOTAL) })}
              </p>
            </div>
            <Button variant="outline" className="cursor-pointer border-sand-300 text-sand-700" onClick={() => setSources(new Set(['Voya']))}>
              {t('leads.onlyVoya')}
            </Button>
          </div>
        </motion.section>
      )}

      {/* Section 1 — 归属筛选（单一列表，无 tab）+ 统计条 */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.08, ease: EASE }}
        className="mb-4"
      >
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('leads.leadViews')}>
          {SCOPE_OPTIONS.map((option) => {
            const active = scope === option.key
            return (
              <button
                key={option.key}
                type="button"
                aria-pressed={active}
                onClick={() => { setScope(option.key); setPage(1) }}
                className={cn(
                  'cursor-pointer rounded-full border px-3 py-1 text-caption transition-colors duration-fast',
                  active ? 'border-pine-600 bg-pine-50 font-medium text-pine-700' : 'border-sand-200 bg-white text-sand-600 hover:border-sand-300',
                )}
              >
                {t(option.labelKey)}
                {option.key === 'all' && (
                  <span className="ml-1.5 rounded-full bg-sand-100 px-1.5 py-0.5 font-mono text-[10px] text-sand-600">
                    {fmtNum(summary.leadCount)}
                  </span>
                )}
              </button>
            )
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-8 gap-y-2">
          <MiniStat label={t('leads.allThreePassed')} value={summary.fullyVerifiedRate} suffix="%" decimals={1} />
          <MiniStat label={t('leads.currentPassRate')} value={summary.verificationPassRate} suffix="%" decimals={1} />
          {/*
            「平均线索可信度」与「高优先级（≥80）」暂不展示：三维评分还没有可信的评价机制。
            后者另有一层问题——当前打分上限约 55 分，这个数永远到不了 80，于是恒显示「0 条」，
            等于告诉用户一个好客户都没有。等评分标准定下来再把这两项放回来即可，
            summary.averageCredibility / highPriorityCount 仍由服务端照常返回。
          */}
        </div>
      </motion.div>

      {/* Section 2 — 验证体系说明条（可折叠） */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.16, ease: EASE }}
        className="mb-4 overflow-hidden rounded-lg border border-pine-100 bg-pine-50"
      >
        <div className="flex items-center gap-2 px-4 py-3">
          <ShieldCheck size={15} className="shrink-0 text-pine-600" />
          <span className="text-body-sm font-semibold text-pine-800">{t('leads.threeLevelTrustSystem')}</span>
          <span className="ml-auto hidden text-caption text-sand-500 sm:block">{t('leads.verificationAutoUpdates')}</span>
          <button
            type="button"
            onClick={() => setExplainerOpen((v) => !v)}
            aria-label={t(explainerOpen ? 'leads.collapseExplanation' : 'leads.expandExplanation')}
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-pine-600 hover:bg-pine-100"
          >
            <ChevronDown size={14} className={cn('transition-transform duration-base', !explainerOpen && '-rotate-90')} />
          </button>
        </div>
        <AnimatePresence initial={false}>
          {explainerOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.3, ease: EASE }}
              className="overflow-hidden"
            >
              <div className="grid gap-3 px-4 pb-3.5 sm:grid-cols-3">
                {[
                  { icon: Phone, name: t('leads.phoneVerification'), desc: t('leads.phoneVerificationDescription') },
                  { icon: MailCheck, name: t('leads.emailVerification'), desc: t('leads.emailVerificationDescription') },
                  { icon: Ship, name: t('leads.reverseCustomsVerification'), desc: t('leads.customsVerificationDescription') },
                ].map((item, i) => (
                  <motion.div
                    key={item.name}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.3, delay: i * 0.06, ease: EASE }}
                    className="flex items-start gap-2.5"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-pine-600 text-white">
                      <item.icon size={14} />
                    </span>
                    <span>
                      <span className="block text-body-sm font-semibold text-sand-900">{item.name}</span>
                      <span className="block text-caption text-sand-600">{item.desc}</span>
                    </span>
                  </motion.div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* Section 3+4 — FilterBar + 数据表 */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.24, ease: EASE }}
      >
        <SectionCard noPadding>
          <div className="border-b border-sand-200 px-4 py-3">
            <FilterBar
              searchPlaceholder={t('leads.searchCompanyOrContact')}
              searchValue={search}
              onSearchChange={(value) => {
                setSearch(value)
                setPage(1)
              }}
              onReset={hasFilter ? resetFilters : undefined}
              total={pageMeta.total}
              filters={
                <>
                  <TooltipProvider delayDuration={200}>
                    <div className="flex items-center gap-1 rounded-md border border-sand-300 bg-white p-1">
                      {VERIF_FILTERS.map((f) => {
                        const active = verifReq.has(f.idx)
                        return (
                          <Tooltip key={f.idx}>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                onClick={() => {
                                  setVerifReq((s) => toggleInSet(s, f.idx))
                                  setPage(1)
                                }}
                                aria-pressed={active}
                                aria-label={t('leads.requireVerificationPassed', { verification: t(f.labelKey) })}
                                className={cn(
                                  'flex h-7 w-7 cursor-pointer items-center justify-center rounded transition-colors duration-fast',
                                  active ? 'bg-pine-600 text-white' : 'text-sand-400 hover:bg-sand-100 hover:text-sand-600',
                                )}
                              >
                                <f.icon size={13} />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="bg-pine-950 text-caption text-white">
                              {t('leads.requireVerificationAlreadyPassed', { verification: t(f.labelKey) })}
                            </TooltipContent>
                          </Tooltip>
                        )
                      })}
                    </div>
                  </TooltipProvider>
                  <Select
                    value={groupFilter ?? 'all'}
                    onOpenChange={(open) => { if (open) ensureGroupsLoaded() }}
                    onValueChange={(v) => {
                      setGroupFilter(v === 'all' ? undefined : v)
                      setPage(1)
                    }}
                  >
                    <SelectTrigger className="h-9 border-sand-300 bg-white text-body-sm text-sand-700">
                      <SelectValue placeholder={t('groups.filterByGroup')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{t('groups.allGroups')}</SelectItem>
                      {groups.map((group) => (
                        <SelectItem key={group.id} value={group.id}>
                          {group.name} · {group.memberCount}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {/*
                    分组管理入口紧跟筛选器：用户是在这里看分组的，改名/删组/移出成员
                    自然也从这里进。没有分组时不显示，免得给一个点开即空的按钮。
                  */}
                  {groups.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-9 text-sand-600"
                      onClick={() => { ensureGroupsLoaded(); setManageGroupsOpen(true) }}
                    >
                      <Settings2 size={13} />
                      {t('groups.manage')}
                    </Button>
                  )}
                  {/*
                    「评分区间」与「来源」两个筛选器已下线：三维评分列上一轮就隐藏了,
                    按一个看不见的分数筛选没有意义;来源只有「搜索 / 导入 / 手动添加」
                    几种,列里已经写着,再给一个筛选器只是占位。
                    对应的 state 与请求参数保持不变,后端契约不受影响。
                  */}
                  {/* 国家选项来自后端 facets，是这一页真实出现过的国家，不是一张写死的表。 */}
                  <MultiSelect
                    label={t('leads.country')}
                    options={countryOptions}
                    selected={countries}
                    onToggle={(v) => {
                      setCountries((s) => toggleInSet(s, v))
                      setPage(1)
                    }}
                  />
                  <MultiSelect
                    label={t('leads.stage')}
                    options={ALL_STAGES}
                    selected={stages}
                    onToggle={(v) => {
                      setStages((s) => toggleInSet(s, v as LeadStageEx))
                      setPage(1)
                    }}
                    renderOption={(value) => displayStage(value, t)}
                  />
                </>
              }
            />
          </div>

          {leadsLoading && leads.length === 0 ? (
            <div className="flex items-center justify-center gap-2 rounded-lg border border-sand-200 bg-white p-12 text-body-sm text-sand-500 shadow-card">
              <Loader2 size={16} className="animate-spin" />
              {t('leads.loadingLeads')}
            </div>
          ) : leads.length === 0 && pageMeta.total === 0 ? (
            // 归属筛选（我的客户 / 我搜到的 / …）现在也算一种筛选,所以非「全部」的空结果
            // 走「没有符合筛选的客户 + 清空筛选」这一条;只有真的一条都没有才是库空。
            // 库空态不再提供「去搜索」——网页版客户搜索已下线,那个按钮只会把人弹回首页。
            <EmptyState
              icon={Target}
              title={hasFilter ? t('cx-flow.leadsNoFilterResults') : t('leads.squareEmpty')}
              description={hasFilter ? t('cx-flow.leadsAdjustOrClearFilters') : t('leads.squareEmptyDescription')}
              actionLabel={hasFilter ? t('cx-flow.leadsClearFilters') : undefined}
              onAction={hasFilter ? resetFilters : undefined}
            />
          ) : (
            <>
              {/*
                单一列表：来源/导入时间与认领入口对每一行都成立,不再按 tab 分叉。
                认领按钮本来就按 claimState 决定显示与禁用,已认领的行自然会显示成不可点。
              */}
              <LeadsTable
                showPoolDetails
                poolDetailsForLead={(lead) => {
                  const raw = rawLeadsRef.current.get(lead.id) as { sourceCategory?: string; updatedAt?: string } | undefined
                  return { sourceCategory: raw?.sourceCategory, updatedAt: raw?.updatedAt }
                }}
                showClaim
                claiming={claiming}
                claimStateForLead={(lead): LeadClaimState => {
                  const raw = rawLeadsRef.current.get(lead.id) as { claimState?: LeadClaimState } | undefined
                  return raw?.claimState ?? 'AVAILABLE'
                }}
                onClaim={(lead) => void claimLead(lead)}
                onRelease={(lead) => setReleaseTarget(lead)}
                leads={leads}
                selected={selected}
                onToggleSelect={(id) => setSelected((s) => toggleInSet(s, id))}
                onToggleSelectAll={toggleSelectAll}
                expandedId={expandedId}
                onToggleExpand={(id) => setExpandedId((prev) => (prev === id ? null : id))}
                onOpenDrawer={openDrawer}
                verifying={verifying}
                sort={sort}
                onSort={onSort}
                onReverify={(lead) => runVerification(new Set([lead.id]))}
                onManualReview={(lead) => {
                  toast.info(t('cx-actions.manualReviewUnavailable'), { description: t('cx-actions.manualReviewNextStep') }); openDrawer(lead)
                }}
                showOwner={canAssign}
                onAssign={canAssign ? (lead) => setAssignTarget([lead]) : undefined}
                onRowAction={onRowAction}
              />
              {/* 分页 */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sand-200 px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-caption text-sand-500">
                  <span>
                    {t('leads.paginationSummary', { total: fmtNum(pageMeta.total), start: fmtNum(pageMeta.startItem), end: fmtNum(pageMeta.endItem) })}
                  </span>
                  <Select
                    value={String(pageSize)}
                    onValueChange={(value) => {
                      setPageSize(parseLeadPageSize(value))
                      setPage(1)
                    }}
                  >
                    <SelectTrigger aria-label={t('leads.selectPageSize')} className="h-8 w-[116px] border-sand-300 bg-white text-caption text-sand-700">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LEADS_PAGE_SIZE_OPTIONS.map((size) => (
                        <SelectItem key={size} value={String(size)}>
                          {t('leads.leadsPerPage', { count: size })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-1">
                  {pageMeta.totalPages > 1 && (
                    <div className="mr-1 flex items-center gap-1 text-caption text-sand-500">
                      <span className="hidden sm:inline">{t('leads.jumpToPagePrefix')}</span>
                      <input
                        type="number"
                        min={1}
                        max={pageMeta.totalPages}
                        value={jumpValue}
                        onChange={(e) => setJumpValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') submitJump()
                        }}
                        onBlur={submitJump}
                        placeholder={String(pageMeta.page)}
                        aria-label={t('leads.jumpToPage')}
                        className="h-8 w-14 rounded-md border border-sand-300 bg-white px-2 text-center font-mono text-caption text-sand-800 outline-none focus:border-pine-500 focus:ring-1 focus:ring-pine-500"
                      />
                    <span className="hidden sm:inline">{t('leads.pageCountSuffix', { count: fmtNum(pageMeta.totalPages) })}</span>
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={pageMeta.page <= 1}
                    onClick={() => goToPage(1)}
                    aria-label={t('leads.firstPage')}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors hover:bg-sand-100 hover:text-pine-800 disabled:cursor-not-allowed disabled:text-sand-300 disabled:hover:bg-transparent"
                  >
                    <ChevronsLeft size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={pageMeta.page <= 1}
                    onClick={() => goToPage(pageMeta.page - 1)}
                    aria-label={t('leads.previousPage')}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors hover:bg-sand-100 hover:text-pine-800 disabled:cursor-not-allowed disabled:text-sand-300 disabled:hover:bg-transparent"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  {pageNumbers.map((item) =>
                    typeof item === 'number' ? (
                      <button
                        key={item}
                        type="button"
                        onClick={() => goToPage(item)}
                        aria-label={t('leads.pageNumber', { page: item })}
                        aria-current={item === pageMeta.page ? 'page' : undefined}
                        className={cn(
                          'flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-md px-2 font-mono text-caption transition-colors',
                          item === pageMeta.page
                            ? 'bg-pine-800 text-white'
                            : 'text-sand-600 hover:bg-sand-100 hover:text-pine-800',
                        )}
                      >
                        {item}
                      </button>
                    ) : (
                      <span
                        key={item}
                        aria-hidden
                        className="flex h-8 min-w-8 items-center justify-center px-1 text-caption text-sand-400"
                      >
                        …
                      </span>
                    ),
                  )}
                  <button
                    type="button"
                    disabled={pageMeta.page >= pageMeta.totalPages}
                    onClick={() => goToPage(pageMeta.page + 1)}
                    aria-label={t('leads.nextPage')}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors hover:bg-sand-100 hover:text-pine-800 disabled:cursor-not-allowed disabled:text-sand-300 disabled:hover:bg-transparent"
                  >
                    <ChevronRight size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={pageMeta.page >= pageMeta.totalPages}
                    onClick={() => goToPage(pageMeta.totalPages)}
                    aria-label={t('leads.lastPage')}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors hover:bg-sand-100 hover:text-pine-800 disabled:cursor-not-allowed disabled:text-sand-300 disabled:hover:bg-transparent"
                  >
                    <ChevronsRight size={14} />
                  </button>
                </div>
              </div>
            </>
          )}
        </SectionCard>
      </motion.div>

      {/* 批量操作浮条 */}
      <BatchBar
        // 批量条报的数必须等于真正会被处理的数：批量动作作用于 selectedLeads（当前视图内的选中行）。
        count={selectedLeads.length}
        verifying={verifying.size > 0}
        showAssign={canAssign}
        onVerify={() => runVerification(selected)}
        onAddToGroup={() => setAddToGroupTarget(selectedLeads)}
        onAssign={() => setAssignTarget(selectedLeads)}
        onExport={() => {
          // 导出完成即一次动作收尾：和验证/分组/分配/移出一致清空选择，批量条自行收起，
          // 不必让用户再去点叉。计数用真正被导出的行数，不用可能含视图外项的 selected。
          exportLeads(selectedLeads, t('leads.exportFilename'))
          toast.success(tRef.current(selectedLeads.length === 1 ? 'leads.exportedOneLead' : 'leads.exportedLeads', { count: selectedLeads.length }))
          setSelected(new Set())
        }}
        onRemove={() => removeLeads(selected)}
        onClear={() => setSelected(new Set())}
      />

      {/* 反向切换的二次确认。用项目里的 AlertDialog,不用 window.confirm。 */}
      <AlertDialog open={releaseTarget !== null} onOpenChange={(open) => { if (!open) setReleaseTarget(null) }}>
        <AlertDialogContent className="rounded-xl sm:max-w-[420px]">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('leads.releaseTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('leads.releaseDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('leads.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = releaseTarget
                setReleaseTarget(null)
                if (target) void releaseLead(target)
              }}
            >
              {t('leads.confirmRelease')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {assignOpen && (
        <AssignOwnerDialog
          members={members}
          loading={!membersLoaded}
          count={assignTarget?.length ?? 0}
          busy={assigning}
          onPick={(member) => void assignSelectedTo(member)}
          onClose={() => setAssignTarget(null)}
        />
      )}

      {addToGroupOpen && (
        <AddToGroupDialog
          open
          onOpenChange={(next) => { if (!next) setAddToGroupTarget(null) }}
          leadIds={(addToGroupTarget ?? []).map((lead) => lead.id)}
          groups={groups}
          apiBaseUrl={leadApiConfig.apiBaseUrl}
          onDone={() => {
            setAddToGroupTarget(null)
            setSelected(new Set())
            void loadGroups()
          }}
        />
      )}

      {manageGroupsOpen && (
        <ManageGroupsDialog
          open
          onOpenChange={setManageGroupsOpen}
          groups={groups}
          apiBaseUrl={leadApiConfig.apiBaseUrl}
          onChanged={() => {
            // 分组改名/删除/移出成员后，分组列表与当前页都可能变，两边都重拉。
            void loadGroups()
            void refreshLeadPage()
          }}
        />
      )}

      {/* 客户 360 Drawer — reuses the search CompanyDrawer for a consistent rich layout */}
      <CompanyDrawer
        enableBuyerReport
        /*
          买家情报包 / 信号时间线 / AI 建议这三块在客户库里全是「暂不可用」「尚无数据」
          「暂无有据可查的分析」——评不准、没数据的东西不如不给。组件代码保留,
          搜索页那边不受影响,这里只是不渲染。
        */
        hideSpeculativeSections
        customer={drawerCustomer}
        presentations={drawerPresentations}
        dossierPresentations={drawerDossierPresentations}
        profiles={drawerProfiles}
        dossiers={drawerDossiers}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        loadTradeDetail={loadTradeDetail}
        onEnrichSocials={enrichSocials}
        onRefreshContacts={refreshContacts}
        loadContacts={loadContacts}
        onUpdateContactEmail={updateContactEmail}
        footer={() => (
          /*
            只留「发起触达」——它真的会带着这条客户跳到统一回复。
            「生成报价资料」是个永远禁用的占位（Winston 清单第四节明写不做报价）,
            「转交同事」点了只弹一条 toast,没有真实动作,两个都不渲染。
          */
          <div className="flex flex-wrap items-center gap-2">
            <Button
              className="flex-1 cursor-pointer bg-pine-800 text-white hover:bg-pine-700"
              onClick={() => { if (drawerLead) startEmailCampaign(drawerLead) }}
            >
              <Send size={14} />
              {t('leads.startOutreach')}
            </Button>
          </div>
        )}
      />

      {/* 导入 CSV */}
      <ImportCsvDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={() => {
          setSelected(new Set())
          setPage(1)
          void refreshLeadPage()
        }}
      />

      <ManualCustomerDialog
        open={manualCustomerOpen}
        onOpenChange={setManualCustomerOpen}
        onSaved={() => {
          setSelected(new Set())
          setPage(1)
          // 强制刷新：刚保存的客户必须立刻出现在列表里，命中缓存等于什么都没刷。
          void refreshLeadPage(true)
        }}
      />
    </motion.div>
  )
}

/** 分配归属弹窗：从工作区成员中选一位销售，把已选线索批量分配给他/她。 */
function AssignOwnerDialog({
  members,
  loading,
  count,
  busy,
  onPick,
  onClose,
}: {
  members: WorkspaceMemberDto[]
  loading: boolean
  count: number
  busy: boolean
  onPick: (member: WorkspaceMemberDto) => void
  onClose: () => void
}) {
  const { t } = useLanguage()
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-sand-900/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-sm rounded-lg border border-sand-200 bg-white shadow-xl">
        <div className="border-b border-sand-100 px-4 py-3">
          <h3 className="text-body font-semibold text-sand-900">{t(count === 1 ? 'leads.assignOneLead' : 'leads.assignLeadCount', { count })}</h3>
          <p className="mt-0.5 text-caption text-sand-500">{t('leads.assignOwnerDescription')}</p>
        </div>
        <div className="max-h-72 overflow-y-auto p-2">
          {loading ? (
            <p className="px-2 py-6 text-center text-caption text-sand-500">{t('leads.loadingAssignableMembers')}</p>
          ) : members.length === 0 ? (
            <p className="px-2 py-6 text-center text-caption text-sand-500">{t('leads.noAssignableMembers')}</p>
          ) : (
            members.map((member) => (
              <button
                key={member.id}
                type="button"
                disabled={busy}
                onClick={() => onPick(member)}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left transition hover:bg-pine-50 disabled:opacity-50"
              >
                <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-pine-800 text-body-sm font-semibold text-white">
                  {Array.from(member.displayName.trim())[0] ?? '?'}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-body-sm font-medium text-sand-900">{member.displayName}</span>
                  <span className="block truncate font-mono text-caption text-sand-500">{member.email}</span>
                </span>
              </button>
            ))
          )}
        </div>
        <div className="flex justify-end border-t border-sand-100 px-4 py-3">
          <Button size="sm" variant="outline" onClick={onClose} disabled={busy}>
            {t('leads.cancel')}
          </Button>
        </div>
      </div>
    </div>
  )
}

function displayLeadText(raw: string, descriptor: LocalizedLeadText | undefined, t: ReturnType<typeof useLanguage>['t']): string {
  return descriptor ? t(descriptor.key, descriptor.vars) : raw
}

function leadDrawerDossierPresentations(
  row: Task3DisplayResult,
  t: ReturnType<typeof useLanguage>['t'],
): ReadonlyMap<string, BuyerDossierPresentation> {
  const provenance = getLeadDrawerSourceProvenance(row)
  const contactFound = provenance ? !provenance.missingContactName : undefined
  const contactRole = row.whoToContact || (!provenance?.missingContactTitle ? row.title : '')
  const sourceLabels = Array.from(new Set(row.dataSources.map((sourceId) => {
    const key = DRAWER_SOURCE_LABEL_KEYS.get(sourceId.trim().toLowerCase())
    return t(key ?? 'search.dossierDataCapability')
  })))
  const tradeMetrics: BuyerDossierPresentation['tradeMetrics'] = hasTradeStats(row.tradeStats)
    ? [
      {
        label: t('search.dossierImportRecords'),
        value: row.tradeStats.shipments
          ? t(row.tradeStats.shipments === 1 ? 'search.shipmentCountOne' : 'search.shipmentCount', { count: row.tradeStats.shipments.toLocaleString('en-US') })
          : t('search.dossierHasRecords'),
        note: t('search.dossierUsCustomsBills'),
      },
      {
        label: t('search.dossierMatchedCategory'),
        value: row.tradeStats.matchedShipments
          ? t(row.tradeStats.matchedShipments === 1 ? 'search.shipmentCountOne' : 'search.shipmentCount', { count: row.tradeStats.matchedShipments })
          : row.tradeStats.products?.length ? t('search.dossierHasMatch') : undefined,
        note: row.tradeStats.products?.length ? undefined : t('search.dossierMatchesSearchCategory'),
      },
      {
        label: t('search.dossierMainOriginPort'),
        value: row.tradeStats.originPorts?.[0] ? undefined : t('search.pendingConfirmation'),
        note: row.tradeStats.originPorts && row.tradeStats.originPorts.length > 1
          ? undefined
          : t('search.dossierOverseasShippingPort'),
      },
      {
        label: t('search.purchaseLikelihood'),
        note: contactFound === undefined
          ? undefined
          : contactFound ? contactRole || t('search.dossierContactFound') : t('search.dossierContactPending'),
      },
    ]
    : [
      { label: t('search.matchScore'), note: t('search.dossierClosedLoopScore') },
      {
        label: t('search.purchaseLikelihood'),
        value: row.buyingLikelihood ? undefined : t('search.pendingConfirmation'),
        note: row.outreachAngle ? undefined : t('search.dossierWaitingOutreachAngle'),
      },
      {
        label: t('search.dossierContact'),
        value: contactFound === undefined ? undefined : t(contactFound ? 'search.dossierContactFoundValue' : 'search.dossierContactPendingValue'),
        note: contactFound === undefined ? undefined : contactRole || t('search.dossierContinueContactDetails'),
      },
      {
        label: t('search.dossierDataCapability'),
        value: t(row.dataSources.length === 1 ? 'search.dossierSourceCountOne' : 'search.dossierSourceCount', { count: row.dataSources.length }),
        note: sourceLabels.length > 0 ? sourceLabels.join(' / ') : t('search.pendingConfirmation'),
      },
    ]
  return new Map([[row.id, {
    sourceBadge: t('search.dossierRealDataLoop'),
    confidenceLabel: row.buyingLikelihood
      ? t('search.dossierPurchaseLikelihoodValue', { value: row.buyingLikelihood })
      : t('search.dossierPurchaseLikelihoodPending'),
    freshnessLabel: sourceLabels.length > 0
      ? t('search.dossierCapabilitiesValue', { sources: sourceLabels.join(' / ') })
      : t('search.dossierCapabilitiesPending'),
    tradeMetrics,
    googleGroups: new Map([
      ['identity', {
        label: t('search.dossierGoogleIdentity'),
        purposes: [t('search.dossierGoogleConfirmCompany'), t('search.dossierGoogleVerifyWebsite')],
      }],
      ['procurement', {
        label: t('search.dossierGoogleProcurement'),
        purposes: [t('search.dossierGoogleFindSupplierEntry'), t('search.dossierGoogleVerifyContact')],
      }],
      ['timing', {
        label: t('search.dossierGoogleRecentSignals'),
        purposes: [t('search.dossierGoogleFindRecentSignals')],
      }],
    ]),
  }]])
}

function displayStage(stage: string, t: ReturnType<typeof useLanguage>['t']): string {
  return Object.hasOwn(STAGE_LABEL_KEYS, stage) ? t(STAGE_LABEL_KEYS[stage as LeadStageEx]) : stage
}

function displaySource(source: string, t: ReturnType<typeof useLanguage>['t']): string {
  return Object.hasOwn(SOURCE_LABEL_KEYS, source) ? t(SOURCE_LABEL_KEYS[source as LeadSource]) : source
}
