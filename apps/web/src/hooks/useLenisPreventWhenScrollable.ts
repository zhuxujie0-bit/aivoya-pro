import { useCallback, useEffect, useRef } from 'react'

/**
 * 只有真的滚得动时才把滚轮从 Lenis 手里接过来。
 *
 * `data-lenis-prevent` 是无条件的：只要指针在这个子树里，滚轮就不再交给 Lenis。
 * 于是一个 `max-h` 容器即使内容很短、根本没有滚动条，鼠标停在它上面整页也不动了——
 * 手感就是「滚不动、来回弹」，而这些容器大多数时候都是短的。
 *
 * 这个 hook 按实际内容高度切换该属性：撑满了才独占滚轮，没撑满就让整页滚。
 */
export function useLenisPreventWhenScrollable<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)

  const sync = useCallback(() => {
    const element = ref.current
    if (!element) return
    // 容差 1px：亚像素高度差不该让它误判为可滚动。
    if (element.scrollHeight - element.clientHeight > 1) element.setAttribute('data-lenis-prevent', '')
    else element.removeAttribute('data-lenis-prevent')
  }, [])

  useEffect(() => {
    const element = ref.current
    if (!element) return
    sync()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(sync)
    observer.observe(element)
    // 子节点增减也会改变可滚动性（上传队列、展开的事实清单）。
    const mutation = typeof MutationObserver === 'function'
      ? new MutationObserver(sync)
      : null
    mutation?.observe(element, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      mutation?.disconnect()
    }
  }, [sync])

  return ref
}
