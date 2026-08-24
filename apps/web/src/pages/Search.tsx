import { useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { History, Plus, Radar } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { EmptyState, PageHeader, SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { DEFAULT_QUERY, buildStrategy, buildTask3SearchInput, foregroundSearchResultLimit, type SearchStrategy } from '@/components/pages/search/data'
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
  addSearchResultsToLeadPool,
  createSearchLeadJob,
  createSearchLeadJobRequestIdentity,
  createTask3Lead,
  getSearchJobProgress,
  getV2ShadowDiagnostics,
  type SearchJobProgress,
  type V2ShadowDiagnostics,
} from '@/lib/search-leads/client'
import { pollV2ShadowDiagnosticsInBackground, shouldSurfaceExpandedV2Results, waitForV2ShadowDiagnostics } from '@/lib/search-leads/v2-shadow-diagnostics'
import { redactProviderNames } from '@/lib/user-facing-provider-labels'
import {
  task3DisplayResultsToCustomers,
  task3DisplayResultsToDossiers,
  task3DisplayResultsToProfiles,
  task3DisplayResultsToSearchStrategy,
  task3DisplayResultToLeadInput,
  task3SearchResultToDisplayResult,
  v2ShadowResultToTask3DisplayResult,
  type Task3DisplayResult,
} from '@/components/pages/search/task3-real-data-workflow'

type Phase = 'idle' | 'strategy' | 'searching' | 'done'
type ResultSource = 'v1' | 'v2' | 'both'
type Task3SearchState =
  | { status: 'idle'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message?: string; jobId?: string; progress?: SearchJobProgress; v2Diagnostics?: V2ShadowDiagnostics }
  | { status: 'running'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message?: string; jobId?: string; progress?: SearchJobProgress; v2Diagnostics?: V2ShadowDiagnostics }
  | { status: 'done'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message?: string; jobId?: string; progress?: SearchJobProgress; v2Diagnostics?: V2ShadowDiagnostics }
  | { status: 'error'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message: string; jobId?: string; progress?: SearchJobProgress; v2Diagnostics?: V2ShadowDiagnostics }

/** 客户搜索（search.md：自然语言 → 策略 → 进度 → 可解释结果 → 详情抽屉） */
export default function Search() {
  const [phase, setPhase] = useState<Phase>('idle')
  const [query, setQuery] = useState(DEFAULT_QUERY)
  const [strategy, setStrategy] = useState<SearchStrategy | null>(null)
  const [campaignDraftBuyerIds, setCampaignDraftBuyerIds] = useState<ReadonlySet<string>>(new Set())
  const [drawerId, setDrawerId] = useState<string | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [task3Search, setTask3Search] = useState<Task3SearchState>({ status: 'idle', results: [], savedIds: new Set() })
  const [resultSource, setResultSource] = useState<ResultSource>('v1')
  const [task3SavingIds, setTask3SavingIds] = useState<ReadonlySet<string>>(new Set())
  const inputRef = useRef<HTMLInputElement>(null)
  const task3RunRef = useRef(0)
  const task3ApiConfig = useMemo(() => ({
    apiBaseUrl: resolveConnectedBuyerApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
  }), [])
  const task3Primary = task3Search.status === 'done' && task3Search.results.length > 0
  const hasV2Results = (task3Search.v2Diagnostics?.results?.length ?? 0) > 0
  const resultSourceOptions: readonly ResultSource[] = hasV2Results ? ['v1', 'v2', 'both'] : ['v1']

  const selectedDisplayRows = useMemo(() => {
    if (!task3Primary) return []
    const v1 = task3Search.results
    const v2 = (task3Search.v2Diagnostics?.results ?? []).map(v2ShadowResultToTask3DisplayResult)
    if (resultSource === 'v2') return v2
    if (resultSource === 'both') return [...v1, ...v2.filter((row) => !v1.some((item) => item.id === row.id || item.company === row.company))]
    return v1
  }, [resultSource, task3Primary, task3Search.results, task3Search.v2Diagnostics])

  const results = useMemo(
    () => task3DisplayResultsToCustomers(selectedDisplayRows),
    [selectedDisplayRows],
  )

  const resultProfiles = useMemo(
    () => {
      if (task3Primary) return task3DisplayResultsToProfiles(selectedDisplayRows)
      return undefined
    },
    [selectedDisplayRows, task3Primary],
  )
  const buyerDossiers = useMemo(
    () => {
      if (task3Primary) return task3DisplayResultsToDossiers(selectedDisplayRows)
      return undefined
    },
    [selectedDisplayRows, task3Primary],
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
    setResultSource('v1')
    task3RunRef.current += 1
    setTask3Search((current) => ({ ...current, status: 'idle', results: [], message: undefined }))
    window.setTimeout(() => {
      setStrategy(buildStrategy(query))
      setCampaignDraftBuyerIds(new Set())
      setPhase('strategy')
      setIsGenerating(false)
    }, 120)
  }

  const startSearch = () => {
    if (task3Search.status === 'running') return
    setPhase('searching')
    setResultSource('v1')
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
    setPhase('idle')
    setStrategy(null)
    setCampaignDraftBuyerIds(new Set())
    task3RunRef.current += 1
    setTask3Search({ status: 'idle', results: [], savedIds: new Set() })
    setResultSource('v1')
    window.setTimeout(() => inputRef.current?.focus(), 80)
  }

  const runTask3RealDataSearch = async (options: { makePrimary?: boolean } = {}): Promise<boolean> => {
    const cleanQuery = query.trim()
    if (!cleanQuery) return false
    const runId = task3RunRef.current + 1
    task3RunRef.current = runId
    if (options.makePrimary) setResultSource('v1')
    const searchInput = {
      ...buildTask3SearchInput(cleanQuery),
      limit: foregroundSearchResultLimit(),
    }
    const requestIdentity = createSearchLeadJobRequestIdentity(searchInput)
    let pollProgress = true
    setTask3Search((current) => ({
      ...current,
      status: 'running',
      jobId: requestIdentity.jobId,
      progress: undefined,
      message: '正在连接真实搜索服务…',
    }))
    void (async () => {
      while (pollProgress && task3RunRef.current === runId) {
        try {
          const progressResult = await getSearchJobProgress(requestIdentity.jobId, task3ApiConfig)
          if (progressResult.ok) {
            const progress = progressResult.progress
            if (task3RunRef.current === runId) {
              setTask3Search((current) => current.status === 'running' && current.jobId === requestIdentity.jobId
                ? { ...current, progress, message: undefined }
                : current)
            }
            if (progress.phase === 'completed' || progress.phase === 'failed') return
          }
        } catch {
          // The job POST remains the source of truth; a transient progress
          // poll failure must never fail or duplicate a paid provider search.
        }
        await new Promise((resolve) => window.setTimeout(resolve, 650))
      }
    })()
    try {
      const result = await createSearchLeadJob({ ...searchInput, idempotencyKey: requestIdentity.idempotencyKey }, task3ApiConfig)
      if (!result.ok) {
        throw new Error(result.error?.message || '真实数据搜索未完成')
      }
      const rows = Array.isArray(result.results)
        ? result.results.map(task3SearchResultToDisplayResult)
        : []
      if (task3RunRef.current !== runId) return false
      const job = result.job && typeof result.job === 'object' ? result.job as { id?: string; cacheState?: string } : {}
      const jobId = typeof job.id === 'string' && job.id ? job.id : undefined
      setTask3Search((current) => ({
        status: 'done',
        results: rows,
        savedIds: current.savedIds,
        jobId: job.id,
        message: `${rows.length} 条结果 · ${job.cacheState === 'search_cache_hit' ? '命中缓存，未重复消耗外部调用' : '已完成数据检索与去重'}`,
      }))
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
      if (jobId) {
        const applyV2Diagnostics = (v2Diagnostics: V2ShadowDiagnostics) => {
          setTask3Search((current) => current.status === 'done' && current.jobId === jobId
            ? { ...current, v2Diagnostics }
            : current)
          if (shouldSurfaceExpandedV2Results(v2Diagnostics)) setResultSource('both')
        }
        pollV2ShadowDiagnosticsInBackground({
          waitForDiagnostics: () => waitForV2ShadowDiagnostics({
            delay: (milliseconds) => new Promise((resolve) => window.setTimeout(resolve, milliseconds)),
            getDiagnostics: async () => {
              const diagnostics = await getV2ShadowDiagnostics(jobId, task3ApiConfig)
              return diagnostics.ok ? diagnostics : undefined
            },
            onDiagnostics: (v2Diagnostics) => {
              if (task3RunRef.current === runId) applyV2Diagnostics(v2Diagnostics)
            },
          }),
          shouldApply: () => task3RunRef.current === runId,
          onDiagnostics: applyV2Diagnostics,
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
    } finally {
      pollProgress = false
    }
  }

  const addTask3ResultToLeadPool = async (row: Task3DisplayResult) => {
    if (task3SavingIds.has(row.id) || task3Search.savedIds.has(row.id)) return
    setTask3SavingIds((current) => new Set([...current, row.id]))
    try {
      const savedSearchResult = task3Search.results.some((result) => result.id === row.id)
      const result = task3Search.jobId && savedSearchResult
        ? await addSearchResultsToLeadPool(task3Search.jobId, [row.id], task3ApiConfig)
        : await createTask3Lead(task3DisplayResultToLeadInput(row), task3ApiConfig)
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
    const row = selectedDisplayRows.find((item) => item.id === id)
    if (row) await addTask3ResultToLeadPool(row)
  }

  const createResultCampaignDraft = async (id: string) => {
    const row = selectedDisplayRows.find((item) => item.id === id)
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
        description="猎影 Agent 调度买家信号、企业核验、联系人补全与触达建议 · 覆盖 2 亿+ 家全球企业 · 2.4 亿+ 采购联系人"
        actions={
          <>
            <Button
              variant="outline"
              className="border-sand-300 text-sand-700 hover:bg-sand-100"
              onClick={() => toast.info('历史搜索', { description: '共 28 次搜索记录，最近：德国座椅系统 Q1（3 天前）' })}
            >
              <History size={15} />
              历史搜索（28）
            </Button>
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
            liveProgress={task3Search.progress}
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
              description={`${activeStrategy.region} · V1 命中 ${task3Search.results.length} 家${task3Search.v2Diagnostics ? ` · V2 命中 ${task3Search.v2Diagnostics.summary.v2ResultCount} 家` : ' · V2 处理中'}`}
              contentClassName="p-4"
            >
              <div className="mb-3 flex items-center gap-2 text-xs">
                {resultSourceOptions.map((source) => (
                  <button key={source} type="button" onClick={() => setResultSource(source)} className={`rounded-full border px-3 py-1 ${resultSource === source ? 'border-emerald-700 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-500'}`}>
                    {source === 'v1' ? 'V1' : source === 'v2' ? 'V2' : 'Both'}
                  </button>
                ))}
              </div>
              <ResultMap results={results} marketLabel={activeStrategy?.region} />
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
        open={drawerId !== null}
        onOpenChange={(open) => !open && setDrawerId(null)}
      />
    </motion.div>
  )
}
