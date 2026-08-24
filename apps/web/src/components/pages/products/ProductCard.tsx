import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { Braces, ChevronRight, Clock, Sparkles, Trash2 } from 'lucide-react'
import type { ProductProfile } from '@/data/mock'
import { cn } from '@/lib/utils'
import { DIMENSIONS, DIMENSION_SCORES, PRODUCT_UPDATED_AT, type DimensionKey } from './data'
import { MiniRadar } from './MiniRadar'

interface ProductCardProps {
  product: ProductProfile
  /** 入场 stagger 序号（70ms 间隔） */
  index: number
  /** 服务类徽章（product-mold） */
  serviceTag?: boolean
  /** 析微分析产品：显式七维完成度（无 demo 数据时传入） */
  scores?: Record<DimensionKey, number>
  /** 析微分析产品：更新时间文案（如「刚刚」） */
  updatedAtLabel?: string
  /** 析微分析产品徽标（本次分析新增） */
  analyzedTag?: boolean
  /** 传入则显示删除按钮（仅析微分析产品用；mock 产品是内置演示数据不可删） */
  onDelete?: () => void
}

/** 产品知识档案卡（products.md A2：封面 + 统计行 + mini 雷达 + 七维完成度 + 操作） */
export function ProductCard({
  product, index, serviceTag = false, scores: scoresProp, updatedAtLabel, analyzedTag = false, onDelete,
}: ProductCardProps) {
  const navigate = useNavigate()
  const scores = scoresProp ?? DIMENSION_SCORES[product.id] ?? DIMENSION_SCORES.gear
  const updatedAt = updatedAtLabel ?? PRODUCT_UPDATED_AT[product.id] ?? '2 小时前'
  const goDetail = () => navigate(`/products/${product.id}`)

  return (
    <motion.article
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.07 * index }}
      whileHover={{ y: -2 }}
      onClick={goDetail}
      className="group cursor-pointer overflow-hidden rounded-lg border border-sand-200 bg-white shadow-card transition-shadow duration-fast hover:shadow-raised"
    >
      {/* 顶部产品图（aspect 16:10 + 深色渐变罩 + 左下产品名） */}
      <div className="relative aspect-[16/10] overflow-hidden">
        <img
          src={product.cover}
          alt={product.name}
          className="h-full w-full object-cover transition-transform duration-slow ease-out-expo group-hover:scale-[1.03]"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-pine-950/80 via-pine-950/15 to-transparent" />
        <span className="absolute right-3 top-3 rounded-full bg-success px-2 py-0.5 text-caption font-medium text-white">
          可信度 {product.confidence}%
        </span>
        {serviceTag && (
          <span className="absolute left-3 top-3 rounded-full bg-sand-100/95 px-2 py-0.5 text-caption font-medium text-sand-700">
            服务类
          </span>
        )}
        {analyzedTag && (
          <span className="absolute left-3 top-3 rounded-full bg-amber-500/95 px-2 py-0.5 text-caption font-medium text-pine-950">
            本次分析
          </span>
        )}
        <h3 className="absolute bottom-3 left-4 right-4 truncate text-h3 text-white">{product.name}</h3>
      </div>

      <div className="p-4">
        {/* ① 统计行（+ 删除按钮：仅析微分析产品显示） */}
        <div className="flex items-center gap-3 text-caption text-sand-600">
          <span className="inline-flex items-center gap-1">
            <Braces size={12} className="text-sand-400" />
            <span className="font-mono">{product.knowledgePoints}</span> 条知识点
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock size={12} className="text-sand-400" />
            {updatedAt}更新
          </span>
          {onDelete && (
            <button
              type="button"
              aria-label={`删除 ${product.name}`}
              title="删除此档案"
              onClick={(e) => {
                e.stopPropagation()
                onDelete()
              }}
              className="ml-auto flex h-7 w-7 items-center justify-center rounded-md text-sand-400 transition-colors duration-fast hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>

        {/* ② mini 雷达 + 七维完成度 */}
        <div className="mt-3 flex items-center gap-3">
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1], delay: 0.1 + 0.07 * index }}
            className="shrink-0"
          >
            <MiniRadar productId={product.id} size={72} scores={scoresProp} />
          </motion.div>
          <ul className="min-w-0 flex-1 space-y-1">
            {DIMENSIONS.map((d, i) => {
              const v = scores[d.key]
              return (
                <li key={d.key} className="flex items-center gap-2">
                  <span className="w-14 shrink-0 truncate text-caption text-sand-600">{d.label}</span>
                  <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-sand-200">
                    <motion.span
                      className="block h-full rounded-full bg-pine-600"
                      initial={{ width: 0 }}
                      animate={{ width: `${v}%` }}
                      transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1], delay: 0.2 + 0.04 * i }}
                    />
                  </span>
                  <span className="w-7 shrink-0 text-right font-mono text-[10px] text-sand-500">{v}%</span>
                </li>
              )
            })}
          </ul>
        </div>

        {/* ③ 底部操作 */}
        <div className="mt-3 flex items-center justify-between border-t border-sand-200 pt-3">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              goDetail()
            }}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-body-sm font-medium text-pine-700',
              'transition-colors duration-fast hover:bg-pine-50',
            )}
          >
            查看档案
            <ChevronRight size={13} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              navigate('/content')
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-body-sm font-medium text-sand-600 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
          >
            <Sparkles size={13} className="text-amber-500" />
            生成内容
          </button>
        </div>
      </div>
    </motion.article>
  )
}
