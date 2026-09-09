import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useLenisPreventWhenScrollable } from '@/hooks/useLenisPreventWhenScrollable'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { AnalyzedProduct } from '@/lib/products/analyzed-store'
import { DIMENSIONS, VISIBLE_DIMENSIONS, type DimensionKey } from './data'

/**
 * 析微分析产品的七维价值结构（详情页 B1 变体）。
 * 与 demo 的 KnowledgePanel 视觉一致：左侧维度导航 sticky + 右侧条目列表，
 * 但数据源为析微实时分析出的字符串数组（无 demo 的证据绑定结构）。
 */

const KNOWLEDGE_KEYS: Record<DimensionKey, keyof AnalyzedProduct['knowledge']> = {
  facts: 'facts',
  advantages: 'advantages',
  benefits: 'benefits',
  roles: 'roles',
  scenarios: 'scenarios',
  limits: 'limits',
  credibility: 'credibility',
}

interface AnalyzedKnowledgePanelProps {
  product: AnalyzedProduct
}

export function AnalyzedKnowledgePanel({ product }: AnalyzedKnowledgePanelProps) {
  const listScrollRef = useLenisPreventWhenScrollable<HTMLUListElement>()
  const { t } = useLanguage()
  const counts = DIMENSIONS.reduce<Record<DimensionKey, number>>((acc, d) => {
    acc[d.key] = product.knowledge[KNOWLEDGE_KEYS[d.key]]?.length ?? 0
    return acc
  }, {} as Record<DimensionKey, number>)

  const firstNonEmpty = VISIBLE_DIMENSIONS.find((d) => counts[d.key] > 0)?.key ?? VISIBLE_DIMENSIONS[0]!.key
  const [active, setActive] = useState<DimensionKey>(firstNonEmpty)
  const items = product.knowledge[KNOWLEDGE_KEYS[active]] ?? []

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      {/* 左：维度导航 */}
      <nav className="shrink-0 rounded-lg border border-sand-200 bg-white p-2 shadow-card lg:sticky lg:top-[88px] lg:w-[200px]">
        <p className="px-2.5 pb-1.5 pt-1 text-micro-upper text-sand-400">{t('products.sevenDimensionValueStructure')}</p>
        <ul className="flex gap-0.5 overflow-x-auto lg:flex-col lg:overflow-visible">
          {VISIBLE_DIMENSIONS.map((d) => {
            const isActive = d.key === active
            const count = counts[d.key]
            return (
              <li key={d.key} className="shrink-0">
                <button
                  type="button"
                  onClick={() => setActive(d.key)}
                  className={cn(
                    'relative flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-body-sm transition-colors duration-fast',
                    isActive ? 'bg-pine-50 font-semibold text-pine-800' : 'text-sand-600 hover:bg-sand-100 hover:text-sand-800',
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="analyzed-dim-indicator"
                      className="absolute left-0 top-1.5 h-[calc(100%-12px)] w-0.5 rounded-full bg-amber-500"
                      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                    />
                  )}
                  <span
                    className={cn('h-1.5 w-1.5 shrink-0 rounded-full', count > 0 ? 'bg-success' : 'bg-sand-300')}
                    title={t(count === 1 ? 'products.itemCountOne' : 'products.itemCountMany', { count })}
                  />
                  <span className="min-w-0 flex-1 truncate">{t(d.key === 'credibility' ? 'products.knowledgeDimensionCredibility' : `products.dimension.${d.key}`)}</span>
                  <span className="shrink-0 rounded-full bg-sand-100 px-1.5 py-px font-mono text-[10px] text-sand-500">
                    {count}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </nav>

      {/* 右：条目列表 */}
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-caption text-sand-600">
            <span className="font-semibold text-sand-800">{t(active === 'credibility' ? 'products.knowledgeDimensionCredibility' : `products.dimension.${active}`)}</span>
            {t(items.length === 1 ? 'products.analyzedKnowledgeSummaryOne' : 'products.analyzedKnowledgeSummaryMany', { count: items.length })}
          </p>
          <span className="text-caption text-sand-500">
            {t(product.knowledgeCount === 1 ? 'products.sevenDimensionKnowledgeTotalOne' : 'products.sevenDimensionKnowledgeTotalMany', { count: product.knowledgeCount })}
          </span>
        </div>
        <AnimatePresence mode="wait">
          <motion.ul
            key={active}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            ref={listScrollRef}
            className="flex max-h-[640px] flex-col gap-2.5 overflow-y-auto pr-1"
          >
            {items.map((text, i) => (
              <motion.li
                key={`${active}-${i}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1], delay: 0.04 * i }}
                className="flex gap-3 rounded-lg border border-sand-200 bg-white p-4 shadow-card"
              >
                <span className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-pine-50 font-mono text-[11px] text-pine-700">
                  {i + 1}
                </span>
                <p className="min-w-0 flex-1 text-body text-sand-800">{text}</p>
              </motion.li>
            ))}
            {items.length === 0 && (
              <li className="rounded-lg border border-dashed border-sand-300 p-8 text-center text-caption text-sand-500">
                {t('products.analyzedDimensionEmpty')}
              </li>
            )}
          </motion.ul>
        </AnimatePresence>
      </div>
    </div>
  )
}
