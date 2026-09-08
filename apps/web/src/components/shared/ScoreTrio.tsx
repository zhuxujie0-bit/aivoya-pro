import { cn } from '@/lib/utils'
import { ScoreBar } from './ScoreBar'
import { useLanguage } from '@/i18n/LanguageProvider'

export interface TrioScores {
  /** 线索可信度 */
  credibility: number | null
  /** 采购成熟度 */
  maturity: number | null
  /** 触达优先级 */
  priority: number | null
}

const ITEMS = [
  { key: 'credibility', shortKey: 'shared.credibilityShort', fullKey: 'shared.leadCredibility' },
  { key: 'maturity', shortKey: 'shared.maturityShort', fullKey: 'shared.purchaseMaturity' },
  { key: 'priority', shortKey: 'shared.priorityShort', fullKey: 'shared.outreachPriority' },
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
  const { locale, t } = useLanguage()
  if (variant === 'gauge') {
    return (
      <div className={cn('flex items-start justify-center gap-6', className)}>
        {ITEMS.map((item) => (
          <ScoreBar key={item.key} variant="gauge" value={scores[item.key]} label={t(item.fullKey)} />
        ))}
      </div>
    )
  }
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {ITEMS.map((item) => (
        <div key={item.key} className="flex items-center gap-2">
          {showLabels && (
            <span className={cn('shrink-0 text-caption text-sand-500', locale === 'zh' ? 'w-7' : 'w-14')}>
              {t(item.shortKey)}
            </span>
          )}
          <ScoreBar value={scores[item.key]} />
        </div>
      ))}
    </div>
  )
}
