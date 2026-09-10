import { motion } from 'framer-motion'
import { MoveDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatAnalyticsNumber } from '@/lib/analytics/client'
import { AnalyticsLoading, AnalyticsUnavailable } from './AnalyticsBlockState'
import { useLanguage } from '@/i18n/LanguageProvider'
import { funnelStageLabel } from '@/lib/dashboard-analytics/funnel-presentation'

/** 阶段色：pine-600 → amber-500 线性插值（design.md §7.6） */
function stageColor(t: number): string {
  const a = [38, 89, 71]
  const b = [217, 142, 43]
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t))
  return `rgb(${c[0]},${c[1]},${c[2]})`
}

export interface CompareStage {
  key: string
  label: string
  copySource?: string
  value: number
  /** 上期值（由 §10 本期值与环比 delta 反推） */
  prev: number
  rateFromPrev: number | null
  /** 转化率环比 delta（pt） */
  deltaPt: number | null
}

interface CompareFunnelProps {
  /** 「对比上期」开关（默认开）：显示上期幻影条与 delta */
  compare: boolean
  funnel: CompareStage[] | null
  loading?: boolean
  error?: string | null
  className?: string
}

/** 漏斗对比（analytics.md §2：本期实条 + 上期幻影条 50% 高叠于后，转化率标签带 delta） */
export function CompareFunnel({ compare, funnel, loading = false, error = null, className }: CompareFunnelProps) {
  const { t } = useLanguage()
  if (loading) return <AnalyticsLoading />
  if (error) return <AnalyticsUnavailable message={error} />
  if (!funnel) return null

  const max = Math.max(...funnel.map((s) => s.value), 0)
  const logMax = Math.log(max)

  return (
    <div className={cn('flex flex-col', className)}>
      {/* 图例 */}
      <div className="mb-3 flex items-center gap-4 text-caption text-sand-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3 rounded-[2px] bg-pine-600" /> {t('analytics.currentPeriod')}
        </span>
        <span className={cn('inline-flex items-center gap-1.5 transition-opacity duration-fast', !compare && 'opacity-40')}>
          <span className="h-2 w-3 rounded-[2px] bg-sand-300" /> {t('analytics.previousPeriod')}
        </span>
      </div>

      {funnel.map((stage, i) => {
        const progress = funnel.length > 1 ? i / (funnel.length - 1) : 0
        const widthPct = stage.value > 0 && max > 0 ? Math.max((Math.log(stage.value) / logMax) * 100, 12) : 0
        const prevPct = stage.prev > 0 && max > 0 ? Math.max((Math.log(stage.prev) / logMax) * 100, 12) : 0
        return (
          <div key={stage.key}>
            {i > 0 && (
              <div className="flex items-center gap-1 py-0.5 pl-2 text-caption text-sand-500">
                <MoveDown size={11} className="text-sand-400" />
                <span className="font-mono">{stage.rateFromPrev === null ? '—' : `${stage.rateFromPrev.toFixed(1)}%`}</span>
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
                  style={{ backgroundColor: stageColor(progress), minWidth: 'fit-content' }}
                  initial={{ width: 0 }}
                  whileInView={{ width: `${widthPct}%` }}
                  viewport={{ once: true, amount: 0.3 }}
                  transition={{ duration: 0.7, delay: i * 0.09, ease: [0.16, 1, 0.3, 1] }}
                >
                  <span className={cn('whitespace-nowrap text-[11px] font-medium', progress < 0.55 ? 'text-white' : 'text-pine-950')}>
                    {funnelStageLabel(stage, t)}
                  </span>
                </motion.div>
              </div>
              {/* 右侧数值 */}
              <div className="flex w-[132px] shrink-0 items-baseline justify-end gap-1.5">
                <span className="font-mono text-body-sm font-medium text-sand-900">{formatAnalyticsNumber(stage.value)}</span>
                {compare && (
                  <span className="font-mono text-[10px] text-sand-400">/ {formatAnalyticsNumber(stage.prev)}</span>
                )}
              </div>
            </div>
          </div>
        )
      })}
      <p className="mt-4 rounded-lg bg-sand-100 px-3.5 py-3 text-caption leading-relaxed text-sand-600">
        {t('cx-analytics.funnelRateNote')}
      </p>
    </div>
  )
}
