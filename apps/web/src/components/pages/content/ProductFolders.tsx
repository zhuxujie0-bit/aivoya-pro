/**
 * 产品文件夹视图（自动分组）：按 productId 聚合资产计数，点击文件夹 = 设置 product 筛选。
 * 复用 Content.tsx 的 product state / setProduct，与 FilterBar 的「关联产品」下拉联动。
 */
import { motion } from 'framer-motion'
import { FolderOpen, Layers } from 'lucide-react'
import { PRODUCTS } from '@/data/mock'
import { cn } from '@/lib/utils'
import type { ContentAsset } from './data'

interface ProductFoldersProps {
  /** 当前已加载的全部资产（未按产品筛选前），用于真实聚合计数 */
  assets: readonly ContentAsset[]
  /** 当前选中的产品 id，'all' 表示未筛选 */
  product: string
  /** 设置产品筛选（点击文件夹）；再次点击同一文件夹或点「全部文件夹」则传 'all' */
  onSelect: (productId: string) => void
}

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

export function ProductFolders({ assets, product, onSelect }: ProductFoldersProps) {
  const { counts, unclassified } = countByProduct(assets)
  const total = assets.length

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.04, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      aria-label="产品文件夹"
      className="rounded-lg border border-sand-200 bg-white p-3 shadow-card"
    >
      <div className="mb-2.5 flex items-center gap-1.5 px-1">
        <FolderOpen size={14} className="text-pine-700" />
        <h3 className="text-body-sm font-medium text-sand-800">产品文件夹</h3>
        <span className="text-caption text-sand-400">按产品自动归档</span>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        {/* 全部文件夹 */}
        <FolderCard
          key="all"
          label="全部资产"
          count={total}
          active={product === 'all'}
          onClick={() => onSelect('all')}
        />

        {/* 4 个产品文件夹 */}
        {PRODUCTS.map((p) => {
          const active = product === p.id
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={active}
              aria-selected={active}
              data-active={active}
              onClick={() => onSelect(active ? 'all' : p.id)}
              title={p.name}
              className={cn(
                'group flex cursor-pointer items-center gap-2.5 rounded-lg border p-2 text-left transition-all duration-fast',
                active
                  ? 'border-pine-600 bg-pine-50 ring-1 ring-pine-600/30'
                  : 'border-sand-200 bg-white hover:-translate-y-0.5 hover:border-pine-300 hover:shadow-raised',
              )}
            >
              <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-md border border-sand-200 bg-sand-50">
                <img
                  src={p.cover}
                  alt={p.name}
                  loading="lazy"
                  className="h-full w-full object-cover transition-transform duration-slow group-hover:scale-105"
                />
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn('block truncate text-caption font-medium', active ? 'text-pine-800' : 'text-sand-800')}>
                  {p.name}
                </span>
                <span className="mt-0.5 block font-mono text-[10px] text-sand-500">
                  {counts[p.id]} 份资产
                </span>
              </span>
            </button>
          )
        })}

        {/* 未归类（仅当存在未归类资产时显示） */}
        {unclassified > 0 && (
          <FolderCard
            key="unclassified"
            label="未归类"
            count={unclassified}
            active={false}
            muted
            onClick={() => undefined}
          />
        )}
      </div>
    </motion.section>
  )
}

interface FolderCardProps {
  label: string
  count: number
  active: boolean
  muted?: boolean
  onClick: () => void
}

function FolderCard({ label, count, active, muted, onClick }: FolderCardProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-selected={active}
      data-active={active}
      onClick={onClick}
      title={label}
      className={cn(
        'group flex cursor-pointer items-center gap-2.5 rounded-lg border p-2 text-left transition-all duration-fast',
        active
          ? 'border-pine-600 bg-pine-50 ring-1 ring-pine-600/30'
          : 'border-sand-200 bg-white hover:-translate-y-0.5 hover:border-pine-300 hover:shadow-raised',
        muted && 'cursor-default hover:translate-y-0 hover:border-sand-200 hover:shadow-card',
      )}
    >
      <span
        className={cn(
          'flex h-10 w-10 shrink-0 items-center justify-center rounded-md',
          active ? 'bg-pine-100 text-pine-700' : 'bg-sand-100 text-sand-500',
        )}
      >
        <Layers size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-caption font-medium', active ? 'text-pine-800' : 'text-sand-800')}>
          {label}
        </span>
        <span className="mt-0.5 block font-mono text-[10px] text-sand-500">
          {count} 份资产
        </span>
      </span>
    </button>
  )
}
