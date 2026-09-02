/**
 * 多渠道触达 · 活动详情（campaigns.md 视图 B，/campaigns/:id）。
 * B0 详情头 / B1 效果指标 + 30 天趋势 / B3 发送节奏 / B4 受众与发送日志。
 * 数据来自后端 getCampaign(id)：真实 name/status、指标卡（已触达 / 打开率 / 回复率 / 退信率）、
 * 发送节奏（CampaignStep）与受众列表（CampaignAudience）。开信追踪未接入 → 打开率显示「—」。
 */
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { motion } from 'framer-motion'
import { ArrowRight, CalendarClock, ChevronRight, Loader2, MailOpen, Pause, Pencil, Play, Reply, ShieldCheck, X } from 'lucide-react'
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
import type { CampaignCardStatus, RhythmStep } from '@/components/pages/campaigns/data'
import {
  getCampaign,
  normalizeCampaignsApiBaseUrl,
  updateCampaignStatus,
  type AudienceMemberDto,
  type CampaignDto,
  type CampaignMetricsDto,
  type CampaignsApiResponse,
  type CampaignTrendPointDto,
  type CampaignStatus,
  type CampaignStepDto,
} from '@/lib/campaigns/client'

/* DTO status(draft|running|paused|done) → 徽章样式枚举(active|review|done|paused) */
const STATUS_BADGE: Record<CampaignStatus, CampaignCardStatus> = {
  running: 'active',
  draft: 'review',
  paused: 'paused',
  done: 'done',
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

/** PATCH :id/steps 的返回体（与 GET :id 同形，见 campaign-api handleUpdateSteps）。 */
type UpdateStepsResponse = CampaignsApiResponse<{
  campaign: CampaignDto
  steps: CampaignStepDto[]
  metrics: CampaignMetricsDto
  trend: CampaignTrendPointDto[]
}>

/**
 * 保存发送节奏（subject/body/dayOffset）。直接 fetch PATCH /steps，沿用
 * campaigns/client 的 base-url 约定与错误信封（client.ts 尚无对应导出）。
 */
async function updateCampaignSteps(
  id: string,
  steps: readonly CampaignStepDto[],
): Promise<UpdateStepsResponse> {
  const base = normalizeCampaignsApiBaseUrl(import.meta.env.VITE_API_BASE_URL)
  try {
    const response = await fetch(`${base}/api/v1/campaigns/${encodeURIComponent(id)}/steps`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        steps: steps.map((s) => ({ id: s.id, dayOffset: s.dayOffset, subject: s.subject, body: s.body })),
      }),
    })
    const body = await response.json().catch(() => ({
      ok: false,
      error: { category: 'malformed_provider_response', message: '活动接口返回了无法识别的响应。', retryable: false },
    }))
    return body as UpdateStepsResponse
  } catch {
    return {
      ok: false,
      error: { category: 'network_error', message: '无法连接活动服务，请确认服务正在运行后重试。', retryable: true },
    } as UpdateStepsResponse
  }
}

/** CampaignStepDto[] → RhythmTimeline 用的 RhythmStep[]（waitDays = 与上一节点的 dayOffset 差）。 */
function toRhythmSteps(steps: readonly CampaignStepDto[], channel: ChannelKey): RhythmStep[] {
  return steps.map((step, i) => ({
    day: `D${step.dayOffset}`,
    waitDays: i === 0 ? 0 : Math.max(1, step.dayOffset - (steps[i - 1]?.dayOffset ?? 0)),
    channel,
    label: step.subject || `节点 ${step.position + 1}`,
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
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-md bg-pine-950 px-3 py-2 text-caption text-white shadow-overlay">
      <p className="mb-1 font-mono text-[11px] text-pine-200">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: p.color }} />
          {p.name}：<span className="font-mono">{p.value}</span>
        </p>
      ))}
    </div>
  )
}

export default function CampaignDetail() {
  const { id } = useParams()
  const navigate = useNavigate()

  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [campaign, setCampaign] = useState<CampaignDto | null>(null)
  const [steps, setSteps] = useState<CampaignStepDto[]>([])
  const [audience, setAudience] = useState<AudienceMemberDto[]>([])
  const [metrics, setMetrics] = useState<CampaignMetricsDto | null>(null)
  const [trend, setTrend] = useState<CampaignTrendPointDto[]>([])
  const [statusPending, setStatusPending] = useState(false)
  // 发送节奏编辑态：editingSteps 为草稿副本，保存/取消前不写回 steps。
  const [editingRhythm, setEditingRhythm] = useState(false)
  const [rhythmDraft, setRhythmDraft] = useState<CampaignStepDto[]>([])
  const [rhythmSaving, setRhythmSaving] = useState(false)

  const notify = (msg: string) => toast.success(msg)

  useEffect(() => {
    if (!id) {
      setNotFound(true)
      setLoading(false)
      return
    }
    let alive = true
    const controller = new AbortController()
    setLoading(true)
    setNotFound(false)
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
      toast.error(res.error?.message ?? '状态更新失败，请稍后重试。')
      return
    }
    setCampaign(res.campaign)
    notify(next === 'paused' ? '活动已暂停 · 恢复前不会继续外发' : '活动已恢复 · Agent 将继续按节奏外发')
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

  function patchDraft(index: number, patch: Partial<Pick<CampaignStepDto, 'subject' | 'body' | 'dayOffset'>>) {
    setRhythmDraft((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)))
  }

  async function saveRhythm() {
    if (!id || rhythmSaving) return
    // 正文不可为空（与后端校验一致）。
    if (rhythmDraft.some((s) => !s.body.trim())) {
      toast.error('每个节点的正文不能为空。')
      return
    }
    setRhythmSaving(true)
    const res = await updateCampaignSteps(id, rhythmDraft)
    setRhythmSaving(false)
    if (!res.ok) {
      toast.error(res.error?.message ?? '发送节奏保存失败，请稍后重试。')
      return
    }
    // 用后端回传的最新序列刷新展示。
    if (res.steps) setSteps(res.steps)
    if (res.campaign) setCampaign(res.campaign)
    if (res.metrics) setMetrics(res.metrics)
    if (res.trend) setTrend(res.trend)
    setEditingRhythm(false)
    setRhythmDraft([])
    notify('发送节奏已更新 · 后续外发将按新内容与节奏执行')
  }

  if (loading) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-3 text-sand-500">
        <Loader2 size={28} className="animate-spin text-pine-600" />
        <p className="text-caption">正在载入活动详情…</p>
      </div>
    )
  }

  if (notFound || !campaign) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-3 text-center">
        <p className="text-h2 text-sand-800">未找到该活动</p>
        <p className="text-caption text-sand-500">活动可能已被删除，或链接有误。</p>
        <Button variant="outline" className="cursor-pointer" onClick={() => navigate('/campaigns')}>
          返回活动列表
        </Button>
      </div>
    )
  }

  const paused = campaign.status === 'paused'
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
            多渠道触达
          </button>
          <ChevronRight size={12} />
          <span className="text-sand-700">{campaign.name}</span>
        </nav>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-h1 text-sand-900">{campaign.name}</h1>
              <CampaignStatusBadge status={STATUS_BADGE[campaign.status]} label={campaign.statusLabel} />
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-sand-600">
              <span>创建于 {formatCreatedAt(campaign.createdAt)}</span>
              <span className="text-sand-300">·</span>
              <span className="inline-flex items-center gap-1.5">
                <ChannelIcon channel={channelKey} size={14} />
                {CHANNEL_MAP[channelKey].label} 渠道
              </span>
              <span className="text-sand-300">·</span>
              <span className="inline-flex items-center gap-1">
                <CalendarClock size={12} className="text-sand-400" />
                受众 {audienceCount} 家
              </span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              className="cursor-pointer"
              disabled={statusPending}
              onClick={() => changeStatus(paused ? 'running' : 'paused')}
            >
              {statusPending
                ? <Loader2 size={14} className="mr-1.5 animate-spin" />
                : paused
                  ? <Play size={14} className="mr-1.5" />
                  : <Pause size={14} className="mr-1.5" />}
              {paused ? '恢复活动' : '暂停活动'}
            </Button>
          </div>
        </div>
      </div>

      {/* B1 — 效果指标行 */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
        <StatCard label="已触达" value={reached} icon={MailOpen} deltaLabel={`共 ${audienceCount} 家受众`} />

        {/* 打开率：开信追踪未接入 → 无数据时显示「—」 */}
        {openRate != null && parseRate(openRate) != null ? (
          <StatCard label="打开率" value={parseRate(openRate) as number} decimals={1} suffix="%" deltaLabel="累计" />
        ) : (
          <div className="rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-all duration-fast hover:-translate-y-0.5 hover:shadow-raised">
            <div className="flex items-center justify-between">
              <span className="text-caption text-sand-600">打开率</span>
              <MailOpen size={16} className="text-sand-400" />
            </div>
            <div className="mt-2 font-display text-data-lg text-sand-400">—</div>
            <div className="mt-2 text-caption text-sand-500">开信追踪未接入</div>
          </div>
        )}

        {/* 回复率 */}
        {replyRateNum != null ? (
          <StatCard label="回复率" value={replyRateNum} decimals={1} suffix="%" icon={Reply} deltaLabel={`回复 ${campaign.metrics.replied} 家`} />
        ) : (
          <div className="rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-all duration-fast hover:-translate-y-0.5 hover:shadow-raised">
            <div className="flex items-center justify-between">
              <span className="text-caption text-sand-600">回复率</span>
              <Reply size={16} className="text-sand-400" />
            </div>
            <div className="mt-2 font-display text-data-lg text-sand-400">—</div>
            <div className="mt-2 text-caption text-sand-500">尚无发送数据</div>
          </div>
        )}

        {/* 退信率 */}
        <div className="rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-all duration-fast hover:-translate-y-0.5 hover:shadow-raised">
          <div className="flex items-center justify-between">
            <span className="text-caption text-sand-600">退信率</span>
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
                  {bounceRateNum <= 3 ? '健康' : '偏高'}
                </span>
                <span className="text-caption text-sand-500">警戒线 3%</span>
              </>
            ) : (
              <span className="text-caption text-sand-500">退信 {campaign.metrics.bounced} · 退订 {campaign.metrics.unsubscribed}</span>
            )}
          </div>
        </div>
      </div>

      {/* 30 天趋势 — 触达/回复真实每日累计；打开待开信追踪接入 */}
      <SectionCard title="近 30 天效果趋势" description="触达 / 回复累计曲线（打开率待开信追踪接入）">
        <div className="relative h-[220px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
              <CartesianGrid vertical={false} stroke="#E8E3D6" strokeDasharray="4 4" />
              <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#948B77' }} minTickGap={24} />
              <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#948B77' }} allowDecimals={false} />
              <Tooltip content={<TrendTooltip />} />
              <Area type="monotone" dataKey="reached" name="触达" stroke="#265947" strokeWidth={2} fill="#265947" fillOpacity={0.08} />
              <Area type="monotone" dataKey="replied" name="回复" stroke="#C77D3A" strokeWidth={2} fill="#C77D3A" fillOpacity={0.08} />
            </AreaChart>
          </ResponsiveContainer>
          {trendHasActivity ? null : (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center">
              <span className="rounded-full bg-sand-100 px-3 py-1 text-caption font-medium text-sand-600">暂无外发数据</span>
              <p className="text-caption text-sand-500">该活动还没有真实触达/回复，发出后曲线会自动出现。</p>
            </div>
          )}
        </div>
      </SectionCard>

      {/* B3 — 发送节奏（CampaignStep 真实序列，进行中亦可编辑） */}
      <SectionCard
        title="发送节奏"
        description={
          editingRhythm
            ? '调整每个节点的主题 / 正文与间隔天数 · 保存后立即生效'
            : `共 ${steps.length} 个节点 · 按 dayOffset 依次外发`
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
                取消
              </Button>
              <Button
                size="sm"
                className="cursor-pointer"
                disabled={rhythmSaving}
                onClick={saveRhythm}
              >
                {rhythmSaving ? <Loader2 size={13} className="mr-1 animate-spin" /> : null}
                保存
              </Button>
            </>
          ) : steps.length > 0 ? (
            <Button variant="outline" size="sm" className="cursor-pointer" onClick={startEditRhythm}>
              <Pencil size={13} className="mr-1" />
              编辑
            </Button>
          ) : null
        }
      >
        {steps.length === 0 ? (
          <p className="px-2 py-6 text-center text-caption text-sand-500">该活动尚未配置发送节奏。</p>
        ) : editingRhythm ? (
          <div className="space-y-5">
            {/* 时间线：编辑间隔天数（waitDays → 级联换算 dayOffset） */}
            <div className="px-2 pt-2">
              <RhythmTimeline
                steps={toRhythmSteps(rhythmDraft, channelKey)}
                editable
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
                    <span className="text-caption text-sand-500">节点 {i + 1}</span>
                  </div>
                  <label className="mb-1 block text-caption text-sand-600">主题</label>
                  <input
                    type="text"
                    value={step.subject}
                    onChange={(e) => patchDraft(i, { subject: e.target.value })}
                    placeholder="邮件主题（可留空）"
                    className="mb-3 w-full cursor-text rounded-md border border-sand-200 bg-white px-3 py-2 text-body-sm text-sand-900 outline-none focus:border-pine-400"
                  />
                  <label className="mb-1 block text-caption text-sand-600">正文</label>
                  <textarea
                    value={step.body}
                    onChange={(e) => patchDraft(i, { body: e.target.value })}
                    rows={4}
                    placeholder="正文内容"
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
                const color = CHANNEL_MAP[channelKey].color
                return (
                  <div key={step.id} className="flex flex-1 items-start last:flex-none">
                    <div className="relative flex w-[150px] shrink-0 flex-col items-center text-center">
                      <span
                        className="flex h-10 w-10 items-center justify-center rounded-full border-2 bg-white"
                        style={{ borderColor: color }}
                      >
                        <ChannelIcon channel={channelKey} size={16} />
                      </span>
                      <p className="mt-2 font-mono text-caption font-semibold text-sand-900">D{step.dayOffset}</p>
                      <p className="max-w-[150px] truncate text-body-sm font-medium text-sand-800" title={step.subject || `节点 ${step.position + 1}`}>
                        {step.subject || `节点 ${step.position + 1}`}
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
                            +{Math.max(0, (steps[i + 1]?.dayOffset ?? step.dayOffset) - step.dayOffset)} 天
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
        title={`受众 ${audienceCount} 家`}
        description="活动受众名单 · 来源于 CampaignAudience"
        actions={
          <Button variant="ghost" size="sm" className="cursor-pointer text-pine-700" onClick={() => navigate('/leads')}>
            查看线索
            <ArrowRight size={13} className="ml-1" />
          </Button>
        }
        contentClassName="p-0"
      >
        {audience.length === 0 ? (
          <p className="px-6 py-8 text-center text-caption text-sand-500">该活动尚未添加受众。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b border-sand-200 text-caption text-sand-500">
                  <th className="px-6 py-2.5 font-medium">公司</th>
                  <th className="px-6 py-2.5 font-medium">联系人</th>
                  <th className="px-6 py-2.5 font-medium">邮箱</th>
                  <th className="px-6 py-2.5 font-medium">阶段</th>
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
