import type { LucideIcon } from 'lucide-react'
import { TrendingDown, TrendingUp } from 'lucide-react'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
import { fmtNum } from '@/data/mock'
import { useCountUp } from '@/components/shared'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

interface KpiCardProps {
  /** 指标名（caption sand-600） */
  label: string
  /** 数值（data-lg，count-up 800ms） */
  value: number
  icon?: LucideIcon
  /** 环比 delta（正负决定 success/danger 着色与箭头） */
  delta?: number
  /** 完全自定义 delta 文案（如 '+2.1pt' / '+5'） */
  deltaText?: string
  /** delta 徽标旁说明，默认「较上月」 */
  deltaLabel?: string
  /** sparkline 数据（pine-300 线 + pine-50 填充，40px 高，无轴，路径绘制 900ms） */
  spark?: readonly number[]
  /** 数值格式化（默认千分位整数） */
  format?: (v: number) => string
  /** 数值小数位 */
  decimals?: number
  /** 数值后缀（如 %） */
  suffix?: string
  /** 副标 caption（如「验证通过率 61.2%」） */
  subline?: string
  /** 琥珀金强调数值（全行唯一强调色，design §2.1 amber-600） */
  accent?: boolean
  /** hover tooltip 口径说明 */
  tip?: string
  /** 标记为示例数据（尚无真实后端来源时，诚实标注「示例」徽标） */
  demo?: boolean
  /** 真实来源失败时显示不可用态，不把 0 误当作查询结果 */
  unavailable?: boolean
  /** 首次加载真实数据中（显示骨架而非数值） */
  loading?: boolean
  className?: string
}

/**
 * KPI 卡（design.md §7.1 完整形态：label + 图标 + data-lg count-up + delta 徽章
 * + 副标 caption + sparkline 路径绘制 900ms + hover 口径 tooltip）。
 */
export function KpiCard({
  label,
  value,
  icon: Icon,
  delta,
  deltaText,
  deltaLabel = '较上月',
  spark,
  format,
  decimals = 0,
  suffix = '',
  subline,
  accent = false,
  tip,
  demo = false,
  unavailable = false,
  loading = false,
  className,
}: KpiCardProps) {
  const { ref, value: current } = useCountUp<HTMLDivElement>(unavailable ? 0 : value, { duration: 800, decimals })
  const display = unavailable
    ? '—'
    : format
      ? format(current)
      : `${fmtNum(Math.round(current * 10 ** decimals) / 10 ** decimals)}${suffix}`
  const positive = (delta ?? 0) >= 0
  const min = spark ? Math.min(...spark) : 0
  const max = spark ? Math.max(...spark) : 1
  const span = max - min || 1
  const points = spark
    ? spark.map((v, i) => `${(i / (spark.length - 1)) * 100},${36 - ((v - min) / span) * 30}`).join(' ')
    : ''

  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            ref={ref}
            className={cn(
              'h-full rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-all duration-fast',
              'hover:-translate-y-0.5 hover:shadow-raised',
              className,
            )}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-caption text-sand-600">
                {label}
                {demo && (
                  <span className="rounded bg-sand-100 px-1.5 py-0.5 text-micro font-medium text-sand-500">
                    示例
                  </span>
                )}
              </span>
              {Icon && <Icon size={16} className="text-sand-400" />}
            </div>
            {loading ? (
              <div className="mt-2 h-9 w-24 animate-pulse rounded bg-sand-100" aria-hidden />
            ) : (
              <div
                className={cn(
                  'mt-2 font-display text-data-lg',
                  accent ? 'text-amber-600' : 'text-sand-900',
                )}
              >
                {display}
              </div>
            )}
            <div className="mt-2 flex items-end justify-between gap-2">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex items-center gap-1.5">
                  {delta !== undefined && (
                    <span
                      className={cn(
                        'inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-caption font-medium',
                        positive ? 'bg-success-bg text-success' : 'bg-danger-bg text-danger',
                      )}
                    >
                      {positive ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                      {deltaText ?? `${positive ? '↑' : '↓'} ${Math.abs(delta).toFixed(1)}%`}
                    </span>
                  )}
                  <span className="text-caption text-sand-500">{deltaLabel}</span>
                </div>
                {subline && <p className="truncate text-caption text-sand-500">{subline}</p>}
              </div>
              {spark && spark.length > 1 && (
                <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-10 w-20 shrink-0" aria-hidden>
                  <polygon points={`0,40 ${points} 100,40`} fill="#F0F6F2" />
                  <motion.polyline
                    points={points}
                    fill="none"
                    stroke="#7AAE97"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                    initial={{ pathLength: 0 }}
                    whileInView={{ pathLength: 1 }}
                    viewport={{ once: true, amount: 0.4 }}
                    transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
                  />
                </svg>
              )}
            </div>
          </div>
        </TooltipTrigger>
        {tip && (
          <TooltipContent side="bottom" className="max-w-[240px] bg-pine-950 text-caption text-white">
            {tip}
          </TooltipContent>
        )}
      </Tooltip>
    </TooltipProvider>
  )
}
