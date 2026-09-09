import type { LucideIcon } from 'lucide-react'
import { TrendingDown, TrendingUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import { fmtNum } from '@/data/mock'
import { useCountUp } from './useCountUp'
import { useLanguage } from '@/i18n/LanguageProvider'

interface StatCardProps {
  /** 指标名（caption sand-600） */
  label: string
  /** 数值（data-lg，count-up 800ms） */
  value: number
  icon?: LucideIcon
  /** 环比 delta（正负决定 success/danger 着色与箭头） */
  delta?: number
  /** delta 后缀，默认 %；询盘类传 '' 配 deltaText */
  deltaSuffix?: string
  /** 完全自定义 delta 文案（如 '+23 件' / '+2.1pt'） */
  deltaText?: string
  /** delta 徽标旁说明，默认「较上月」 */
  deltaLabel?: string
  /** sparkline 数据（pine-300 线 + pine-50 填充，40px 高，无轴） */
  spark?: readonly number[]
  /** 数值格式化，默认千分位整数 */
  format?: (v: number) => string
  /** 数值小数位（如打开率 54.3 传 1） */
  decimals?: number
  /** 数值后缀（如 %） */
  suffix?: string
  /**
   * 真实来源失败、或分母为 0 算不出比例时显示「—」，不把 0 当成查询结果。
   * 与 dashboard 的 KpiCard 同口径：0 发送时的回复率不是 0%，是未知。
   */
  unavailable?: boolean
  className?: string
}

/** KPI 卡（design.md §7.1：白卡 20px padding，label + 图标 + data-lg + delta 徽章 + sparkline） */
export function StatCard({
  label,
  value,
  icon: Icon,
  delta,
  deltaSuffix = '%',
  deltaText,
  deltaLabel,
  spark,
  format,
  decimals = 0,
  suffix = '',
  unavailable = false,
  className,
}: StatCardProps) {
  const { t } = useLanguage()
  const resolvedDeltaLabel = deltaLabel === undefined ? t('shared.comparedWithLastMonth') : deltaLabel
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
    <div
      ref={ref}
      className={cn(
        'rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-all duration-fast',
        'hover:-translate-y-0.5 hover:shadow-raised',
        className,
      )}
    >
      <div className="flex items-center justify-between">
        <span className="text-caption text-sand-600">{label}</span>
        {Icon && <Icon size={16} className="text-sand-400" />}
      </div>
      <div className="mt-2 font-display text-data-lg text-sand-900">{display}</div>
      <div className="mt-2 flex items-end justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {delta !== undefined && (
            <span
              className={cn(
                'inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-caption font-medium',
                positive ? 'bg-success-bg text-success' : 'bg-danger-bg text-danger',
              )}
            >
              {positive ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
              {deltaText ?? `${positive ? '↑' : '↓'} ${Math.abs(delta).toFixed(1)}${deltaSuffix}`}
            </span>
          )}
          <span className="text-caption text-sand-500">{resolvedDeltaLabel}</span>
        </div>
        {spark && spark.length > 1 && (
          <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-10 w-24 shrink-0" aria-hidden>
            <polygon points={`0,40 ${points} 100,40`} fill="#F0F6F2" />
            <polyline points={points} fill="none" stroke="#7AAE97" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          </svg>
        )}
      </div>
    </div>
  )
}
