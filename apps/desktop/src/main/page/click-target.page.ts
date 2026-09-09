import type { PageHelpers } from './common.js'
import type { PageDocument, PageNode } from './dom-types.js'
import type { PageScript } from './injectable.js'

/**
 * 点击「已识别」的页面控件。
 *
 * 只认白名单里的 targetId，且在页面侧按可见文本重新定位一次——不接受渲染层
 * 传来的任意选择器，避免把注入页面的能力暴露给上层。
 */
export function clickRecognizedTarget(document: PageDocument, _helpers: PageHelpers, targetId: string): void {
  const label = (node: PageNode | null | undefined): string => {
    const raw = node?.innerText ?? node?.textContent ?? ''
    return raw.trim()
  }
  if (targetId === 'consent-reject') {
    const button = [...document.querySelectorAll('button')]
      .find((node) => /^\s*(reject all|拒绝全部)\s*$/iu.test(label(node)))
    if (!button) throw new Error('RECOGNIZED_TARGET_MISSING')
    button.click()
    return
  }
  if (targetId === 'next-page') {
    const node = [...document.querySelectorAll('a, button')]
      .find((item) => /^\s*(next|more results|more search results|下一页|更多结果|更多搜索结果)\s*$/iu.test(label(item)))
    if (!node) throw new Error('RECOGNIZED_TARGET_MISSING')
    node.click()
    return
  }
  throw new Error('RECOGNIZED_TARGET_UNSUPPORTED')
}

export const clickTargetScript: PageScript<void> = { entry: clickRecognizedTarget }

/**
 * 滚动结果列表。
 *
 * Google 地图的结果列表是独立的 `div[role="feed"]`，window 本身不滚动——
 * 滚错对象就加载不出更多商家。instant 滚动避免平滑动画拖慢采集。
 */
export function scrollResults(document: PageDocument, _helpers: PageHelpers, pixels: number): void {
  const feed = document.querySelector('div[role="feed"]')
  if (feed) feed.scrollBy({ top: pixels, behavior: 'auto' })
  else document.defaultView?.scrollBy({ top: pixels, behavior: 'auto' })
}

export const scrollScript: PageScript<void> = { entry: scrollResults }
