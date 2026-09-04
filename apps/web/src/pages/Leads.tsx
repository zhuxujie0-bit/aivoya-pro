import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import {
  ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Handshake, Loader2, MailCheck, Megaphone, Phone, RefreshCw, Send, ShieldCheck, Ship, Sparkles, Target, Upload, UserPlus, UserRoundPlus,
} from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { toast } from 'sonner'
import {
  EmptyState, FilterBar, PageHeader, SectionCard, useCountUp, type FilterChip,
} from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { fmtNum } from '@/data/mock'
import { cn } from '@/lib/utils'
import {
  ALL_SOURCES, ALL_STAGES, SCORE_BANDS,
  type Lead, type LeadStageEx, type ScoreBand,
} from '@/components/pages/leads/leads-data'
import { LeadsTable, type SortKey, type SortState } from '@/components/pages/leads/LeadsTable'
import { BatchBar } from '@/components/pages/leads/BatchBar'
import { MultiSelect } from '@/components/pages/leads/MultiSelect'
import { ImportCsvDialog } from '@/components/pages/leads/ImportCsvDialog'
import { ManualCustomerDialog } from '@/components/pages/leads/ManualCustomerDialog'
import {
  enrichTask3CompanySocials,
  fetchTask3CompanyTradeDetail,
  claimTask3Lead,
  contactsFromTask3Lead,
  getTask3LeadDetail,
  listTask3Leads,
  normalizeTask3ApiBaseUrl,
  refreshTask3LeadContacts,
  releaseTask3Lead,
  verifyTask3Leads,
  type CompanySocialLinksDto,
  type CompanyTradeDetailDto,
  type LeadPoolSummaryDto,
} from '@/lib/search-leads/client'
import { listTask3LeadPage, type LeadPageFacets } from '@/components/pages/leads/lead-page-client'
import type { AudienceLead } from '@/components/pages/campaigns/useAudienceLeads'
import { assignLeadOwner, listWorkspaceMembers } from '@/lib/crm/client'
import { useWorkspaceSession } from '@/lib/team/use-workspace-session'
import type { WorkspaceMemberDto } from '@/server/crm/crm-api'
import { task3LeadToLead, leadRecordToDisplayResult } from '@/components/pages/leads/task3-leads-adapter'
import { CompanyDrawer } from '@/components/pages/search/CompanyDrawer'
import {
  task3DisplayResultsToCustomers,
  task3DisplayResultsToProfiles,
  task3DisplayResultsToDossiers,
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
  type LeadRelationFilter,
} from '@/components/pages/leads/pagination'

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
  }
}

type TabKey = 'square' | 'mine'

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
  { idx: 0, label: '电话核验', icon: Phone },
  { idx: 1, label: '邮箱核验', icon: MailCheck },
  { idx: 2, label: '海关核验', icon: Ship },
] as const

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
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  // Start empty and show only real persisted leads (loaded from the database
  // below); no seeded demo/mock leads.
  const [leads, setLeads] = useState<Lead[]>(() => [])
  const [summary, setSummary] = useState<LeadPoolSummaryDto>(EMPTY_SUMMARY)
  const [pageMeta, setPageMeta] = useState<LeadPageMeta>(() => normalizeLeadPageMeta(undefined, 20))
  const [facets, setFacets] = useState<LeadPageFacets>({ countries: [] })
  // 首屏真实线索还在拉取时不要先渲染「空状态」——否则会闪一下「还没有符合条件的线索」再出数据。
  const [leadsLoading, setLeadsLoading] = useState(true)
  const [tab, setTab] = useState<TabKey>('square')
  const [relation, setRelation] = useState<LeadRelationFilter | undefined>()
  const [claiming, setClaiming] = useState<ReadonlySet<string>>(new Set())
  const [search, setSearch] = useState('')
  const [verifReq, setVerifReq] = useState<ReadonlySet<number>>(new Set())
  const [scoreBand, setScoreBand] = useState<ScoreBand>('all')
  const [countries, setCountries] = useState<ReadonlySet<string>>(new Set())
  const [stages, setStages] = useState<ReadonlySet<string>>(new Set())
  const [sources, setSources] = useState<ReadonlySet<string>>(new Set())
  const [sort, setSort] = useState<SortState>({ key: 'priority', dir: 'desc' })
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [drawerLead, setDrawerLead] = useState<Lead | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [verifying, setVerifying] = useState<ReadonlySet<string>>(new Set())
  const [importOpen, setImportOpen] = useState(false)
  const [manualCustomerOpen, setManualCustomerOpen] = useState(false)
  const [explainerOpen, setExplainerOpen] = useState(true)
  const [syncingTask3Leads, setSyncingTask3Leads] = useState(false)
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
  const tabs: readonly { key: TabKey; label: string; count?: number; danger?: boolean }[] = [
    { key: 'square', label: '线索广场', count: summary.leadCount },
    { key: 'mine', label: '我的线索' },
  ]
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
          toast.error('该会话尚未关联线索或线索不可见')
          return
        }
        const lead = task3LeadToLead(raw)
        rawLeadsRef.current.set(lead.id, raw)
        setDrawerLead(lead)
        setDrawerOpen(true)
        setTab('mine')
        setSelected((current) => new Set(current).add(lead.id))
        setSearch(lead.company)
        setDebouncedSearch(lead.company)
        setPage(1)
      })
      .catch(() => {
        if (!cancelled) toast.error('该会话尚未关联线索或线索不可见')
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

  const leadPageQuery = useMemo(() => buildLeadPageQuery({
    page,
    pageSize,
    search: debouncedSearch,
    tab: 'pool',
    view: tab,
    relation,
    countries,
    stages,
    sources,
    verifReq,
    scoreBand,
    sort: sort.key,
    dir: sort.dir,
  }), [page, pageSize, debouncedSearch, tab, relation, countries, stages, sources, verifReq, scoreBand, sort])

  const refreshLeadPage = useCallback(() => {
    const controller = new AbortController()
    let ignored = false
    setLeadsLoading(true)
    void listTask3LeadPage(leadPageQuery, { ...leadApiConfig, signal: controller.signal })
      .then((response) => {
        if (ignored || controller.signal.aborted) return
        if (!response.ok) {
          toast.error('真实数据线索加载失败', { description: response.error?.message || '请确认后端服务已启动' })
          return
        }
        response.leads.forEach((record) => {
          const id = (record as { id?: unknown })?.id
          if (typeof id === 'string') rawLeadsRef.current.set(id, record)
        })
        setLeads(response.leads.map(task3LeadToLead))
        setSummary(response.summary ?? EMPTY_SUMMARY)
        setFacets(response.facets ?? { countries: [] })
        setPageMeta(normalizeLeadPageMeta(response.page, pageSize))
      })
      .catch((error) => {
        if (ignored || controller.signal.aborted) return
        toast.error('真实数据线索加载失败', { description: error instanceof Error ? error.message : '请确认后端服务已启动' })
      })
      .finally(() => {
        if (!ignored && !controller.signal.aborted) setLeadsLoading(false)
      })
    return () => {
      ignored = true
      controller.abort()
    }
  }, [leadApiConfig, leadPageQuery, pageSize])

  useEffect(() => refreshLeadPage(), [refreshLeadPage])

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

  const loadTradeDetail = useCallback(async (slug: string): Promise<CompanyTradeDetailDto | null> => {
    if (!slug) return null
    try {
      const result = await fetchTask3CompanyTradeDetail(slug, leadApiConfig)
      return result.ok && result.detail ? result.detail : null
    } catch {
      return null
    }
  }, [leadApiConfig])

  const enrichSocials = useCallback(async (input: { domain: string; name?: string }): Promise<CompanySocialLinksDto | null> => {
    const result = await enrichTask3CompanySocials(input, leadApiConfig)
    if (!result.ok) throw new Error(result.error?.message || '社媒补全失败')
    return result.socials ?? null
  }, [leadApiConfig])
  const refreshContacts = useCallback(async (leadId: string) => {
    const result = await refreshTask3LeadContacts(leadId, leadApiConfig)
    if (!result.ok) throw new Error(result.error?.message || '联系人数据刷新失败')
    await refreshLeadPage()
    return { contacts: result.contacts ?? [], totalContacts: result.totalContacts ?? result.contacts?.length ?? 0 }
  }, [leadApiConfig, refreshLeadPage])
  const loadContacts = useCallback(async (leadId: string) => {
    const result = await getTask3LeadDetail(leadId, leadApiConfig)
    if (!result.ok) throw new Error(result.error?.message || '联系人数据读取失败')
    const contacts = contactsFromTask3Lead(result.lead)
    return { contacts, totalContacts: contacts.length }
  }, [leadApiConfig])
  const [jumpValue, setJumpValue] = useState('')
  const goToPage = (target: number) => {
    setPage(Math.min(Math.max(1, target), pageMeta.totalPages))
  }
  const submitJump = () => {
    const target = Number(jumpValue)
    if (Number.isFinite(target) && target >= 1) goToPage(Math.trunc(target))
    setJumpValue('')
  }

  const chips: FilterChip[] = useMemo(() => {
    const out: FilterChip[] = []
    for (const f of VERIF_FILTERS) {
      if (verifReq.has(f.idx)) {
        out.push({ key: `v${f.idx}`, label: f.label, onRemove: () => setVerifReq((s) => toggleInSet(s, f.idx)) })
      }
    }
    if (scoreBand !== 'all') {
      out.push({ key: 'band', label: SCORE_BANDS[scoreBand].label, onRemove: () => setScoreBand('all') })
    }
    for (const c of countries) out.push({ key: `c-${c}`, label: c, onRemove: () => setCountries((s) => toggleInSet(s, c)) })
    for (const s of stages) out.push({ key: `s-${s}`, label: s, onRemove: () => setStages((prev) => toggleInSet(prev, s)) })
    for (const s of sources) out.push({ key: `src-${s}`, label: `来源：${s}`, onRemove: () => setSources((prev) => toggleInSet(prev, s)) })
    return out
  }, [verifReq, scoreBand, countries, stages, sources])

  const hasFilter = chips.length > 0 || search.trim() !== ''
  const resetFilters = () => {
    setSearch('')
    setVerifReq(new Set())
    setScoreBand('all')
    setCountries(new Set())
    setStages(new Set())
    setSources(new Set())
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
      toast.info('请先选择要验证的线索', { description: '勾选表格左侧复选框，或点击「批量验证」全选当前列表' })
      return
    }
    if (verifying.size > 0) return
    if (ids.size > 100) {
      toast.warning('单次最多验证 100 条线索', { description: '请缩小当前页或分批选择后重试。' })
      return
    }

    setVerifying(new Set(ids))
    try {
      const response = await verifyTask3Leads([...ids], {
        apiBaseUrl: normalizeTask3ApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
        idempotencyKey: `lead-verify-${Date.now()}`,
      })
      if (!response.ok) throw new Error(response.error?.message || '三级验证服务暂时不可用')

      const summary = response.summary
      if (summary.failed > 0 || summary.partial > 0) {
        toast.warning('三级验证部分完成', {
          description: `${summary.completed} 条完成 · ${summary.partial} 条部分完成 · ${summary.failed} 条失败；未拿到真实结果的项目保持待验证。`,
        })
      } else {
        toast.success('三级验证完成', {
          description: `${summary.completed} 条线索已通过真实服务核验，页面将显示各渠道实际结果。`,
        })
      }
      setSelected(new Set())
      refreshLeadPage()
    } catch (error) {
      toast.error('三级验证失败', {
        description: error instanceof Error ? error.message : '请稍后重试，既有验证结果未被覆盖。',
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

  const exportLeads = (list: readonly Lead[], name: string) => {
    const header = '公司,国家,角色,联系人,职位,阶段,可信度,成熟度,优先级'
    const rows = list.map((l) =>
      [l.company, l.country, l.role, l.contact.name, l.contact.title, l.stage,
        l.scores.credibility, l.scores.maturity, l.scores.priority].join(','),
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
    const confirmed = window.confirm('只会移除你与该线索的关系；线索仍保留在线索广场，不影响其他成员。以后可以再次认领或通过搜索重新加入。')
    if (!confirmed) return
    void (async () => {
      let released = 0
      for (const id of ids) {
        const result = await releaseTask3Lead(id, `lead-release-${id}-${Date.now()}`, leadApiConfig)
        if (result.ok) released += 1
      }
      if (released !== ids.size) {
        toast.error('部分线索移出失败', { description: `已移出 ${released} / ${ids.size} 条` })
      } else {
        toast.success(`已移出 ${released} 条线索`, { description: '线索仍保留在线索广场' })
      }
      setSelected(new Set())
      refreshLeadPage()
    })()
  }

  const claimLead = async (lead: Lead) => {
    if (claiming.has(lead.id)) return
    setClaiming((current) => new Set(current).add(lead.id))
    try {
      const result = await claimTask3Lead(lead.id, `lead-claim-${lead.id}-${Date.now()}`, leadApiConfig)
      if (!result.ok) {
        if (result.error?.code === 'LEAD_ALREADY_CLAIMED') {
          toast.info('该线索已被认领')
          refreshLeadPage()
          return
        }
        throw new Error(result.error?.message || '认领失败')
      }
      toast.success('认领成功', { description: `${lead.company} 已加入「我的线索」` })
      refreshLeadPage()
    } catch (error) {
      toast.error('认领失败', { description: error instanceof Error ? error.message : '请稍后重试' })
    } finally {
      setClaiming((current) => {
        const next = new Set(current)
        next.delete(lead.id)
        return next
      })
    }
  }

  const syncTask3Leads = async () => {
    if (syncingTask3Leads) return
    setSyncingTask3Leads(true)
    try {
      const response = await listTask3Leads({
        apiBaseUrl: normalizeTask3ApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
      })
      if (!response.ok) throw new Error(response.error?.message || '真实数据线索同步失败')
      toast.success(`已同步 ${response.leads.length} 条真实数据线索`, {
        description: response.leads.length > 0 ? '可继续运行三级验证或加入触达活动。' : '当前还没有通过 Task 3 入池的线索。',
      })
      refreshLeadPage()
    } catch (error) {
      toast.error('同步真实数据失败', {
        description: error instanceof Error ? error.message : '请确认后端服务已启动',
      })
    } finally {
      setSyncingTask3Leads(false)
    }
  }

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
      toast.success('已分配', { description: `${ok} 条线索已分配给 ${member.displayName}` })
    } else if (ok === 0) {
      toast.error('分配失败', { description: '仅管理员可分配线索归属，或服务暂时不可用。' })
    } else {
      toast.warning('部分分配成功', { description: `成功 ${ok} 条，失败 ${failed} 条` })
    }
    // 重拉当前页,让「归属」列立即反映新归属。
    if (ok > 0) refreshLeadPage()
  }

  const onRowAction = (action: 'recheck' | 'campaign' | 'export' | 'remove', lead: Lead) => {
    if (action === 'recheck') runVerification(new Set([lead.id]))
    if (action === 'campaign') toast.success('已加入活动', { description: `${lead.company} 已加入「德国座椅系统 Q1」` })
    if (action === 'export') {
      exportLeads([lead], `aivoya-${lead.id}-名片.csv`)
      toast.success('名片已导出', { description: lead.company })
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

      {/* Section 0 — PageHeader */}
      <PageHeader
        title="线索"
        description={`${fmtNum(summary.fullyVerifiedCount)} 条三级验证全通过 · 共 ${fmtNum(summary.leadCount)} 条线索 · 平均优先级 ${summary.averagePriority.toFixed(1)}`}
        actions={
          <>
            <Button variant="outline" onClick={() => setManualCustomerOpen(true)}>
              <UserPlus size={14} />
              添加客户
            </Button>
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload size={14} />
              导入 CSV
            </Button>
            <Button variant="outline" onClick={() => void syncTask3Leads()} disabled={syncingTask3Leads}>
              <RefreshCw size={14} className={syncingTask3Leads ? 'animate-spin' : undefined} />
              同步真实数据
            </Button>
            <Button
              variant="outline"
              onClick={() => runVerification(new Set(leads.map((l) => l.id)))}
              disabled={verifying.size > 0 || leads.length === 0}
            >
              <ShieldCheck size={14} />
              批量验证
            </Button>
            <Button
              className="bg-amber-500 text-pine-950 hover:bg-amber-400"
              disabled={selected.size === 0 || verifying.size > 0}
              onClick={() => runVerification(selected)}
            >
              <ShieldCheck size={14} />
              {verifying.size > 0 ? '验证中…' : '运行三级验证'}
            </Button>
          </>
        }
      />

      {buyerIntelligenceLeads.length > 0 && (
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.04, ease: EASE }}
          className="mb-4 rounded-lg border border-pine-200 bg-white p-4 shadow-card"
          aria-label="买家情报线索下一步"
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-pine-50 text-pine-700">
              <Sparkles size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-body-sm font-semibold text-sand-900">已保存 {buyerIntelligenceLeads.length} 条买家情报线索</p>
              <p className="mt-0.5 text-caption text-sand-600">
                这些线索来自客户搜索，已保留进口证据、推荐角色和触达角度。下一步可补全联系人或进入多渠道触达。
              </p>
            </div>
            <Button variant="outline" className="cursor-pointer border-sand-300 text-sand-700" onClick={() => setSources(new Set(['买家情报']))}>
              只看买家情报
            </Button>
            <Button className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => navigate('/campaigns')}>
              <Megaphone size={14} />
              去创建触达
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
          aria-label="Voya 线索库"
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-info-bg text-info">
              <Sparkles size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-body-sm font-semibold text-sand-900">已导入 Voya 线索库</p>
              <p className="mt-0.5 text-caption text-sand-600">
                保留 Voya 的公司、联系人、邮箱、国家、行业、职位、来源、验证状态、ICP 分数和阶段字段；当前页面展示前 {fmtNum(VOYA_VISIBLE_LEAD_LIMIT)} 条，完整生成库 {fmtNum(VOYA_IMPORTED_LEAD_TOTAL)} 条可用于后续持久化导入。
              </p>
            </div>
            <Button variant="outline" className="cursor-pointer border-sand-300 text-sand-700" onClick={() => setSources(new Set(['Voya']))}>
              只看 Voya
            </Button>
          </div>
        </motion.section>
      )}

      {/* Section 1 — Tabs + 统计条 */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.08, ease: EASE }}
        className="mb-4"
      >
        <div className="flex items-end justify-between gap-4 border-b border-sand-200">
          <div className="flex gap-1" role="tablist" aria-label="线索视图">
            {tabs.map((t) => {
              const active = tab === t.key
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setTab(t.key)
                    setPage(1)
                  }}
                  className={cn(
                    'relative cursor-pointer px-3 py-2 text-body-sm transition-colors duration-fast',
                    active ? 'font-medium text-pine-800' : 'text-sand-500 hover:text-sand-800',
                  )}
                >
                  {t.label}
                  {t.count !== undefined && <span
                    className={cn(
                      'ml-1.5 rounded-full px-1.5 py-0.5 font-mono text-[10px]',
                      t.danger ? 'bg-danger-bg text-danger' : 'bg-sand-100 text-sand-600',
                    )}
                  >
                    {fmtNum(t.count)}
                  </span>}
                  {active && (
                    <motion.span
                      layoutId="leads-tab-indicator"
                      className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-amber-500"
                      transition={{ duration: 0.25, ease: EASE }}
                    />
                  )}
                </button>
              )
            })}
          </div>
        </div>
        {tab === 'mine' && (
          <div className="mt-3 flex flex-wrap items-center gap-2" aria-label="我的线索来源筛选">
            {([
              [undefined, '全部'],
              ['searched', '我搜到的'],
              ['claimed', '我认领的'],
              ['imported', '我导入的'],
            ] as const).map(([value, label]) => (
              <button
                key={value ?? 'all'}
                type="button"
                onClick={() => { setRelation(value); setPage(1) }}
                className={cn(
                  'cursor-pointer rounded-full border px-3 py-1 text-caption transition-colors',
                  relation === value ? 'border-pine-600 bg-pine-50 text-pine-700' : 'border-sand-200 bg-white text-sand-600 hover:border-sand-300',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-8 gap-y-2">
          <MiniStat label="三级全通过" value={summary.fullyVerifiedRate} suffix="%" decimals={1} />
          <MiniStat label="验证通过率（当前）" value={summary.verificationPassRate} suffix="%" decimals={1} />
          <MiniStat label="平均线索可信度" value={summary.averageCredibility} />
          <MiniStat label="高优先级（≥80）" value={summary.highPriorityCount} suffix=" 条" />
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
          <span className="text-body-sm font-semibold text-pine-800">三级可信验证体系</span>
          <span className="ml-auto hidden text-caption text-sand-500 sm:block">验证数据每 30 天自动更新</span>
          <button
            type="button"
            onClick={() => setExplainerOpen((v) => !v)}
            aria-label={explainerOpen ? '折叠说明' : '展开说明'}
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
                  { icon: Phone, name: '电话核验', desc: '海外号码状态、归属地、活跃度核验' },
                  { icon: MailCheck, name: '邮箱核验', desc: '格式 / 域名 / 可达性 / 风险评级四重检查' },
                  { icon: Ship, name: '反向海关核验', desc: '中国供应商关系与历史采购记录比对' },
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
              searchPlaceholder="搜索公司 / 联系人"
              searchValue={search}
              onSearchChange={(value) => {
                setSearch(value)
                setPage(1)
              }}
              chips={chips}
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
                                aria-label={`要求${f.label}通过`}
                                className={cn(
                                  'flex h-7 w-7 cursor-pointer items-center justify-center rounded transition-colors duration-fast',
                                  active ? 'bg-pine-600 text-white' : 'text-sand-400 hover:bg-sand-100 hover:text-sand-600',
                                )}
                              >
                                <f.icon size={13} />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="bg-pine-950 text-caption text-white">
                              要求{f.label}已通过
                            </TooltipContent>
                          </Tooltip>
                        )
                      })}
                    </div>
                  </TooltipProvider>
                  <Select
                    value={scoreBand}
                    onValueChange={(v) => {
                      setScoreBand(v as ScoreBand)
                      setPage(1)
                    }}
                  >
                    <SelectTrigger className="h-9 border-sand-300 bg-white text-body-sm text-sand-700">
                      <SelectValue placeholder="评分区间" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">评分区间：全部</SelectItem>
                      <SelectItem value="high">优先级 ≥80</SelectItem>
                      <SelectItem value="mid">优先级 60–79</SelectItem>
                      <SelectItem value="low">优先级 &lt;60</SelectItem>
                    </SelectContent>
                  </Select>
                  <MultiSelect
                    label="国家"
                    options={countryOptions}
                    selected={countries}
                    onToggle={(v) => {
                      setCountries((s) => toggleInSet(s, v))
                      setPage(1)
                    }}
                  />
                  <MultiSelect
                    label="阶段"
                    options={ALL_STAGES}
                    selected={stages}
                    onToggle={(v) => {
                      setStages((s) => toggleInSet(s, v as LeadStageEx))
                      setPage(1)
                    }}
                  />
                  <MultiSelect
                    label="来源"
                    options={ALL_SOURCES}
                    selected={sources}
                    onToggle={(v) => {
                      setSources((s) => toggleInSet(s, v))
                      setPage(1)
                    }}
                  />
                </>
              }
            />
          </div>

          {leadsLoading && leads.length === 0 ? (
            <div className="flex items-center justify-center gap-2 rounded-lg border border-sand-200 bg-white p-12 text-body-sm text-sand-500 shadow-card">
              <Loader2 size={16} className="animate-spin" />
              正在加载线索…
            </div>
          ) : leads.length === 0 && pageMeta.total === 0 ? (
            <EmptyState
              icon={Target}
              title={tab === 'square' ? '广场还没有线索' : '我的线索还是空的'}
              description={tab === 'square'
                ? '运行一次客户搜索，搜索结果会自动出现在这里。'
                : relation ? '当前来源分类没有符合条件的线索。' : '你搜索到的线索会自动加入，也可以去线索广场认领。'}
              actionLabel="去搜索"
              onAction={() => navigate('/search')}
            />
          ) : (
            <>
              {tab === 'square' ? (
                <div className="grid gap-4 p-1 md:grid-cols-2 xl:grid-cols-3">
                  {leads.map((lead) => {
                    const raw = rawLeadsRef.current.get(lead.id) as { claimState?: string; myRelations?: Array<{ relationType?: string }>; sourceCategory?: string; updatedAt?: string } | undefined
                    const claimState = raw?.claimState ?? 'AVAILABLE'
                    return (
                      <article key={lead.id} className="rounded-xl border border-sand-200 bg-white p-4 shadow-card transition-shadow hover:shadow-raised">
                        <button type="button" className="w-full cursor-pointer text-left" onClick={() => openDrawer(lead)}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h3 className="truncate text-body font-semibold text-sand-900">{lead.company}</h3>
                              <p className="mt-1 text-caption text-sand-500">{lead.country} · {lead.role}</p>
                            </div>
                            <span className="rounded-full bg-pine-50 px-2 py-1 font-mono text-caption font-semibold text-pine-700">{lead.scores.priority}</span>
                          </div>
                          <p className="mt-3 line-clamp-2 text-body-sm text-sand-700">{lead.aiInsight}</p>
                          <div className="mt-3 flex flex-wrap gap-1.5 text-caption text-sand-500">
                            <span className="rounded-full bg-sand-100 px-2 py-0.5">{raw?.sourceCategory ?? lead.source}</span>
                            {raw?.updatedAt && <span className="rounded-full bg-sand-100 px-2 py-0.5">发现于 {raw.updatedAt.slice(0, 10)}</span>}
                            <span className="rounded-full bg-sand-100 px-2 py-0.5">{lead.email ? '1 个邮箱' : '暂无邮箱'}</span>
                            <span className="rounded-full bg-sand-100 px-2 py-0.5">{lead.verification.includes('pass') ? '已核验' : '待核验'}</span>
                          </div>
                        </button>
                        <div className="mt-4 flex items-center gap-2 border-t border-sand-200 pt-3">
                          <Button
                            size="sm"
                            disabled={claimState !== 'AVAILABLE' || claiming.has(lead.id)}
                            onClick={() => void claimLead(lead)}
                            className="bg-pine-800 text-white hover:bg-pine-700 disabled:bg-sand-200 disabled:text-sand-500"
                          >
                            {claiming.has(lead.id) ? <Loader2 size={13} className="animate-spin" /> : null}
                            {claimState === 'ALREADY_IN_MY_LEADS' ? '已在我的线索' : claimState === 'CLAIMED_BY_OTHER' ? '已被认领' : claiming.has(lead.id) ? '认领中…' : '认领'}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => openDrawer(lead)}>查看</Button>
                        </div>
                      </article>
                    )
                  })}
                </div>
              ) : <LeadsTable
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
                onSendContent={(lead) => navigate('/campaigns', { state: { openWizard: true, preselectLeads: [toPreselectLead(lead)] } })}
                onReverify={(lead) => runVerification(new Set([lead.id]))}
                onManualReview={(lead) =>
                  toast.info('已提交人工复核', { description: `${lead.company} · 守衡 Agent 将在 2 小时内处理` })
                }
                onRowAction={onRowAction}
                showOwner={canAssign}
                onAssign={canAssign ? (lead) => setAssignTarget([lead]) : undefined}
              />}
              {/* 分页 */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sand-200 px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-caption text-sand-500">
                  <span>
                    共 {fmtNum(pageMeta.total)} 条 · 显示 {fmtNum(pageMeta.startItem)}-{fmtNum(pageMeta.endItem)}
                  </span>
                  <Select
                    value={String(pageSize)}
                    onValueChange={(value) => {
                      setPageSize(parseLeadPageSize(value))
                      setPage(1)
                    }}
                  >
                    <SelectTrigger aria-label="选择每页线索数量" className="h-8 w-[116px] border-sand-300 bg-white text-caption text-sand-700">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LEADS_PAGE_SIZE_OPTIONS.map((size) => (
                        <SelectItem key={size} value={String(size)}>
                          {size} 条/页
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-1">
                  {pageMeta.totalPages > 1 && (
                    <div className="mr-1 flex items-center gap-1 text-caption text-sand-500">
                      <span className="hidden sm:inline">跳至第</span>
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
                        aria-label="跳至页码"
                        className="h-8 w-14 rounded-md border border-sand-300 bg-white px-2 text-center font-mono text-caption text-sand-800 outline-none focus:border-pine-500 focus:ring-1 focus:ring-pine-500"
                      />
                    <span className="hidden sm:inline">页 / 共 {fmtNum(pageMeta.totalPages)} 页</span>
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={pageMeta.page <= 1}
                    onClick={() => goToPage(1)}
                    aria-label="首页"
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors hover:bg-sand-100 hover:text-pine-800 disabled:cursor-not-allowed disabled:text-sand-300 disabled:hover:bg-transparent"
                  >
                    <ChevronsLeft size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={pageMeta.page <= 1}
                    onClick={() => goToPage(pageMeta.page - 1)}
                    aria-label="上一页"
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
                        aria-label={`第 ${item} 页`}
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
                    aria-label="下一页"
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors hover:bg-sand-100 hover:text-pine-800 disabled:cursor-not-allowed disabled:text-sand-300 disabled:hover:bg-transparent"
                  >
                    <ChevronRight size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={pageMeta.page >= pageMeta.totalPages}
                    onClick={() => goToPage(pageMeta.totalPages)}
                    aria-label="末页"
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
        count={selected.size}
        verifying={verifying.size > 0}
        showAssign={canAssign}
        onVerify={() => runVerification(selected)}
        onAddToCampaign={() => {
          toast.success('已加入活动', { description: `${selected.size} 条线索已加入「德国座椅系统 Q1」` })
          setSelected(new Set())
        }}
        onAssign={() => setAssignTarget(selectedLeads)}
        onExport={() => {
          exportLeads(selectedLeads, 'aivoya-线索导出.csv')
          toast.success(`已导出 ${selected.size} 条线索`)
        }}
        onDelete={() => removeLeads(selected)}
        onClear={() => setSelected(new Set())}
      />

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

      {/* 客户 360 Drawer — reuses the search CompanyDrawer for a consistent rich layout */}
      <CompanyDrawer
        customer={drawerCustomer}
        profiles={drawerProfiles}
        dossiers={drawerDossiers}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        loadTradeDetail={loadTradeDetail}
        onEnrichSocials={enrichSocials}
        onRefreshContacts={refreshContacts}
        loadContacts={loadContacts}
        footer={() => (
          <div className="flex items-center gap-2">
            <Button
              className="flex-1 cursor-pointer bg-pine-800 text-white hover:bg-pine-700"
              onClick={() => { setDrawerOpen(false); navigate('/inbox') }}
            >
              <Send size={14} />
              发起触达
            </Button>
            <Button
              variant="outline"
              className="cursor-pointer border-sand-300 text-sand-700 hover:bg-sand-100"
              onClick={() => toast.success('报价资料生成中', { description: `执笔 Agent 正在为 ${drawerLead?.company ?? '该客户'} 生成，完成后通知您` })}
            >
              <Handshake size={14} />
              生成报价资料
            </Button>
            <Button
              variant="ghost"
              className="cursor-pointer text-sand-600"
              onClick={() => { toast.success('已转交', { description: `${drawerLead?.company ?? '该客户'} 已转交给 李婷（欧洲区）` }); setDrawerOpen(false) }}
            >
              <UserRoundPlus size={14} />
              转交同事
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
          void refreshLeadPage()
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
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-sand-900/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-sm rounded-lg border border-sand-200 bg-white shadow-xl">
        <div className="border-b border-sand-100 px-4 py-3">
          <h3 className="text-body font-semibold text-sand-900">分配 {count} 条线索</h3>
          <p className="mt-0.5 text-caption text-sand-500">选择一位销售，被分配的线索将出现在其线索池中。</p>
        </div>
        <div className="max-h-72 overflow-y-auto p-2">
          {loading ? (
            <p className="px-2 py-6 text-center text-caption text-sand-500">正在加载可分配成员…</p>
          ) : members.length === 0 ? (
            <p className="px-2 py-6 text-center text-caption text-sand-500">暂无可分配成员，请先在「设置 · 团队与权限」中创建销售账号。</p>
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
            取消
          </Button>
        </div>
      </div>
    </div>
  )
}
