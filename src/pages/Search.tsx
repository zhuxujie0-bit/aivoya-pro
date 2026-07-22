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

type Phase = 'idle' | 'strategy' | 'searching' | 'done'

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
  const inputRef = useRef<HTMLInputElement>(null)
  const buyerApiConfig = useMemo(() => ({
    apiBaseUrl: resolveConnectedBuyerApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
  }), [])

  const results = useMemo(() => {
    if (workflowRun) return buyerRunToCustomers(workflowRun)
    if (!strategy) return []
    return strategy.resultIds
      .map((id) => CUSTOMERS.find((c) => c.id === id))
      .filter((c): c is (typeof CUSTOMERS)[number] => Boolean(c))
  }, [strategy, workflowRun])

  const resultProfiles = useMemo(
    () => (workflowRun ? buyerRunToResultProfiles(workflowRun) : undefined),
    [workflowRun],
  )
  const buyerDossiers = useMemo(
    () => (workflowRun ? buyerRunToDossiers(workflowRun) : undefined),
    [workflowRun],
  )
  const workflowSteps = useMemo(
    () => (workflowRun ? buyerRunToWorkflowSteps({ run: workflowRun, savedBuyerIds, campaignDraftBuyerIds }) : []),
    [campaignDraftBuyerIds, savedBuyerIds, workflowRun],
  )

  const drawerCustomer = useMemo(
    () => results.find((c) => c.id === drawerId) ?? CUSTOMERS.find((c) => c.id === drawerId) ?? null,
    [drawerId, results],
  )

  const generate = async () => {
    if (query.trim().length === 0 || isGenerating) return
    setIsGenerating(true)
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
          description: `${estimate.estimate.providerId} · ${estimate.estimate.credits} credits · 正在通过后端桥接预取结果`,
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
          description: result.warning,
        })
      }
    } catch (error) {
      toast.error('搜索策略生成失败', {
        description: error instanceof Error ? error.message : '请检查后端连接或稍后重试',
      })
    } finally {
      setIsGenerating(false)
    }
  }
  const newSearch = () => {
    setPhase('idle')
    setStrategy(null)
    setWorkflowRun(null)
    setSavedBuyerIds(new Set())
    setCampaignDraftBuyerIds(new Set())
    setUsageEstimate(null)
    window.setTimeout(() => inputRef.current?.focus(), 80)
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
        description="猎影 Agent 调度 ImportYeti 买家情报 / Google / Apollo / LinkedIn 四源发现 · 累计发现 12,847 家"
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
        {phase === 'strategy' && strategy && (
          <div className="mt-4" key="strategy">
            <StrategyCard
              strategy={strategy}
              usageEstimate={usageEstimate}
              onStart={() => setPhase('searching')}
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
            onComplete={() => setPhase('done')}
            onCancel={() => setPhase('strategy')}
          />
        )}
      </AnimatePresence>

      {/* Section 4 — 结果区：地图 + 可解释列表（5:7） */}
      {phase === 'done' && strategy && (
        <>
          <BuyerWorkflowStatusStrip steps={workflowSteps} />
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            className="mt-4 grid items-start gap-4 xl:grid-cols-12"
          >
            <SectionCard
              className="xl:col-span-5"
              title="结果分布"
              description={`${strategy.region} · ${workflowRun ? 'ImportYeti 演示情报' : '扫描 218 家'} · 命中 ${results.length} 家高匹配`}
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
                savedBuyerIds={savedBuyerIds}
                campaignDraftBuyerIds={campaignDraftBuyerIds}
                onAddLead={addBuyerToLeadPool}
                onCreateCampaignDraft={createCampaignDraftFromList}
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
        onAddLead={addBuyerToLeadPool}
        onCreateCampaignDraft={createCampaignDraft}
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
