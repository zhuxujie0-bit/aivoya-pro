/**
 * 多渠道触达 · 活动详情（campaigns.md 视图 B，/campaigns/:id）。
 * B0 详情头 / B1 效果指标 + 30 天趋势 / B2 渠道内容 A/B / B3 发送节奏 / B4 受众与发送日志。
 */
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { motion } from 'framer-motion'
import { CalendarClock, ChevronRight, MailOpen, Pause, Play, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { SectionCard, StatCard } from '@/components/shared'
import { AgentAvatar } from '@/components/shared'
import { cn } from '@/lib/utils'
import { CAMPAIGN_ITEMS, RHYTHM_DETAIL, TREND_30D } from '@/components/pages/campaigns/data'
import type { RhythmStep } from '@/components/pages/campaigns/data'

type EditableStep = RhythmStep
import { CampaignStatusBadge } from '@/components/pages/campaigns/bits'
import { ChannelContent } from '@/components/pages/campaigns/ChannelContent'
import { RhythmTimeline } from '@/components/pages/campaigns/RhythmTimeline'
import { AudienceSummary, SendLog } from '@/components/pages/campaigns/AudienceLog'
import { AuthorizeModal } from '@/components/pages/campaigns/AuthorizeModal'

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
  const campaign = CAMPAIGN_ITEMS.find((c) => c.id === id) ?? CAMPAIGN_ITEMS[0]
  const [paused, setPaused] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [rhythmEditOpen, setRhythmEditOpen] = useState(false)
  const [rhythmSteps, setRhythmSteps] = useState<EditableStep[]>(() => RHYTHM_DETAIL.map((s) => ({ ...s })))

  /** 节奏编辑:修改某步的间隔天数 */
  const updateStepWait = (index: number, waitDays: number) => {
    setRhythmSteps((prev) => prev.map((s, i) => (i === index ? { ...s, waitDays: Math.max(0, waitDays) } : s)))
  }

  /** 节奏编辑:删除一个节点(保留首节点) */
  const removeStep = (index: number) => {
    setRhythmSteps((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)))
  }

  /** 节奏编辑:追加一个 Email 节点 */
  const addStep = () => {
    setRhythmSteps((prev) => [
      ...prev,
      { day: 'D?', waitDays: 7, channel: 'email' as const, label: 'Email 随访', done: false, stat: '待执行' },
    ])
  }

  /** 节奏编辑:保存(重算 D-day 标签并持久到本地状态) */
  const saveRhythm = () => {
    setRhythmSteps((prev) => {
      let acc = 0
      return prev.map((s) => {
        acc += s.waitDays
        return { ...s, day: `D${acc}` }
      })
    })
    setRhythmEditOpen(false)
    toast.success('节奏已更新', { description: '新节奏将从下一批待发客户开始生效' })
  }

  const notify = (msg: string) => toast.success(msg)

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
              <CampaignStatusBadge status={paused ? 'paused' : campaign.status} label={paused ? '已暂停' : campaign.statusLabel} />
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-sand-600">
              <span>创建于 01-06</span>
              <span className="text-sand-300">·</span>
              <span className="inline-flex items-center gap-1.5">
                <AgentAvatar agent="feishu" size={18} status={paused ? 'idle' : 'running'} />
                拾节 Agent 执行中
              </span>
              <span className="text-sand-300">·</span>
              <span className="inline-flex items-center gap-1">
                <CalendarClock size={12} className="text-sand-400" />
                下次发送窗口 今天 15:00（柏林时间 09:00）
              </span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              className="cursor-pointer"
              onClick={() => {
                setPaused((p) => !p)
                notify(paused ? '活动已恢复 · 拾节 Agent 将继续按节奏外发' : '活动已暂停 · 恢复前不会继续外发')
              }}
            >
              {paused ? <Play size={14} className="mr-1.5" /> : <Pause size={14} className="mr-1.5" />}
              {paused ? '恢复活动' : '暂停活动'}
            </Button>
            <Button variant="outline" className="cursor-pointer" onClick={() => setRhythmEditOpen(true)}>
              编辑节奏
            </Button>
            <Button className="cursor-pointer bg-amber-500 text-pine-950 hover:bg-amber-400" onClick={() => setAuthOpen(true)}>
              <ShieldCheck size={14} className="mr-1.5" />
              审核待发内容（6）
            </Button>
          </div>
        </div>
      </div>

      {/* B1 — 效果指标行 */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        <StatCard label="已触达" value={342} icon={MailOpen} deltaLabel="共 500 家受众 · 68%" />
        <StatCard label="打开率" value={56.1} decimals={1} suffix="%" delta={3.2} deltaSuffix="pt" spark={TREND_30D.map((t) => t.opened)} />
        <StatCard label="回复率" value={17.8} decimals={1} suffix="%" delta={1.4} deltaSuffix="pt" spark={TREND_30D.map((t) => t.replied)} />
        <StatCard label="询盘" value={12} deltaLabel="本月新增 5 件" spark={[2, 3, 4, 5, 6, 8, 10, 12]} />
        <div className="rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-all duration-fast hover:-translate-y-0.5 hover:shadow-raised">
          <div className="flex items-center justify-between">
            <span className="text-caption text-sand-600">退信率</span>
            <ShieldCheck size={16} className="text-sand-400" />
          </div>
          <div className="mt-2 font-display text-data-lg text-sand-900">0.9%</div>
          <div className="mt-2 flex items-center gap-1.5">
            <span className="rounded bg-success-bg px-1.5 py-0.5 text-caption font-medium text-success">健康</span>
            <span className="text-caption text-sand-500">警戒线 3%</span>
          </div>
        </div>
      </div>

      {/* 30 天趋势 */}
      <SectionCard title="近 30 天效果趋势" description="触达 / 打开 / 回复累计曲线 · 时区优化后打开率提升 3.2pt">
        <div className="h-[220px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={[...TREND_30D]} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
              <defs>
                <linearGradient id="reachedFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#265947" stopOpacity={0.25} />
                  <stop offset="100%" stopColor="#265947" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="#E8E3D6" strokeDasharray="4 4" />
              <XAxis dataKey="d" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#948B77' }} interval={2} />
              <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#948B77' }} />
              <Tooltip content={<TrendTooltip />} />
              <Area type="monotone" dataKey="reached" name="触达" stroke="#265947" strokeWidth={2} fill="url(#reachedFill)" isAnimationActive animationDuration={800} />
              <Area type="monotone" dataKey="opened" name="打开" stroke="#D98E2B" strokeWidth={2} strokeDasharray="6 4" fill="none" isAnimationActive animationDuration={800} animationBegin={120} />
              <Area type="monotone" dataKey="replied" name="回复" stroke="#BE4A38" strokeWidth={1.5} fill="none" isAnimationActive animationDuration={800} animationBegin={240} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </SectionCard>

      {/* B2 — 渠道内容 A/B */}
      <ChannelContent onToast={notify} />

      {/* B3 — 发送节奏编排 */}
      <SectionCard
        title="发送节奏 · 时区智能优化"
        description="按客户本地时间 09:00-11:00 送达 · 节点按行为条件自动流转"
        actions={
          <Button variant="outline" size="sm" className="cursor-pointer" onClick={() => setRhythmEditOpen(true)}>
            编辑节奏
          </Button>
        }
      >
        <RhythmTimeline steps={rhythmSteps} className="px-2 pt-2" />
        <div className={cn('mt-3 rounded-md bg-sand-50 px-4 py-2.5 text-caption text-sand-600')}>
          D14 随访为条件节点：仅向「已打开但未回复」的 131 家客户发送；回复客户自动转入统一回复并停止后续触达。
        </div>
      </SectionCard>

      {/* B4 — 受众摘要 + 发送日志 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <AudienceSummary />
        <SendLog />
      </div>

      {/* 节奏编辑 Modal(真实:可改间隔/增删节点,保存生效) */}
      {rhythmEditOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-pine-950/40 backdrop-blur-sm"
          onClick={() => setRhythmEditOpen(false)}
        >
          <div
            className="w-full max-w-3xl rounded-xl border border-sand-200 bg-white p-5 shadow-overlay"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-body font-semibold text-sand-900">编辑发送节奏</h3>
              <button type="button" className="cursor-pointer rounded-md p-1 text-sand-400 hover:bg-sand-100" onClick={() => setRhythmEditOpen(false)}>✕</button>
            </div>
            <p className="mb-4 text-caption text-sand-500">调整节点间隔天数、增删节点,保存后从下一批待发客户生效。</p>
            <RhythmTimeline
              steps={rhythmSteps}
              editable
              onWaitChange={updateStepWait}
              onRemove={removeStep}
              onAdd={addStep}
              className="px-2 pt-2"
            />
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" size="sm" className="cursor-pointer" onClick={() => setRhythmEditOpen(false)}>取消</Button>
              <Button size="sm" className="cursor-pointer" onClick={saveRhythm}>保存节奏</Button>
            </div>
          </div>
        </div>
      )}

      {/* 授权确认 Modal */}
      <AuthorizeModal
        open={authOpen}
        onOpenChange={setAuthOpen}
        batches={[
          { channel: 'email', count: 3, window: '今天 15:00（柏林 09:00）', note: 'D14 价值随访 · 首批' },
          { channel: 'linkedin', count: 2, window: '今天 16:00（柏林 10:00）', note: 'D3 连接请求 · 新增受众' },
          { channel: 'whatsapp', count: 1, window: '今天 17:00（柏林 11:00）', note: 'D7 跟进 · 高意向客户' },
        ]}
        onConfirmed={() => toast.success('已授权 6 条内容 · 拾节 Agent 将按时区窗口外发', { description: '授权记录已写入审计日志，可随时回滚。' })}
      />
    </motion.div>
  )
}
