import { PRODUCTS } from '@/data/mock'
import type { ContentAsset } from './data'

/** 按 productId 聚合资产计数（真实统计，非写死）。缺失/未知 productId 归入「未归类」。 */
export function countByProduct(assets: readonly ContentAsset[]): {
  counts: Record<string, number>
  unclassified: number
} {
  const known = new Set(PRODUCTS.map((p) => p.id))
  const counts: Record<string, number> = {}
  for (const p of PRODUCTS) counts[p.id] = 0
  let unclassified = 0
  for (const a of assets) {
    if (a.productId && known.has(a.productId)) counts[a.productId] += 1
    else unclassified += 1
  }
  return { counts, unclassified }
}
