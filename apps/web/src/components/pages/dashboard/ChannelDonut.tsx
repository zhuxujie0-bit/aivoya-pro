import { useState } from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts'
import { CHANNEL_MAP, KPI, fmtNum, fmtPct } from '@/data/mock'
import { useCountUp } from '@/components/shared'
import { cn } from '@/lib/utils'

interface ChannelSlice {
  key: 'email' | 'linkedin' | 'whatsapp'
  name: string
  value: number
  /** 渠道回复率（design.md §2 图例口径） */
  replyRate: number
  color: string
}

const SLICES: readonly ChannelSlice[] = [
  { key: 'email', name: 'Email', value: KPI.reached.byChannel.email, replyRate: 16.2, color: CHANNEL_MAP.email.color },
  { key: 'linkedin', name: 'LinkedIn', value: KPI.reached.byChannel.linkedin, replyRate: 21.4, color: CHANNEL_MAP.linkedin.color },
  { key: 'whatsapp', name: 'WhatsApp', value: KPI.reached.byChannel.whatsapp, replyRate: 24.8, color: CHANNEL_MAP.whatsapp.color },
]

/** 触达渠道构成环形图（dashboard.md §2：内径 62%，中心 data-md 总计 + 图例列表） */
export function ChannelDonut() {
  const [active, setActive] = useState<string | null>(null)
  const { ref, value: total } = useCountUp<HTMLDivElement>(KPI.reached.value, { duration: 800 })

  return (
    <div ref={ref}>
      <div className="relative mx-auto h-[188px] w-[188px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={SLICES as unknown as Record<string, unknown>[]}
              dataKey="value"
              nameKey="name"
              innerRadius="62%"
              outerRadius="88%"
              paddingAngle={2}
              strokeWidth={2}
              stroke="#ffffff"
              isAnimationActive
              animationDuration={800}
              animationEasing="ease-out"
              onMouseEnter={(data) => setActive((data as unknown as ChannelSlice).key)}
              onMouseLeave={() => setActive(null)}
            >
              {SLICES.map((s) => (
                <Cell
                  key={s.key}
                  fill={s.color}
                  opacity={active === null || active === s.key ? 1 : 0.35}
                  className="transition-opacity duration-fast"
                />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        {/* 中心总计（data-md） */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-display text-data-md text-sand-900">{fmtNum(Math.round(total))}</span>
          <span className="text-caption text-sand-500">总触达</span>
        </div>
      </div>

      {/* 图例列表：渠道色点 + 名称 + 数值 + 占比 + 回复率 */}
      <ul className="mt-4 flex flex-col">
        {SLICES.map((s) => {
          const share = (s.value / KPI.reached.value) * 100
          return (
            <li
              key={s.key}
              className={cn(
                'flex cursor-default items-center gap-2.5 rounded-md px-2 py-2 transition-colors duration-fast',
                active === s.key && 'bg-sand-100',
              )}
              onMouseEnter={() => setActive(s.key)}
              onMouseLeave={() => setActive(null)}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
              <span className="flex-1 text-body-sm font-medium text-sand-800">{s.name}</span>
              <span className="font-mono text-body-sm font-medium text-sand-900">{fmtNum(s.value)}</span>
              <span className="w-12 text-right font-mono text-caption text-sand-500">{fmtPct(share)}</span>
              <span className="w-[86px] text-right text-caption text-sand-500">
                回复率 <span className="font-mono text-sand-700">{fmtPct(s.replyRate)}</span>
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
