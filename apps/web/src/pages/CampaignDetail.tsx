import { localErrorMessage } from '@/i18n/local-error'
/**
 * 多渠道触达 · 活动详情（campaigns.md 视图 B，/campaigns/:id）。
 * B0 详情头 / B1 效果指标 + 30 天趋势 / B3 发送节奏 / B4 受众与发送日志。
 * 数据来自后端 getCampaign(id)：真实 name/status、指标卡（已触达 / 打开率 / 回复率 / 退信率）、
 * 发送节奏（CampaignStep）与受众列表（CampaignAudience）。开信追踪未接入 → 打开率显示「—」。
 */
import { useEffect, useState, useLayoutEffect, useRef } from 'react'
import { useNavigate, useParams } from 'react-router'
import { motion } from 'framer-motion'
import { ArrowRight, CalendarClock, Check, ChevronRight, Loader2, MailOpen, Pause, Pencil, Play, RefreshCw, Reply, ShieldCheck, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { SectionCard, StatCard } from '@/components/shared'
import { ChannelIcon } from '@/components/shared'
import { cn } from '@/lib/utils'
import type { ChannelKey } from '@/data/mock'
import { CHANNEL_MAP } from '@/data/mock'
import { CampaignStatusBadge } from '@/components/pages/campaigns/bits'
import { RhythmTimeline } from '@/components/pages/campaigns/RhythmTimeline'
import { CampaignPacingSettings } from '@/components/pages/campaigns/CampaignPacingSettings'
import type { CampaignCardStatus, RhythmStep } from '@/components/pages/campaigns/data'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'
import {
  getCampaign,
  approveCampaignReview,
  materializeCampaign,
  startCampaign,
  updateCampaignSteps,
  updateCampaignStatus,
  type AudienceMemberDto,
  type CampaignDto,
  type CampaignMetricsDto,
  type CampaignExecutionDto,
  type CampaignTrendPointDto,
  type CampaignStatus,
  type CampaignStepDto,
  type ReviewItemDto,
  type CampaignStartBlockerDto,
} from '@/lib/campaigns/client'

/* DTO status(draft|running|paused|done) → 徽章样式枚举(active|review|done|paused) */
const STATUS_BADGE: Record<CampaignStatus, CampaignCardStatus> = {
  running: 'active',
  draft: 'review',
  paused: 'paused',
  done: 'done',
}

function toStatusBadge(status: CampaignStatus): CampaignCardStatus {
  return Object.hasOwn(STATUS_BADGE, status) ? STATUS_BADGE[status] : 'review'
}

/* 有效渠道映射到图标枚举（后端 channel 默认 email） */
function toChannelKey(channel: string): ChannelKey {
  return (['email', 'linkedin', 'whatsapp', 'landing'] as const).includes(channel as ChannelKey)
    ? (channel as ChannelKey)
    : 'email'
}

function formatCreatedAt(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** CampaignStepDto[] → RhythmTimeline 用的 RhythmStep[]（waitDays = 与上一节点的 dayOffset 差）。 */
function toRhythmSteps(steps: readonly CampaignStepDto[], t: (key: TranslationKey, vars?: Record<string, string | number>) => string): RhythmStep[] {
  return steps.map((step, i) => ({
    day: `D${step.dayOffset}`,
    waitDays: i === 0 ? 0 : Math.max(1, step.dayOffset - (steps[i - 1]?.dayOffset ?? 0)),
    channel: toChannelKey(step.channel),
    label: step.subject || t('campaigns.nodeNumber', { number: step.position + 1 }),
    done: false,
  }))
}

/** 将 '17.8%' 解析为 spark/StatCard 用的数值；无值返回 null */
function parseRate(rate: string | null): number | null {
  if (rate == null) return null
  const n = Number.parseFloat(rate)
  return Number.isFinite(n) ? n : null
}

/* 30 天趋势 tooltip（design.md §8：深底 pine-950 + 白字 + 色点图例） */
function TrendTooltip({ active, payload, label }: { active?: boolean; payload?: readonly { name: string; value: number; color: string }[]; label?: string }) {
  const { t } = useLanguage()
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-md bg-pine-950 px-3 py-2 text-caption text-white shadow-overlay">
      <p className="mb-1 font-mono text-[11px] text-pine-200">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: p.color }} />
          {t('campaigns.tooltipValue', { name: p.name, value: p.value })}
        </p>
      ))}
    </div>
  )
}

export default function CampaignDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])

  const [loading, setLoading] = useState(Boolean(id))
  const [notFound, setNotFound] = useState(!id)
  const [campaign, setCampaign] = useState<CampaignDto | null>(null)
  const [steps, setSteps] = useState<CampaignStepDto[]>([])
  const [audience, setAudience] = useState<AudienceMemberDto[]>([])
  const [metrics, setMetrics] = useState<CampaignMetricsDto | null>(null)
  const [trend, setTrend] = useState<CampaignTrendPointDto[]>([])
  const [execution, setExecution] = useState<CampaignExecutionDto | null>(null)
  const [reviews, setReviews] = useState<ReviewItemDto[]>([])
  const [startBlockers, setStartBlockers] = useState<CampaignStartBlockerDto[]>([])
  const [reviewPending, setReviewPending] = useState<string | null>(null)
  const [startPending, setStartPending] = useState(false)
  const [materializePending, setMaterializePending] = useState(false)
  const [senderEmail, setSenderEmail] = useState('')
  const [statusPending, setStatusPending] = useState(false)
  // 发送节奏编辑态：editingSteps 为草稿副本，保存/取消前不写回 steps。
  const [editingRhythm, setEditingRhythm] = useState(false)
  const [rhythmDraft, setRhythmDraft] = useState<CampaignStepDto[]>([])
  const [rhythmSaving, setRhythmSaving] = useState(false)

  const notify = (msg: string) => toast.success(msg)

  useEffect(() => {
    if (!id) {
      return
    }
    let alive = true
    const controller = new AbortController()
    getCampaign(id, { signal: controller.signal })
      .then((res) => {
        if (!alive) return
        if (!res.ok || !res.campaign) {
          setNotFound(true)
          return
        }
        setCampaign(res.campaign)
        setSteps(res.steps ?? [])
        setAudience(res.audience ?? [])
        setMetrics(res.metrics ?? null)
        setTrend(res.trend ?? [])
        setExecution(res.execution ?? null)
        setReviews(res.reviews ?? [])
        setSenderEmail(res.sender?.email ?? '')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
      controller.abort()
    }
  }, [id])

  async function changeStatus(next: Extract<CampaignStatus, 'paused' | 'running'>) {
    if (!id || statusPending) return
    setStatusPending(true)
    const res = await updateCampaignStatus(id, next)
    setStatusPending(false)
    if (!res.ok || !res.campaign) {
      toast.error(localErrorMessage(res.error, tRef.current) ?? tRef.current('campaigns.statusUpdateFailed'))
      return
    }
    setCampaign(res.campaign)
    notify(tRef.current(next === 'paused' ? 'campaigns.pausedNotification' : 'campaigns.resumedNotification'))
  }

  async function approveReview(messageId: string) {
    if (reviewPending) return
    setReviewPending(messageId)
    const res = await approveCampaignReview(messageId)
    setReviewPending(null)
    if (!res.ok) {
      toast.error(res.error?.message ?? t('cx-campaigns.approvalFailed'))
      return
    }
    setReviews((current) => current.map((item) => item.messageId === messageId ? { ...item, status: 'approved' } : item))
    setCampaign((current) => current ? { ...current, pendingReviewCount: Math.max(0, (current.pendingReviewCount ?? 0) - 1) } : current)
    toast.success(t('cx-campaigns.approvedNotSent'), { description: t('cx-campaigns.approvedThenStart') })
  }

  async function startDraftCampaign() {
    if (!id || startPending) return
    if (!window.confirm(t('cx-campaigns.startConfirmation', { sender: senderEmail || t('cx-campaigns.connectedSender'), count: audience.length }))) return
    setStartPending(true)
    const res = await startCampaign(id)
    setStartPending(false)
    if (!res.ok || !res.campaign) {
      const blockers = res.blockers ?? []
      setStartBlockers(blockers)
      toast.error(res.error?.message ?? t('cx-campaigns.notReadyToStart'))
      return
    }
    setCampaign(res.campaign)
    setReviews((current) => current.map((item) => item.status === 'approved' ? { ...item, status: 'scheduled' } : item))
    setStartBlockers([])
    toast.success(t('cx-campaigns.campaignStarted'), { description: t('cx-campaigns.jobsScheduled', { count: res.scheduled }) })
  }

  async function retryMaterialization() {
    if (!id || materializePending) return
    setMaterializePending(true)
    const retry = await materializeCampaign(id)
    if (!retry.ok) {
      setMaterializePending(false)
      toast.error(retry.error?.message ?? t('cx-campaigns.materializationRetryFailed'))
      return
    }
    const refreshed = await getCampaign(id)
    setMaterializePending(false)
    if (!refreshed.ok || !refreshed.campaign) {
      toast.error(t('cx-campaigns.materializationRefreshFailed'))
      return
    }
    setCampaign(refreshed.campaign)
    setSteps(refreshed.steps ?? [])
    setAudience(refreshed.audience ?? [])
    setMetrics(refreshed.metrics ?? null)
    setTrend(refreshed.trend ?? [])
    setExecution(refreshed.execution ?? null)
    setReviews(refreshed.reviews ?? [])
    setSenderEmail(refreshed.sender?.email ?? '')
    toast.success(t('cx-campaigns.materializationRecovered'))
  }

  function startEditRhythm() {
    // 深拷贝当前 steps 为草稿，编辑不影响展示直到保存。
    setRhythmDraft(steps.map((s) => ({ ...s })))
    setEditingRhythm(true)
  }

  function cancelEditRhythm() {
    setEditingRhythm(false)
    setRhythmDraft([])
  }

  function patchDraft(index: number, patch: Partial<Pick<CampaignStepDto, 'subject' | 'body' | 'dayOffset' | 'channel'>>) {
    setRhythmDraft((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)))
  }

  /** 删掉一个节点并把其后节点的间隔原样平移，避免删完出现负的或重复的天数。 */
  function removeDraftStep(index: number) {
    setRhythmDraft((prev) => {
      if (prev.length <= 1) return prev
      const gaps = prev.map((step, i) => (i === 0 ? 0 : Math.max(1, step.dayOffset - (prev[i - 1]?.dayOffset ?? 0))))
      const kept = prev.filter((_, i) => i !== index)
      const keptGaps = gaps.filter((_, i) => i !== index)
      let offset = 0
      return kept.map((step, i) => {
        if (i > 0) offset += keptGaps[i] ?? 1
        return { ...step, position: i, dayOffset: offset }
      })
    })
  }

  async function saveRhythm() {
    if (!id || rhythmSaving) return
    // 正文不可为空（与后端校验一致）。
    if (rhythmDraft.some((s) => !s.body.trim())) {
      toast.error(tRef.current('campaigns.bodyRequired'))
      return
    }
    setRhythmSaving(true)
    const res = await updateCampaignSteps(id, rhythmDraft)
    setRhythmSaving(false)
    if (!res.ok) {
      // main 上 updateCampaignSteps 会额外返回 localErrorKey；本分支的 client 没有那个
      // 返回值，所以走 localErrorMessage 这条同样已本地化的路径。
      toast.error(localErrorMessage(res.error, tRef.current) ?? tRef.current('campaigns.rhythmSaveFailed'))
      return
    }
    // 用后端回传的最新序列刷新展示。
    if (res.steps) setSteps(res.steps)
    if (res.campaign) setCampaign(res.campaign)
    if (res.metrics) setMetrics(res.metrics)
    if (res.trend) setTrend(res.trend)
    if (res.execution) setExecution(res.execution)
    setEditingRhythm(false)
    setRhythmDraft([])
    // 保存成功不等于能发。执行器报告不可执行时必须说出来，否则用户以为已经排上了。
    // 语言取 tRef.current：这是异步回调，期间可能已经切过语言。
    if (res.execution?.executable === false) {
      toast.warning(tRef.current('cx-campaigns.rhythmSavedCannotStart'), {
        description: res.execution.blockers[0]?.message,
      })
    } else {
      notify(tRef.current('campaigns.rhythmUpdated'))
    }
  }

  if (loading) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-3 text-sand-500">
        <Loader2 size={28} className="animate-spin text-pine-600" />
        <p className="text-caption">{t('campaigns.loadingDetail')}</p>
      </div>
    )
  }

  if (notFound || !campaign) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-3 text-center">
        <p className="text-h2 text-sand-800">{t('campaigns.notFound')}</p>
        <p className="text-caption text-sand-500">{t('campaigns.notFoundDescription')}</p>
        <Button variant="outline" className="cursor-pointer" onClick={() => navigate('/campaigns')}>
          {t('campaigns.backToList')}
        </Button>
      </div>
    )
  }

  const paused = campaign.status === 'paused'
  const draft = campaign.status === 'draft'
  const channelKey = toChannelKey(campaign.channel)
  const openRate = metrics?.openRate ?? campaign.metrics.openRate
  const replyRateNum = parseRate(campaign.metrics.replyRate)
  const bounceRateNum = parseRate(campaign.metrics.bounceRate)
  const reached = campaign.reached
  const audienceCount = metrics?.audienceCount ?? campaign.audienceCount
  // 有真实触达或回复才画曲线，否则显示「暂无外发数据」而不是空图。
  const trendHasActivity = trend.some((p) => p.reached > 0 || p.replied > 0)

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-4"
    >
      <Toaster position="top-right" />

      {/* B0 — 详情头 */}
      <div>
        <nav className="mb-2 flex items-center gap-1 text-caption text-sand-500">
          <button type="button" onClick={() => navigate('/campaigns')} className="cursor-pointer hover:text-pine-700 hover:underline">
            {t('campaigns.title')}
          </button>
          <ChevronRight size={12} />
          <span className="text-sand-700">{campaign.name}</span>
        </nav>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-h1 text-sand-900">{campaign.name}</h1>
              <CampaignStatusBadge status={toStatusBadge(campaign.status)} label={campaign.statusLabel} />
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-sand-600">
              <span>{t('campaigns.createdAt', { date: formatCreatedAt(campaign.createdAt) })}</span>
              <span className="text-sand-300">·</span>
              <span className="inline-flex items-center gap-1.5">
                <ChannelIcon channel={channelKey} size={14} />
                {t('campaigns.channelLabel', { channel: CHANNEL_MAP[channelKey].label })}
              </span>
              <span className="text-sand-300">·</span>
              <span className="inline-flex items-center gap-1">
                <CalendarClock size={12} className="text-sand-400" />
                {t('campaigns.audienceCompanies', { count: audienceCount })}
              </span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {draft ? <Button
              className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700"
              disabled={startPending || campaign.materialization?.status !== 'ready' || reviews.length === 0 || reviews.some((item) => item.status !== 'approved') || execution?.executable === false}
              onClick={startDraftCampaign}
            >
              {startPending ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <Play size={14} className="mr-1.5" />}
              {t('cx-campaigns.startAndSchedule')}
            </Button> : <Button
              variant="outline"
              className="cursor-pointer"
              disabled={statusPending || (paused && execution?.executable === false)}
              onClick={() => changeStatus(paused ? 'running' : 'paused')}
            >
              {statusPending
                ? <Loader2 size={14} className="mr-1.5 animate-spin" />
                : paused
                  ? <Play size={14} className="mr-1.5" />
                  : <Pause size={14} className="mr-1.5" />}
              {t(paused ? 'campaigns.resumeCampaign' : 'campaigns.pauseCampaign')}
            </Button>}
          </div>
        </div>
      </div>

      {execution?.executable === false ? (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-body-sm text-amber-900">
          <p className="font-medium">{t('cx-campaigns.currentRhythmNotExecutable')}</p>
          {execution.blockers.map((blocker) => <p key={blocker.code} className="mt-1 text-caption">{blocker.message}</p>)}
        </div>
      ) : null}

      {campaign.materialization?.status !== 'ready' ? (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-body-sm text-amber-900">
          <p className="font-medium">{t(campaign.materialization?.status === 'failed' ? 'cx-campaigns.materializationFailedTitle' : 'cx-campaigns.materializationPendingTitle')}</p>
          <p className="mt-1 text-caption">{t('cx-campaigns.materializationFailedDescription')}</p>
          {campaign.status === 'draft' ? (
            <Button variant="outline" size="sm" className="mt-3 cursor-pointer border-amber-400 bg-white" disabled={materializePending} onClick={retryMaterialization}>
              {materializePending ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <RefreshCw size={13} className="mr-1.5" />}
              {t('cx-campaigns.retryMaterialization')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {startBlockers.length > 0 ? (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-body-sm text-amber-900">
          <p className="font-medium">{t('cx-campaigns.notReadyToStart')}</p>
          {startBlockers.map((blocker) => <p key={blocker.code} className="mt-1 text-caption">{blocker.message}</p>)}
        </div>
      ) : null}

      <SectionCard title={t('cx-campaigns.reviewSectionTitle', { count: reviews.length })} description={t('cx-campaigns.reviewSectionDescription')}>
        <p className="mb-3 text-caption text-sand-600">{t('cx-campaigns.senderLabel', { sender: senderEmail || t('cx-campaigns.senderMissing') })}</p>
        {reviews.length === 0 ? <p className="text-caption text-sand-500">{t('cx-campaigns.noReviewContent')}</p> : (
          <div className="space-y-3">
            {reviews.map((item) => (
              <div key={item.messageId} className="rounded-lg border border-sand-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-body-sm font-semibold text-sand-900">{item.leadCompany || item.recipient || t('cx-campaigns.unknownRecipient')}</p>
                    <p className="mt-1 font-mono text-caption text-sand-600">{item.recipient || t('cx-campaigns.missingRecipientEmail')} · {CHANNEL_MAP[toChannelKey(item.channel)].label}</p>
                  </div>
                  <span className="rounded-full bg-sand-100 px-2 py-1 text-caption text-sand-700">
                    {item.status === 'pending-approval' ? t('cx-campaigns.statusPendingReview') : item.status === 'approved' ? t('cx-campaigns.approvedNotSent') : item.status === 'pending' || item.status === 'scheduled' ? t('cx-campaigns.statusScheduled') : item.status === 'sent' ? t('cx-campaigns.statusSent') : item.status === 'failed' ? t('cx-campaigns.statusFailed') : item.status}
                  </span>
                </div>
                <p className="mt-3 text-body-sm font-medium text-sand-900">{item.subject || t('cx-campaigns.noSubject')}</p>
                <p className="mt-1 whitespace-pre-wrap text-body-sm leading-6 text-sand-700">{item.body}</p>
                {item.status === 'pending-approval' ? <Button size="sm" className="mt-3 cursor-pointer bg-pine-800 text-white hover:bg-pine-700" disabled={reviewPending === item.messageId} onClick={() => approveReview(item.messageId)}>
                  {reviewPending === item.messageId ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <Check size={13} className="mr-1.5" />}
                  {t('cx-campaigns.approveContent')}
                </Button> : null}
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {/* B1 — 效果指标行 */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
        <StatCard label={t('campaigns.reached')} value={reached} icon={MailOpen} deltaLabel={t('campaigns.totalAudienceCompanies', { count: audienceCount })} />

        {/* 打开率：开信追踪未接入 → 无数据时显示「—」 */}
        {openRate != null && parseRate(openRate) != null ? (
          <StatCard label={t('campaigns.openRate')} value={parseRate(openRate) as number} decimals={1} suffix="%" deltaLabel={t('campaigns.cumulative')} />
        ) : (
          <div className="rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-all duration-fast hover:-translate-y-0.5 hover:shadow-raised">
            <div className="flex items-center justify-between">
              <span className="text-caption text-sand-600">{t('campaigns.openRate')}</span>
              <MailOpen size={16} className="text-sand-400" />
            </div>
            <div className="mt-2 font-display text-data-lg text-sand-400">—</div>
            <div className="mt-2 text-caption text-sand-500">{t('campaigns.openTrackingUnavailable')}</div>
          </div>
        )}

        {/* 回复率 */}
        {replyRateNum != null ? (
          <StatCard label={t('campaigns.replyRate')} value={replyRateNum} decimals={1} suffix="%" icon={Reply} deltaLabel={t('campaigns.repliedCompanies', { count: campaign.metrics.replied })} />
        ) : (
          <div className="rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-all duration-fast hover:-translate-y-0.5 hover:shadow-raised">
            <div className="flex items-center justify-between">
              <span className="text-caption text-sand-600">{t('campaigns.replyRate')}</span>
              <Reply size={16} className="text-sand-400" />
            </div>
            <div className="mt-2 font-display text-data-lg text-sand-400">—</div>
            <div className="mt-2 text-caption text-sand-500">{t('campaigns.noSendData')}</div>
          </div>
        )}

        {/* 退信率 */}
        <div className="rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-all duration-fast hover:-translate-y-0.5 hover:shadow-raised">
          <div className="flex items-center justify-between">
            <span className="text-caption text-sand-600">{t('campaigns.bounceRate')}</span>
            <ShieldCheck size={16} className="text-sand-400" />
          </div>
          <div className="mt-2 font-display text-data-lg text-sand-900">
            {bounceRateNum != null ? campaign.metrics.bounceRate : '—'}
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            {bounceRateNum != null ? (
              <>
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5 text-caption font-medium',
                    bounceRateNum <= 3 ? 'bg-success-bg text-success' : 'bg-danger-bg text-danger',
                  )}
                >
                  {t(bounceRateNum <= 3 ? 'campaigns.healthy' : 'campaigns.high')}
                </span>
                <span className="text-caption text-sand-500">{t('campaigns.warningThreshold')}</span>
              </>
            ) : (
              <span className="text-caption text-sand-500">{t('campaigns.bounceUnsubscribeCounts', { bounced: campaign.metrics.bounced, unsubscribed: campaign.metrics.unsubscribed })}</span>
            )}
          </div>
        </div>
      </div>

      {/* 30 天趋势 — 触达/回复真实每日累计；打开待开信追踪接入 */}
      <SectionCard title={t('campaigns.trendTitle')} description={t('campaigns.trendDescription')}>
        <div className="relative h-[220px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
              <CartesianGrid vertical={false} stroke="#E8E3D6" strokeDasharray="4 4" />
              <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#948B77' }} minTickGap={24} />
              <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#948B77' }} allowDecimals={false} />
              <Tooltip content={<TrendTooltip />} />
              <Area type="monotone" dataKey="reached" name={t('campaigns.reached')} stroke="#265947" strokeWidth={2} fill="#265947" fillOpacity={0.08} />
              <Area type="monotone" dataKey="replied" name={t('campaigns.replied')} stroke="#C77D3A" strokeWidth={2} fill="#C77D3A" fillOpacity={0.08} />
            </AreaChart>
          </ResponsiveContainer>
          {trendHasActivity ? null : (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center">
              <span className="rounded-full bg-sand-100 px-3 py-1 text-caption font-medium text-sand-600">{t('campaigns.noOutboundData')}</span>
              <p className="text-caption text-sand-500">{t('campaigns.noOutboundDataDescription')}</p>
            </div>
          )}
        </div>
      </SectionCard>

      {/* B3 — 发送节奏（CampaignStep 真实序列，进行中亦可编辑） */}
      <SectionCard
        title={t('campaigns.sendRhythm')}
        description={
          editingRhythm
            ? t('campaigns.editRhythmDescription')
            : execution?.executable === false
              ? t('cx-campaigns.nonExecutableRhythmDescription', { count: steps.length })
              : t('campaigns.rhythmDescription', { count: steps.length })
        }
        actions={
          editingRhythm ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                className="cursor-pointer"
                disabled={rhythmSaving}
                onClick={cancelEditRhythm}
              >
                <X size={13} className="mr-1" />
                {t('campaigns.cancel')}
              </Button>
              <Button
                size="sm"
                className="cursor-pointer"
                disabled={rhythmSaving}
                onClick={saveRhythm}
              >
                {rhythmSaving ? <Loader2 size={13} className="mr-1 animate-spin" /> : null}
                {t('campaigns.save')}
              </Button>
            </>
          ) : steps.length > 0 ? (
            <Button variant="outline" size="sm" className="cursor-pointer" onClick={startEditRhythm}>
              <Pencil size={13} className="mr-1" />
              {t('campaigns.edit')}
            </Button>
          ) : null
        }
      >
        {campaign.channel === 'email' && <CampaignPacingSettings key={campaign.id} campaign={campaign} onSaved={setCampaign} />}
        {steps.length === 0 ? (
          <p className="px-2 py-6 text-center text-caption text-sand-500">{t('campaigns.noRhythm')}</p>
        ) : editingRhythm ? (
          <div className="space-y-5">
            {/* 时间线：编辑间隔天数（waitDays → 级联换算 dayOffset） */}
            <div className="px-2 pt-2">
              <RhythmTimeline
                steps={toRhythmSteps(rhythmDraft, t)}
                editable
                onChannelChange={(index, channel) => patchDraft(index, { channel })}
                onWaitChange={(index, days) => {
                  // 该节点与上一节点的间隔变为 days，之后所有节点级联位移。
                  setRhythmDraft((prev) => {
                    const next = prev.map((s) => ({ ...s }))
                    for (let i = 1; i < next.length; i++) {
                      const gap = i === index ? days : Math.max(1, next[i]!.dayOffset - (next[i - 1]?.dayOffset ?? 0))
                      next[i]!.dayOffset = (next[i - 1]?.dayOffset ?? 0) + gap
                    }
                    return next
                  })
                }}
              />
            </div>
            {/* 逐节点主题 / 正文编辑 */}
            <div className="space-y-3">
              {rhythmDraft.map((step, i) => (
                <div key={step.id} className="rounded-lg border border-sand-200 bg-sand-50/60 p-4">
                  <div className="mb-2 flex items-center gap-2">
                    <span className="rounded-full bg-sand-100 px-2 py-0.5 font-mono text-caption font-semibold text-sand-700">
                      D{step.dayOffset}
                    </span>
                    <span className="text-caption text-sand-500">{t('campaigns.nodeNumber', { number: i + 1 })}</span>
                    <span className="rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600">{CHANNEL_MAP[toChannelKey(step.channel)].label}</span>
                    {/*
                      向导里写着「节点可增删」，这里却只能改字：一个执行器跑不了的节点
                      （比如只选了 Email 的活动里混进的 LinkedIn 节点）会让活动永远
                      「不可执行」，而界面上没有任何办法把它拿掉，只能重建活动。
                      最后一个节点不给删——没有节点的活动没有意义。
                    */}
                    <button
                      type="button"
                      disabled={rhythmDraft.length <= 1}
                      title={rhythmDraft.length <= 1 ? t('campaigns.lastNodeCannotBeRemoved') : undefined}
                      onClick={() => removeDraftStep(i)}
                      className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-caption text-sand-500 transition-colors hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-sand-500"
                    >
                      <Trash2 size={13} /> {t('campaigns.removeNode')}
                    </button>
                  </div>
                  <label className="mb-1 block text-caption text-sand-600">{t('campaigns.subject')}</label>
                  <input
                    type="text"
                    value={step.subject}
                    onChange={(e) => patchDraft(i, { subject: e.target.value })}
                    placeholder={t('campaigns.subjectPlaceholder')}
                    className="mb-3 w-full cursor-text rounded-md border border-sand-200 bg-white px-3 py-2 text-body-sm text-sand-900 outline-none focus:border-pine-400"
                  />
                  <label className="mb-1 block text-caption text-sand-600">{t('campaigns.body')}</label>
                  <textarea
                    value={step.body}
                    onChange={(e) => patchDraft(i, { body: e.target.value })}
                    rows={4}
                    placeholder={t('campaigns.bodyPlaceholder')}
                    className="w-full cursor-text resize-y rounded-md border border-sand-200 bg-white px-3 py-2 text-body-sm text-sand-900 outline-none focus:border-pine-400"
                  />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto pb-1 px-2 pt-2">
            <div className="flex min-w-[640px] items-start">
              {steps.map((step, i) => {
                const stepChannel = toChannelKey(step.channel)
                const color = CHANNEL_MAP[stepChannel].color
                return (
                  <div key={step.id} className="flex flex-1 items-start last:flex-none">
                    <div className="relative flex w-[150px] shrink-0 flex-col items-center text-center">
                      <span
                        className="flex h-10 w-10 items-center justify-center rounded-full border-2 bg-white"
                        style={{ borderColor: color }}
                      >
                        <ChannelIcon channel={stepChannel} size={16} />
                      </span>
                      <p className="mt-2 font-mono text-caption font-semibold text-sand-900">D{step.dayOffset}</p>
                      <p className="mt-0.5 text-caption font-medium" style={{ color }}>{CHANNEL_MAP[stepChannel].label}</p>
                      <p className="max-w-[150px] truncate text-body-sm font-medium text-sand-800" title={step.subject || t('campaigns.nodeNumber', { number: step.position + 1 })}>
                        {step.subject || t('campaigns.nodeNumber', { number: step.position + 1 })}
                      </p>
                      {step.body && (
                        <p className="mt-0.5 line-clamp-2 max-w-[150px] text-caption leading-4 text-sand-500">{step.body}</p>
                      )}
                    </div>
                    {i < steps.length - 1 && (
                      <div className="relative mx-1 mt-5 flex-1">
                        <div className="h-px bg-sand-300" />
                        <div className="absolute inset-x-0 -top-2.5 flex justify-center">
                          <span className="rounded-full bg-sand-50 px-2 py-px text-[10px] font-medium text-sand-500">
                            {t(Math.max(0, (steps[i + 1]?.dayOffset ?? step.dayOffset) - step.dayOffset) === 1 ? 'campaigns.plusOneDay' : 'campaigns.plusDays', { count: Math.max(0, (steps[i + 1]?.dayOffset ?? step.dayOffset) - step.dayOffset) })}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </SectionCard>

      {/* B4 — 受众与发送日志 */}
      <SectionCard
        title={t('campaigns.audienceCompanies', { count: audienceCount })}
        description={t('campaigns.audienceDescription')}
        actions={
          <Button variant="ghost" size="sm" className="cursor-pointer text-pine-700" onClick={() => navigate('/leads')}>
            {t('campaigns.viewLeads')}
            <ArrowRight size={13} className="ml-1" />
          </Button>
        }
        contentClassName="p-0"
      >
        {audience.length === 0 ? (
          <p className="px-6 py-8 text-center text-caption text-sand-500">{t('campaigns.noAudience')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b border-sand-200 text-caption text-sand-500">
                  <th className="px-6 py-2.5 font-medium">{t('campaigns.company')}</th>
                  <th className="px-6 py-2.5 font-medium">{t('campaigns.contact')}</th>
                  <th className="px-6 py-2.5 font-medium">{t('campaigns.email')}</th>
                  <th className="px-6 py-2.5 font-medium">{t('campaigns.stage')}</th>
                </tr>
              </thead>
              <tbody>
                {audience.map((m) => (
                  <tr key={m.leadId} className="border-b border-sand-100 last:border-0 hover:bg-sand-50">
                    <td className="px-6 py-2.5 text-sand-900">{m.company || '—'}</td>
                    <td className="px-6 py-2.5 text-sand-700">{m.contactName || '—'}</td>
                    <td className="px-6 py-2.5 font-mono text-caption text-sand-600">{m.email || '—'}</td>
                    <td className="px-6 py-2.5">
                      <span className="rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600">{m.stage || '—'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </motion.div>
  )
}
