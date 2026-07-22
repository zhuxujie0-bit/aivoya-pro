import { AnimatePresence, motion } from 'framer-motion'
import { MoveDown } from 'lucide-react'
import { FUNNEL, fmtNum } from '@/data/mock'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

/** 阶段色：pine-600 → amber-500 线性插值（阶段越深越金，design.md §7.6） */
function stageColor(t: number): string {
  const a = [38, 89, 71] // pine-600
  const b = [217, 142, 43] // amber-500
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t))
  return `rgb(${c[0]},${c[1]},${c[2]})`
}

/** 上月漏斗值（由 design.md §10 本期值与环比 delta 反推，供「较上月」幻影条演示） */
export const FUNNEL_PREV: Record<string, number> = {
  discovered: 10580,
  verified: 2529,
  reached: 1333,
  opened: 700,
  replied: 220,
  inquiry: 44,
  deal: 4,
}

interface GrowthFunnelProps {
  /** 开启后每条下方显示上月虚线幻影条（sand-300） */
  compare: boolean
  className?: string
}

/** 增长漏斗（design.md §7.6 + dashboard.md §2：对数宽度 min 64px，转化率 caption，可选上月幻影条） */
export function GrowthFunnel({ compare, className }: GrowthFunnelProps) {
  const max = Math.max(...FUNNEL.map((s) => s.value))
  const logMax = Math.log(max)

  return (
    <TooltipProvider delayDuration={150}>
      <div className={cn('flex flex-col', className)}>
        {FUNNEL.map((stage, i) => {
          const t = FUNNEL.length > 1 ? i / (FUNNEL.length - 1) : 0
          const widthPct = Math.max((Math.log(stage.value) / logMax) * 100, 10)
          const prev = FUNNEL_PREV[stage.key]
          const prevPct = prev ? Math.max((Math.log(prev) / logMax) * 100, 10) : 0
          const dark = t < 0.55
          return (
            <div key={stage.key}>
              {i > 0 && (
                <div className="flex items-center gap-1 py-1 pl-2 text-caption text-sand-500">
                  <MoveDown size={11} className="text-sand-400" />
                  <span className="font-mono">↓ {stage.rateFromPrev?.toFixed(1)}%</span>
                  {compare && prev && (
                    <span className="font-mono text-[10px] text-sand-400">
                      （上月 {fmtNum(prev)}）
                    </span>
                  )}
                </div>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <motion.div
                    className="flex h-9 cursor-default items-center justify-between gap-2 rounded-md px-3"
                    style={{ backgroundColor: stageColor(t), minWidth: 64 }}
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
                  <p className="font-medium">
                    {stage.label} · {fmtNum(stage.value)}
                  </p>
                  {stage.rateFromPrev !== null && <p>转化率 {stage.rateFromPrev.toFixed(1)}%</p>}
                  {prev && <p>上月同期 {fmtNum(prev)}</p>}
                  <p className="text-pine-300">{stage.definition}</p>
                </TooltipContent>
              </Tooltip>
              {/* 上月幻影条（dashboard.md §2：虚线 sand-300） */}
              <AnimatePresence initial={false}>
                {compare && prev && (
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
