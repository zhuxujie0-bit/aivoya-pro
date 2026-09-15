import { useEffect, useState, type MouseEvent } from 'react'
import { Boxes, FileText, ListChecks, LoaderCircle, Sparkles, Trash2 } from 'lucide-react'
import { motion } from 'framer-motion'
import { Link } from 'react-router'
import { toast } from 'sonner'

import { useLanguage } from '@/i18n/LanguageProvider'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  archiveProduct, listProductFiles,
  type ProductFileView, type ProductView,
} from '@/lib/products/client'
import { ContentAssetWorkflowDialog } from '@/components/pages/content/ContentAssetWorkflowDialog'
import { ProductFilesPreview } from './ProductFilesPreview'
import { ProductGeneratedImage } from './ProductGeneratedImage'
import { generatedImageFromState, type GeneratedImageState } from './profile-image-state'
import { useProductProfileImages } from './useProductProfileImages'

// react-router 的 Link 转发 ref 到底层 <a>，可以直接喂给 motion() 做入场动画 + hover 位移，
// 和内容资产卡（AssetCard）保持同一套动效语言。
const MotionLink = motion.create(Link)

interface CanonicalProductCardProps {
  product: ProductView
  index: number
  /** AI 生成的档案封面图状态；没有可用状态时展示中性占位。 */
  coverImage?: GeneratedImageState
  /** AI 生成的产品头像状态；没有可用状态时展示中性占位。 */
  avatarImage?: GeneratedImageState
  /** 删除成功后通知父级刷新列表；不传则由父级自行决定是否刷新。 */
  onDeleted?: () => void
}

/**
 * Canonical product summary card.
 *
 * Keep this separate from the legacy demo ProductCard: the canonical API only
 * gives the list page the product counters and lifecycle status, so no demo
 * confidence or seven-dimension scores should be inferred here.
 */
export function CanonicalProductCard({
  product, index, coverImage, avatarImage, onDeleted,
}: CanonicalProductCardProps) {
  const { t } = useLanguage()
  const [files, setFiles] = useState<readonly ProductFileView[]>([])
  const [generationOpen, setGenerationOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  /*
    出图是后台任务，发完就不管，跑完不会通知客户端。这里原来只在挂载时读一次状态，
    于是真机上「图生成好了、卡片一直是转圈，得点进详情页再退回来才看得到」——
    根因不是动效，是卡片压根没在轮询。

    recoverOnFailure 关着：重试只在详情页发生。列表页一屏十几张卡，每张都自动补发
    manual 重试，一次进页面就是十几个出图任务同时打出去。

    顺带记一笔：六维评分从卡片撤下后，这个位置原来那次 getProductDimensionScores
    也一并停掉了——列表页有几张卡就会发几次请求，而结果已经没有任何地方渲染。
    评分算法（server/product-dimension-scoring.ts）和接口本身一行未动，
    要把雷达图放回来时，恢复那次读取 + 下面注释掉的那段 JSX 即可。
  */
  const polledImages = useProductProfileImages(product.id, product.name)
  const loadedCoverImage: GeneratedImageState | undefined = polledImages
    ? generatedImageFromState(polledImages.cover)
    : coverImage
  const loadedAvatarImage: GeneratedImageState | undefined = polledImages
    ? generatedImageFromState(polledImages.avatar)
    : avatarImage

  useEffect(() => {
    let active = true
    listProductFiles(product.id)
      .then((page) => { if (active) setFiles(page.items) })
      .catch(() => { /* 资料列表拉取失败时预览区退回空态，不影响卡片其余信息 */ })
    return () => { active = false }
  }, [product.id])

  const hasVisibleFiles = files.some((file) => file.status !== 'DELETED')
  const coverReady = loadedCoverImage?.status === 'ready'
  /*
    能不能生成，看的是「有没有已解析的资料」——和 ContentAssetWorkflowDialog 自己的取数
    口径一致（它只把 status === 'PARSED' 的资料列进来）。没有就禁用，并用 title 说明原因，
    而不是让人点开一个空的浮层。
  */
  const parsedFileCount = files.filter((file) => file.status === 'PARSED').length

  const openGeneration = (event: MouseEvent<HTMLButtonElement>) => {
    // 卡片本体是一个 Link，按钮的点击不能顺带把人送进详情页。
    event.preventDefault()
    event.stopPropagation()
    setGenerationOpen(true)
  }

  const openDeleteConfirm = (event: MouseEvent<HTMLButtonElement>) => {
    // 同上：卡片本体是一个 Link，按钮的点击不能顺带把人送进详情页。
    event.preventDefault()
    event.stopPropagation()
    setDeleteOpen(true)
  }

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await archiveProduct(product.id)
      toast.success(t('products.productDeleted'))
      onDeleted?.()
      setDeleteOpen(false)
    } catch {
      toast.error(t('products.deleteProductFailed'))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
    <MotionLink
      data-testid="canonical-product-card"
      data-product-id={product.id}
      aria-label={t('products.openProduct', { product: product.name })}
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
        ) : loadedCoverImage ? (
          /*
            正在生成 / 生成失败时，预览区要说出它在发生什么。

            这里原来不管什么状态都只画那枚水印——于是一张刚建好、封面正在生成的卡片，
            和一张彻底没有封面的卡片长得一模一样。用户反馈「卡片不会自动刷新」有一半
            是这个造成的：卡片上根本没有任何"在生成"的信号，自然也看不出它什么时候变了。
          */
          <ProductGeneratedImage
            variant="cover"
            image={loadedCoverImage}
            productName={product.name}
            className="h-full w-full rounded-none border-0 bg-transparent"
          />
        ) : (
          // 从没生成过、或状态读取失败：用一枚极淡的水印图标撑住预览区的视觉分量，
          // 而不是留白或编造假图——也不暗示"进行中"。
          <Boxes size={96} className="pointer-events-none absolute -bottom-5 -right-5 text-pine-900/[0.06]" aria-hidden="true" />
        )}

        {/*
          这里曾挂着一枚「真实产品」角标。它是开发期用来和析微分析产品区分的记号——
          对用户没有意义，产品资料库里本来也只有这一种产品，不需要强调。
        */}
        <div className="absolute inset-x-3 top-3">
          <ProductGeneratedImage
            variant="avatar"
            image={loadedAvatarImage}
            productName={product.name}
            size={36}
            className={cn('shadow-card', coverReady && 'border-white/70 bg-white/90')}
          />
        </div>

        {!coverReady && (
          <div className="absolute inset-x-3 bottom-3">
            {hasVisibleFiles
              ? <ProductFilesPreview files={files} maxTiles={3} />
              : <span className="text-caption text-sand-400">{product.sourceFileCount > 0 ? t('products.loadingMaterials') : t('products.noMaterials')}</span>}
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 truncate text-h3 text-sand-900">{product.name}</h3>
          {/*
            这里原来是一枚「↗」外链箭头，暗示点卡片会跳转——但点卡片本身就是那个效果，
            箭头是多余的重复提示。换成删除按钮：22px（= text-h3 的行高）撑住和标题
            同一行的视觉高度，点击必须 preventDefault + stopPropagation（同 openGeneration），
            否则会连带触发外层 Link 的跳转。删除本身要走二次确认，浮层见下方。
          */}
          <button
            type="button"
            aria-label={t('products.deleteNamedProduct', { product: product.name })}
            className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md text-sand-400 transition-colors hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
            onClick={openDeleteConfirm}
          >
            <Trash2 size={18} aria-hidden="true" />
          </button>
        </div>

        {/*
          六维雷达图（能力优势 / 客户收益 / 适用角色 / 应用场景 / 限制条件 / 可信度依据）
          曾经占满这里整整一行。真实产品上好几个维度是 0 分——不是产品不好，是用户上传的
          资料里根本没有这类信息。给工厂客户看评不准的分，比不给更伤信任。
          2026-09-14 决定：整块从前台隐藏，算法与接口一行不动，数据够了再打开。
          恢复时把下面这段取消注释，并把上面那次 getProductDimensionScores 读取加回来。

          <div className="mt-3 flex justify-center">
            <ProductRadarChart scores={loadedRadarScores} size={128} showLabels className="shrink-0" />
          </div>
        */}

        <div className="mt-auto flex items-center justify-between gap-2 border-t border-sand-200 pt-3 text-caption text-sand-600">
          <span className="inline-flex min-w-0 items-center gap-3">
            <span
              className="inline-flex items-center gap-1"
              title={t(product.sourceFileCount === 1 ? 'products.sourceFileCountOne' : 'products.sourceFileCountMany', { count: product.sourceFileCount })}
              aria-label={t(product.sourceFileCount === 1 ? 'products.sourceFileCountOne' : 'products.sourceFileCountMany', { count: product.sourceFileCount })}
            >
              <FileText size={12} className="shrink-0 text-sand-400" aria-hidden="true" />
              <span className="font-mono font-medium text-sand-900" aria-hidden="true">{product.sourceFileCount}</span>
            </span>
            <span
              className="inline-flex items-center gap-1"
              title={t(product.knowledgePointCount === 1 ? 'products.knowledgePointCountOne' : 'products.knowledgePointCountMany', { count: product.knowledgePointCount })}
              aria-label={t(product.knowledgePointCount === 1 ? 'products.knowledgePointCountOne' : 'products.knowledgePointCountMany', { count: product.knowledgePointCount })}
            >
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
            {product.status === 'ACTIVE'
              ? t('products.statusActive')
              : product.status === 'ARCHIVED'
                ? t('products.statusDeleted')
                : String(product.status)}
          </span>
        </div>

        {/*
          「生成内容资产」从详情页前置到这里：生成内容是这个页面的主用途，没有理由先让人
          点进二级页去找。disabled 规则跟着一起搬——没有已解析资料就点不动，并说明原因。
          按钮被禁用时要盖住父级 Link 的点击（基类里的 disabled:pointer-events-none 会让
          点击穿透到卡片、把人送进详情页，title 也弹不出来），所以这里显式改回 auto：
          浏览器不会给禁用按钮派发 click，穿透和误导航一起没了。
        */}
        <Button
          type="button"
          size="sm"
          className="mt-3 w-full bg-pine-800 text-white hover:bg-pine-700 disabled:pointer-events-auto disabled:cursor-not-allowed"
          disabled={parsedFileCount === 0}
          title={parsedFileCount === 0 ? t('products.requiresParsedMaterial') : undefined}
          onClick={openGeneration}
        >
          <Sparkles size={14} aria-hidden="true" /> {t('products.generateContentAssets')}
        </Button>
      </div>
    </MotionLink>
    {/*
      浮层只在打开时挂载：列表页一屏能有十几张卡，常驻十几个工作流浮层等于白跑十几份
      初始化。它是 MotionLink 的兄弟节点而不是子节点——Radix 的 Portal 只搬 DOM，
      React 合成事件仍按组件树冒泡，放在 Link 里面会让浮层里的每一次点击都触发跳转。
    */}
    {generationOpen && (
      <ContentAssetWorkflowDialog
        open
        onOpenChange={setGenerationOpen}
        initialProductId={product.id}
      />
    )}
    {deleteOpen && (
      <AlertDialog open onOpenChange={(next) => { if (!next && !deleting) setDeleteOpen(false) }}>
        <AlertDialogContent className="rounded-xl sm:max-w-[440px]">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('products.deleteProductQuestion')}</AlertDialogTitle>
            <AlertDialogDescription>{t('products.deleteProductDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>{t('products.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-danger text-white hover:bg-danger/90"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault()
                void handleDelete()
              }}
            >
              {deleting && <LoaderCircle className="animate-spin" />} {deleting ? t('products.deleting') : t('products.confirmDelete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    )}
    </>
  )
}
