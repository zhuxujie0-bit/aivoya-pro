import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface SectionCardProps {
  /** 区块标题（h3 15px） */
  title?: ReactNode
  /** 标题下描述（caption） */
  description?: ReactNode
  /** 标题行右侧操作区 */
  actions?: ReactNode
  className?: string
  /** 内容区 className（默认 p-5） */
  contentClassName?: string
  /** 无头部时内容是否去掉默认 padding */
  noPadding?: boolean
  children: ReactNode
}

/** 白卡容器（design.md §7：rounded-lg + shadow-card + 1px sand-200 边） */
export function SectionCard({
  title,
  description,
  actions,
  className,
  contentClassName,
  noPadding = false,
  children,
}: SectionCardProps) {
  const hasHeader = Boolean(title || description || actions)
  return (
    <section className={cn('rounded-lg border border-sand-200 bg-white shadow-card', className)}>
      {hasHeader && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-sand-200 px-5 py-3.5">
          <div className="min-w-0">
            {title && <h3 className="text-h3 text-sand-900">{title}</h3>}
            {description && <p className="mt-0.5 text-caption text-sand-600">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn(noPadding ? '' : 'p-5', contentClassName)}>{children}</div>
    </section>
  )
}
