import { cn } from '@/lib/utils'
import { STAGE_META, type LeadStageEx } from './leads-data'

/** 阶段徽章（leads.md §4：新发现 sand / 已验证 pine-100 / 已触达 info / 已回复 pine-600 白字 / 询盘中 amber-500 白字 / 成交 success / 高风险 danger） */
export function StageBadge({ stage, className }: { stage: LeadStageEx; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center whitespace-nowrap rounded-full px-2 text-caption font-medium',
        STAGE_META[stage].badge,
        className,
      )}
    >
      {stage}
    </span>
  )
}
