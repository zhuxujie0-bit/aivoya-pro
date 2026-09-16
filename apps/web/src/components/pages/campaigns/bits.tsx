/**
 * 多渠道触达：小组件（状态徽章 / 迷你节奏甘特 / 变量高亮正文）。
 */
import { motion } from 'framer-motion'
import { CHANNEL_MAP } from '@/data/mock'
import { ChannelIcon } from '@/components/shared'
import { cn } from '@/lib/utils'
import { isOutboundChannelEnabled } from '@/config/channel-flags'
import type { CampaignCardStatus, Paragraph, RhythmStep } from './data'

/* ============================== 状态徽章 ============================== */

const STATUS_STYLE: Record<CampaignCardStatus, { cls: string; dot: string; pulse?: boolean }> = {
  active: { cls: 'bg-success-bg text-success', dot: 'bg-success', pulse: true },
  review: { cls: 'bg-warning-bg text-warning', dot: 'bg-amber-500' },
  done: { cls: 'bg-sand-100 text-sand-600', dot: 'bg-sand-400' },
  paused: { cls: 'border border-danger/40 bg-danger-bg/50 text-danger', dot: 'bg-danger' },
}

export function CampaignStatusBadge({ status, label, className }: { status: CampaignCardStatus; label: string; className?: string }) {
  const s = STATUS_STYLE[status]
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-caption font-medium', s.cls, className)}>
      <span className="relative flex h-1.5 w-1.5">
        {s.pulse && <span className={cn('absolute inline-flex h-full w-full animate-ping rounded-full opacity-75', s.dot)} />}
        <span className={cn('relative inline-flex h-1.5 w-1.5 rounded-full', s.dot)} />
      </span>
      {label}
    </span>
  )
}

/* ============================== 迷你节奏甘特（活动卡片用） ============================== */

/** 节奏总跨度（天），节点按 dayIndex 定位 */
function dayIndex(day: string): number {
  return Number.parseInt(day.slice(1), 10) || 0
}

export function MiniGantt({ steps, className }: { steps: readonly RhythmStep[]; className?: string }) {
  const span = Math.max(14, dayIndex(steps[steps.length - 1]?.day ?? 'D14'))
  const lastDoneIdx = steps.reduce((acc, s, i) => (s.done ? i : acc), -1)
  const donePct = lastDoneIdx >= 0 ? (dayIndex(steps[lastDoneIdx].day) / span) * 100 : 0

  return (
    <div className={cn('pt-1', className)}>
      <div className="relative h-1.5 rounded-full bg-sand-200">
        <motion.div
          className="absolute left-0 top-0 h-full rounded-full bg-pine-600"
          initial={{ width: 0 }}
          whileInView={{ width: `${donePct}%` }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
        />
        {steps.map((s, i) => {
          const left = `${(dayIndex(s.day) / span) * 100}%`
          const color = CHANNEL_MAP[s.channel].color
          return (
            <motion.span
              key={s.day + s.channel}
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
              style={{ left }}
              initial={{ scale: 0 }}
              whileInView={{ scale: 1 }}
              viewport={{ once: true, amount: 0.6 }}
              transition={{ delay: 0.15 + i * 0.06, type: 'spring', stiffness: 400, damping: 18 }}
            >
              <span
                className={cn(
                  'block h-3 w-3 rounded-full border-2',
                  s.done ? 'border-white shadow-card' : 'border-dashed bg-white',
                )}
                style={s.done ? { backgroundColor: color, borderColor: '#fff' } : { borderColor: color, borderStyle: 'dashed' }}
                title={`${s.day} ${s.label}`}
              />
            </motion.span>
          )
        })}
      </div>
      <div className="relative mt-1.5 h-4">
        {steps.map((s, i) => {
          const pctNum = (dayIndex(s.day) / span) * 100
          const align = i === 0 ? 'translate-x-0' : pctNum >= 100 ? '-translate-x-full' : '-translate-x-1/2'
          return (
            <span
              key={s.day + s.channel + 'label'}
              className={cn('absolute whitespace-nowrap font-mono text-[10px] text-sand-500', align)}
              style={{ left: `${pctNum}%` }}
            >
              {s.day} {CHANNEL_MAP[s.channel].label.split(' ')[0]}
            </span>
          )
        })}
      </div>
    </div>
  )
}

/* ============================== 变量高亮正文 ============================== */

/** 个性化变量 token（amber-100 底 amber-600 字 chip 内联，载入时闪烁一次） */
export function VarToken({ name }: { name: string }) {
  return (
    <motion.span
      className="mx-0.5 inline-flex items-center rounded bg-amber-100 px-1 py-px font-medium text-amber-600"
      initial={{ opacity: 0.4 }}
      animate={{ opacity: [0.4, 1, 0.6, 1] }}
      transition={{ duration: 0.8, times: [0, 0.4, 0.7, 1], ease: 'easeOut' }}
    >
      {'{'}
      {name}
      {'}'}
    </motion.span>
  )
}

/** 渲染 Paragraph[] 正文（变量 token 高亮） */
export function InlineBody({ paragraphs, className }: { paragraphs: readonly Paragraph[]; className?: string }) {
  return (
    <div className={cn('space-y-2.5', className)}>
      {paragraphs.map((p, pi) => (
        <p key={pi} className="text-body-sm leading-relaxed text-sand-800">
          {p.map((seg, si) =>
            typeof seg === 'string' ? <span key={si}>{seg}</span> : <VarToken key={si} name={seg.v} />,
          )}
        </p>
      ))}
    </div>
  )
}

/* ============================== 渠道图标组（未启用灰显） ============================== */

const ALL_OUTBOUND = ['email', 'linkedin', 'whatsapp'] as const

export function ChannelTrio({ enabled }: { enabled: readonly string[] }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {ALL_OUTBOUND.filter((ch) => isOutboundChannelEnabled(ch)).map((ch) => (
        <ChannelIcon
          key={ch}
          channel={ch}
          chip
          size={12}
          className={cn(!enabled.includes(ch) && 'opacity-30 grayscale')}
        />
      ))}
    </span>
  )
}
