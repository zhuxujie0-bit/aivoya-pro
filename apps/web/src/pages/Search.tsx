import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { History, Plus, Radar, Trash2 } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { EmptyState, PageHeader, SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  clearSearchHistory as clearStoredSearchHistory,
  formatRelativeTime,
  getSearchHistory,
  recordSearch,
  type SearchHistoryEntry,
} from '@/lib/search-history'
import { DEFAULT_QUERY, buildStrategy, buildTask3SearchInput, type SearchStrategy } from '@/components/pages/search/data'
import { SearchHero } from '@/components/pages/search/SearchHero'
import { StrategyCard } from '@/components/pages/search/StrategyCard'
import { SearchProgress } from '@/components/pages/search/SearchProgress'
import { ResultMap } from '@/components/pages/search/ResultMap'
import { ResultList } from '@/components/pages/search/ResultList'
import { CompanyDrawer } from '@/components/pages/search/CompanyDrawer'
import {
  resolveConnectedBuyerApiBaseUrl,
} from '@/components/pages/search/buyer-connected-workflow'
import {
  contactsFromTask3Lead, createSearchLeadJob, createTask3Lead, enrichTask3CompanySocials,
  fetchTask3CompanyTradeDetail, getSearchLeadJobResults, getTask3LeadDetail, refreshTask3LeadContacts,
  resolveTask3CompanyTradeDetail, refreshTask3CompanyTradeDetail,
  type CompanySocialLinksDto, type CompanyTradeDetailEnvelopeDto,
} from '@/lib/search-leads/client'
import { redactProviderNames } from '@/lib/user-facing-provider-labels'
import {
  task3DisplayResultsToCustomers,
  task3DisplayResultsToDossiers,
  task3DisplayResultsToProfiles,
  task3DisplayResultsToSearchStrategy,
  task3DisplayResultToLeadInput,
  task3SearchResultToDisplayResult,
  type Task3DisplayResult,
} from '@/components/pages/search/task3-real-data-workflow'

type Phase = 'idle' | 'strategy' | 'searching' | 'done'

/** Result rows with a persisted `lead` were auto-materialized by the search API. */
// eslint-disable-next-line react-refresh/only-export-components -- exported for focused search-result tests.
export function autoSavedSearchResultIds(rawResults: readonly unknown[], rows: readonly Task3DisplayResult[]): Set<string> {
  return new Set(rows.filter((_, index) => {
    const raw = rawResults[index]
    return Boolean(raw && typeof raw === 'object' && 'lead' in raw && (raw as { lead?: unknown }).lead)
  }).map((row) => row.id))
}
type Task3SearchState =
  | { status: 'idle'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message?: string; jobId?: string; searchedCountry?: string }
  | { status: 'running'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message?: string; jobId?: string; searchedCountry?: string }
  | { status: 'done'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message?: string; jobId?: string; searchedCountry?: string }
  | { status: 'error'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message: string; jobId?: string; searchedCountry?: string }

/** 客户搜索（search.md：自然语言 → 策略 → 进度 → 可解释结果 → 详情抽屉） */
export default function Search() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [phase, setPhase] = useState<Phase>('idle')
  const [query, setQuery] = useState(DEFAULT_QUERY)
  const [strategy, setStrategy] = useState<SearchStrategy | null>(null)
  const [campaignDraftBuyerIds, setCampaignDraftBuyerIds] = useState<ReadonlySet<string>>(new Set())
  const [drawerId, setDrawerId] = useState<string | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [task3Search, setTask3Search] = useState<Task3SearchState>({ status: 'idle', results: [], savedIds: new Set() })
  const [task3SavingIds, setTask3SavingIds] = useState<ReadonlySet<string>>(new Set())
  const [searchHistory, setSearchHistory] = useState<SearchHistoryEntry[]>(() => getSearchHistory())
  const inputRef = useRef<HTMLInputElement>(null)
  const task3RunRef = useRef(0)
  const restoredJobRef = useRef<string | null>(null)
  const task3ApiConfig = useMemo(() => ({
    apiBaseUrl: resolveConnectedBuyerApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
  }), [])
  const task3Primary = task3Search.status === 'done' && task3Search.results.length > 0

  useEffect(() => {
    const jobId = searchParams.get('job')?.trim()
    if (!jobId || restoredJobRef.current === jobId) return
    restoredJobRef.current = jobId
    const runId = task3RunRef.current + 1
    task3RunRef.current = runId
    setPhase('searching')
    setTask3Search({ status: 'running', results: [], savedIds: new Set(), jobId, message: '正在恢复上次搜索结果…' })
    void getSearchLeadJobResults(jobId, task3ApiConfig).then((result) => {
      if (task3RunRef.current !== runId) return
      if (!result.ok) throw new Error(result.error?.message || '搜索结果已不可用')
      const rawResults = Array.isArray(result.results) ? result.results : []
      const rows = rawResults.map(task3SearchResultToDisplayResult)
      const job = result.job && typeof result.job === 'object'
        ? result.job as { id?: string; query?: { query?: string; country?: string } }
        : {}
      const restoredQuery = job.query?.query?.trim()
      if (restoredQuery) setQuery(restoredQuery)
      setTask3Search({
        status: 'done',
        results: rows,
        savedIds: autoSavedSearchResultIds(rawResults, rows),
        jobId: job.id ?? jobId,
        searchedCountry: job.query?.country,
        message: `${rows.length} 条结果 · 已从搜索记录恢复`,
      })
      setStrategy(task3DisplayResultsToSearchStrategy({ query: restoredQuery || query, results: rows }))
      setCampaignDraftBuyerIds(new Set())
      setPhase(rows.length > 0 ? 'done' : 'strategy')
    }).catch((error) => {
      if (task3RunRef.current !== runId) return
      const message = error instanceof Error ? redactProviderNames(error.message) : '搜索结果恢复失败'
      setTask3Search({ status: 'error', results: [], savedIds: new Set(), jobId, message })
      setPhase('strategy')
      toast.error('无法恢复搜索', { description: message })
    })
  // Only a URL job change starts restoration; query is intentionally recovered from the server.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, task3ApiConfig])

  const loadTradeDetail = useCallback(async (slug: string, options?: { force?: boolean }): Promise<CompanyTradeDetailEnvelopeDto | null> => {
    if (!slug) return null
    try {
      const result = await fetchTask3CompanyTradeDetail(slug, task3ApiConfig, options)
      return result.ok && result.detail ? result : null
    } catch {
      return null
    }
  }, [task3ApiConfig])

  const resolveTradeSlug = useCallback(async (
    input: { name: string; website?: string; country?: string },
  ): Promise<string | null> => {
    if (!input.name && !input.website) return null
    try {
      const result = await resolveTask3CompanyTradeDetail(input, task3ApiConfig)
      return result.ok && result.slug ? result.slug : null
    } catch {
      return null
    }
  }, [task3ApiConfig])

  const refreshTradeDetail = useCallback(async (
    slug: string,
    idempotencyKey: string,
  ): Promise<CompanyTradeDetailEnvelopeDto | null> => {
    if (!slug || !idempotencyKey) return null
    try {
      const result = await refreshTask3CompanyTradeDetail(slug, idempotencyKey, task3ApiConfig)
      return result.ok && result.detail ? result : null
    } catch {
      return null
    }
  }, [task3ApiConfig])

  const enrichSocials = useCallback(async (input: { domain: string; name?: string; force?: boolean }): Promise<CompanySocialLinksDto | null> => {
    const result = await enrichTask3CompanySocials(input, task3ApiConfig, { force: input.force })
    if (!result.ok) throw new Error(result.error?.message || '社媒补全失败')
    return result.socials ?? null
  }, [task3ApiConfig])

  const refreshContacts = useCallback(async (leadId: string, options?: { force?: boolean }) => {
    const result = await refreshTask3LeadContacts(leadId, task3ApiConfig, options)
    if (!result.ok) throw new Error(result.error?.message || '联系人数据刷新失败')
    return { contacts: result.contacts ?? [], totalContacts: result.totalContacts ?? result.contacts?.length ?? 0, skipped: result.skipped, charged: result.charged }
  }, [task3ApiConfig])
  const loadContacts = useCallback(async (leadId: string) => {
    const result = await getTask3LeadDetail(leadId, task3ApiConfig)
    if (!result.ok) throw new Error(result.error?.message || '联系人数据读取失败')
    const contacts = contactsFromTask3Lead(result.lead)
    return { contacts, totalContacts: contacts.length }
  }, [task3ApiConfig])

  const results = useMemo(() => {
    if (task3Primary) return task3DisplayResultsToCustomers(task3Search.results, task3Search.searchedCountry)
    return []
  }, [task3Primary, task3Search.results, task3Search.searchedCountry])

  const resultProfiles = useMemo(
    () => {
      if (task3Primary) return task3DisplayResultsToProfiles(task3Search.results)
      return undefined
    },
    [task3Primary, task3Search.results],
  )
  const buyerDossiers = useMemo(
    () => {
      if (task3Primary) return task3DisplayResultsToDossiers(task3Search.results)
      return undefined
    },
    [task3Primary, task3Search.results],
  )
  const activeStrategy = task3Primary
    ? task3DisplayResultsToSearchStrategy({ query, results: task3Search.results })
    : strategy

  const drawerCustomer = useMemo(
    () => results.find((c) => c.id === drawerId) ?? null,
    [drawerId, results],
  )

  const generate = () => {
    if (query.trim().length === 0 || isGenerating) return
    setIsGenerating(true)
    task3RunRef.current += 1
    setTask3Search((current) => ({ ...current, status: 'idle', results: [], message: undefined }))
    window.setTimeout(() => {
      setStrategy(buildStrategy(query))
      setCampaignDraftBuyerIds(new Set())
      setPhase('strategy')
      setIsGenerating(false)
    }, 120)
  }

  // Re-run a past search: drop it back into the input and rebuild the strategy locally.
  // Stops at the strategy screen (free) so the user still opts into the paid real search.
  const applyHistory = (pastQuery: string) => {
    const clean = pastQuery.trim()
    if (!clean || isGenerating) return
    setQuery(clean)
    setStrategy(buildStrategy(clean))
    setCampaignDraftBuyerIds(new Set())
    setPhase('searching')
    void runTask3RealDataSearch({ makePrimary: true, query: clean })
  }

  const clearHistory = () => {
    setSearchHistory(clearStoredSearchHistory())
    toast.info('已清空搜索记录')
  }

  const startSearch = () => {
    if (task3Search.status === 'running') return
    setPhase('searching')
    void runTask3RealDataSearch({ makePrimary: true })
  }

  const cancelSearch = () => {
    task3RunRef.current += 1
    setTask3Search((current) => current.status === 'running'
      ? {
        status: 'idle',
        results: current.results,
        savedIds: current.savedIds,
        jobId: current.jobId,
        message: '已取消本次搜索',
      }
      : current)
    setPhase('strategy')
  }

  const newSearch = () => {
    restoredJobRef.current = null
    setSearchParams({}, { replace: true })
    setPhase('idle')
    setStrategy(null)
    setCampaignDraftBuyerIds(new Set())
    task3RunRef.current += 1
    setTask3Search({ status: 'idle', results: [], savedIds: new Set() })
    window.setTimeout(() => inputRef.current?.focus(), 80)
  }

  const runTask3RealDataSearch = async (options: { makePrimary?: boolean; query?: string } = {}): Promise<boolean> => {
    const cleanQuery = (options.query ?? query).trim()
    if (!cleanQuery) return false
    const runId = task3RunRef.current + 1
    task3RunRef.current = runId
    setTask3Search((current) => ({ ...current, status: 'running', message: '正在查找真实买家 → 核验公司资料 → 去重评分（联系人可在客户详情中补全）' }))
    const searchInput = buildTask3SearchInput(cleanQuery)
    try {
      const result = await createSearchLeadJob({
        ...searchInput,
      }, task3ApiConfig)
      if (!result.ok) {
        throw new Error(result.error?.message || '真实数据搜索未完成')
      }
      const rawResults = Array.isArray(result.results) ? result.results : []
      const rows = rawResults.map(task3SearchResultToDisplayResult)
      // Search discovery persists every company as a Lead on the server. Reflect that durable state
      // immediately so the UI does not offer a second 994-request, browser-serial "batch add" that
      // can be interrupted and create duplicate manual-contact graphs.
      const autoSavedIds = autoSavedSearchResultIds(rawResults, rows)
      if (task3RunRef.current !== runId) return false
      const job = result.job && typeof result.job === 'object' ? result.job as { id?: string; cacheState?: string } : {}
      if (job.id) {
        restoredJobRef.current = job.id
        setSearchParams({ job: job.id }, { replace: true })
      }
      setTask3Search((current) => ({
        status: 'done',
        results: rows,
        savedIds: new Set([...current.savedIds, ...autoSavedIds]),
        jobId: job.id,
        searchedCountry: searchInput.country,
        message: `${rows.length} 条结果 · ${job.cacheState === 'search_cache_hit' ? '命中缓存，未重复消耗外部调用' : '已完成数据检索与去重'}`,
      }))
      setSearchHistory(recordSearch({ query: cleanQuery, count: rows.length }))
      if (options.makePrimary && rows.length > 0) {
        setStrategy(task3DisplayResultsToSearchStrategy({ query: cleanQuery, results: rows }))
        setCampaignDraftBuyerIds(new Set())
        setPhase('done')
      }
      if (options.makePrimary && rows.length === 0) {
        setPhase('strategy')
        toast.info('暂未找到匹配客户', {
          description: '可以扩大地区、降低角色限制，或换一个更宽的产品描述后重新搜索。',
        })
      }
      return rows.length > 0
    } catch (error) {
      if (task3RunRef.current !== runId) return false
      const message = error instanceof Error ? redactProviderNames(error.message) : '真实数据搜索失败，请检查数据连接配置'
      setTask3Search((current) => ({
        ...current,
        status: 'error',
        message,
      }))
      if (options.makePrimary) {
        setPhase('strategy')
        toast.error('搜索没有完成', { description: message })
      }
      return false
    }
  }

  const addTask3ResultToLeadPool = async (row: Task3DisplayResult) => {
    if (task3SavingIds.has(row.id) || task3Search.savedIds.has(row.id)) return
    setTask3SavingIds((current) => new Set([...current, row.id]))
    try {
      const result = await createTask3Lead(task3DisplayResultToLeadInput(row), task3ApiConfig)
      if (!result.ok) throw new Error(result.error?.message || '加入线索池失败')
      setTask3Search((current) => ({
        ...current,
        savedIds: new Set([...current.savedIds, row.id]),
      }))
      toast.success('已加入线索池', { description: `${row.company} 已保存，可在「线索池」继续验证和触达。` })
    } catch (error) {
      toast.error('加入线索池失败', {
        description: error instanceof Error ? error.message : '请检查后端连接',
      })
    } finally {
      setTask3SavingIds((current) => {
        const next = new Set(current)
        next.delete(row.id)
        return next
      })
    }
  }

  const addResultToLeadPool = async (id: string) => {
    const row = task3Search.results.find((item) => item.id === id)
    if (row) await addTask3ResultToLeadPool(row)
  }

  const createResultCampaignDraft = async (id: string) => {
    const row = task3Search.results.find((item) => item.id === id)
    if (!row) return
    await addTask3ResultToLeadPool(row)
    setCampaignDraftBuyerIds((current) => new Set([...current, id]))
    toast.success('已准备活动草稿', { description: `${row.company} 已保存，可从线索池继续进入活动。` })
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
    >
      <Toaster position="top-right" richColors closeButton />

      {/* Section 0 — PageHeader */}
      <PageHeader
        title="客户搜索"
        description="猎影 Agent 调度买家信号、企业核验、联系人补全与触达建议"
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="border-sand-300 text-sand-700 hover:bg-sand-100">
                  <History size={15} />
                  历史搜索（{searchHistory.length}）
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-80">
                <DropdownMenuLabel>历史搜索</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {searchHistory.length === 0 ? (
                  <div className="px-2 py-6 text-center text-sm text-sand-500">
                    暂无搜索记录，完成一次搜索后会出现在这里。
                  </div>
                ) : (
                  <>
                    {searchHistory.map((entry) => (
                      <DropdownMenuItem
                        key={entry.query}
                        className="flex cursor-pointer flex-col items-start gap-0.5"
                        onClick={() => applyHistory(entry.query)}
                      >
                        <span className="w-full truncate font-medium text-sand-800">{entry.query}</span>
                        <span className="text-xs text-sand-500">
                          {entry.count} 条结果 · {formatRelativeTime(entry.at)}
                        </span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="cursor-pointer text-danger focus:text-danger"
                      onClick={clearHistory}
                    >
                      <Trash2 size={14} />
                      清空搜索记录
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button className="bg-pine-800 text-white hover:bg-pine-700" onClick={newSearch}>
              <Plus size={15} />
              新建搜索
            </Button>
          </>
        }
      />

      {/* Section 1 — AI 搜索输入 */}
      <SearchHero
        ref={inputRef}
        value={query}
        onChange={setQuery}
        onGenerate={generate}
        compact={phase !== 'idle'}
        disabled={phase === 'searching' || isGenerating}
      />

      {/* 空态（未搜索时） */}
      {phase === 'idle' && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.15, duration: 0.4 }}
          className="mt-4"
        >
          <SectionCard noPadding>
            <EmptyState
              icon={Radar}
              title="发现下一个成交客户"
              description="描述你的理想客户，AI 将在 5 分钟内给出可解释的客户机会：匹配理由、采购可能性与推荐切入点。"
            />
          </SectionCard>
        </motion.div>
      )}

      {/* Section 2 — 搜索策略卡 */}
      <AnimatePresence>
        {phase === 'strategy' && activeStrategy && (
          <div className="mt-4" key="strategy">
            <StrategyCard
              strategy={activeStrategy}
              onStart={startSearch}
              onAdjust={() => setPhase('idle')}
            />
          </div>
        )}
      </AnimatePresence>

      {/* Section 3 — 搜索执行进度 */}
      <AnimatePresence>
        {phase === 'searching' && (
          <SearchProgress
            key="progress"
            liveMode={task3Search.status === 'running'}
            statusMessage={task3Search.message}
            onComplete={() => setPhase('done')}
            onCancel={cancelSearch}
          />
        )}
      </AnimatePresence>

      {/* Section 4 — 结果区：地图 + 可解释列表（5:7） */}
      {phase === 'done' && activeStrategy && (
        <>
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            className="mt-4 grid items-start gap-4 xl:grid-cols-12"
          >
            <SectionCard
              className="xl:col-span-5"
              title="结果分布"
              description={`${activeStrategy.region} · 真实数据闭环 · 命中 ${results.length} 家高匹配`}
              contentClassName="p-4"
            >
              <ResultMap results={results} />
            </SectionCard>
            <SectionCard
              className="xl:col-span-7"
              title="可解释结果"
              description="每条结论均可查看匹配理由与证据"
              contentClassName="p-4"
            >
              <ResultList
                results={results}
                profiles={resultProfiles}
                onDetail={setDrawerId}
                savedBuyerIds={task3Search.savedIds}
                campaignDraftBuyerIds={campaignDraftBuyerIds}
                onAddLead={addResultToLeadPool}
                onCreateCampaignDraft={createResultCampaignDraft}
              />
            </SectionCard>
          </motion.div>
        </>
      )}

      {/* Section 5 — 公司详情 Drawer */}
      <CompanyDrawer
        customer={drawerCustomer}
        profiles={resultProfiles}
        dossiers={buyerDossiers}
        onAddLead={addResultToLeadPool}
        onCreateCampaignDraft={createResultCampaignDraft}
        loadTradeDetail={loadTradeDetail}
        resolveTradeSlug={resolveTradeSlug}
        refreshTradeDetail={refreshTradeDetail}
        onEnrichSocials={enrichSocials}
        onRefreshContacts={refreshContacts}
        loadContacts={loadContacts}
        open={drawerId !== null}
        onOpenChange={(open) => !open && setDrawerId(null)}
      />
    </motion.div>
  )
}
