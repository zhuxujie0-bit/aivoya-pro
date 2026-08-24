import type { ContentAsset } from './data'

/**
 * 动态聚合：返回资产里实际出现的每个 productId 的真实计数；
 * 仅 productId 为空/缺失的资产归入 unclassified（未知但非空的 id 拥有自己的计数）。
 */
export function countByProduct(assets: readonly ContentAsset[]): {
  /** 只含实际出现过的 productId（含未知 id），未出现的 id 不存在对应键 */
  counts: Record<string, number>
  unclassified: number
} {
  // Object.create(null)：防止 "__proto__"/"constructor" 之类的 productId 撞上原型链导致计数错乱
  const counts: Record<string, number> = Object.create(null)
  let unclassified = 0
  for (const a of assets) {
    if (a.productId) counts[a.productId] = (counts[a.productId] ?? 0) + 1
    else unclassified += 1
  }
  return { counts, unclassified }
}
