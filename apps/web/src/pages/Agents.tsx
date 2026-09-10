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
  CAMPAIGN_REVIEWS_CHANGED_EVENT,
  listCampaignReviews,
  listCampaigns,
  rejectCampaignReview,
  type ReviewItemDto,
} from '@/lib/campaigns/client'
import { listGrowthRuns, type GrowthRunAgentStatsResponse, type GrowthRunRecord } from '@/lib/products/client'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'
import { useAgentRunsPolling } from '@/lib/agent-runs/use-agent-runs'
import { toLatestRunByKind, toTaskLogItems, type AgentTaskLogItem } from '@/components/pages/agents/agent-run-helpers'
import { RelatedJobsPanel } from '@/components/pages/agents/RelatedJobsPanel'
import { useRelatedJobsPolling } from '@/lib/jobs/use-related-jobs'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]
const GROWTH_RUN_POLL_INTERVAL_MS = 30_000
const REVIEW_POLL_INTERVAL_MS = 15_000
const REVIEW_FETCH_CONCURRENCY = 4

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

async function loadReviewItems(signal: AbortSignal): Promise<ReviewItem[]> {
  const campaigns = await listCampaigns({ signal })
  if (!campaigns.ok) throw new Error('campaign_list_failed')
  const candidates = campaigns.campaigns.filter((campaign) => campaign.pendingReviewCount !== 0)
  const pages: ReviewItemDto[][] = Array.from({ length: candidates.length }, () => [])
  let cursor = 0
  const workers = Array.from({ length: Math.min(REVIEW_FETCH_CONCURRENCY, candidates.length) }, async () => {
    while (cursor < candidates.length) {
      const index = cursor
      cursor += 1
      const page = await listCampaignReviews(candidates[index]!.id, { signal })
      if (!page.ok) throw new Error('campaign_reviews_failed')
      pages[index] = page.items ?? []
    }
  })
  await Promise.all(workers)
  const deduped = new Map<string, ReviewItemDto>()
  for (const dto of pages.flat()) if (!deduped.has(dto.messageId)) deduped.set(dto.messageId, dto)
  return [...deduped.values()].map(mapReviewDtoToItem)
}

/** AI Agent 编排中心（agents.md：编排画布 / 状态网格 / 实时日志 / 审核队列 / 详情 Drawer） */
export default function Agents() {
  const { t } = useLanguage()
  const [drawerAgent, setDrawerAgent] = useState<AgentKey | null>(null)
  const [takeover] = useState<Record<AgentKey, boolean>>({
    xiwei: false, guanlan: false, lieying: false, zhiyin: false,
    zhibi: false, shouheng: false, feishu: false, fupan: false,
  })
  const [growthRun, setGrowthRun] = useState<GrowthRunRecord | null>(null)
  const [growthRunLoading, setGrowthRunLoading] = useState(true)
  const [growthRunError, setGrowthRunError] = useState(false)
  const agentRuns = useAgentRunsPolling({ includeRecent: true, recentLimit: 40 })
  const relatedJobs = useRelatedJobsPolling(50)

  // 编排画布继续使用 growth-run 的产品链路；Agent 状态网格/任务流使用下方 canonical agent-runs 读模型。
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

  const canonicalRecent = useMemo(() => toTaskLogItems(agentRuns.recent), [agentRuns.recent])
  const canonicalStats = useMemo<GrowthRunAgentStatsResponse['agents']>(() => {
    if (!agentRuns.summary) return []
    const latestByKind = toLatestRunByKind(agentRuns.recent)
    return agentRuns.summary.byKind.map((item) => {
      const latest = latestByKind[item.kind]
      return {
        agentKey: item.kind,
        running: item.running,
        succeededLast24Hours: item.succeededLast24Hours,
        failedLast24Hours: item.failedLast24Hours,
        latest: latest ? {
          status: latest.status === 'RUNNING' ? 'running' : latest.status === 'SUCCEEDED' ? 'done' : 'failed',
          summary: latest.summary,
          finishedAt: latest.status === 'RUNNING' ? null : latest.updatedAt,
        } : null,
      }
    })
  }, [agentRuns.recent, agentRuns.summary])
  const [realItems, setRealItems] = useState<ReviewItem[]>([])
  const realItemIds = useMemo(() => new Set(realItems.map((i) => i.id)), [realItems])
  const [reviewStates, setReviewStates] = useState<Record<string, ReviewState>>(() => ({}))
  const [reviewLoading, setReviewLoading] = useState(true)
  const [reviewError, setReviewError] = useState(false)
  const [reviewStale, setReviewStale] = useState(false)
  const [reviewRefreshNonce, setReviewRefreshNonce] = useState(0)
  const reviewItemCountRef = useRef(0)
  const reviewHasLoadedRef = useRef(false)

  // Only REAL campaign review items (per-lead pending-approval messages). No mock filler — an empty
  // queue correctly shows the "全部内容已处理" state instead of demo clutter.
  const items = useMemo<readonly ReviewItem[]>(() => realItems, [realItems])

  useEffect(() => {
    let cancelled = false
    let timer: number | undefined
    let inFlight = false
    let refreshQueued = false
    const controller = new AbortController()
    const schedule = () => {
      timer = window.setTimeout(() => void load(), REVIEW_POLL_INTERVAL_MS)
    }
    const load = async () => {
      if (inFlight) {
        refreshQueued = true
        return
      }
      inFlight = true
      if (!reviewHasLoadedRef.current) setReviewLoading(true)
      try {
        const mapped = await loadReviewItems(controller.signal)
        if (cancelled) return
        setRealItems(mapped)
        reviewItemCountRef.current = mapped.length
        reviewHasLoadedRef.current = true
        setReviewStates(Object.fromEntries(mapped.map((item) => [item.id, 'pending' as const])))
        setReviewError(false)
        setReviewStale(false)
      } catch {
        if (!cancelled) {
          setReviewError(true)
          setReviewStale(reviewItemCountRef.current > 0)
        }
      } finally {
        if (!cancelled) {
          inFlight = false
          setReviewLoading(false)
          if (refreshQueued) {
            refreshQueued = false
            void load()
          } else {
            schedule()
          }
        }
      }
    }
    const refresh = () => {
      if (timer !== undefined) window.clearTimeout(timer)
      timer = undefined
      void load()
    }
    window.addEventListener(CAMPAIGN_REVIEWS_CHANGED_EVENT, refresh)
    void load()
    return () => {
      cancelled = true
      controller.abort()
      if (timer !== undefined) window.clearTimeout(timer)
      window.removeEventListener(CAMPAIGN_REVIEWS_CHANGED_EVENT, refresh)
    }
  }, [reviewRefreshNonce])

  const pendingCount = useMemo(
    () => items.filter((i) => reviewStates[i.id] === 'pending').length,
    [items, reviewStates],
  )

  const resolveReview = (id: string, state: ReviewState) =>
    setReviewStates((prev) => ({ ...prev, [id]: state }))

  // 真实项落库：调用后端接口，成功后由 ReviewQueue 从列表移除。
  const resolveRealReview = async (id: string, action: 'approve' | 'reject'): Promise<boolean> => {
    if (action === 'approve') {
      const res = await approveCampaignReview(id)
      if (res.ok && res.status === 'queued') toast.info(t('campaigns.emailQueued'), { description: t('campaigns.emailQueuedDescription') })
      else if (res.ok && res.sent === false) { toast.error(t('campaigns.firstEmailNotSent')); return false }
      return res.ok === true
    }
    const res = await rejectCampaignReview(id)
    return res.ok === true
  }

  const exportRunLogs = () => {
    if (canonicalRecent.length === 0) {
      toast.info(t('cx-observability.noLogsToExport'))
      return
    }
    const payload = canonicalRecent.map((run: AgentTaskLogItem) => ({
      id: run.id,
      agent: run.agentKey,
      status: run.status,
      summary: run.summary,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
    }))
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = t('cx-observability.agentLogFilename')
    anchor.click()
    URL.revokeObjectURL(url)
    toast.success(t('cx-observability.logsExported'))
  }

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
              onClick={exportRunLogs}
            >
              <Download size={14} />
              {t('agents.exportRunLogs')}
            </Button>
            <Button
              className="bg-pine-800 text-white hover:bg-pine-700"
              onClick={() => toast.info(t('cx-observability.orchestrationUnavailable'), { description: t('cx-observability.orchestrationUnavailableDescription') })}
            >
              <Workflow size={14} />
              {t('agents.orchestrateNewWorkflow')}
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-4">
        <StatusBar
          runningCount={agentRuns.summary?.statusCounts.RUNNING ?? null}
          today={agentRuns.summary?.today ?? null}
          pendingCount={pendingCount}
          onGoReview={scrollToReview}
          loading={agentRuns.loading}
          error={agentRuns.error}
        />

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.08, ease: EASE }}
        >
          <RelatedJobsPanel
            jobs={relatedJobs.jobs}
            loading={relatedJobs.loading}
            error={relatedJobs.error}
            stale={relatedJobs.stale}
          />
        </motion.div>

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
          stats={canonicalStats}
          loading={agentRuns.loading}
          error={agentRuns.error}
        />

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.15 }}
          transition={{ duration: 0.5, ease: EASE }}
        >
          <TaskLog
            items={canonicalRecent}
            loading={agentRuns.loading}
            error={agentRuns.error}
            stale={agentRuns.stale}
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
            loading={reviewLoading}
            error={reviewError}
            stale={reviewStale}
            onRetry={() => setReviewRefreshNonce((value) => value + 1)}
          />
        </motion.div>
      </div>

      <AgentDrawer
        agent={drawerAgent}
        onClose={() => setDrawerAgent(null)}
        takeover={takeover}
        stats={canonicalStats}
        recent={canonicalRecent}
        statsLoading={agentRuns.loading}
        statsError={agentRuns.error}
        recentLoading={agentRuns.loading}
        recentError={agentRuns.error}
      />
      <Toaster position="top-right" duration={4000} />
    </div>
  )
}
