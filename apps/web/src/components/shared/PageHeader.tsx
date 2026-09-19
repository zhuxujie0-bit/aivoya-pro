import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { PageHeadingContext, usePageHeadingPublisher, type PageHeading, type PageHeadingStore } from './page-heading'

/**
 * 页名与副标题显示在顶栏，不在正文里。
 *
 * 之前两处都写：顶栏一行、正文 H1 再一行，加上侧栏高亮和面包屑，同一个词一屏出现四次。
 * 现在只留顶栏一处，正文从内容直接开始，首屏能多看到一块内容。
 */
export function PageHeadingProvider({ children }: { children: ReactNode }) {
  const [heading, setHeading] = useState<PageHeading | null>(null)
  const value = useMemo<PageHeadingStore>(() => ({ heading, publish: setHeading }), [heading])
  return <PageHeadingContext.Provider value={value}>{children}</PageHeadingContext.Provider>
}

interface PageHeaderProps {
  /** 页面标题，渲染在顶栏 */
  title: ReactNode
  /** 描述（caption），跟着标题一起渲染在顶栏 */
  description?: ReactNode
  /** 右侧操作区（每页至多 1 个主 CTA + 1 个 amber 强调操作，design.md §5.3），渲染在顶栏右侧 */
  actions?: ReactNode
  className?: string
}

/**
 * 页面头。标题、描述、操作按钮全部上报给顶栏渲染，这里不输出任何 DOM，
 * 正文于是能直接从内容开始。
 *
 * 操作按钮也一起上移，是因为把它单独留在正文会占掉一整行：左边空着、右边两个按钮，
 * 内容仍旧被往下推——那就失去了把标题挪走的意义。
 */
export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  const publish = usePageHeadingPublisher()

  useEffect(() => {
    if (!publish) return
    publish({ title, description, actions })
    return () => publish(null)
  }, [publish, title, description, actions])

  // 顶栏已经接手，这里不再输出 DOM。
  if (publish) return null

  // 没有 Provider——页面被单独渲染（单元测试、以后可能出现的独立壳）——就地渲染，
  // 否则标题和操作按钮会凭空消失。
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
