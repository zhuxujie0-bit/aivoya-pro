/**
 * 跨路由存活的只读资源缓存（stale-while-revalidate）。
 *
 * 解决的是一个实测体验问题：应用里每个页面都用 `useState + useEffect(fetch)` 自取数据，
 * 路由一切走组件就卸载、state 随之丢失，切回来只能从头再请求一遍。而云端单次 API 往返
 * 实测 1.1–2.0 秒（Cloudflare 每次回源，cf-cache-status: DYNAMIC），一个页面两三个请求
 * 叠起来就是三五秒白屏——铭哥的原话是"即使它加载后再切回来，也需要重新加载"。
 *
 * 这里刻意**不引入** TanStack Query / SWR：那是更完整的答案，但要重写全站取数逻辑，
 * 与当前"稳定性第一"的阶段不相称。这个模块只提供最小的一层：
 *
 * - 缓存活在模块作用域，因此跨路由、跨组件卸载存活；
 * - 命中缓存时**立即**返回旧值（页面瞬间出内容），同时在后台重新取一次，回来再更新；
 * - 缓存只按 key 存放，调用方自己把影响结果的参数编进 key。
 *
 * 不做持久化（不写 localStorage）：这些都是租户数据，留在内存里随标签页一起消失最省心，
 * 也避免了换账号后读到上一个账号缓存这类问题。
 */

type CacheEntry = Readonly<{ value: unknown; storedAt: number }>

const entries = new Map<string, CacheEntry>()

/** 默认的新鲜期。超过它仍会先用旧值渲染，只是一定会触发一次后台刷新。 */
export const DEFAULT_RESOURCE_TTL_MS = 30_000

export function readResourceCache<T>(key: string): Readonly<{ value: T; fresh: boolean }> | undefined {
  const hit = entries.get(key)
  if (!hit) return undefined
  return { value: hit.value as T, fresh: Date.now() - hit.storedAt < DEFAULT_RESOURCE_TTL_MS }
}

export function writeResourceCache(key: string, value: unknown): void {
  entries.set(key, { value, storedAt: Date.now() })
}

/**
 * 丢弃缓存。
 *
 * 不带参数时清空全部——登出时必须这么做，否则换账号登录会先看到上一个账号的数据
 * （虽然随后就被后台刷新覆盖，但那一瞬间是真实的越权展示）。
 * 带前缀时只清匹配的那些，用于写操作之后让相关列表立刻失效。
 */
export function invalidateResourceCache(keyPrefix?: string): void {
  if (keyPrefix === undefined) {
    entries.clear()
    return
  }
  for (const key of [...entries.keys()]) {
    if (key.startsWith(keyPrefix)) entries.delete(key)
  }
}
