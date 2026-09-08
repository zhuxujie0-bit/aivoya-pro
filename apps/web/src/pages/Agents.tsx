import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Download, Workflow } from 'lucide-react'
import { toast } from 'sonner'
import type { AgentKey } from '@/data/mock'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { StatusBar } from '@/components/pages/agents/StatusBar'
import { OrchestrationCanvas } from '@/components/pages/agents/OrchestrationCanvas'
import { AgentGrid } from '@/components/pages/agents/AgentGrid'
import { TaskLog } from '@/components/pages/agents/TaskLog'
import { ReviewQueue } from '@/components/pages/agents/ReviewQueue'
import { AgentDrawer } from '@/components/pages/agents/AgentDrawer'
import { type ReviewItem, type ReviewState } from '@/components/pages/agents/data'
import {
  approveCampaignReview,
  listCampaignReviews,
  listCampaigns,
  rejectCampaignReview,
  type ReviewItemDto,
} from '@/lib/campaigns/client'
import { getGrowthRunAgentStats, listGrowthRuns, type GrowthRunAgentStatsResponse, type GrowthRunRecord } from '@/lib/products/client'
import type { GrowthRunTaskItem } from '@/components/pages/agents/TaskLog'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]
const GROWTH_RUN_POLL_INTERVAL_MS = 30_000

function scrollToReview() {
  document.getElementById('review')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** 将后端活动审核项映射为审核队列既有的 ReviewItem 形状（归类为「内容外发」）。 */
function mapReviewDtoToItem(dto: ReviewItemDto): ReviewItem {
  const company = dto.leadCompany?.trim()
  const title = company ? `${dto.campaignName} · ${company}` : dto.campaignName
  return {
    id: dto.messageId,
    type: 'content',
    title,
    submittedBy: 'zhibi',
    submittedAt: formatSubmittedAt(dto.createdAt),
    preview: { subject: dto.subject || undefined, body: dto.body },
    compliance: { level: 'pass', text: originalText('合规预检通过 · 待人工授权后外发') },
    impact: company ? `${originalText('将发送至 ')}${company}${originalText(' 的联系人')}` : originalText('待人工授权后进入发送队列'),
    presentation: {
      submittedAtIso: dto.createdAt,
      submittedAtDiffMinutes: relativeMinutes(dto.createdAt),
      complianceKey: 'agents.reviewCompliancePassed',
      impactKind: company ? 'company' : 'queue',
      impactCompany: company,
    },
  }
}

function formatSubmittedAt(iso: string): string {
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return iso
  const diffMin = Math.round((Date.now() - ts) / 60000)
  if (diffMin < 1) return originalText('刚刚')
  if (diffMin < 60) return `${diffMin}${originalText(' 分钟前')}`
  const diffHr = Math.round(diffMin / 60)
  if (diffHr < 24) return `${diffHr}${originalText(' 小时前')}`
  return new Date(ts).toLocaleDateString('zh-CN')
}

function relativeMinutes(iso: string): number | undefined {
  const timestamp = Date.parse(iso)
  return Number.isNaN(timestamp) ? undefined : Math.round((Date.now() - timestamp) / 60_000)
}

/** AI Agent 编排中心（agents.md：编排画布 / 状态网格 / 实时日志 / 审核队列 / 详情 Drawer） */
export default function Agents() {
  const { t } = useLanguage()
  const [drawerAgent, setDrawerAgent] = useState<AgentKey | null>(null)
  const [takeover, setTakeover] = useState<Record<AgentKey, boolean>>({
    xiwei: false, guanlan: false, lieying: false, zhiyin: false,
    zhibi: false, shouheng: false, feishu: false, fupan: false,
  })
  const [growthRun, setGrowthRun] = useState<GrowthRunRecord | null>(null)
  const [growthRuns, setGrowthRuns] = useState<readonly GrowthRunRecord[]>([])
  const [growthRunLoading, setGrowthRunLoading] = useState(true)
  const [growthRunError, setGrowthRunError] = useState(false)
  const [agentStats, setAgentStats] = useState<GrowthRunAgentStatsResponse | null>(null)
  const [agentStatsLoading, setAgentStatsLoading] = useState(true)
  const [agentStatsError, setAgentStatsError] = useState(false)

  // 增长闭环使用 growth-run 历史接口，和 canonical agent_runs 保持独立；无论当前是否有运行都固定轮询。
  useEffect(() => {
    let cancelled = false
    let timer: number | undefined
    let latestRun: GrowthRunRecord | null = null

    const scheduleNextPoll = () => {
      timer = window.setTimeout(() => {
        timer = undefined
        void loadLatestRun()
      }, GROWTH_RUN_POLL_INTERVAL_MS)
    }

    const loadLatestRun = async () => {
      try {
        const result = await listGrowthRuns()
        if (cancelled) return
        latestRun = result.runs[0] ?? null
        setGrowthRuns(result.runs)
        setGrowthRun(latestRun)
        setGrowthRunLoading(false)
        setGrowthRunError(false)
        scheduleNextPoll()
      } catch {
        if (cancelled) return
        setGrowthRunLoading(false)
        setGrowthRunError(true)
        scheduleNextPoll()
      }
    }

    void loadLatestRun()
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let timer: number | undefined

    const scheduleNextPoll = () => {
      timer = window.setTimeout(() => {
        timer = undefined
        void loadStats()
      }, GROWTH_RUN_POLL_INTERVAL_MS)
    }

    const loadStats = async () => {
      try {
        const result = await getGrowthRunAgentStats()
        if (cancelled) return
        setAgentStats(result)
        setAgentStatsLoading(false)
        setAgentStatsError(false)
        scheduleNextPoll()
      } catch {
        if (cancelled) return
        setAgentStatsLoading(false)
        setAgentStatsError(true)
        // 保留上一拍真实数据，但继续让界面明确呈现本次请求失败。
        scheduleNextPoll()
      }
    }

    void loadStats()
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [])

  const growthRunSteps = useMemo<readonly GrowthRunTaskItem[]>(() => {
    const steps = growthRuns.flatMap((run) => run.steps.map((step) => ({
      id: `${run.id}:${step.agentKey}`,
      agentKey: step.agentKey,
      status: step.status,
      summary: step.summary,
      startedAt: step.startedAt,
      finishedAt: step.finishedAt,
    })))
    return steps
      .sort((a, b) => {
        const aTime = a.finishedAt ? Date.parse(a.finishedAt) : Number.NEGATIVE_INFINITY
        const bTime = b.finishedAt ? Date.parse(b.finishedAt) : Number.NEGATIVE_INFINITY
        return bTime - aTime
      })
      .slice(0, 20)
  }, [growthRuns])
  const [realItems, setRealItems] = useState<ReviewItem[]>([])
  const realItemIds = useMemo(() => new Set(realItems.map((i) => i.id)), [realItems])
  const [reviewStates, setReviewStates] = useState<Record<string, ReviewState>>(() => ({}))

  // Only REAL campaign review items (per-lead pending-approval messages). No mock filler — an empty
  // queue correctly shows the "全部内容已处理" state instead of demo clutter.
  const items = useMemo<readonly ReviewItem[]>(() => realItems, [realItems])

  // 加载真实活动审核项：先取活动列表，再并发拉取各活动的待审核内容。
  const loadedRef = useRef(false)
  useEffect(() => {
    if (loadedRef.current) return
    loadedRef.current = true
    let cancelled = false
    ;(async () => {
      try {
        const res = await listCampaigns()
        if (cancelled || !res.ok || !res.campaigns?.length) return
        const reviewLists = await Promise.all(
          res.campaigns.map((c) =>
            listCampaignReviews(c.id).then((r) => (r.ok ? r.items ?? [] : [])).catch(() => [] as ReviewItemDto[])),
        )
        if (cancelled) return
        const dtos = reviewLists.flat()
        if (!dtos.length) return
        const mapped = dtos.map(mapReviewDtoToItem)
        setRealItems(mapped)
        setReviewStates((prev) => {
          const next = { ...prev }
          for (const item of mapped) if (!(item.id in next)) next[item.id] = 'pending'
          return next
        })
      } catch {
        // 静默降级：保留 mock 兜底项。
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const pendingCount = useMemo(
    () => items.filter((i) => reviewStates[i.id] === 'pending').length,
    [items, reviewStates],
  )

  const resolveReview = (id: string, state: ReviewState) =>
    setReviewStates((prev) => ({ ...prev, [id]: state }))

  // 真实项落库：调用后端接口，成功后由 ReviewQueue 从列表移除。
  const resolveRealReview = async (id: string, action: 'approve' | 'reject'): Promise<boolean> => {
    const res = action === 'approve' ? await approveCampaignReview(id) : await rejectCampaignReview(id)
    return res.ok === true
  }

  const setAgentTakeover = (agent: AgentKey, value: boolean) =>
    setTakeover((prev) => ({ ...prev, [agent]: value }))

  return (
    <div>
      <PageHeader
        title={t('agents.title')}
        description={t('agents.description')}
        actions={
          <>
            <Button
              variant="outline"
              className="border-sand-300"
              onClick={() =>
                toast.success(t('agents.exportLogCreated'), { description: t('agents.exportLogDestination') })
              }
            >
              <Download size={14} />
              {t('agents.exportRunLogs')}
            </Button>
            <Button
              className="bg-pine-800 text-white hover:bg-pine-700"
              onClick={() =>
                toast.success(t('agents.canvasReady'), { description: t('agents.canvasReadyDescription') })
              }
            >
              <Workflow size={14} />
              {t('agents.orchestrateNewWorkflow')}
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-4">
        <StatusBar
          runningCount={agentStats?.running ?? null}
          today={agentStats?.today ?? null}
          pendingCount={pendingCount}
          onGoReview={scrollToReview}
          loading={agentStatsLoading}
          error={agentStatsError}
        />

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.1, ease: EASE }}
        >
          <OrchestrationCanvas
            onSelect={setDrawerAgent}
            takeover={takeover}
            pendingCount={pendingCount}
            run={growthRun}
            runLoading={growthRunLoading}
            runError={growthRunError}
          />
        </motion.div>

        <AgentGrid
          onSelect={setDrawerAgent}
          takeover={takeover}
          stats={agentStats?.agents ?? []}
          loading={agentStatsLoading}
          error={agentStatsError}
        />

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.15 }}
          transition={{ duration: 0.5, ease: EASE }}
        >
          <TaskLog
            items={growthRunSteps}
            loading={growthRunLoading}
            error={growthRunError}
            stale={growthRunError && growthRunSteps.length > 0}
            onGoReview={scrollToReview}
          />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.1 }}
          transition={{ duration: 0.5, ease: EASE }}
        >
          <ReviewQueue
            items={items}
            states={reviewStates}
            onResolve={resolveReview}
            realItemIds={realItemIds}
            onRealResolve={resolveRealReview}
          />
        </motion.div>
      </div>

      <AgentDrawer
        agent={drawerAgent}
        onClose={() => setDrawerAgent(null)}
        takeover={takeover}
        onTakeover={setAgentTakeover}
        stats={agentStats?.agents ?? []}
        recent={growthRunSteps}
        statsLoading={agentStatsLoading}
        statsError={agentStatsError}
        recentLoading={growthRunLoading}
        recentError={growthRunError}
      />
      <Toaster position="top-right" duration={4000} />
    </div>
  )
}
