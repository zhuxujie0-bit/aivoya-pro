/**
 * 产品文件夹视图（自动分组）：文件夹按「资产里实际出现的 productId」动态生成，
 * 析微分析产品 / 服务端下发的任意 productId
 * 都会聚成自己的文件夹（同一 productId 多张资产自动聚合，按资产数倒序）。
 * 标签解析顺序：已加载产品名 → 析微分析产品（productName）→ 原始 id。
 * 点击文件夹 = 设置 product 筛选（复用 Content.tsx 的 product state / setProduct）。
 */
import { useState } from 'react'
import { motion } from 'framer-motion'
import { FolderOpen, Layers } from 'lucide-react'
import { useAnalyzedProducts } from '@/lib/products/useAnalyzedProducts'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { ContentAsset } from './data'
import { countByProduct } from './countByProduct'

/** 「未归类」文件夹的筛选值：productId 为空/缺失的资产 */
export const UNCLASSIFIED_PRODUCT = '__unclassified__'

/** 拖拽资产时 dataTransfer 用的自定义 MIME（值 = 资产 id） */
export const ASSET_DRAG_MIME = 'application/x-aivoya-asset'

interface ProductFoldersProps {
  /** 当前已加载的全部资产（未按产品筛选前），用于真实聚合计数 */
  assets: readonly ContentAsset[]
  /** 当前选中的产品 id，'all' 表示未筛选 */
  product: string
  /** 设置产品筛选（点击文件夹）；再次点击同一文件夹或点「全部文件夹」则传 'all' */
  onSelect: (productId: string) => void
  /** 资产被拖入文件夹时回调（assetId, 目标 productId；'__unclassified__' 表示未归类）。不传则禁用拖放。 */
  onAssetDrop?: (assetId: string, targetProductId: string) => void
  productNames?: Readonly<Record<string, string>>
}

interface FolderEntry {
  id: string
  label: string
  count: number
  /** 该产品第一份图片/海报资产的预览地址；没有则走默认图标 */
  cover?: string
}

export function ProductFolders({ assets, product, onSelect, onAssetDrop, productNames = {} }: ProductFoldersProps) {
  const { t } = useLanguage()
  const analyzedProducts = useAnalyzedProducts()
  const { counts, unclassified } = countByProduct(assets)
  const total = assets.length

  // 文件夹集合 = canonical 产品档案 ∪ 析微分析产品 ∪ 资产里实际出现的 productId。
  // 产品档案与析微产品即使 0 资产也要有文件夹——否则「资料库里有、内容资产里找不到」。
  const folderIds = new Set<string>([
    ...Object.keys(productNames),
    ...analyzedProducts.map((p) => p.id),
    ...Object.keys(counts),
  ])
  const folders: FolderEntry[] = [...folderIds]
    .map((id) => {
      const analyzed = analyzedProducts.find((p) => p.id === id)
      return {
        id,
        label: productNames[id] ?? analyzed?.productName ?? id,
        count: counts[id] ?? 0,
        // 该产品第一份「带缩略图」的生成资产（不限类型——视频/手册/数字人资产同样可能有生成的封面图），
        // 没有资产或都没有缩略图时 cover 为 undefined，FolderCard 回退到默认 Layers 图标。
        cover: assets.find((asset) => asset.productId === id && asset.cover)?.cover,
      }
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-Hans-CN'))

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.04, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      aria-label={t('content.productFolders')}
      className="rounded-lg border border-sand-200 bg-white p-3 shadow-card"
    >
      <div className="mb-2.5 flex items-center gap-1.5 px-1">
        <FolderOpen size={14} className="text-pine-700" />
        <h3 className="text-body-sm font-medium text-sand-800">{t('content.productFolders')}</h3>
        <span className="text-caption text-sand-400">{t('content.autoArchiveByProduct')}</span>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        {/* 全部文件夹 */}
        <FolderCard
          key="all"
          label={t('content.allAssets')}
          count={total}
          active={product === 'all'}
          onClick={() => onSelect('all')}
        />

        {/* 动态产品文件夹（按资产数倒序） */}
        {folders.map((f) => (
          <FolderCard
            key={f.id}
            label={f.label}
            count={f.count}
            cover={f.cover}
            active={product === f.id}
            onClick={() => onSelect(product === f.id ? 'all' : f.id)}
            dropTargetId={onAssetDrop ? f.id : undefined}
            onAssetDrop={onAssetDrop}
          />
        ))}

        {/* 未归类（仅当存在 productId 为空的资产时显示；点击 = 筛选未归类资产；也可拖入资产移出文件夹） */}
        {unclassified > 0 && (
          <FolderCard
            key="unclassified"
            label={t('content.unclassified')}
            count={unclassified}
            active={product === UNCLASSIFIED_PRODUCT}
            onClick={() => onSelect(product === UNCLASSIFIED_PRODUCT ? 'all' : UNCLASSIFIED_PRODUCT)}
            dropTargetId={onAssetDrop ? UNCLASSIFIED_PRODUCT : undefined}
            onAssetDrop={onAssetDrop}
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
  cover?: string
  onClick: () => void
  /** 作为拖放目标时的产品 id（undefined = 不可拖放） */
  dropTargetId?: string
  onAssetDrop?: (assetId: string, targetProductId: string) => void
}

function FolderCard({ label, count, active, cover, onClick, dropTargetId, onAssetDrop }: FolderCardProps) {
  const { t } = useLanguage()
  const [dragOver, setDragOver] = useState(false)
  const droppable = dropTargetId !== undefined && onAssetDrop !== undefined
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-selected={active}
      data-active={active}
      onClick={onClick}
      title={label}
      {...(droppable
        ? {
            onDragOver: (e: React.DragEvent) => {
              if (e.dataTransfer.types.includes(ASSET_DRAG_MIME)) {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setDragOver(true)
              }
            },
            onDragLeave: () => setDragOver(false),
            onDrop: (e: React.DragEvent) => {
              setDragOver(false)
              const assetId = e.dataTransfer.getData(ASSET_DRAG_MIME)
              if (assetId) {
                e.preventDefault()
                onAssetDrop(assetId, dropTargetId)
              }
            },
          }
        : {})}
      className={cn(
        'group flex cursor-pointer items-center gap-2.5 rounded-lg border p-2 text-left transition-all duration-fast',
        active
          ? 'border-pine-600 bg-pine-50 ring-1 ring-pine-600/30'
          : 'border-sand-200 bg-white hover:-translate-y-0.5 hover:border-pine-300 hover:shadow-raised',
        dragOver && 'border-pine-500 bg-pine-50 ring-2 ring-pine-500/40',
      )}
    >
      {cover ? (
        <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-md border border-sand-200 bg-sand-50">
          <img
            src={cover}
            alt={label}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-slow group-hover:scale-105"
          />
        </span>
      ) : (
        <span
          className={cn(
            'flex h-10 w-10 shrink-0 items-center justify-center rounded-md',
            active ? 'bg-pine-100 text-pine-700' : 'bg-sand-100 text-sand-500',
          )}
        >
          <Layers size={16} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-caption font-medium', active ? 'text-pine-800' : 'text-sand-800')}>
          {label}
        </span>
        <span className="mt-0.5 block font-mono text-[10px] text-sand-500">
          {t(count === 1 ? 'content.assetCountOne' : 'content.assetCountMany', { count })}
        </span>
      </span>
    </button>
  )
}
