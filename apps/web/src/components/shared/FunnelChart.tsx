import { motion } from 'framer-motion'
import { MoveDown } from 'lucide-react'
import { fmtNum, type FunnelStage } from '@/data/mock'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useLanguage } from '@/i18n/LanguageProvider'

/** 阶段色：pine-600 → amber-500 线性插值（阶段越深越金，design.md §7.6） */
function stageColor(t: number): string {
  const a = [38, 89, 71] // pine-600
  const b = [217, 142, 43] // amber-500
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t))
  return `rgb(${c[0]},${c[1]},${c[2]})`
}

interface FunnelChartProps {
  stages?: readonly FunnelStage[]
  className?: string
}

/** 增长漏斗（design.md §7.6：7 阶段横条，对数宽度 + min 64px，转化率 caption，stagger 90ms） */
export function FunnelChart({ stages = [], className }: FunnelChartProps) {
  const { t } = useLanguage()
  if (stages.length === 0) {
    return <p className={cn('text-body-sm text-sand-500', className)}>{t('shared.noFunnelData')}</p>
  }
  const max = Math.max(1, ...stages.map((s) => s.value))
  const logMax = Math.log(max + 1)
  return (
    <TooltipProvider delayDuration={150}>
      <div className={cn('flex flex-col', className)}>
        {stages.map((stage, i) => {
          const progress = stages.length > 1 ? i / (stages.length - 1) : 0
          const widthPct = Math.max((Math.log(Math.max(0, stage.value) + 1) / logMax) * 100, 10)
          const dark = progress < 0.55
          return (
            <div key={stage.key}>
              {i > 0 && (
                <div className="flex items-center gap-1 py-1 pl-2 text-caption text-sand-500">
                  <MoveDown size={11} className="text-sand-400" />
                  <span className="font-mono">↓ {stage.rateFromPrev?.toFixed(1)}%</span>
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
                      {stage.label}
                    </span>
                    <span className={cn('whitespace-nowrap font-mono text-body-sm font-medium', dark ? 'text-white' : 'text-pine-950')}>
                      {fmtNum(stage.value)}
                    </span>
                  </motion.div>
                </TooltipTrigger>
                <TooltipContent side="right" className="bg-pine-950 text-caption text-white">
                  <p className="font-medium">{stage.label} · {fmtNum(stage.value)}</p>
                  {stage.rateFromPrev !== null && <p>{t('shared.rateFromPreviousStage', { rate: stage.rateFromPrev.toFixed(1) })}</p>}
                  <p className="text-pine-300">{stage.definition}</p>
                </TooltipContent>
              </Tooltip>
            </div>
          )
        })}
      </div>
    </TooltipProvider>
  )
}
