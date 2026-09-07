import { useEffect, useState, type MouseEvent } from 'react'
import { ArrowUpRight, FileText, ListChecks, Trash2 } from 'lucide-react'
import { motion } from 'framer-motion'
import { Link } from 'react-router'
import { toast } from 'sonner'

import {
  archiveProduct, getProductDimensionScores, getProductProfileImages, listProductFiles,
  type ProductDimensionScores, type ProductFileView, type ProductProfileImageState, type ProductView,
} from '@/lib/products/client'
import { ProductFilesPreview } from './ProductFilesPreview'
import { ProductGeneratedImage, type GeneratedImageState } from './ProductGeneratedImage'
import { ProductRadarChart, type ProductRadarScores } from './ProductRadarChart'

// react-router 的 Link 转发 ref 到底层 <a>，可以直接喂给 motion() 做入场动画 + hover 位移，
// 和内容资产卡（AssetCard）保持同一套动效语言。
const MotionLink = motion.create(Link)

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
      {/* ================= 预览区：AI 封面就绪则整块显示；否则用头像 + 多份资料预览兜底 ================= */}
      <div className="relative h-[132px] shrink-0 overflow-hidden bg-sand-50">
        {loadedCoverImage?.status === 'ready' ? (
          <>
            <ProductGeneratedImage
              variant="cover"
              image={loadedCoverImage}
              productName={product.name}
              className="h-full rounded-none border-0 transition-transform duration-slow group-hover:scale-[1.04]"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-pine-950/75 via-pine-950/10 to-transparent" />
            <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2 py-0.5 text-caption font-medium text-pine-700">
              真实产品
            </span>
            <div className="absolute bottom-3 left-3">
              <ProductGeneratedImage
                variant="avatar"
                image={loadedAvatarImage}
                productName={product.name}
                size={40}
                className="border-white/80 bg-white/90"
              />
            </div>
            <h3 className="absolute bottom-3 left-16 right-4 truncate text-h3 text-white">{product.name}</h3>
          </>
        ) : (
          <div className="flex h-full flex-col justify-between p-3.5">
            <div className="flex items-start justify-between gap-2">
              <ProductGeneratedImage variant="avatar" image={loadedAvatarImage} productName={product.name} size={40} />
              <span className="rounded-full bg-pine-50 px-2 py-0.5 text-caption font-medium text-pine-700">
                真实产品
              </span>
            </div>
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

        {/* 六维评分：后端没有数据的维度显式映射为 null，绝不当作 0。 */}
        <div className="mt-3 flex items-center gap-3">
          <ProductRadarChart scores={loadedRadarScores} size={56} className="shrink-0" />
          <dl className="min-w-0 flex-1 grid grid-cols-1 gap-1.5 text-caption text-sand-600">
            <div className="flex items-center gap-1.5">
              <FileText size={12} className="shrink-0 text-sand-400" aria-hidden="true" />
              <dt className="sr-only">来源文件</dt>
              <dd className="font-mono font-medium text-sand-900">{product.sourceFileCount} 个来源文件</dd>
            </div>
            <div className="flex items-center gap-1.5">
              <ListChecks size={12} className="shrink-0 text-sand-400" aria-hidden="true" />
              <dt className="sr-only">知识点</dt>
              <dd className="font-mono font-medium text-sand-900">{product.knowledgePointCount} 条知识点</dd>
            </div>
          </dl>
        </div>

        <p className="mt-3 border-t border-sand-200 pt-3 text-caption text-sand-600">
          状态：{product.status === 'ACTIVE' ? '生效中' : '已删除'}
        </p>
      </div>
    </MotionLink>
  )
}
