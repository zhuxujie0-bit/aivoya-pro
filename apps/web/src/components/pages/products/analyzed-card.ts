/**
 * 把析微分析产品（AnalyzedProduct）映射成产品卡片 / 详情页所需的展示数据，
 * 与 demo 卡片（ProductProfile + DIMENSION_SCORES）在视觉口径上保持一致。
 */
import type { ProductProfile } from '@/data/mock'
import type { AnalyzedProduct } from '@/lib/products/analyzed-store'
import { DIMENSIONS, type DimensionKey } from './data'

/** 非图片上传的分析产品使用的占位封面（与 demo 封面一致的相对路径） */
export const ANALYZED_FALLBACK_COVER = './product-gear.png'

const KNOWLEDGE_KEYS: Record<DimensionKey, keyof AnalyzedProduct['knowledge']> = {
  facts: 'facts',
  advantages: 'advantages',
  benefits: 'benefits',
  roles: 'roles',
  scenarios: 'scenarios',
  limits: 'limits',
  credibility: 'credibility',
}

/**
 * 由各维度知识条数推导 0-100 完成度（用于卡片七维进度条与 mini 雷达）。
 * 有内容的维度按可信度基线给分（≥1 条 → 62 起，随条数递增，封顶 96），空维度给 20 作占位。
 */
export function analyzedDimensionScores(a: AnalyzedProduct): Record<DimensionKey, number> {
  const out = {} as Record<DimensionKey, number>
  for (const d of DIMENSIONS) {
    const n = a.knowledge[KNOWLEDGE_KEYS[d.key]]?.length ?? 0
    out[d.key] = n <= 0 ? 20 : Math.min(96, 58 + n * 8)
  }
  return out
}

/** 把析微分析产品适配成 ProductCard 的 product prop（title / cover / 可信度 / 知识点数）。 */
export function analyzedToProfile(a: AnalyzedProduct): ProductProfile {
  return {
    id: a.id,
    name: a.productName,
    knowledgePoints: a.knowledgeCount,
    confidence: a.confidence,
    cover: a.thumbnailDataUrl ?? ANALYZED_FALLBACK_COVER,
  }
}

/** analyzedAt(ISO) → 相对时间标签（刚刚 / N 分钟前 / N 小时前 / N 天前）。 */
export function relativeTime(iso: string): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return '刚刚'
  const diffMs = Date.now() - then
  const min = Math.floor(diffMs / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} 小时前`
  const day = Math.floor(hr / 24)
  return `${day} 天前`
}
