import { motion } from 'framer-motion'
import { MoveDown } from 'lucide-react'
import { fmtNum } from '@/data/mock'
import { cn } from '@/lib/utils'

/** 阶段色：pine-600 → amber-500 线性插值（design.md §7.6） */
function stageColor(t: number): string {
  const a = [38, 89, 71]
  const b = [217, 142, 43]
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t))
  return `rgb(${c[0]},${c[1]},${c[2]})`
}

interface CompareStage {
  key: string
  label: string
  value: number
  /** 上期值（由 §10 本期值与环比 delta 反推） */
  prev: number
  rateFromPrev: number | null
  /** 转化率环比 delta（pt） */
  deltaPt: number | null
}

/** 漏斗对比数据（analytics.md §2：7 阶段同 design.md §10，上期由 delta 反推） */
const COMPARE_FUNNEL: readonly CompareStage[] = [
  { key: 'discovered', label: '发现', value: 12847, prev: 10580, rateFromPrev: null, deltaPt: null },
  { key: 'verified', label: '验证', value: 3296, prev: 2529, rateFromPrev: 25.7, deltaPt: 1.8 },
  { key: 'reached', label: '触达', value: 1842, prev: 1333, rateFromPrev: 55.9, deltaPt: 3.2 },
  { key: 'opened', label: '打开', value: 1000, prev: 700, rateFromPrev: 54.3, deltaPt: 1.8 },
  { key: 'replied', label: '回复', value: 342, prev: 220, rateFromPrev: 18.6, deltaPt: 2.1 },
  { key: 'inquiry', label: '询盘', value: 67, prev: 44, rateFromPrev: 19.6, deltaPt: -0.4 },
  { key: 'deal', label: '成交', value: 6, prev: 4, rateFromPrev: 9.0, deltaPt: -0.1 },
]

interface CompareFunnelProps {
  /** 「对比上期」开关（默认开）：显示上期幻影条与 delta */
  compare: boolean
  className?: string
}

/** 漏斗对比（analytics.md §2：本期实条 + 上期幻影条 50% 高叠于后，转化率标签带 delta） */
export function CompareFunnel({ compare, className }: CompareFunnelProps) {
  const max = Math.max(...COMPARE_FUNNEL.map((s) => s.value))
  const logMax = Math.log(max)

  return (
    <div className={cn('flex flex-col', className)}>
      {/* 图例 */}
      <div className="mb-3 flex items-center gap-4 text-caption text-sand-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3 rounded-[2px] bg-pine-600" /> 本期
        </span>
        <span className={cn('inline-flex items-center gap-1.5 transition-opacity duration-fast', !compare && 'opacity-40')}>
          <span className="h-2 w-3 rounded-[2px] bg-sand-300" /> 上期
        </span>
      </div>

      {COMPARE_FUNNEL.map((stage, i) => {
        const t = COMPARE_FUNNEL.length > 1 ? i / (COMPARE_FUNNEL.length - 1) : 0
        const widthPct = Math.max((Math.log(stage.value) / logMax) * 100, 12)
        const prevPct = Math.max((Math.log(stage.prev) / logMax) * 100, 12)
        return (
          <div key={stage.key}>
            {i > 0 && (
              <div className="flex items-center gap-1 py-0.5 pl-2 text-caption text-sand-500">
                <MoveDown size={11} className="text-sand-400" />
                <span className="font-mono">{stage.rateFromPrev?.toFixed(1)}%</span>
                {compare && stage.deltaPt !== null && (
                  <span
                    className={cn(
                      'font-mono text-[10px] font-medium',
                      stage.deltaPt >= 0 ? 'text-success' : 'text-danger',
                    )}
                  >
                    {stage.deltaPt >= 0 ? '↑' : '↓'}
                    {Math.abs(stage.deltaPt).toFixed(1)}pt
                  </span>
                )}
              </div>
            )}
            <div className="flex items-center gap-3">
              {/* 双条：幻影条（50% 高）叠于后 + 本期实条 */}
              <div className="relative h-8 flex-1">
                {compare && (
                  <motion.div
                    className="absolute left-0 top-0 h-4 rounded-sm bg-sand-300/70"
                    initial={{ width: 0 }}
                    whileInView={{ width: `${prevPct}%` }}
                    viewport={{ once: true, amount: 0.3 }}
                    transition={{ duration: 0.6, delay: 0.2 + i * 0.09, ease: [0.16, 1, 0.3, 1] }}
                    style={{ minWidth: 40 }}
                  />
                )}
                <motion.div
                  className="absolute bottom-0 left-0 flex h-6 items-center justify-between gap-2 rounded-sm px-2.5"
                  style={{ backgroundColor: stageColor(t), minWidth: 56 }}
                  initial={{ width: 0 }}
                  whileInView={{ width: `${widthPct}%` }}
                  viewport={{ once: true, amount: 0.3 }}
                  transition={{ duration: 0.7, delay: i * 0.09, ease: [0.16, 1, 0.3, 1] }}
                >
                  <span className={cn('whitespace-nowrap text-[11px] font-medium', t < 0.55 ? 'text-white' : 'text-pine-950')}>
                    {stage.label}
                  </span>
                </motion.div>
              </div>
              {/* 右侧数值 */}
              <div className="flex w-[132px] shrink-0 items-baseline justify-end gap-1.5">
                <span className="font-mono text-body-sm font-medium text-sand-900">{fmtNum(stage.value)}</span>
                {compare && (
                  <span className="font-mono text-[10px] text-sand-400">/ {fmtNum(stage.prev)}</span>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
