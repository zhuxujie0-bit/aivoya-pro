import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

interface EmptyStateProps {
  icon: LucideIcon
  /** 空状态标题（h3 / display-lg） */
  title: string
  /** 说明价值 + 引导动作（design.md §9） */
  description?: string
  actionLabel?: string
  onAction?: () => void
  className?: string
}

/** 空状态（design.md §7.12：中央线性图标 64px sand-300 + h3 + caption + 主按钮） */
export function EmptyState({ icon: Icon, title, description, actionLabel, onAction, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-16 text-center', className)}>
      <Icon size={64} strokeWidth={1} className="text-sand-300" aria-hidden />
      <h3 className="mt-4 text-h3 text-sand-900">{title}</h3>
      {description && <p className="mt-1.5 max-w-sm text-caption text-sand-600">{description}</p>}
      {actionLabel && (
        <Button className="mt-5 bg-pine-800 text-white hover:bg-pine-700" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  )
}
