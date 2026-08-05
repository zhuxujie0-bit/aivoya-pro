import { cn } from '@/lib/utils'
import { ScoreBar } from './ScoreBar'

export interface TrioScores {
  /** 线索可信度 */
  credibility: number | null
  /** 采购成熟度 */
  maturity: number | null
  /** 触达优先级 */
  priority: number | null
}

const ITEMS = [
  { key: 'credibility', short: '可信', full: '线索可信度' },
  { key: 'maturity', short: '成熟', full: '采购成熟度' },
  { key: 'priority', short: '优先', full: '触达优先级' },
] as const

interface ScoreTrioProps {
  scores: TrioScores
  /** mini：表格内三条 mini bar；gauge：详情三个 72px 环形（design.md §7.3） */
  variant?: 'mini' | 'gauge'
  showLabels?: boolean
  className?: string
}

/** 三维评分（design.md §7.3：线索可信度 / 采购成熟度 / 触达优先级） */
export function ScoreTrio({ scores, variant = 'mini', showLabels = true, className }: ScoreTrioProps) {
  if (variant === 'gauge') {
    return (
      <div className={cn('flex items-start justify-center gap-6', className)}>
        {ITEMS.map((item) => (
          <ScoreBar key={item.key} variant="gauge" value={scores[item.key]} label={item.full} />
        ))}
      </div>
    )
  }
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {ITEMS.map((item) => (
        <div key={item.key} className="flex items-center gap-2">
          {showLabels && <span className="w-7 shrink-0 text-caption text-sand-500">{item.short}</span>}
          <ScoreBar value={scores[item.key]} />
        </div>
      ))}
    </div>
  )
}
