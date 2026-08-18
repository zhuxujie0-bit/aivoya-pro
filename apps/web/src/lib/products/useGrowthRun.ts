import { useSyncExternalStore } from 'react'
import { getGrowthRunRef, growthRunStore, type GrowthRunRef } from './growth-run-store'

/** 订阅某个产品对应的增长工作流运行引用（runId），写入后即时刷新（跨标签页亦同步）。 */
export function useGrowthRunRef(productId: string | undefined): GrowthRunRef | undefined {
  const snapshot = useSyncExternalStore(
    growthRunStore.subscribe,
    growthRunStore.getSnapshot,
    growthRunStore.getSnapshot,
  )
  if (!productId) return undefined
  return snapshot.find((r) => r.productId === productId) ?? getGrowthRunRef(productId)
}
