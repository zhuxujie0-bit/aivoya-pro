import { AnimatePresence, motion } from 'framer-motion'
import { BarChart3, MoveDown } from 'lucide-react'
import { EmptyState } from '@/components/shared/EmptyState'
import { fmtNum } from '@/data/mock'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useLanguage } from '@/i18n/LanguageProvider'

const FUNNEL_LABEL_KEYS: Record<string, string> = {
  discovered: 'dashboard.funnelStageDiscovered',
  verified: 'dashboard.funnelStageVerified',
  reached: 'dashboard.funnelStageReached',
  opened: 'dashboard.funnelStageOpened',
  replied: 'dashboard.funnelStageReplied',
  inquiry: 'dashboard.funnelStageInquiry',
  deal: 'dashboard.funnelStageDeal',
}

const FUNNEL_DEFINITION_KEYS: Record<string, string> = {
  discovered: 'dashboard.funnelDefinitionDiscovered',
  verified: 'dashboard.funnelDefinitionVerified',
  reached: 'dashboard.funnelDefinitionReached',
  opened: 'dashboard.funnelDefinitionOpened',
  replied: 'dashboard.funnelDefinitionReplied',
  inquiry: 'dashboard.funnelDefinitionInquiry',
  deal: 'dashboard.funnelDefinitionDeal',
}

/** 阶段色：pine-600 → amber-500 线性插值（阶段越深越金，design.md §7.6） */
function stageColor(t: number): string {
  const a = [38, 89, 71] // pine-600
  const b = [217, 142, 43] // amber-500
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t))
  return `rgb(${c[0]},${c[1]},${c[2]})`
}

export interface GrowthFunnelStage {
  key: string
  label: string
  value: number
  rateFromPrev: number | null
  definition: string
}

interface GrowthFunnelProps {
  stages: readonly GrowthFunnelStage[]
  previous?: Readonly<Record<string, number>>
  compare: boolean
  loading?: boolean
  error?: string | null
  className?: string
}

/** 增长漏斗（design.md §7.6 + dashboard.md §2：对数宽度 min 64px，转化率 caption，可选上月幻影条） */
export function GrowthFunnel({ stages, previous = {}, compare, loading = false, error, className }: GrowthFunnelProps) {
  const { t } = useLanguage()

  if (loading) return <div className={cn('h-[360px] animate-pulse rounded-md bg-sand-100', className)} aria-label={t('dashboard.funnelDataLoading')} />
  if (error || stages.length === 0 || stages.every((stage) => stage.value === 0)) {
    return (
      <EmptyState
        icon={BarChart3}
        title={t('dashboard.funnelDataEmpty')}
        description={error ?? t('dashboard.funnelDataEmptyDescription')}
        className={cn('h-[360px] py-8', className)}
      />
    )
  }

  const max = Math.max(...stages.map((s) => s.value), 1)
  const logMax = Math.log(max)

  return (
    <TooltipProvider delayDuration={150}>
      <div className={cn('flex flex-col', className)}>
        {stages.map((stage, i) => {
          const progress = stages.length > 1 ? i / (stages.length - 1) : 0
          const widthPct = stage.value > 0 ? Math.max((Math.log(stage.value) / logMax) * 100, 10) : 10
          const prev = previous[stage.key]
          const prevPct = prev && prev > 0 ? Math.max((Math.log(prev) / logMax) * 100, 10) : 0
          const dark = progress < 0.55
          const labelKey = FUNNEL_LABEL_KEYS[stage.key]
          const definitionKey = FUNNEL_DEFINITION_KEYS[stage.key]
          const stageLabel = labelKey ? t(labelKey) : stage.label
          const stageDefinition = definitionKey ? t(definitionKey) : stage.definition
          return (
            <div key={stage.key}>
              {i > 0 && (
                <div className="flex items-center gap-1 py-1 pl-2 text-caption text-sand-500">
                  <MoveDown size={11} className="text-sand-400" />
                  <span className="font-mono">↓ {stage.rateFromPrev?.toFixed(1)}%</span>
                  {compare && prev !== undefined && (
                    <span className="font-mono text-[10px] text-sand-400">
                      {t('dashboard.previousPeriodValue', { value: fmtNum(prev) })}
                    </span>
                  )}
                </div>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <motion.div
                    className="flex h-9 cursor-default items-center justify-between gap-2 rounded-md px-3"
                    style={{ backgroundColor: stageColor(progress), minWidth: 64 }}
                    initial={{ width: 0 }}
                    whileInView={{ width: `${widthPct}%` }}
                    viewport={{ once: true, amount: 0.3 }}
                    transition={{ duration: 0.7, delay: i * 0.09, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <span className={cn('whitespace-nowrap text-caption font-medium', dark ? 'text-white' : 'text-pine-950')}>
                      {stageLabel}
                    </span>
                    <span className={cn('whitespace-nowrap font-mono text-body-sm font-medium', dark ? 'text-white' : 'text-pine-950')}>
                      {fmtNum(stage.value)}
                    </span>
                  </motion.div>
                </TooltipTrigger>
                <TooltipContent side="right" className="bg-pine-950 text-caption text-white">
                  <p className="font-medium">
                    {stageLabel} · {fmtNum(stage.value)}
                  </p>
                  {stage.rateFromPrev !== null && <p>{t('dashboard.conversionRateValue', { value: stage.rateFromPrev.toFixed(1) })}</p>}
                  {prev !== undefined && <p>{t('dashboard.previousPeriodSameWindow', { value: fmtNum(prev) })}</p>}
                  <p className="text-pine-300">{stageDefinition}</p>
                </TooltipContent>
              </Tooltip>
              {/* 上月幻影条（dashboard.md §2：虚线 sand-300） */}
              <AnimatePresence initial={false}>
                {compare && prev !== undefined && prev > 0 && (
                  <motion.div
                    key="ghost"
                    className="mt-1 overflow-hidden"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 8 }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.25, delay: 0.15 + i * 0.03 }}
                  >
                    <motion.div
                      className="h-2 rounded-sm border border-dashed border-sand-300 bg-sand-300/40"
                      initial={{ width: 0 }}
                      animate={{ width: `${prevPct}%` }}
                      transition={{ duration: 0.5, delay: 0.2 + i * 0.09, ease: [0.16, 1, 0.3, 1] }}
                      style={{ minWidth: 48 }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )
        })}
      </div>
    </TooltipProvider>
  )
}
