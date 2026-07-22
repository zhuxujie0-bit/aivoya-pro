import { useEffect } from 'react'
import Lenis from 'lenis'

/**
 * 全局 Lenis 平滑滚动（design.md §13.1：lerp 0.1；prefers-reduced-motion 时禁用）。
 * 内部滚动容器（表格区、日志区、会话列表）不联动 Lenis，可加 data-lenis-prevent。
 */
export function useLenis() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const lenis = new Lenis({ lerp: 0.1 })
    let raf = 0
    const loop = (time: number) => {
      lenis.raf(time)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      lenis.destroy()
    }
  }, [])
}
