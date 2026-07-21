import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface PageHeaderProps {
  /** 页面标题（h1 24px） */
  title: ReactNode
  /** 描述（caption） */
  description?: ReactNode
  /** 右侧操作区（每页至多 1 个主 CTA + 1 个 amber 强调操作，design.md §5.3） */
  actions?: ReactNode
  className?: string
}

/** 通用页面头（design.md §5.3：h1 + 描述 caption + 右侧操作区，下方 24px 开始内容） */
export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  return (
    <div className={cn('mb-6 flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        <h1 className="text-h1 text-sand-900">{title}</h1>
        {description && <p className="mt-1 text-caption text-sand-600">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}
