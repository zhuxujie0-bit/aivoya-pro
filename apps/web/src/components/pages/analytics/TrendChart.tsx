import { useState } from 'react'
import {
  Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { TrendingUp } from 'lucide-react'
import { DemoBadge } from '@/components/shared'
import { cn } from '@/lib/utils'
import { InfoTip } from './InfoTip'

/* ============================== 90 天趋势数据（确定性生成，对齐 design.md §10 口径） ============================== */

export interface TrendPoint {
  date: string
  label: string
  reached: number
  opened: number
  replied: number
  inquiry: number
  deal: number
}

function mulberry32(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function fmtDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 90 天日粒度（截至 2025-01-14）；01-06 活动启动 / 01-09 模板 A / 01-12 模型迭代带来阶跃 */
const TREND_DATA: readonly TrendPoint[] = (() => {
  const rand = mulberry32(20250114)
  const points: TrendPoint[] = []
  const end = new Date(2025, 0, 14)
  for (let i = 89; i >= 0; i--) {
    const d = new Date(end)
    d.setDate(end.getDate() - i)
    const date = fmtDate(d)
    const t = 89 - i
    const dow = d.getDay()
    const dowFactor = dow === 0 ? 0.45 : dow === 6 ? 0.62 : 1
    const growth = 0.72 + (t / 89) * 0.5
    const campaignBoost = date >= '2025-01-06' ? 1.22 : 1
    const reached = Math.max(8, Math.round(68 * growth * dowFactor * campaignBoost * (0.86 + rand() * 0.28)))
    const opened = Math.round(reached * (0.5 + rand() * 0.08))
    const replyRate =
      0.152 + (date >= '2025-01-09' ? 0.02 : 0) + (date >= '2025-01-12' ? 0.012 : 0) + rand() * 0.016
    const replied = Math.max(1, Math.round(reached * replyRate))
    const inquiry = Math.max(0, Math.round(replied * (0.17 + rand() * 0.05)))
    const deal = rand() < (date >= '2025-01-06' ? 0.22 : 0.12) ? 1 : 0
    points.push({ date, label: date.slice(5), reached, opened, replied, inquiry, deal })
  }
  return points
})()

type MetricKey = 'reached' | 'opened' | 'replied' | 'inquiry' | 'deal'

const METRICS: readonly { key: MetricKey; label: string; color: string; gradient?: boolean; width: number }[] = [
  { key: 'reached', label: '触达', color: '#265947', gradient: true, width: 2 },
  { key: 'opened', label: '打开', color: '#7AAE97', width: 2 },
  { key: 'replied', label: '回复', color: '#D98E2B', width: 2 },
  { key: 'inquiry', label: '询盘', color: '#BE4A38', width: 1.5 },
  { key: 'deal', label: '成交', color: '#948B77', width: 1.5 },
]

/** 关键事件标注（analytics.md §1：竖虚线 + 小旗标） */
const EVENTS: readonly { date: string; label: string }[] = [
  { date: '2025-01-06', label: '德国活动启动' },
  { date: '2025-01-09', label: 'LinkedIn 模板 A 上线' },
  { date: '2025-01-12', label: '第 2 次模型迭代' },
]

/** 月底网格虚线 */
const MONTH_ENDS = ['10-31', '11-30', '12-31'] as const

/* ============================== 自定义元素 ============================== */

interface FlagLabelProps {
  viewBox?: { x?: number | string; y?: number | string }
  text?: string
  dy?: number
}

/** 事件小旗标（线左侧，纵向错位避免重叠） */
function EventFlag({ viewBox, text = '', dy = 0 }: FlagLabelProps) {
  const x = Number(viewBox?.x ?? 0)
  const y = Number(viewBox?.y ?? 0)
  const w = [...text].reduce((acc, ch) => acc + (/[⺀-鿿]/.test(ch) ? 11 : 6.2), 14)
  return (
    <g transform={`translate(${x}, ${y})`}>
      <rect x={-w - 8} y={10 + dy} width={w} height={18} rx={4} fill="#D98E2B" opacity={0.95} />
      <text x={-w / 2 - 8} y={22.5 + dy} textAnchor="middle" fontSize={10} fontWeight={600} fill="#071A15">
        {text}
      </text>
    </g>
  )
}

interface TipEntry { name?: string; value?: number | string; color?: string }

/** 深底 tooltip（design.md §8：pine-950 底 + 白字 + 色点图例） */
function TrendTooltip({ active, payload, label }: { active?: boolean; payload?: TipEntry[]; label?: string }) {
  if (!active || !payload || payload.length === 0) return null
  return (
    <div className="rounded-lg bg-pine-950 px-3 py-2 text-caption text-white shadow-raised">
      <p className="mb-1 font-mono text-pine-300">{label}</p>
      {payload.map((entry) => (
        <div key={entry.name} className="flex items-center gap-1.5 py-0.5">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: entry.color }} />
          <span className="text-pine-200">{entry.name}</span>
          <span className="ml-auto pl-4 font-mono font-medium">{entry.value}</span>
        </div>
      ))}
    </div>
  )
}

/* ============================== 主组件 ============================== */

/**
 * 核心趋势（analytics.md §1）：多系列面积趋势图（90 天日粒度），
 * 触达 pine-600 渐变填充主线，指标 chips 多选切换，关键事件旗标 + 月底网格虚线。
 */
export function TrendChart() {
  const [activeKeys, setActiveKeys] = useState<MetricKey[]>(['reached', 'opened', 'replied', 'inquiry'])

  const toggle = (key: MetricKey) => {
    setActiveKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  return (
    <div>
      {/* 标题行：左 标题 + 口径；右 摘要 + 指标 chips */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="inline-flex items-center gap-1.5 text-h3 text-sand-900">
          增长趋势 · 近 90 天
          <InfoTip text="日粒度五项核心指标；事件旗标标注关键动作，月底竖虚线分月" />
          <DemoBadge />
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded bg-success-bg px-1.5 py-0.5 text-caption font-medium text-success">
            <TrendingUp size={11} />
            回复率 18.6% ↑2.1pt
          </span>
          <span className="mx-1 h-4 w-px bg-sand-200" />
          {METRICS.map((m) => {
            const on = activeKeys.includes(m.key)
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => toggle(m.key)}
                className={cn(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption font-medium transition-all duration-fast',
                  on ? 'border-transparent text-white' : 'border-sand-200 bg-white text-sand-500 hover:border-sand-300',
                )}
                style={on ? { backgroundColor: m.color } : undefined}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: on ? '#ffffff' : m.color }}
                />
                {m.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="h-[300px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={TREND_DATA as unknown as Record<string, unknown>[]} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
            <defs>
              <linearGradient id="trendFillReached" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#265947" stopOpacity={0.22} />
                <stop offset="100%" stopColor="#265947" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="#E8E3D6" strokeDasharray="4 4" />
            <XAxis
              dataKey="label"
              interval={13}
              tick={{ fontSize: 12, fill: '#948B77' }}
              tickLine={false}
              axisLine={false}
              tickMargin={8}
            />
            <YAxis hide domain={[0, 'auto']} />
            <Tooltip content={<TrendTooltip />} cursor={{ stroke: '#B5AC99', strokeDasharray: '4 4' }} />

            {/* 月底网格虚线 */}
            {MONTH_ENDS.map((d) => (
              <ReferenceLine key={d} x={d} stroke="#D6CFC0" strokeDasharray="4 4" />
            ))}
            {/* 关键事件标注：竖虚线 + 小旗标（纵向错位） */}
            {EVENTS.map((e, i) => (
              <ReferenceLine
                key={e.date}
                x={e.date.slice(5)}
                stroke="#D98E2B"
                strokeDasharray="4 3"
                strokeOpacity={0.7}
                label={<EventFlag text={e.label} dy={i * 22} />}
              />
            ))}

            {METRICS.filter((m) => activeKeys.includes(m.key)).map((m, i) => (
              <Area
                key={m.key}
                type="monotone"
                dataKey={m.key}
                name={m.label}
                stroke={m.color}
                strokeWidth={m.width}
                fill={m.gradient ? 'url(#trendFillReached)' : 'transparent'}
                dot={false}
                activeDot={{ r: 3.5, strokeWidth: 0 }}
                isAnimationActive
                animationDuration={900}
                animationBegin={i * 150}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
