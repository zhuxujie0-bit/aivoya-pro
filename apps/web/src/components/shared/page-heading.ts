import { createContext, useContext, type ReactNode } from 'react'

export interface PageHeading {
  readonly title: ReactNode
  readonly description?: ReactNode
  /** 页面级操作按钮，渲染在顶栏右侧、全局图标之前。 */
  readonly actions?: ReactNode
}

export interface PageHeadingStore {
  readonly heading: PageHeading | null
  readonly publish: (heading: PageHeading | null) => void
}

/**
 * 页名与副标题从页面传到顶栏的通道。
 *
 * 顶栏要显示的副标题是页面算出来的动态文案（「共 8 份资产」「11 个产品知识档案」，还带
 * loading / 失败态），AppLayout 光凭路由取不到，所以由 PageHeader 往上报、顶栏消费。
 *
 * context 与 hook 单独放在这个文件，是因为 PageHeader.tsx 只能导出组件——
 * 组件文件里混入非组件导出会破坏 Fast Refresh（react-refresh/only-export-components）。
 */
export const PageHeadingContext = createContext<PageHeadingStore | null>(null)

/** 顶栏读当前页上报的标题；页面没上报时返回 null，由顶栏回退到按路由取的静态页名。 */
export function usePageHeading(): PageHeading | null {
  return useContext(PageHeadingContext)?.heading ?? null
}

/** 供 PageHeader 上报用；未包 Provider 时返回 undefined，组件据此跳过上报。 */
export function usePageHeadingPublisher(): PageHeadingStore['publish'] | undefined {
  return useContext(PageHeadingContext)?.publish
}
