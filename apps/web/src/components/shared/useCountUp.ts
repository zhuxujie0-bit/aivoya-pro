import { useEffect, useRef, useState } from 'react'
import { useInView } from 'framer-motion'

const EASE_OUT_EXPO = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t))

/**
 * 数字 count-up（design.md §6.2：0→目标值 800ms ease-out-expo，进入视口 20% 触发一次）。
 * 返回 ref（绑到目标元素）与当前展示值。
 */
export function useCountUp<T extends HTMLElement = HTMLDivElement>(
  target: number,
  options?: { duration?: number; decimals?: number },
) {
  const { duration = 800, decimals = 0 } = options ?? {}
  const ref = useRef<T | null>(null)
  const inView = useInView(ref, { once: true, amount: 0.2 })
  const [value, setValue] = useState(0)

  useEffect(() => {
    if (!inView) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const t0 = window.setTimeout(() => setValue(target), 0)
      return () => window.clearTimeout(t0)
    }
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration)
      setValue(target * EASE_OUT_EXPO(p))
      if (p < 1) raf = requestAnimationFrame(tick)
      else setValue(target)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [inView, target, duration])

  const factor = Math.pow(10, decimals)
  const display = Math.round(value * factor) / factor
  return { ref, value: display, done: value >= target }
}
