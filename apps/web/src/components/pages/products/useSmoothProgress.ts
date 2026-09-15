import { useEffect, useRef, useState } from 'react'

import { PROGRESS_TICK_MS, crawlTo, type ProgressTarget } from './parse-progress'

/**
 * 把 `parse-progress` 算出来的「锚点 + 上限」变成一个连续爬行的值。
 *
 * 状态只在这里，一行一个：完成和失败的行会把定时器彻底停掉，所以十几行队列
 * 同时挂着也只有真正在跑的那几行在动。返回的是浮点值，渲染时再 `displayPercent`。
 *
 * 值只增不减——这是唯一的铁律。真实事件到达时走 `Math.max`，所以哪怕后端把进度报
 * 回去了（重试、换了一代任务、列表读到旧快照），条也只会停住，不会倒退。
 */
export function useSmoothProgress({ target, ceiling, tauMs, mode }: ProgressTarget): number {
  /**
   * `anchor` 记住上一次真实事件的值（用来判断「有没有来新的真实事件」），
   * `base` 是这一段爬行的起点，`value` 是当前对外的值。
   */
  const [crawl, setCrawl] = useState(() => ({ value: target, base: target, anchor: target }))
  /** 本段起点的时刻：`crawlTo` 按「本段已经过去多久」直接算出位置。 */
  const segmentStartedAt = useRef(0)

  /*
    真实事件到达时在渲染期间就把值推上去（React 官方的「按 prop 变化调整 state」写法）。
    放在 effect 里会多一帧才生效，而且那一帧渲染的是旧值——进度条会先闪一下旧位置。
    只向前：`Math.max` 保证任何形式的回退都只会让条停住。
  */
  if (mode !== 'frozen' && crawl.anchor !== target) {
    const base = Math.max(crawl.value, target)
    setCrawl({ value: base, base, anchor: target })
  }

  // 新的一段开始计时。只写 ref，不触发渲染。
  useEffect(() => { segmentStartedAt.current = Date.now() }, [crawl.anchor])

  useEffect(() => {
    // 'complete' 已经精确落在 100，'frozen' 要停在失败前的最后一个值——两者都不再爬。
    if (mode !== 'active') return
    const timer = window.setInterval(() => {
      setCrawl((current) => ({
        ...current,
        // 上限可能在同一段里收紧（上传阶段的余量、图片循环的下一张），
        // 所以这里再兜一次 `Math.max`：任何情况下对外的值都只增不减。
        value: Math.max(current.value, crawlTo({
          base: current.base,
          ceiling,
          tauMs,
          elapsedMs: Date.now() - segmentStartedAt.current,
        })),
      }))
    }, PROGRESS_TICK_MS)
    return () => { window.clearInterval(timer) }
  }, [ceiling, tauMs, mode])

  return crawl.value
}
