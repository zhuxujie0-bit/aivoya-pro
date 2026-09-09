import { useEffect } from 'react'
import Lenis from 'lenis'

/**
 * 全局 Lenis 平滑滚动（design.md §13.1：lerp 0.1；prefers-reduced-motion 时禁用）。
 * 内部滚动容器（表格区、日志区、会话列表）不联动 Lenis，可加 data-lenis-prevent。
 *
 * 注意 data-lenis-prevent 的代价：它让该子树内的滚轮事件不再交给 Lenis，容器滚到尽头
 * 时页面也跟着不动，手感是「卡住 + 回弹」。所以只在内容真的会长到需要独立滚动条时才用；
 * 内容本来就短的区块直接跟着整页滚，不要套一个矮容器。
 */
let current: Lenis | null = null

/** 页面滚动由 Lenis 接管，程序化滚动必须走它，否则会被下一帧拉回去。 */
export function getLenis(): Lenis | null {
  return current
}

/** 滚到某个元素；Lenis 未启用（如 reduced-motion）时回退到原生行为。 */
export function scrollToElement(element: Element, offset = -88): void {
  const lenis = getLenis()
  if (lenis) {
    lenis.scrollTo(element as HTMLElement, { offset })
    return
  }
  element.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

export function useLenis() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const lenis = new Lenis({ lerp: 0.1 })
    current = lenis
    let raf = 0
    const loop = (time: number) => {
      lenis.raf(time)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      lenis.destroy()
      if (current === lenis) current = null
    }
  }, [])
}
