import { useEffect, useState, type MouseEvent } from 'react'
import { ArrowUpRight, Boxes, FileText, ListChecks, Trash2 } from 'lucide-react'
import { motion } from 'framer-motion'
import { Link } from 'react-router'
import { toast } from 'sonner'

import { cn } from '@/lib/utils'
import {
  archiveProduct, getProductDimensionScores, getProductProfileImages, listProductFiles,
  type ProductDimensionScores, type ProductFileView, type ProductProfileImageState, type ProductView,
} from '@/lib/products/client'
import { ProductFilesPreview } from './ProductFilesPreview'
import { ProductGeneratedImage, type GeneratedImageState } from './ProductGeneratedImage'
import { PRODUCT_RADAR_DIMENSIONS, ProductRadarChart, type ProductRadarDimensionKey, type ProductRadarScores } from './ProductRadarChart'

// react-router 的 Link 转发 ref 到底层 <a>，可以直接喂给 motion() 做入场动画 + hover 位移，
// 和内容资产卡（AssetCard）保持同一套动效语言。
const MotionLink = motion.create(Link)

/**
 * 六维评分在卡片内的紧凑列表用的是缩短版标签（2 字），和雷达图/详情页的 4 字全称
 * （PRODUCT_RADAR_DIMENSIONS 里定义）指向同一个维度 key，只是卡片够窄，放不下全称。
 */
const DIMENSION_SHORT_LABEL: Record<ProductRadarDimensionKey, string> = {
  advantages: '优势',
  benefits: '收益',
  roles: '角色',
  scenarios: '场景',
  limits: '限制',
  credibility: '依据',
}

interface CanonicalProductCardProps {
  product: ProductView
  index: number
  /**
   * 六维评分；读取失败或没有数据时留空展示空态，不臆造分数。见 ProductRadarChart。
   */
  radarScores?: ProductRadarScores
  /** AI 生成的档案封面图状态；没有可用状态时展示中性占位。 */
  coverImage?: GeneratedImageState
  /** AI 生成的产品头像状态；没有可用状态时展示中性占位。 */
  avatarImage?: GeneratedImageState
}

function radarScoresFromProjection(projection: ProductDimensionScores): ProductRadarScores {
  return Object.fromEntries(projection.dimensions.map(({ key, score, hasData }) => [key, hasData ? score : null])) as ProductRadarScores
}

function generatedImageFromState(state: ProductProfileImageState): GeneratedImageState | undefined {
  if (state.status === 'ready') return { status: 'ready', url: state.contentPath }
  if (state.status === 'pending') return { status: 'pending' }
  if (state.status === 'failed') return { status: 'failed' }
  return undefined
}

/**
 * Canonical product summary card.
 *
 * Keep this separate from the legacy demo ProductCard: the canonical API only
 * gives the list page the product counters and lifecycle status, so no demo
 * confidence or seven-dimension scores should be inferred here.
 */
export function CanonicalProductCard({
  product, index, radarScores, coverImage, avatarImage,
}: CanonicalProductCardProps) {
  const [deleting, setDeleting] = useState(false)
  const [files, setFiles] = useState<readonly ProductFileView[]>([])
  const [loadedRadarScores, setLoadedRadarScores] = useState<ProductRadarScores | undefined>(radarScores)
  const [loadedCoverImage, setLoadedCoverImage] = useState<GeneratedImageState | undefined>(coverImage)
  const [loadedAvatarImage, setLoadedAvatarImage] = useState<GeneratedImageState | undefined>(avatarImage)

  useEffect(() => {
    let active = true
    listProductFiles(product.id)
      .then((page) => { if (active) setFiles(page.items) })
      .catch(() => { /* 资料列表拉取失败时预览区退回空态，不影响卡片其余信息 */ })
    return () => { active = false }
  }, [product.id])

  useEffect(() => {
    let active = true
    void getProductDimensionScores(product.id)
      .then((projection) => {
        if (active) setLoadedRadarScores(radarScoresFromProjection(projection))
      })
      .catch(() => {
        // 评分是可选增强；读取失败时维持雷达图空态，不影响卡片主体。
      })

    void getProductProfileImages(product.id)
      .then((images) => {
        if (!active) return
        setLoadedAvatarImage(generatedImageFromState(images.avatar))
        setLoadedCoverImage(generatedImageFromState(images.cover))
      })
      .catch(() => {
        // 图片状态读取失败时维持中性占位，不影响卡片主体。
      })

    return () => { active = false }
  }, [product.id])

  const deleteProduct = async (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (!window.confirm('确定删除该产品？')) return
    setDeleting(true)
    try {
      await archiveProduct(product.id)
      toast.success('产品已删除')
      window.dispatchEvent(new Event('aivoya:product-created'))
    } catch {
      toast.error('删除产品失败，请稍后重试。')
    } finally {
      setDeleting(false)
    }
  }

  const hasVisibleFiles = files.some((file) => file.status !== 'DELETED')
  const coverReady = loadedCoverImage?.status === 'ready'

  return (
    <MotionLink
      data-testid="canonical-product-card"
      data-product-id={product.id}
      aria-label={`打开真实产品 ${product.name}`}
      to={`/products/${product.id}`}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 11) * 0.05, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      whileHover={{ y: -2 }}
      className="group flex flex-col overflow-hidden rounded-lg border border-sand-200 bg-white shadow-card transition-shadow duration-fast hover:shadow-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pine-600 focus-visible:ring-offset-2"
    >
      {/* ================= 预览区：头像 + 徽标位置固定；背景按 AI 封面是否就绪切换 ================= */}
      <div className="relative h-[150px] shrink-0 overflow-hidden bg-gradient-to-br from-sand-50 to-sand-100">
        {coverReady ? (
          <>
            <ProductGeneratedImage
              variant="cover"
              image={loadedCoverImage}
              productName={product.name}
              className="h-full rounded-none border-0 transition-transform duration-slow group-hover:scale-[1.04]"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-pine-950/70 via-pine-950/10 to-transparent" />
          </>
        ) : (
          // 没有可用封面图时，用一枚极淡的水印图标撑住预览区的视觉分量，而不是留白或编造假图。
          <Boxes size={96} className="pointer-events-none absolute -bottom-5 -right-5 text-pine-900/[0.06]" aria-hidden="true" />
        )}

        <div className="absolute inset-x-3 top-3 flex items-start justify-between gap-2">
          <ProductGeneratedImage
            variant="avatar"
            image={loadedAvatarImage}
            productName={product.name}
            size={36}
            className={cn('shadow-card', coverReady && 'border-white/70 bg-white/90')}
          />
          <span className="shrink-0 rounded-full bg-white/90 px-2 py-0.5 text-caption font-medium text-pine-700 shadow-card">
            真实产品
          </span>
        </div>

        {!coverReady && (
          <div className="absolute inset-x-3 bottom-3">
            {hasVisibleFiles
              ? <ProductFilesPreview files={files} maxTiles={3} />
              : <span className="text-caption text-sand-400">{product.sourceFileCount > 0 ? '正在读取资料…' : '暂无资料'}</span>}
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 truncate text-h3 text-sand-900">{product.name}</h3>
          <span className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label={`删除 ${product.name}`}
              title="删除产品"
              disabled={deleting}
              onClick={(event) => void deleteProduct(event)}
              className="flex size-7 items-center justify-center rounded-md text-sand-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:pointer-events-none disabled:opacity-50"
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
            <ArrowUpRight size={16} className="mt-0.5 shrink-0 text-sand-400 transition-colors group-hover:text-pine-700" aria-hidden="true" />
          </span>
        </div>

        {/*
          六维评分：雷达图给形状直觉，右侧逐维小进度条给具体读数。后端没有数据的维度显式映射为
          null——绝不当作 0——渲染成灰色虚线轨道，和雷达图缺失轴的视觉语汇（灰色虚线）保持一致，
          残缺状态本身就是设计目标，不是要掩盖的异常。
        */}
        <div className="mt-3 flex items-center gap-3">
          <ProductRadarChart scores={loadedRadarScores} size={64} className="shrink-0" />
          <ul className="grid min-w-0 flex-1 grid-cols-2 gap-x-3 gap-y-1.5">
            {PRODUCT_RADAR_DIMENSIONS.map((dimension) => {
              const raw = loadedRadarScores?.[dimension.key]
              const known = typeof raw === 'number'
              return (
                <li key={dimension.key} className="flex min-w-0 items-center gap-1.5">
                  <span className={cn('w-6 shrink-0 text-[10px]', known ? 'text-sand-600' : 'text-sand-400')}>
                    {DIMENSION_SHORT_LABEL[dimension.key]}
                  </span>
                  <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-sand-200">
                    {known ? (
                      <motion.span
                        className="block h-full rounded-full bg-pine-600"
                        initial={{ width: 0 }}
                        animate={{ width: `${raw}%` }}
                        transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                      />
                    ) : (
                      <span className="block h-full w-full rounded-full border border-dashed border-sand-300" aria-hidden="true" />
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-sand-200 pt-3 text-caption text-sand-600">
          <span className="inline-flex min-w-0 items-center gap-3">
            <span className="inline-flex items-center gap-1" title={`${product.sourceFileCount} 个来源文件`} aria-label={`${product.sourceFileCount} 个来源文件`}>
              <FileText size={12} className="shrink-0 text-sand-400" aria-hidden="true" />
              <span className="font-mono font-medium text-sand-900" aria-hidden="true">{product.sourceFileCount}</span>
            </span>
            <span className="inline-flex items-center gap-1" title={`${product.knowledgePointCount} 条知识点`} aria-label={`${product.knowledgePointCount} 条知识点`}>
              <ListChecks size={12} className="shrink-0 text-sand-400" aria-hidden="true" />
              <span className="font-mono font-medium text-sand-900" aria-hidden="true">{product.knowledgePointCount}</span>
            </span>
          </span>
          <span
            className={cn(
              'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium',
              product.status === 'ACTIVE' ? 'bg-pine-50 text-pine-700' : 'bg-sand-100 text-sand-500',
            )}
          >
            {product.status === 'ACTIVE' ? '生效中' : '已删除'}
          </span>
        </div>
      </div>
    </MotionLink>
  )
}
