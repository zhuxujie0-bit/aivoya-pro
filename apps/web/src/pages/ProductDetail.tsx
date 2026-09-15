import { useCallback, useEffect, useRef, useState, useLayoutEffect } from 'react'
import { useNavigate, useParams } from 'react-router'
import { motion } from 'framer-motion'
import { ArrowLeft, Boxes, File, LoaderCircle, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import type { ProductFileView, ProductParseJobView, ProductView } from '@aivoya/contracts/products'
import { AgentAvatar, EmptyState, SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { AnalyzedKnowledgePanel } from '@/components/pages/products/AnalyzedKnowledgePanel'
import { useAnalyzedProduct } from '@/lib/products/useAnalyzedProducts'
import type { AnalyzedProduct } from '@/lib/products/analyzed-store'
import { ANALYZED_FALLBACK_COVER } from '@/components/pages/products/analyzed-card'
import { GrowthRunPanel } from '@/components/pages/products/GrowthRunPanel'
import { useGrowthRunRef } from '@/lib/products/useGrowthRun'
import {
  archiveProduct, getProduct, getProductProfileImages, listProductFiles, listProductParseJobs,
  removeProductFile, requestProductProfileImages, startProductFileParse, updateProductName,
  type ProductProfileImageState,
} from '@/lib/products/client'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { UploadPanel } from '@/components/pages/products/UploadPanel'
import { ProductGeneratedImage, type GeneratedImageState } from '@/components/pages/products/ProductGeneratedImage'
import { MaterialReadOutcome } from '@/components/pages/products/MaterialReadOutcome'
import { productEvidenceFromJob, type ProductEvidenceOutcome } from '@/components/pages/products/product-evidence'
import { PARSE_ONLY_SPAN, displayPercent, resolveParseTarget } from '@/components/pages/products/parse-progress'
import { useSmoothProgress } from '@/components/pages/products/useSmoothProgress'
import { PRODUCT_FILE_KIND_ICON, PRODUCT_FILE_KIND_TINT } from '@/components/pages/products/ProductFilesPreview'

type Translator = ReturnType<typeof useLanguage>['t']
type UiMessage = { readonly key: string } | { readonly text: string }

const PRODUCT_FILE_KIND_LABEL_KEY: Readonly<Record<ProductFileView['kind'], string>> = {
  DOCUMENT: 'products.fileKind.DOCUMENT',
  IMAGE: 'products.fileKind.IMAGE',
  VIDEO: 'products.fileKind.VIDEO',
  ARCHIVE: 'products.fileKind.ARCHIVE',
  OTHER: 'products.fileKind.OTHER',
}

function uiMessageText(message: UiMessage | null, t: Translator): string {
  if (!message) return ''
  return 'text' in message ? message.text : t(message.key)
}

/** 资料的 kind 在部分历史/测试数据里可能缺失；缺失时按「其他」的中性视觉兜底，绝不因此崩溃。 */
function fileKindIcon(kind: ProductFileView['kind'] | undefined): LucideIcon {
  return kind && Object.prototype.hasOwnProperty.call(PRODUCT_FILE_KIND_ICON, kind)
    ? PRODUCT_FILE_KIND_ICON[kind]
    : File
}
function fileKindLabel(kind: ProductFileView['kind'] | undefined, t: Translator): string {
  if (!kind) return t('products.file')
  return Object.prototype.hasOwnProperty.call(PRODUCT_FILE_KIND_LABEL_KEY, kind)
    ? t(PRODUCT_FILE_KIND_LABEL_KEY[kind])
    : String(kind)
}
function fileKindTint(kind: ProductFileView['kind'] | undefined): string {
  return kind && Object.prototype.hasOwnProperty.call(PRODUCT_FILE_KIND_TINT, kind)
    ? PRODUCT_FILE_KIND_TINT[kind]
    : 'bg-sand-100 text-sand-600'
}

function generatedImageFromState(state: ProductProfileImageState): GeneratedImageState | undefined {
  if (state.status === 'ready') return { status: 'ready', url: state.contentPath }
  if (state.status === 'pending') return { status: 'pending' }
  if (state.status === 'failed') return { status: 'failed' }
  return undefined
}

/**
 * 知识档案详情（products.md 视图 B）。
 *
 * 2026-09-14 收敛后这一页的定位是一句话：让系统知道我卖什么，从而知道该找谁。
 * 页面只剩档案头 + 产品资料列表 + 上传浮层 + 删除产品；六维评分、产品简介/定位、
 * 已解析知识这三块解析结果整块从前台隐藏——后台照常解析、算法一行未动。
 */
export default function ProductDetail() {
  const { t } = useLanguage()
  const { id } = useParams()
  const navigate = useNavigate()
  const analyzed = useAnalyzedProduct(id)
  const [canonicalProduct, setCanonicalProduct] = useState<ProductView | null>(null)
  const [canonicalFiles, setCanonicalFiles] = useState<readonly ProductFileView[]>([])
  const [canonicalParseJobs, setCanonicalParseJobs] = useState<readonly ProductParseJobView[]>([])
  const [canonicalParseJobsReady, setCanonicalParseJobsReady] = useState(false)
  const [canonicalLoading, setCanonicalLoading] = useState(Boolean(id && isCanonicalId(id)))
  const [canonicalRequestId, setCanonicalRequestId] = useState<string | undefined>()
  const [canonicalError, setCanonicalError] = useState('')

  useEffect(() => {
    const canonicalId = id && isCanonicalId(id) ? id : undefined
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      setCanonicalProduct(null)
      setCanonicalFiles([])
      setCanonicalParseJobs([])
      setCanonicalParseJobsReady(false)
      setCanonicalError('')
      setCanonicalRequestId(undefined)
      setCanonicalLoading(Boolean(canonicalId))
      if (!canonicalId) return
      return Promise.all([getProduct(canonicalId), listProductFiles(canonicalId)])
    }).then(async (result) => {
      if (!active || !result) return
      const [loadedProduct, files] = result
      setCanonicalProduct(loadedProduct)
      setCanonicalFiles(files.items)
      setCanonicalError('')
      /*
        这里原来还会 listProductKnowledge 把「已解析知识」读出来。那一块随六维评分一起
        从前台撤下了，读回来也没有地方渲染，所以连这次请求一并停掉。
        接口、落库、证据链都没动，要把面板放回来时恢复这段读取 + 下面注释掉的 JSX。
      */
      try {
        const parseJobs = await retryParseJobListing(canonicalId!)
        if (!active) return
        setCanonicalParseJobs(parseJobs.items)
        setCanonicalParseJobsReady(true)
      } catch {
        if (!active) return
        setCanonicalParseJobs([])
        setCanonicalParseJobsReady(false)
        setCanonicalError('products.parseStatusUnavailablePaused')
      }
    }).catch(() => {
      if (active) { setCanonicalProduct(null); setCanonicalError('products.productDetailLoadFailed') }
    }).finally(() => {
      if (active) {
        setCanonicalLoading(false)
        setCanonicalRequestId(canonicalId)
      }
    })
    return () => { active = false }
  }, [id])

  const canonicalPending = Boolean(id && isCanonicalId(id) && (canonicalLoading || canonicalRequestId !== id))

  if (canonicalPending) {
    return <SectionCard noPadding><div className="p-8 text-body-sm text-sand-500">{t('products.readingProductProfile')}</div></SectionCard>
  }

  if (canonicalProduct && canonicalRequestId === id && canonicalProduct.id === id && canonicalProduct.status !== 'ACTIVE') {
    return (
      <SectionCard noPadding>
        <EmptyState
          icon={Boxes}
          title={t('products.productHasBeenDeleted')}
          description={t('products.deletedProductDescription')}
          actionLabel={t('products.backToLibrary')}
          onAction={() => navigate('/products')}
        />
      </SectionCard>
    )
  }

  if (canonicalProduct && canonicalRequestId === id && canonicalProduct.id === id) {
    return <CanonicalProductDetail
      product={canonicalProduct}
      files={canonicalFiles}
      parseJobs={canonicalParseJobs}
      parseJobsReady={canonicalParseJobsReady}
      errorKey={canonicalError}
      onFilesChange={setCanonicalFiles}
      onParseJobsChange={setCanonicalParseJobs}
      onParseJobsReady={setCanonicalParseJobsReady}
      onProductChange={setCanonicalProduct}
      onBack={() => navigate('/products')}
    />
  }

  // 析微分析产品保留本次实时分析详情视图。
  if (analyzed) {
    return <AnalyzedDetail analyzed={analyzed} onBack={() => navigate('/products')} />
  }

  return (
    <SectionCard noPadding>
      <EmptyState
        icon={Boxes}
        title={t('products.productProfileNotFound')}
        description={t('products.productProfileNotFoundDescription')}
        actionLabel={t('products.backToShortLibrary')}
        onAction={() => navigate('/products')}
      />
    </SectionCard>
  )
}

/* ============================== 析微分析产品详情 ============================== */

/** 析微实时分析出的产品详情（档案头 + summary + 七维字符串列表）。 */
function AnalyzedDetail({ analyzed, onBack }: { analyzed: AnalyzedProduct; onBack: () => void }) {
  const { t } = useLanguage()
  const cover = analyzed.thumbnailDataUrl ?? ANALYZED_FALLBACK_COVER
  const growthRun = useGrowthRunRef(analyzed.id)

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
    >
      <Toaster position="top-right" richColors closeButton />

      <button
        type="button"
        onClick={onBack}
        className="mb-3 inline-flex cursor-pointer items-center gap-1 text-body-sm text-sand-500 transition-colors duration-fast hover:text-pine-700"
      >
        <ArrowLeft size={14} />
        {t('products.backToLibrary')}
      </button>

      {/* 档案头 */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="rounded-lg border border-sand-200 bg-white p-6 shadow-card"
      >
        <div className="flex flex-wrap items-start gap-5">
          <img
            src={cover}
            alt={analyzed.productName}
            className="h-24 w-24 shrink-0 rounded-md border border-sand-200 object-cover"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-h1 text-sand-900">{analyzed.productName}</h1>
              <span className="rounded-full bg-success px-2 py-0.5 text-caption font-medium text-white">
                {t('products.confidenceValue', { value: analyzed.confidence })}
              </span>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-caption font-medium text-amber-600">
                {t('products.currentAnalysis')}
              </span>
            </div>
            {analyzed.summary && <p className="mt-2.5 text-body text-sand-700">{analyzed.summary}</p>}
            <p className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption text-sand-500">
              <span className="inline-flex items-center gap-1.5">
                <AgentAvatar agent="xiwei" size={16} />
                {t('products.analyzedByXiwei', { file: analyzed.fileName || t('products.uploadedMaterials') })}
              </span>
              <span className="text-sand-300">·</span>
              <span>{t('products.recentlyUpdated', { time: analyzedRelativeTime(analyzed.analyzedAt, t) })}</span>
              <span className="text-sand-300">·</span>
              <span className="text-pine-700">{t(analyzed.knowledgeCount === 1 ? 'products.sevenDimensionKnowledgePointCountOne' : 'products.sevenDimensionKnowledgePointCountMany', { count: analyzed.knowledgeCount })}</span>
            </p>
          </div>
        </div>
      </motion.section>

      {/* 七维价值结构 */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.1 }}
        className="mt-4"
      >
        <AnalyzedKnowledgePanel product={analyzed} />
      </motion.div>

      {growthRun && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.15 }}
          className="mt-4"
        >
          <GrowthRunPanel runId={growthRun.runId} />
        </motion.div>
      )}

    </motion.div>
  )
}

function CanonicalProductDetail({
  product,
  files,
  parseJobs,
  parseJobsReady,
  errorKey,
  onFilesChange,
  onParseJobsChange,
  onParseJobsReady,
  onProductChange,
  onBack,
}: {
  product: ProductView
  files: readonly ProductFileView[]
  parseJobs: readonly ProductParseJobView[]
  parseJobsReady: boolean
  errorKey: string
  onFilesChange: (files: readonly ProductFileView[]) => void
  onParseJobsChange: (jobs: readonly ProductParseJobView[]) => void
  onParseJobsReady: (ready: boolean) => void
  onProductChange: (product: ProductView) => void
  onBack: () => void
}) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [displayName, setDisplayName] = useState(product.name)
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameName, setRenameName] = useState(product.name)
  const [renaming, setRenaming] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [fileError, setFileError] = useState<UiMessage | null>(errorKey ? { key: errorKey } : null)
  const [removeTarget, setRemoveTarget] = useState<ProductFileView | null>(null)
  const [removing, setRemoving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [profileImages, setProfileImages] = useState<{
    avatar: ProductProfileImageState
    cover: ProductProfileImageState
  }>()
  const [addMaterialOpen, setAddMaterialOpen] = useState(false)
  const growthRun = useGrowthRunRef(product.id)
  const refreshSequence = useRef(0)
  const parsedCount = files.filter((file) => file.status === 'PARSED' || hasSucceededParseJob(file, parseJobs)).length

  /*
    档案头上的「N 条知识点」来自 ProductView.knowledgePointCount，而 ProductView 原来只在
    进页面时读一次（外层 useEffect([id]) 的那次 getProduct），此后再没有人重新读过它。
    上传第二份资料时轮询的是 refreshFiles——它只刷资料列表和解析任务，所以「N 份资料」
    实时跟着变、「N 条知识点」却一直停在进页面那一刻的数字，非得手动刷新页面才更新。

    触发点必须挑在「知识点已经落库」之后，否则补读也是白读。worker 里这两步不在一个事务：
    recordEvidenceResult 先单独提交（顺带把文件置为 PARSED），随后才去跑知识提炼——中间隔着
    一次模型调用。所以不能用「文件变成 PARSED」当信号（那时知识点还是旧值），要用
    「解析任务变成 SUCCEEDED」：任务是在 processor 整个跑完、知识提炼那次事务也提交之后
    才被标成 SUCCEEDED 的，严格晚于知识落库。

    只有计数真的变了才回写，避免每次拿到新对象引用后触发无谓的重渲染。
  */
  const succeededJobCount = parseJobs.filter(({ status }) => status === 'SUCCEEDED').length
  useEffect(() => {
    let active = true
    void getProduct(product.id)
      .then((next) => {
        if (!active) return
        if (next.knowledgePointCount !== product.knowledgePointCount || next.sourceFileCount !== product.sourceFileCount) {
          onProductChange(next)
        }
      })
      .catch(() => undefined)
    return () => { active = false }
    // product.knowledgePointCount / sourceFileCount 只用于比较，不参与触发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [succeededJobCount, product.id, onProductChange])

  useEffect(() => {
    let active = true
    setProfileImages(undefined)

    /*
      六维评分和「产品简介 / 产品定位」整块从前台隐藏后，这里原来那次
      getProductDimensionScores 也停掉了——结果没有任何地方渲染。
      server/product-dimension-scoring.ts（coverage-evidence-v1）和这个接口一行未动。
    */

    /*
      视觉素材只在进页面时读一次。生成要跑几十秒到几分钟，期间状态一直停在
      「正在生成」，除非用户自己刷新——真机上等了半小时才看见结果，就是因为这个。
      有素材还在生成时接着轮询，两张都落定（ready / failed）就停。
    */
    let imagePoll: ReturnType<typeof setTimeout> | undefined
    /*
      失败一次就是终身失败——这是真机上「封面图一直写着生成失败」的真正原因，不是生成慢。
      服务端 claimInitial 用 `createMany({ skipDuplicates })` 且要求两行都是新建的，只要
      avatar/cover 行已经存在（哪怕是 FAILED），之后所有 mode:"initial" 都抢不到 claim，
      于是再也不会有第二次尝试。出图服务当时只是短暂不可达（IMAGE_GENERATION_UNREACHABLE，
      建行与失败相差几毫秒），代价却是这个产品永远没有封面。

      服务端本来就有 mode:"manual"（prepareManual 把两行重置回 GENERATING 再跑），只是前台
      从没调用过。这里在读到 failed 时补一次：每次进这一页至多一次，避免出图真的坏掉时反复打。
    */
    let recoveryAttempted = false
    const readImages = () => {
      void getProductProfileImages(product.id)
        .then((images) => {
          if (!active) return
          setProfileImages({ avatar: images.avatar, cover: images.cover })
          const pending = images.avatar?.status === 'pending' || images.cover?.status === 'pending'
          if (pending) {
            imagePoll = setTimeout(readImages, PROFILE_IMAGE_POLL_MS)
            return
          }
          const failed = images.avatar?.status === 'failed' || images.cover?.status === 'failed'
          if (!failed || recoveryAttempted) return
          recoveryAttempted = true
          void requestProductProfileImages({ id: product.id, name: product.name }, 'manual').then(() => {
            if (!active) return
            imagePoll = setTimeout(readImages, PROFILE_IMAGE_POLL_MS)
          })
        })
        .catch(() => {
          // 视觉素材是可选增强；读取失败时交给 ProductGeneratedImage 的中性占位。
        })
    }
    readImages()

    return () => {
      active = false
      if (imagePoll) clearTimeout(imagePoll)
    }
    // name 是值不是引用：产品对象被刷新但名字没变时不会重跑这次读取。
  }, [product.id, product.name])

  const refreshFiles = useCallback(async () => {
    const sequence = ++refreshSequence.current
    try {
      const [filePage, parseJobPage] = await Promise.all([
        listProductFiles(product.id),
        listProductParseJobs(product.id).catch(() => null),
      ])
      if (sequence !== refreshSequence.current) return
      onFilesChange(filePage.items)
      if (parseJobPage) {
        const listedJobIds = new Set(parseJobPage.items.map(({ id }) => id))
        const stillAccepted = parseJobs.filter(({ id, status }) => ['ACCEPTED', 'QUEUED', 'RUNNING'].includes(status)
          && !listedJobIds.has(id))
        onParseJobsChange([...parseJobPage.items, ...stillAccepted])
        onParseJobsReady(true)
        setFileError(null)
      } else {
        onParseJobsReady(false)
        setFileError({ key: 'products.parseStatusUnavailableRetrying' })
      }
    } catch (loadError) {
      if (sequence !== refreshSequence.current) return
      setFileError(loadError instanceof Error ? { text: loadError.message } : { key: 'products.materialStatusRefreshFailed' })
    }
  }, [onFilesChange, onParseJobsChange, onParseJobsReady, parseJobs, product.id])

  useEffect(() => {
    const activeJob = parseJobs.some(({ status }) => ['ACCEPTED', 'QUEUED', 'RUNNING'].includes(status))
    const waitingForFileCommit = parseJobs.some(({ status, productFileId }) => status === 'SUCCEEDED'
      && files.some((file) => file.id === productFileId && file.status !== 'PARSED'))
    if (parseJobsReady && !activeJob && !waitingForFileCommit && !files.some(({ status }) => status === 'PROCESSING')) return
    const timer = window.setTimeout(() => void refreshFiles(), 1_500)
    return () => window.clearTimeout(timer)
  }, [files, parseJobs, parseJobsReady, refreshFiles])

  const startParse = async (file: ProductFileView) => {
    try {
      const accepted = await startProductFileParse(product.id, file.id)
      const now = new Date().toISOString()
      const acceptedJob: ProductParseJobView = {
        id: accepted.jobId,
        type: 'product.prepare-evidence.v2',
        productFileId: file.id,
        status: accepted.status,
        generation: 0,
        attempts: 0,
        progress: 0,
        errorCode: null,
        createdAt: now,
        updatedAt: now,
        result: null,
      }
      onParseJobsChange([acceptedJob, ...parseJobs.filter((job) => job.productFileId !== file.id)])
      onParseJobsReady(true)
      setFileError(null)
      void refreshFiles()
    } catch (parseError) {
      setFileError(parseError instanceof Error ? { text: parseError.message } : { key: 'products.parseStartFailed' })
    }
  }
  const removeFile = async () => {
    if (!removeTarget) return
    setRemoving(true)
    try {
      await removeProductFile(product.id, removeTarget.id)
      onFilesChange(files.filter(({ id }) => id !== removeTarget.id))
      setRemoveTarget(null)
      setFileError(null)
      toast.success(tRef.current('products.materialRemoved'), { description: tRef.current('products.originalBytesKept') })
    } catch (removeError) {
      setFileError(removeError instanceof Error ? { text: removeError.message } : { key: 'products.materialRemovalFailed' })
      setRemoveTarget(null)
    } finally {
      setRemoving(false)
    }
  }
  const renameProduct = async () => {
    const nextName = renameName.trim()
    if (!nextName) return
    setRenaming(true)
    try {
      const updatedProduct = await updateProductName(product.id, nextName)
      setDisplayName(updatedProduct.name)
      setRenameOpen(false)
      toast.success(tRef.current('products.renamed'))
    } catch {
      toast.error(tRef.current('products.renameFailed'))
    } finally {
      setRenaming(false)
    }
  }
  const deleteProduct = async () => {
    setDeleting(true)
    try {
      await archiveProduct(product.id)
      setDeleteOpen(false)
      toast.success(tRef.current('products.productDeleted'))
      onBack()
    } catch {
      toast.error(tRef.current('products.deleteProductFailed'))
    } finally {
      setDeleting(false)
    }
  }
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <Toaster position="top-right" richColors closeButton />
      <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-body-sm text-sand-500 hover:text-pine-700">
        <ArrowLeft size={14} /> {t('products.backToLibrary')}
      </button>
      <section className="rounded-lg border border-sand-200 bg-white p-6 shadow-card">
        {/*
          右侧原来是「180px 雷达图 + 生成内容资产 + 删除产品」。雷达图整块隐藏、
          生成按钮前置到了一级页的产品卡片上，这里只剩删除产品一颗按钮。
        */}
        <div className="flex flex-col gap-4 xl:flex-row xl:flex-wrap xl:items-start xl:justify-between">
          <div className="flex min-w-0 flex-1 items-start gap-4">
            {/* AI 生成的档案封面图；empty 或读取失败时由组件展示中性占位。 */}
            <ProductGeneratedImage
              variant="cover"
              image={profileImages ? generatedImageFromState(profileImages.cover) : undefined}
              productName={displayName}
              className="w-24 shrink-0 rounded-lg sm:w-36"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-h1 text-sand-900">{displayName}</h1>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-sand-600 hover:bg-sand-100 hover:text-pine-700"
                  onClick={() => {
                    setRenameName(displayName)
                    setRenameOpen(true)
                  }}
                >
                  <Pencil size={14} /> {t('products.rename')}
                </Button>
              </div>
              {product.description && <p className="mt-2 max-w-3xl text-body text-sand-600">{product.description}</p>}
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-caption text-sand-600">
                <span className="inline-flex items-center gap-1 rounded-full bg-sand-100 px-2 py-0.5">
                  <File size={11} className="shrink-0 text-sand-400" aria-hidden="true" />
                  <span className="font-mono font-medium text-sand-900">{files.length}</span>
                  {t(files.length === 1 ? 'products.materialCountSuffixOne' : 'products.materialCountSuffixMany')}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-sand-100 px-2 py-0.5">
                  <Boxes size={11} className="shrink-0 text-sand-400" aria-hidden="true" />
                  <span className="font-mono font-medium text-sand-900">{product.knowledgePointCount}</span>
                  {t(product.knowledgePointCount === 1 ? 'products.knowledgePointCountSuffixOne' : 'products.knowledgePointCountSuffixMany')}
                </span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium',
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
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 xl:shrink-0">
            {/*
              六维雷达图曾经占住这里 180px 见方。真实产品上好几个维度是 0 分——不是产品
              不好，是用户上传的资料里根本没有这类信息。给工厂客户看评不准的分，比不给
              更伤信任。2026-09-14 决定：整块从前台隐藏，评分算法与接口一行不动。
              恢复时把下面这段取消注释，并把上面那次 getProductDimensionScores 读取加回来。

              <ProductRadarChart
                scores={dimensionScores ? radarScoresFromProjection(dimensionScores) : undefined}
                size={180}
                showLabels
                parsing={files.some((file) => file.status === 'PROCESSING' || isParseActive(file, parseJobs))}
                className="shrink-0"
              />
            */}
            <div className="flex flex-wrap items-center gap-2">
              {/*
                「生成内容资产」搬到了一级页的产品卡片上——用户不该为了生成内容先点进
                这一页。「删除产品」反过来只留在这里：一级页卡片上的删除紧挨着整张卡的
                点击区，误触代价是一整个档案；真要删，人肯定会先点进来看一眼。
              */}
              <Button
                type="button"
                variant="outline"
                className="border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 size={15} /> {t('products.deleteProduct')}
              </Button>
            </div>
          </div>
        </div>
      </section>
      {/*
        「产品简介 / 产品定位」整块曾经在这里：一段定位短文 + 三条定位维度 + 一份可追溯
        事实清单（真实产品上 134 条，默认铺开前 3 条）。它和六维评分同源，来自同一份
        coverage-evidence-v1 的解析产物。评审上的结论是：给工厂客户看评不准的分析，比
        不给更伤信任——"他们很严谨的，你不能给他假的数据"。2026-09-14 决定整块从前台
        隐藏。后台照常解析、照常落库，getProductDimensionScores 接口和
        server/product-dimension-scoring.ts 一行未动，数据够了再把这一段放回来。

        已知未修（本轮不处理）：这些维度的正文在界面切成英文后仍然是中文。
      */}
      <section className="mt-4 rounded-lg border border-sand-200 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-h3 text-sand-900">{t(files.length === 1 ? 'products.productMaterialOne' : 'products.productMaterialsMany')}</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAddMaterialOpen(true)}
          >
            {t('products.addMaterials')}
          </Button>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="mt-2"
          disabled={refreshing}
          onClick={async () => {
            setRefreshing(true)
            try {
              await refreshFiles()
            } finally {
              setRefreshing(false)
            }
          }}
        >
          <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />{t('products.refreshStatus')}
        </Button>
        {fileError && <p role="alert" className="mt-2 text-caption text-red-700">{uiMessageText(fileError, t)}</p>}
        <ul className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {files.map((file) => {
            const KindIcon = fileKindIcon(file.kind)
            return (
              <li key={file.id} className="flex items-start gap-2.5 rounded-md border border-sand-200 p-3 transition-colors duration-fast hover:border-sand-300">
                <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-md', fileKindTint(file.kind))}>
                  <KindIcon size={15} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-sm font-medium text-sand-800" title={file.originalName}>{file.originalName}</p>
                  <p className="truncate text-caption text-sand-500">{t('products.materialBelongsTo', { kind: fileKindLabel(file.kind, t), product: displayName })}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600">{productFileStatusLabel(file, parseJobs, t)}</span>
                    {parseJobsReady && file.status === 'READY' && !isParseActive(file, parseJobs) && !hasSucceededParseJob(file, parseJobs) && (
                      <Button size="sm" variant="outline" onClick={() => void startParse(file)}>{t('products.startParsing')}</Button>
                    )}
                    {(() => {
                      const job = visibleParseJob(file, parseJobs)
                      return job ? <ParseProgressPercent key={job.id} job={job} /> : null
                    })()}
                    {parseError(file, parseJobs, t) && <span className="text-caption text-danger">{parseError(file, parseJobs, t)}</span>}
                    <Button size="sm" variant="outline" className="ml-auto text-danger hover:text-danger" onClick={() => setRemoveTarget(file)}>
                      <Trash2 size={13} /> {t('products.removeFromProduct')}
                    </Button>
                  </div>
                  {/*
                    读取结论跟着这份资料走。它原来是「资料读取结果」那块面板的抬头，面板撤了
                    是因为它把抽取出的原文又铺了一遍、和「已解析知识」重复；结论本身不重复——
                    只有它回答「这份 PDF 是只读了文字，还是图片也读了」。状态属于它描述的那个
                    对象，所以放回文件行，而不是另开一块。
                  */}
                  {(() => {
                    const outcome = fileReadOutcome(file, parseJobs)
                    return outcome ? <MaterialReadOutcome outcome={outcome} className="mt-2" /> : null
                  })()}
                </div>
              </li>
            )
          })}
        </ul>
        {parsedCount === 0 && <p className="mt-3 text-caption text-amber-700">{t('products.materialsNotParsed')}</p>}
      </section>
      {/*
        「添加资料」原来是页面底部的一整块面板，而按钮在资料区标题行——按了之后要往下
        找二十屏才看得到发生了什么，所以那颗按钮改成直接唤起系统文件框，结果是点了
        以后页面上一点反馈都没有。现在改成浮层：按钮开浮层，浮层里既能拖进来也能点开
        文件夹，队列和确认都在同一个视野里。顺带把那条"按钮静默失效"的路径整个去掉了
        ——现在开的是 React 状态，不是对一个隐藏 input 的 click()。
      */}
      <Dialog open={addMaterialOpen} onOpenChange={setAddMaterialOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('products.addMaterials')}</DialogTitle>
            <DialogDescription>{t('products.compactUploadDescription')}</DialogDescription>
          </DialogHeader>
          <UploadPanel
            bare
            targetProductId={product.id}
            targetProductName={displayName}
            onCanonicalProductChanged={() => void refreshFiles()}
          />
        </DialogContent>
      </Dialog>
      {/*
        「资料读取结果」曾在这里铺开解析出来的每一条原文片段。那是加工过程，不是结果：
        同样的内容会在下面的「已解析知识」里再出现一遍，读者要在两处之间自己对照。
        只撤下界面——解析结果仍然照常落库，证据链、来源定位、置信度都没有动，
        ProductEvidencePanel 组件也留着，将来要做「查看原文」时直接复用。
      */}
      {growthRun && (
        <div className="mt-4">
          <GrowthRunPanel runId={growthRun.runId} />
        </div>
      )}
      {/*
        「已解析知识」面板曾在这里铺开每一条提炼出来的知识点。它和六维评分、产品简介
        同源，一起在 2026-09-14 从前台隐藏：解析结果不够齐时，把半张表摆给客户看，
        比不摆更伤信任。CanonicalKnowledgePanel 组件保留原样，数据够了直接放回来：

        {(knowledge.length > 0 || knowledgeLoading || knowledgeError) && (
          <div className="mt-4">
            <CanonicalKnowledgePanel
              entries={knowledge} files={files}
              loading={knowledgeLoading} error={knowledgeError}
              onRetry={() => void refreshKnowledge()}
            />
          </div>
        )}
      */}
      {/*
        「生成内容资产」的工作流浮层跟着按钮一起搬到了一级页的产品卡片
        （CanonicalProductCard）。这一页不再是生成内容的入口。
      */}
      <AlertDialog open={removeTarget !== null} onOpenChange={(open) => !open && !removing && setRemoveTarget(null)}>
        <AlertDialogContent className="rounded-xl sm:max-w-[440px]">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('products.removeMaterialQuestion')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('products.removeMaterialDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>{t('products.cancel')}</AlertDialogCancel>
            <AlertDialogAction className="bg-danger text-white hover:bg-danger/90" disabled={removing} onClick={(event) => {
              event.preventDefault()
              void removeFile()
            }}>
              {removing && <LoaderCircle className="animate-spin" />} {removing ? t('products.removing') : t('products.confirmRemove')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={renameOpen} onOpenChange={(open) => !open && !renaming && setRenameOpen(false)}>
        <AlertDialogContent className="rounded-xl sm:max-w-[440px]">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('products.renameProduct')}</AlertDialogTitle>
            <AlertDialogDescription>{t('products.enterNewProductName')}</AlertDialogDescription>
          </AlertDialogHeader>
          <Input
            aria-label={t('products.productName')}
            value={renameName}
            onChange={(event) => setRenameName(event.target.value)}
            disabled={renaming}
            autoFocus
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={renaming}>{t('products.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={renaming || renameName.trim().length === 0}
              onClick={(event) => {
                event.preventDefault()
                void renameProduct()
              }}
            >
              {renaming && <LoaderCircle className="animate-spin" />} {renaming ? t('products.saving') : t('products.confirmRename')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={deleteOpen} onOpenChange={(open) => !open && !deleting && setDeleteOpen(false)}>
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
                void deleteProduct()
              }}
            >
              {deleting && <LoaderCircle className="animate-spin" />} {deleting ? t('products.deleting') : t('products.confirmDelete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </motion.div>
  )
}

function analyzedRelativeTime(iso: string, t: Translator): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return t('products.timeJustNow')
  const minutes = Math.floor((Date.now() - then) / 60_000)
  if (minutes < 1) return t('products.timeJustNow')
  if (minutes < 60) return t(minutes === 1 ? 'products.timeMinuteAgoOne' : 'products.timeMinuteAgoMany', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t(hours === 1 ? 'products.timeHourAgoOne' : 'products.timeHourAgoMany', { count: hours })
  const days = Math.floor(hours / 24)
  return t(days === 1 ? 'products.timeDayAgoOne' : 'products.timeDayAgoMany', { count: days })
}

function hasSucceededParseJob(file: ProductFileView, parseJobs: readonly ProductParseJobView[]): boolean {
  return parseJobs.some(({ productFileId, status }) => productFileId === file.id && status === 'SUCCEEDED')
}

function productFileStatusLabel(file: ProductFileView, parseJobs: readonly ProductParseJobView[], t: Translator): string {
  if (file.status === 'PARSED') return t('products.fileStatusParsed')
  if (file.status === 'FAILED') return t('products.fileStatusParseFailed')
  if (hasSucceededParseJob(file, parseJobs)) return t('products.fileStatusParsed')
  const job = parseJobs.find(({ productFileId }) => productFileId === file.id)
  if (job?.status === 'DEAD' || job?.status === 'CANCELLED' || job?.status === 'BLOCKED') return t('products.fileStatusParseFailed')
  if (job?.status === 'ACCEPTED') return t('products.fileStatusQueued')
  if (job?.status === 'QUEUED') return t('products.fileStatusEnqueued')
  if (job?.status === 'RUNNING' || file.status === 'PROCESSING') return t('products.fileStatusParsing')
  if (file.status === 'READY') return t('products.fileStatusPending')
  if (file.status === 'DELETED') return t('products.statusDeleted')
  return String(file.status)
}

/**
 * 这份资料读到了什么。只有解析成功的证据作业才有结论——还在跑、失败、或者根本没跑过的
 * 一律返回 undefined，由调用方隐藏，绝不拿一个默认值冒充读取结果。
 */
function fileReadOutcome(
  file: ProductFileView,
  parseJobs: readonly ProductParseJobView[],
): ProductEvidenceOutcome | undefined {
  const job = parseJobs.find((entry) => entry.productFileId === file.id
    && entry.type === 'product.prepare-evidence.v2'
    && entry.status === 'SUCCEEDED'
    && entry.result !== null)
  return job ? productEvidenceFromJob(job, file.originalName).outcome : undefined
}

/** 生成一张图要几十秒到几分钟，五秒一问既不迟钝也不吵。 */
const PROFILE_IMAGE_POLL_MS = 5_000

function isParseActive(file: ProductFileView, parseJobs: readonly ProductParseJobView[]): boolean {
  const job = parseJobs.find(({ productFileId }) => productFileId === file.id)
  return job !== undefined && ['ACCEPTED', 'QUEUED', 'RUNNING'].includes(job.status)
}

/** 还该显示百分比的那个解析任务；已完成 / 已终止 / 文件已落库都不再显示。 */
function visibleParseJob(
  file: ProductFileView, parseJobs: readonly ProductParseJobView[],
): ProductParseJobView | undefined {
  if (hasSucceededParseJob(file, parseJobs)) return undefined
  const job = parseJobs.find(({ productFileId }) => productFileId === file.id)
  if (!job || job.status === 'DEAD' || job.status === 'CANCELLED' || job.status === 'BLOCKED') return undefined
  if (file.status === 'PARSED') return undefined
  return job
}

/**
 * 资料行上的解析百分比。
 *
 * 直接把 `job.progress` 写出来的问题和上传面板那条进度条是同一个：后端只在 0/5/25/75/95
 * 这几个离散点上报，数字先跳一下、然后长时间不动（95 之后还有落库和抽知识点）。
 * 这里复用同一套锚点 + 爬行，于是两个入口读出来的是同一条刻度、同一种手感。
 */
function ParseProgressPercent({ job }: { job: ProductParseJobView }) {
  const value = useSmoothProgress(resolveParseTarget(job.progress, job.imageProgress, PARSE_ONLY_SPAN))
  return <span className="font-mono text-caption text-sand-500">{displayPercent(value)}%</span>
}

function parseError(file: ProductFileView, parseJobs: readonly ProductParseJobView[], t: Translator): string | undefined {
  if (file.status === 'FAILED') return t('products.productMaterialParseFailed')
  const job = parseJobs.find(({ productFileId }) => productFileId === file.id)
  if (!job || !['DEAD', 'CANCELLED', 'BLOCKED'].includes(job.status)) return undefined
  return friendlyParseError(job.errorCode, t)
}

function friendlyParseError(code: string | null, t: Translator): string {
  const messages: Record<string, string> = {
    PARSE_DOCUMENT_ENCRYPTED: 'products.parseDocumentEncryptedSafe',
    PARSE_INVALID_DOCUMENT: 'products.parseInvalidDocumentCompact',
    PARSE_MIME_MISMATCH: 'products.parseMimeMismatchCompact',
  }
  // 未收录的内部码不透传到界面。
  return code && Object.prototype.hasOwnProperty.call(messages, code)
    ? t(messages[code])
    : t('products.productMaterialParseFailed')
}

async function retryParseJobListing(productId: string, maxAttempts = 3): Promise<{ items: ProductParseJobView[]; nextCursor: null }> {
  let lastError: unknown
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await listProductParseJobs(productId)
    } catch (error) {
      lastError = error
      if (attempt < maxAttempts - 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 250 * 2 ** attempt))
      }
    }
  }
  throw lastError
}

function isCanonicalId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
}
