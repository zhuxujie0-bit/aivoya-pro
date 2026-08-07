import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import {
  ChevronDown, ChevronLeft, ChevronRight, MailCheck, Megaphone, Phone, RefreshCw, ShieldCheck, Ship, Sparkles, Target, Upload, UserPlus,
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
import { fmtNum, KPI } from '@/data/mock'
import { cn } from '@/lib/utils'
import {
  ALL_COUNTRIES, ALL_SOURCES, ALL_STAGES, SCORE_BANDS, getLeadsWithSavedBuyerIntelligence,
  type Lead, type LeadStageEx, type ScoreBand,
} from '@/components/pages/leads/leads-data'
import { LeadsTable, type SortKey, type SortState } from '@/components/pages/leads/LeadsTable'
import { LeadDrawer } from '@/components/pages/leads/LeadDrawer'
import { BatchBar } from '@/components/pages/leads/BatchBar'
import { MultiSelect } from '@/components/pages/leads/MultiSelect'
import { ImportCsvDialog } from '@/components/pages/leads/ImportCsvDialog'
import { ManualCustomerDialog } from '@/components/pages/leads/ManualCustomerDialog'
import { listTask3Leads, normalizeTask3ApiBaseUrl } from '@/lib/search-leads/client'
import { task3LeadToLead } from '@/components/pages/leads/task3-leads-adapter'
import { mergePersistedLeads, upsertPersistedLead } from '@/components/pages/leads/persisted-leads'
import { VOYA_IMPORTED_LEAD_TOTAL, VOYA_VISIBLE_LEAD_LIMIT } from '@/components/pages/leads/voya-lead-library'
import {
  LEADS_PAGE_SIZE_OPTIONS, paginateItems, paginationWindow, parseLeadPageSize, type LeadsPageSize,
} from '@/components/pages/leads/pagination'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

type TabKey = 'pool' | 'all' | 'pending' | 'risk'
const TABS: readonly { key: TabKey; label: string; count: number; danger?: boolean }[] = [
  { key: 'pool', label: '线索池', count: KPI.verified.value },
  { key: 'all', label: '全部客户', count: KPI.discovered.value },
  { key: 'pending', label: '待验证', count: 1086 },
  { key: 'risk', label: '高风险', count: 47, danger: true },
]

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
  const [leads, setLeads] = useState<Lead[]>(() => getLeadsWithSavedBuyerIntelligence())
  const [tab, setTab] = useState<TabKey>('pool')
  const [search, setSearch] = useState('')
  const [verifReq, setVerifReq] = useState<ReadonlySet<number>>(new Set())
  const [scoreBand, setScoreBand] = useState<ScoreBand>('all')
  const [countries, setCountries] = useState<ReadonlySet<string>>(new Set())
  const [stages, setStages] = useState<ReadonlySet<string>>(new Set())
  const [sources, setSources] = useState<ReadonlySet<string>>(new Set())
  const [sort, setSort] = useState<SortState>({ key: 'priority', dir: 'desc' })
  const [latestSavedLeadId, setLatestSavedLeadId] = useState<string | null>(null)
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
  const locallyMutatedIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const controller = new AbortController()
    let ignored = false

    void listTask3Leads({
      apiBaseUrl: normalizeTask3ApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
      signal: controller.signal,
    }).then((response) => {
      if (ignored || controller.signal.aborted) return
      if (!response.ok) {
        toast.error('真实数据线索加载失败', {
          description: response.error?.message || '请确认后端服务已启动',
        })
        return
      }
      const incoming = response.leads.map(task3LeadToLead)
      setLeads((current) => mergePersistedLeads(current, incoming, locallyMutatedIdsRef.current))
    }).catch((error) => {
      if (ignored || controller.signal.aborted) return
      toast.error('真实数据线索加载失败', {
        description: error instanceof Error ? error.message : '请确认后端服务已启动',
      })
    })

    return () => {
      ignored = true
      controller.abort()
    }
  }, [])

  /* ---------- 筛选 + 排序 ---------- */
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    let list = leads.filter((l) => {
      if (tab === 'pending' && !l.verification.includes('pending')) return false
      if (tab === 'risk' && !(l.verification.includes('fail') || l.stage === '高风险')) return false
      if (q && !`${l.company} ${l.contact.name}`.toLowerCase().includes(q)) return false
      for (const idx of verifReq) if (l.verification[idx] !== 'pass') return false
      if (scoreBand !== 'all' && !SCORE_BANDS[scoreBand].test(l.scores.priority)) return false
      if (countries.size > 0 && !countries.has(l.country)) return false
      if (stages.size > 0 && !stages.has(l.stage)) return false
      if (sources.size > 0 && !sources.has(l.source)) return false
      return true
    })
    list = [...list].sort((a, b) => {
      if (latestSavedLeadId) {
        if (a.id === latestSavedLeadId && b.id !== latestSavedLeadId) return -1
        if (b.id === latestSavedLeadId && a.id !== latestSavedLeadId) return 1
      }
      if (sort.key === 'company') {
        return sort.dir === 'asc' ? a.company.localeCompare(b.company) : b.company.localeCompare(a.company)
      }
      return sort.dir === 'asc' ? a.scores.priority - b.scores.priority : b.scores.priority - a.scores.priority
    })
    return list
  }, [leads, tab, search, verifReq, scoreBand, countries, stages, sources, sort, latestSavedLeadId])

  const countryOptions = useMemo(() => {
    const options = [...ALL_COUNTRIES]
    const seen = new Set(options)
    for (const lead of leads) {
      if (lead.country && !seen.has(lead.country)) {
        options.push(lead.country)
        seen.add(lead.country)
      }
    }
    return options
  }, [leads])

  const paginated = useMemo(() => paginateItems(filtered, page, pageSize), [filtered, page, pageSize])
  const pageNumbers = useMemo(
    () => paginationWindow(paginated.currentPage, paginated.totalPages, 5),
    [paginated.currentPage, paginated.totalPages],
  )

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
    setLatestSavedLeadId(null)
    setSort((prev) => ({ key, dir: prev.key === key && prev.dir === 'desc' ? 'asc' : 'desc' }))
  }

  const toggleSelectAll = () => {
    setSelected((prev) => {
      const allSelected = paginated.items.length > 0 && paginated.items.every((l) => prev.has(l.id))
      if (allSelected) {
        const next = new Set(prev)
        paginated.items.forEach((lead) => next.delete(lead.id))
        return next
      }
      return new Set([...prev, ...paginated.items.map((l) => l.id)])
    })
  }

  /* ---------- 三级验证批量流 ---------- */
  const runVerification = (ids: ReadonlySet<string>) => {
    if (ids.size === 0) {
      toast.info('请先选择要验证的线索', { description: '勾选表格左侧复选框，或点击「批量验证」全选当前列表' })
      return
    }
    setVerifying(new Set(ids))
    window.setTimeout(() => {
      setLeads((prev) => {
        const next = prev.map((l) =>
          ids.has(l.id)
            ? { ...l, verification: l.verification.map((s) => (s === 'pending' ? 'pass' : s)) as Lead['verification'] }
            : l,
        )
        const done = next.filter((l) => ids.has(l.id))
        const pass = done.filter((l) => l.verification.every((s) => s === 'pass')).length
        const risk = done.filter((l) => l.verification.includes('fail')).length
        const review = done.length - pass - risk
        toast.success(`${fmtNum(ids.size)} 条验证完成：通过 ${pass} · 待复核 ${review} · 高风险 ${risk}`, {
          description: '守衡 Agent 已完成电话 / 邮箱 / 反向海关三级核验',
        })
        return next
      })
      setVerifying(new Set())
      setSelected(new Set())
    }, 2400)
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
    setLeads((prev) => prev.filter((l) => !ids.has(l.id)))
    setSelected(new Set())
    toast.success(`已删除 ${ids.size} 条线索`, { description: '仅影响当前演示视图，30 天内可在回收站恢复' })
  }

  const syncTask3Leads = async () => {
    if (syncingTask3Leads) return
    setSyncingTask3Leads(true)
    try {
      const response = await listTask3Leads({
        apiBaseUrl: normalizeTask3ApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
      })
      if (!response.ok) throw new Error(response.error?.message || '真实数据线索同步失败')
      const incoming = response.leads.map(task3LeadToLead)
      setLeads((prev) => mergePersistedLeads(prev, incoming, new Set()))
      toast.success(`已同步 ${incoming.length} 条真实数据线索`, {
        description: incoming.length > 0 ? '可继续运行三级验证或加入触达活动。' : '当前还没有通过 Task 3 入池的线索。',
      })
    } catch (error) {
      toast.error('同步真实数据失败', {
        description: error instanceof Error ? error.message : '请确认后端服务已启动',
      })
    } finally {
      setSyncingTask3Leads(false)
    }
  }

  const selectedLeads = leads.filter((l) => selected.has(l.id))
  const buyerIntelligenceLeads = leads.filter((lead) => lead.source === '买家情报')
  const voyaLeads = leads.filter((lead) => lead.source === 'Voya')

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
        title="线索池"
        description={`${fmtNum(KPI.verified.value)} 条已验证线索 · 本周新增 214 · 平均触达优先级 78`}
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
              onClick={() => runVerification(new Set(filtered.map((l) => l.id)))}
              disabled={verifying.size > 0 || filtered.length === 0}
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
            {TABS.map((t) => {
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
                  <span
                    className={cn(
                      'ml-1.5 rounded-full px-1.5 py-0.5 font-mono text-[10px]',
                      t.danger ? 'bg-danger-bg text-danger' : 'bg-sand-100 text-sand-600',
                    )}
                  >
                    {fmtNum(t.count)}
                  </span>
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
        <div className="mt-3 flex flex-wrap items-center gap-x-8 gap-y-2">
          <MiniStat label="三级全通过" value={58.2} suffix="%" decimals={1} />
          <MiniStat label="本周验证通过率" value={KPI.verified.passRate} suffix="%" decimals={1} />
          <MiniStat label="平均线索可信度" value={74} />
          <MiniStat label="高优先级（≥80）" value={412} suffix=" 条" />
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
              total={filtered.length}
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

          {filtered.length === 0 ? (
            <EmptyState
              icon={Target}
              title="还没有符合条件的线索"
              description="调整筛选条件，或运行一次客户搜索让猎影 Agent 发现更多目标客户"
              actionLabel="去搜索"
              onAction={() => navigate('/search')}
            />
          ) : (
            <>
              <LeadsTable
                leads={paginated.items}
                selected={selected}
                onToggleSelect={(id) => setSelected((s) => toggleInSet(s, id))}
                onToggleSelectAll={toggleSelectAll}
                expandedId={expandedId}
                onToggleExpand={(id) => setExpandedId((prev) => (prev === id ? null : id))}
                onOpenDrawer={openDrawer}
                verifying={verifying}
                sort={sort}
                onSort={onSort}
                onSendContent={() => navigate('/inbox')}
                onReverify={(lead) => runVerification(new Set([lead.id]))}
                onManualReview={(lead) =>
                  toast.info('已提交人工复核', { description: `${lead.company} · 守衡 Agent 将在 2 小时内处理` })
                }
                onRowAction={onRowAction}
              />
              {/* 分页 */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sand-200 px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-caption text-sand-500">
                  <span>
                    共 {fmtNum(filtered.length)} 条 · 显示 {fmtNum(paginated.startItem)}-{fmtNum(paginated.endItem)}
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
                  <button
                    type="button"
                    disabled={paginated.currentPage <= 1}
                    onClick={() => setPage(Math.max(1, paginated.currentPage - 1))}
                    aria-label="上一页"
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors hover:bg-sand-100 hover:text-pine-800 disabled:cursor-not-allowed disabled:text-sand-300 disabled:hover:bg-transparent"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  {pageNumbers.map((pageNumber) => (
                    <button
                      key={pageNumber}
                      type="button"
                      onClick={() => setPage(pageNumber)}
                      aria-label={`第 ${pageNumber} 页`}
                      aria-current={pageNumber === paginated.currentPage ? 'page' : undefined}
                      className={cn(
                        'flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-md px-2 font-mono text-caption transition-colors',
                        pageNumber === paginated.currentPage
                          ? 'bg-pine-800 text-white'
                          : 'text-sand-600 hover:bg-sand-100 hover:text-pine-800',
                      )}
                    >
                      {pageNumber}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={paginated.currentPage >= paginated.totalPages}
                    onClick={() => setPage(Math.min(paginated.totalPages, paginated.currentPage + 1))}
                    aria-label="下一页"
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sand-500 transition-colors hover:bg-sand-100 hover:text-pine-800 disabled:cursor-not-allowed disabled:text-sand-300 disabled:hover:bg-transparent"
                  >
                    <ChevronRight size={14} />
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
        onVerify={() => runVerification(selected)}
        onAddToCampaign={() => {
          toast.success('已加入活动', { description: `${selected.size} 条线索已加入「德国座椅系统 Q1」` })
          setSelected(new Set())
        }}
        onAssign={() => {
          toast.success('已分配', { description: `${selected.size} 条线索已分配给 李婷（欧洲区）` })
          setSelected(new Set())
        }}
        onExport={() => {
          exportLeads(selectedLeads, 'aivoya-线索导出.csv')
          toast.success(`已导出 ${selected.size} 条线索`)
        }}
        onDelete={() => removeLeads(selected)}
        onClear={() => setSelected(new Set())}
      />

      {/* 客户 360 Drawer */}
      <LeadDrawer
        lead={drawerLead}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        onAction={(action, lead) => {
          if (action === 'reach') {
            setDrawerOpen(false)
            navigate('/inbox')
          }
          if (action === 'quote') {
            toast.success('报价资料生成中', { description: `执笔 Agent 正在为 ${lead.company} 生成，完成后通知您` })
          }
          if (action === 'assign') {
            toast.success('已转交', { description: `${lead.company} 已转交给 李婷（欧洲区）` })
            setDrawerOpen(false)
          }
        }}
      />

      {/* 导入 CSV */}
      <ImportCsvDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImport={(imported) => setLeads((prev) => [...imported, ...prev])}
      />

      <ManualCustomerDialog
        open={manualCustomerOpen}
        onOpenChange={setManualCustomerOpen}
        onSaved={({ lead }) => {
          const mapped = task3LeadToLead(lead)
          locallyMutatedIdsRef.current.add(mapped.id)
          setLatestSavedLeadId(mapped.id)
          setPage(1)
          setLeads((current) => upsertPersistedLead(current, mapped))
        }}
      />
    </motion.div>
  )
}
