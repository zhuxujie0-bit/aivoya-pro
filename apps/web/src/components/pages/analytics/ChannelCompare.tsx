import { useState } from 'react'
import {
  Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { CHANNEL_MAP } from '@/data/mock'
import { ChannelIcon } from '@/components/shared'

/* ============================== 渠道 × 指标数据（analytics.md §3） ============================== */

type ChannelKey3 = 'email' | 'linkedin' | 'whatsapp'

interface MetricGroup {
  metric: string
  email: number
  linkedin: number
  whatsapp: number
}

const METRIC_GROUPS: readonly MetricGroup[] = [
  { metric: '打开率', email: 56.2, linkedin: 61.8, whatsapp: 48.3 },
  { metric: '回复率', email: 16.2, linkedin: 21.4, whatsapp: 24.8 },
  { metric: '询盘率', email: 3.4, linkedin: 4.1, whatsapp: 5.2 },
]

interface ChannelDetail {
  key: ChannelKey3
  open: number
  reply: number
  inquiry: number
  firstResponse: string
  costPerInquiry: string
}

const DETAILS: readonly ChannelDetail[] = [
  { key: 'email', open: 56.2, reply: 16.2, inquiry: 3.4, firstResponse: '4.2h', costPerInquiry: '$18' },
  { key: 'linkedin', open: 61.8, reply: 21.4, inquiry: 4.1, firstResponse: '1.8h', costPerInquiry: '$24' },
  { key: 'whatsapp', open: 48.3, reply: 24.8, inquiry: 5.2, firstResponse: '24min', costPerInquiry: '$11' },
]

const BAR_KEYS: readonly ChannelKey3[] = ['email', 'linkedin', 'whatsapp']

interface TipEntry { name?: string; value?: number | string; color?: string }

function BarTooltip({ active, payload, label }: { active?: boolean; payload?: TipEntry[]; label?: string }) {
  if (!active || !payload || payload.length === 0) return null
  return (
    <div className="rounded-lg bg-pine-950 px-3 py-2 text-caption text-white shadow-raised">
      <p className="mb-1 font-medium">{label}</p>
      {payload.map((entry) => (
        <div key={entry.name} className="flex items-center gap-1.5 py-0.5">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: entry.color }} />
          <span className="text-pine-200">{entry.name}</span>
          <span className="ml-auto pl-4 font-mono font-medium">{entry.value}%</span>
        </div>
      ))}
    </div>
  )
}

/**
 * 渠道对比（analytics.md §3）：左 60% 分组柱状图（渠道色）+ 右 40% 明细表。
 * hover 柱组其余降透明度 0.4；柱生长 600ms 按组 stagger 80ms。
 */
export function ChannelCompare() {
  const [hoverGroup, setHoverGroup] = useState<number | null>(null)

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
      {/* 左：分组柱状图（60%） */}
      <div className="lg:col-span-3">
        <div className="h-[260px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={METRIC_GROUPS as unknown as Record<string, unknown>[]}
              margin={{ top: 8, right: 8, bottom: 0, left: -22 }}
              barCategoryGap="30%"
              onMouseMove={(state) => {
                const idx = (state as { activeTooltipIndex?: number | string })?.activeTooltipIndex
                setHoverGroup(typeof idx === 'number' ? idx : null)
              }}
              onMouseLeave={() => setHoverGroup(null)}
            >
              <CartesianGrid vertical={false} stroke="#E8E3D6" strokeDasharray="4 4" />
              <XAxis
                dataKey="metric"
                tick={{ fontSize: 12, fill: '#948B77' }}
                tickLine={false}
                axisLine={false}
                tickMargin={8}
              />
              <YAxis hide domain={[0, 70]} />
              <Tooltip content={<BarTooltip />} cursor={{ fill: 'rgba(243,240,232,0.6)' }} />
              {BAR_KEYS.map((key, i) => (
                <Bar
                  key={key}
                  dataKey={key}
                  name={CHANNEL_MAP[key].label}
                  fill={CHANNEL_MAP[key].color}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={36}
                  isAnimationActive
                  animationDuration={600}
                  animationBegin={i * 80}
                >
                  {METRIC_GROUPS.map((g, gi) => (
                    <Cell
                      key={g.metric}
                      fillOpacity={hoverGroup === null || hoverGroup === gi ? 1 : 0.4}
                      className="transition-opacity duration-fast"
                    />
                  ))}
                </Bar>
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
        {/* 图例 */}
        <div className="mt-2 flex items-center justify-center gap-5">
          {BAR_KEYS.map((key) => (
            <span key={key} className="inline-flex items-center gap-1.5 text-caption text-sand-600">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: CHANNEL_MAP[key].color }} />
              {CHANNEL_MAP[key].label}
            </span>
          ))}
        </div>
      </div>

      {/* 右：明细表（40%） */}
      <div className="lg:col-span-2">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-sand-100">
              <th className="rounded-l-md px-3 py-2 text-caption font-medium text-sand-600">渠道</th>
              <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">打开率</th>
              <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">回复率</th>
              <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">询盘率</th>
              <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">平均首响</th>
              <th className="rounded-r-md px-3 py-2 text-right text-caption font-medium text-sand-600">单询盘成本</th>
            </tr>
          </thead>
          <tbody>
            {DETAILS.map((d) => (
              <tr key={d.key} className="border-b border-sand-200 transition-colors duration-fast last:border-0 hover:bg-sand-100">
                <td className="px-3 py-2.5">
                  <span className="inline-flex items-center gap-1.5 text-body-sm font-medium text-sand-800">
                    <ChannelIcon channel={d.key} size={14} />
                    {CHANNEL_MAP[d.key].label}
                  </span>
                </td>
                <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{d.open}%</td>
                <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{d.reply}%</td>
                <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{d.inquiry}%</td>
                <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{d.firstResponse}</td>
                <td className="px-3 py-2.5 text-right font-mono text-body-sm font-medium text-sand-900">{d.costPerInquiry}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 rounded-lg bg-pine-50 px-3.5 py-3">
          <p className="text-caption leading-relaxed text-pine-700">
            <span className="font-semibold">结论：</span>
            WhatsApp 回复最快、单询盘成本最低，建议经销商客群优先使用；LinkedIn 打开率领先，适合制造商决策人。
          </p>
        </div>
      </div>
    </div>
  )
}
