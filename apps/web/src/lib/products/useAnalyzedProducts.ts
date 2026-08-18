import { useSyncExternalStore } from 'react'
import { analyzedStore, getAnalyzedProduct, type AnalyzedProduct } from './analyzed-store'

/** 订阅析微分析产品仓库，写入后即时刷新（跨标签页亦同步）。 */
export function useAnalyzedProducts(): AnalyzedProduct[] {
  return useSyncExternalStore(
    analyzedStore.subscribe,
    analyzedStore.getSnapshot,
    analyzedStore.getSnapshot,
  )
}

/** 订阅单个析微分析产品（详情页使用）。 */
export function useAnalyzedProduct(id: string | undefined): AnalyzedProduct | undefined {
  const list = useAnalyzedProducts()
  if (!id) return undefined
  // 依赖 list 触发重渲染；直接从最新快照按 id 取
  return list.find((p) => p.id === id) ?? getAnalyzedProduct(id)
}
