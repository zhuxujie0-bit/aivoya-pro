import { useCallback, useEffect, useRef, useState } from 'react'
import {
  readResourceCache,
  writeResourceCache,
} from './resource-cache'

export type CachedResource<T> = Readonly<{
  data: T | undefined
  /** 只在**没有任何可显示内容**时为 true。有缓存时后台刷新不算 loading——否则页面又会闪回骨架屏。 */
  loading: boolean
  error: boolean
  /** 强制重新取数（忽略新鲜期）。写操作之后调用它。 */
  refresh: () => void
}>

/**
 * 按 key 取一份跨路由存活的资源：有缓存就立刻渲染旧值，同时在后台刷新。
 *
 * 与页面里原来那套 `useState + useEffect(fetch)` 的关键差别只有一条：**缓存活在模块作用域**，
 * 组件卸载不会带走它，所以切走再切回来能立即出内容，而不是又看一次骨架屏。
 * 详见 resource-cache.ts 的说明。
 *
 * 竞态处理沿用原有写法：自增的 requestId + 卸载标记，保证晚到的旧响应不会覆盖新结果。
 */
export function useCachedResource<T>(
  key: string,
  load: () => Promise<T>,
): CachedResource<T> {
  const cached = readResourceCache<T>(key)
  const [data, setData] = useState<T | undefined>(cached?.value)
  const [loading, setLoading] = useState(cached === undefined)
  const [error, setError] = useState(false)
  const disposed = useRef(false)
  const requestId = useRef(0)
  // load 往往是页面里就地定义的闭包，每次渲染都是新引用；放进 ref 可以让下面的 effect
  // 只依赖 key，避免"每渲染一次就重新取一次数"这种比没有缓存还糟的行为。
  const loadRef = useRef(load)
  loadRef.current = load

  const run = useCallback(async () => {
    const current = ++requestId.current
    try {
      const value = await loadRef.current()
      if (disposed.current || current !== requestId.current) return
      writeResourceCache(key, value)
      setData(value)
      setError(false)
    } catch {
      if (disposed.current || current !== requestId.current) return
      // 已经有旧值时不要把页面翻成错误态：旧数据仍然比一屏报错有用，
      // 下一次刷新成功就会自动恢复。
      if (readResourceCache<T>(key) === undefined) setError(true)
    } finally {
      if (!disposed.current && current === requestId.current) setLoading(false)
    }
  }, [key])

  useEffect(() => {
    disposed.current = false
    const hit = readResourceCache<T>(key)
    setData(hit?.value)
    setLoading(hit === undefined)
    // 命中且仍新鲜就不打扰后端——频繁来回切换页面时这一条最省请求。
    if (!hit?.fresh) void run()
    return () => { disposed.current = true }
  }, [key, run])

  const refresh = useCallback(() => {
    setLoading(readResourceCache<T>(key) === undefined)
    void run()
  }, [key, run])

  return { data, loading, error, refresh }
}
