import { FlaskConical } from 'lucide-react'
import { cn } from '@/lib/utils'

interface DemoBadgeProps {
  className?: string
  /** 悬浮说明，默认解释该模块尚未接入真实数据源。 */
  title?: string
}

/**
 * 统一的「演示数据」标签：挂在所有尚未接入真实后端的模块标题旁，
 * 明确区分真实数据与展示用固定/静态数据，不冒充 LIVE。
 */
export function DemoBadge({ className, title = '该模块尚未接入真实数据源，当前展示为演示数据' }: DemoBadgeProps) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-caption font-medium text-amber-700',
        className,
      )}
    >
      <FlaskConical size={11} aria-hidden />
      演示数据
    </span>
  )
}
