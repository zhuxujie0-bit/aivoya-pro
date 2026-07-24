import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { History, Plus, Radar } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { EmptyState, PageHeader, SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { CUSTOMERS } from '@/data/mock'
import {
  getBuyerCampaignHandoffs,
  getSavedBuyerLeads,
  runBuyerIntelligenceSearch,
  saveBuyerCampaignHandoff,
  saveBuyerToLeadPool,
  type DemoBuyerSearchRun,
} from '@/lib/buyer-intelligence'
import { DEFAULT_QUERY, buildStrategy, type SearchStrategy } from '@/components/pages/search/data'
import { SearchHero } from '@/components/pages/search/SearchHero'
import { StrategyCard } from '@/components/pages/search/StrategyCard'
import { SearchProgress } from '@/components/pages/search/SearchProgress'
import { ResultMap } from '@/components/pages/search/ResultMap'
import { ResultList } from '@/components/pages/search/ResultList'
import { CompanyDrawer } from '@/components/pages/search/CompanyDrawer'
import { BuyerWorkflowStatusStrip } from '@/components/pages/search/BuyerWorkflowStatusStrip'
import {
  buyerRunToCustomers,
  buyerRunToDossiers,
  buyerRunToResultProfiles,
  buyerRunToSearchStrategy,
  buyerRunToWorkflowSteps,
} from '@/components/pages/search/buyer-workflow-adapter'
import {
  estimateSearchBeforeExecution,
  prepareBuyerCampaignDraft,
  prepareBuyerLeadVerification,
  resolveConnectedBuyerApiBaseUrl,
  type BuyerSearchUsageEstimateResult,
} from '@/components/pages/search/buyer-connected-workflow'
import { createSearchLeadJob, createTask3Lead } from '@/lib/search-leads/client'
import { publicProviderLabel, redactProviderNames } from '@/lib/user-facing-provider-labels'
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
type Task3SearchState =
  | { status: 'idle'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message?: string; jobId?: string }
  | { status: 'running'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message?: string; jobId?: string }
  | { status: 'done'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message?: string; jobId?: string }
  | { status: 'error'; results: Task3DisplayResult[]; savedIds: ReadonlySet<string>; message: string; jobId?: string }

/** 客户搜索（search.md：自然语言 → 策略 → 进度 → 可解释结果 → 详情抽屉） */
export default function Search() {
  const navigate = useNavigate()
  const [phase, setPhase] = useState<Phase>('idle')
  const [query, setQuery] = useState(DEFAULT_QUERY)
  const [strategy, setStrategy] = useState<SearchStrategy | null>(null)
  const [workflowRun, setWorkflowRun] = useState<DemoBuyerSearchRun | null>(null)
  const [savedBuyerIds, setSavedBuyerIds] = useState<ReadonlySet<string>>(new Set())
  const [campaignDraftBuyerIds, setCampaignDraftBuyerIds] = useState<ReadonlySet<string>>(new Set())
  const [drawerId, setDrawerId] = useState<string | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [usageEstimate, setUsageEstimate] = useState<BuyerSearchUsageEstimateResult | null>(null)
  const [task3Search, setTask3Search] = useState<Task3SearchState>({ status: 'idle', results: [], savedIds: new Set() })
  const [task3SavingIds, setTask3SavingIds] = useState<ReadonlySet<string>>(new Set())
  const inputRef = useRef<HTMLInputElement>(null)
  const task3RunRef = useRef(0)
  const buyerApiConfig = useMemo(() => ({
    apiBaseUrl: resolveConnectedBuyerApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
  }), [])
  const task3ApiConfig = useMemo(() => ({
    apiBaseUrl: resolveConnectedBuyerApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
  }), [])
  const task3Primary = task3Search.status === 'done' && task3Search.results.length > 0

  const results = useMemo(() => {
    if (task3Primary) return task3DisplayResultsToCustomers(task3Search.results)
    if (workflowRun) return buyerRunToCustomers(workflowRun)
    if (!strategy) return []
    return strategy.resultIds
      .map((id) => CUSTOMERS.find((c) => c.id === id))
      .filter((c): c is (typeof CUSTOMERS)[number] => Boolean(c))
  }, [strategy, task3Primary, task3Search.results, workflowRun])

  const resultProfiles = useMemo(
    () => {
      if (task3Primary) return task3DisplayResultsToProfiles(task3Search.results)
      return workflowRun ? buyerRunToResultProfiles(workflowRun) : undefined
    },
    [task3Primary, task3Search.results, workflowRun],
  )
  const buyerDossiers = useMemo(
    () => {
      if (task3Primary) return task3DisplayResultsToDossiers(task3Search.results)
      return workflowRun ? buyerRunToDossiers(workflowRun) : undefined
    },
    [task3Primary, task3Search.results, workflowRun],
  )
  const workflowSteps = useMemo(
    () => (workflowRun ? buyerRunToWorkflowSteps({ run: workflowRun, savedBuyerIds, campaignDraftBuyerIds }) : []),
    [campaignDraftBuyerIds, savedBuyerIds, workflowRun],
  )
  const activeStrategy = task3Primary
    ? task3DisplayResultsToSearchStrategy({ query, results: task3Search.results })
    : strategy

  const drawerCustomer = useMemo(
    () => results.find((c) => c.id === drawerId) ?? CUSTOMERS.find((c) => c.id === drawerId) ?? null,
    [drawerId, results],
  )

  const generate = async () => {
    if (query.trim().length === 0 || isGenerating) return
    setIsGenerating(true)
    task3RunRef.current += 1
    setTask3Search((current) => ({ ...current, status: 'idle', results: [], message: undefined }))
    try {
      const searchJobId = `buyer-search-ui-${Date.now()}`
      const estimate = await estimateSearchBeforeExecution({
        query,
        maxResults: 20,
        searchJobId,
        config: buyerApiConfig,
      })
      setUsageEstimate(estimate)
      if (estimate) {
        if (!estimate.policy.canExecute) {
          throw new Error(estimate.policy.message ?? '当前用量策略不允许执行这次搜索')
        }
        toast.info('已预估搜索用量', {
          description: `${publicProviderLabel(estimate.estimate.providerId)} · ${estimate.estimate.credits} credits · 正在通过后端桥接预取结果`,
        })
      }
      const result = await runBuyerIntelligenceSearch({
        query,
        maxResults: 20,
        searchJobId,
      }, {
        apiBaseUrl: buyerApiConfig.apiBaseUrl,
      })
      const run = result.run
      setWorkflowRun(run)
      setStrategy(buyerRunToSearchStrategy(run) ?? buildStrategy(query))
      setSavedBuyerIds(getStoredSavedBuyerIds(run))
      setCampaignDraftBuyerIds(getStoredCampaignDraftBuyerIds(run))
      setPhase('strategy')
      if (result.warning) {
        toast.warning('已切换到演示情报', {
          description: redactProviderNames(result.warning),
        })
      }
    } catch (error) {
      toast.error('搜索策略生成失败', {
        description: error instanceof Error ? redactProviderNames(error.message) : '请检查后端连接或稍后重试',
      })
    } finally {
      setIsGenerating(false)
    }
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
    setPhase('idle')
    setStrategy(null)
    setWorkflowRun(null)
    setSavedBuyerIds(new Set())
    setCampaignDraftBuyerIds(new Set())
    setUsageEstimate(null)
    task3RunRef.current += 1
    setTask3Search({ status: 'idle', results: [], savedIds: new Set() })
    window.setTimeout(() => inputRef.current?.focus(), 80)
  }

  const runTask3RealDataSearch = async (options: { makePrimary?: boolean } = {}): Promise<boolean> => {
    const cleanQuery = query.trim()
    if (!cleanQuery) return false
    const runId = task3RunRef.current + 1
    task3RunRef.current = runId
    setTask3Search((current) => ({ ...current, status: 'running', message: '正在查找真实买家 → 核验公司资料 → 补全联系人 → 去重评分' }))
    try {
      const result = await createSearchLeadJob({
        query: cleanQuery,
        limit: 20,
      }, task3ApiConfig)
      if (!result.ok) {
        throw new Error(result.error?.message || '真实数据搜索未完成')
      }
      const rows = Array.isArray(result.results)
        ? result.results.map(task3SearchResultToDisplayResult)
        : []
      if (task3RunRef.current !== runId) return false
      const job = result.job && typeof result.job === 'object' ? result.job as { id?: string; cacheState?: string } : {}
      setTask3Search((current) => ({
        status: 'done',
        results: rows,
        savedIds: current.savedIds,
        jobId: job.id,
        message: `${rows.length} 条结果 · ${job.cacheState === 'search_cache_hit' ? '命中缓存，未重复消耗外部调用' : '已完成数据检索与去重'}`,
      }))
      if (options.makePrimary && rows.length > 0) {
        setStrategy(task3DisplayResultsToSearchStrategy({ query: cleanQuery, results: rows }))
        setWorkflowRun(null)
        setSavedBuyerIds(new Set())
        setCampaignDraftBuyerIds(new Set())
        setUsageEstimate(null)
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

  const saveBuyerLocally = (id: string) => {
    if (!workflowRun) return
    saveBuyerToLeadPool({ run: workflowRun, buyerId: id })
    setSavedBuyerIds((current) => new Set([...current, id]))
  }

  const saveCampaignDraftLocally = (id: string) => {
    if (!workflowRun) return
    saveBuyerToLeadPool({ run: workflowRun, buyerId: id })
    saveBuyerCampaignHandoff({ run: workflowRun, buyerId: id })
    setSavedBuyerIds((current) => new Set([...current, id]))
    setCampaignDraftBuyerIds((current) => new Set([...current, id]))
  }

  const addBuyerToLeadPool = async (id: string) => {
    await prepareBuyerLeadVerification({
      buyerId: id,
      config: buyerApiConfig,
      onLocalSave: () => saveBuyerLocally(id),
    })
  }

  const createCampaignDraft = async (id: string) => {
    await prepareBuyerCampaignDraft({
      buyerId: id,
      config: buyerApiConfig,
      onLocalSave: () => saveCampaignDraftLocally(id),
    })
  }

  const createCampaignDraftFromList = async (id: string) => {
    await createCampaignDraft(id)
    navigate('/campaigns')
  }

  const addResultToLeadPool = async (id: string) => {
    if (task3Primary) {
      const row = task3Search.results.find((item) => item.id === id)
      if (row) await addTask3ResultToLeadPool(row)
      return
    }
    await addBuyerToLeadPool(id)
  }

  const createResultCampaignDraft = async (id: string) => {
    if (task3Primary) {
      const row = task3Search.results.find((item) => item.id === id)
      if (row) await addTask3ResultToLeadPool(row)
      navigate('/campaigns')
      return
    }
    await createCampaignDraftFromList(id)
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
        description="猎影 Agent 调度买家信号、企业核验、联系人补全与触达建议 · 累计发现 12,847 家"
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
              usageEstimate={usageEstimate}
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
          {!task3Primary && <BuyerWorkflowStatusStrip steps={workflowSteps} />}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            className="mt-4 grid items-start gap-4 xl:grid-cols-12"
          >
            <SectionCard
              className="xl:col-span-5"
              title="结果分布"
              description={`${activeStrategy.region} · ${task3Primary ? '真实数据闭环' : workflowRun ? '演示买家情报' : '扫描 218 家'} · 命中 ${results.length} 家高匹配`}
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
                savedBuyerIds={task3Primary ? task3Search.savedIds : savedBuyerIds}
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

function getStoredSavedBuyerIds(run: DemoBuyerSearchRun): Set<string> {
  const runIds = new Set(run.results.map((buyer) => buyer.id ?? buyer.name))
  return new Set(
    getSavedBuyerLeads()
      .map((lead) => lead.buyer.id ?? lead.buyer.name)
      .filter((id) => runIds.has(id)),
  )
}

function getStoredCampaignDraftBuyerIds(run: DemoBuyerSearchRun): Set<string> {
  const runIds = new Set(run.results.map((buyer) => buyer.id ?? buyer.name))
  return new Set(
    getBuyerCampaignHandoffs()
      .map((handoff) => handoff.buyer.id ?? handoff.buyer.name)
      .filter((id) => runIds.has(id)),
  )
}
