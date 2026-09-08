import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { motion } from 'framer-motion'
import { ArrowLeft, Boxes, File, LoaderCircle, Pencil, RefreshCw, Sparkles, Trash2, Upload } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import type { KnowledgeEntryView, ProductFileView, ProductParseJobView, ProductView } from '@aivoya/contracts/products'
import { AgentAvatar, EmptyState, SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { AnalyzedKnowledgePanel } from '@/components/pages/products/AnalyzedKnowledgePanel'
import { useAnalyzedProduct } from '@/lib/products/useAnalyzedProducts'
import type { AnalyzedProduct } from '@/lib/products/analyzed-store'
import { ANALYZED_FALLBACK_COVER, relativeTime } from '@/components/pages/products/analyzed-card'
import { GrowthRunPanel } from '@/components/pages/products/GrowthRunPanel'
import { useGrowthRunRef } from '@/lib/products/useGrowthRun'
import {
  archiveProduct, getProduct, getProductDimensionScores, getProductProfileImages, listProductFiles, listProductKnowledge, listProductParseJobs,
  removeProductFile, startProductFileParse, updateProductName,
  type ProductDimensionScores, type ProductProfileImageState,
} from '@/lib/products/client'
import { ContentAssetWorkflowDialog } from '@/components/pages/content/ContentAssetWorkflowDialog'
import { ProductEvidencePanel } from '@/components/pages/products/ProductEvidencePanel'
import { productEvidenceFromJob } from '@/components/pages/products/product-evidence'
import { CanonicalKnowledgePanel } from '@/components/pages/products/CanonicalKnowledgePanel'
import { UploadPanel } from '@/components/pages/products/UploadPanel'
import { ProductGeneratedImage, type GeneratedImageState } from '@/components/pages/products/ProductGeneratedImage'
import { ProductRadarChart, type ProductRadarScores } from '@/components/pages/products/ProductRadarChart'
import { PRODUCT_FILE_KIND_ICON, PRODUCT_FILE_KIND_LABEL, PRODUCT_FILE_KIND_TINT } from '@/components/pages/products/ProductFilesPreview'

/** 资料的 kind 在部分历史/测试数据里可能缺失；缺失时按「其他」的中性视觉兜底，绝不因此崩溃。 */
function fileKindIcon(kind: ProductFileView['kind'] | undefined): LucideIcon {
  return (kind && PRODUCT_FILE_KIND_ICON[kind]) || File
}
function fileKindLabel(kind: ProductFileView['kind'] | undefined): string {
  return (kind && PRODUCT_FILE_KIND_LABEL[kind]) || '文件'
}
function fileKindTint(kind: ProductFileView['kind'] | undefined): string {
  return (kind && PRODUCT_FILE_KIND_TINT[kind]) || 'bg-sand-100 text-sand-600'
}

/** 产品简介默认展开的条数：够看出这个产品是什么，又不把下面的区块推出屏幕。 */
const OVERVIEW_COLLAPSED_COUNT = 6

function radarScoresFromProjection(projection: ProductDimensionScores): ProductRadarScores {
  return Object.fromEntries(projection.dimensions.map(({ key, score, hasData }) => [key, hasData ? score : null])) as ProductRadarScores
}

function generatedImageFromState(state: ProductProfileImageState): GeneratedImageState | undefined {
  if (state.status === 'ready') return { status: 'ready', url: state.contentPath }
  if (state.status === 'pending') return { status: 'pending' }
  if (state.status === 'failed') return { status: 'failed' }
  return undefined
}

/** 知识档案详情（products.md 视图 B：档案头 + 七维价值结构 + 价值主张生成器） */
export default function ProductDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const analyzed = useAnalyzedProduct(id)
  const [canonicalProduct, setCanonicalProduct] = useState<ProductView | null>(null)
  const [canonicalFiles, setCanonicalFiles] = useState<readonly ProductFileView[]>([])
  const [canonicalKnowledge, setCanonicalKnowledge] = useState<readonly KnowledgeEntryView[]>([])
  const [canonicalKnowledgeLoading, setCanonicalKnowledgeLoading] = useState(false)
  const [canonicalKnowledgeError, setCanonicalKnowledgeError] = useState('')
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
      setCanonicalKnowledge([])
      setCanonicalKnowledgeLoading(Boolean(canonicalId))
      setCanonicalKnowledgeError('')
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
      try {
        const knowledge = await listProductKnowledge(canonicalId!)
        if (!active) return
        setCanonicalKnowledge(knowledge.items)
        setCanonicalKnowledgeError('')
      } catch {
        if (!active) return
        setCanonicalKnowledge([])
        setCanonicalKnowledgeError('已解析产品知识暂时无法读取，请稍后重试。')
      } finally {
        if (active) setCanonicalKnowledgeLoading(false)
      }
      try {
        const parseJobs = await retryParseJobListing(canonicalId!)
        if (!active) return
        setCanonicalParseJobs(parseJobs.items)
        setCanonicalParseJobsReady(true)
      } catch {
        if (!active) return
        setCanonicalParseJobs([])
        setCanonicalParseJobsReady(false)
        setCanonicalError('解析任务状态暂时无法读取，已暂停启动。')
      }
    }).catch(() => {
      if (active) { setCanonicalProduct(null); setCanonicalError('产品详情加载失败') }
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
    return <SectionCard noPadding><div className="p-8 text-body-sm text-sand-500">正在读取产品档案…</div></SectionCard>
  }

  if (canonicalProduct && canonicalRequestId === id && canonicalProduct.id === id && canonicalProduct.status !== 'ACTIVE') {
    return (
      <SectionCard noPadding>
        <EmptyState
          icon={Boxes}
          title="该产品已删除"
          description="这个产品已被删除，相关资料不再显示。"
          actionLabel="返回产品资料库"
          onAction={() => navigate('/products')}
        />
      </SectionCard>
    )
  }

  if (canonicalProduct && canonicalRequestId === id && canonicalProduct.id === id) {
    return <CanonicalProductDetail
      product={canonicalProduct}
      files={canonicalFiles}
      knowledge={canonicalKnowledge}
      knowledgeLoading={canonicalKnowledgeLoading}
      knowledgeError={canonicalKnowledgeError}
      parseJobs={canonicalParseJobs}
      parseJobsReady={canonicalParseJobsReady}
      error={canonicalError}
      onFilesChange={setCanonicalFiles}
      onParseJobsChange={setCanonicalParseJobs}
      onParseJobsReady={setCanonicalParseJobsReady}
      onKnowledgeChange={setCanonicalKnowledge}
      onKnowledgeLoadingChange={setCanonicalKnowledgeLoading}
      onKnowledgeErrorChange={setCanonicalKnowledgeError}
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
        title="未找到该产品档案"
        description="档案可能已被移除，请返回产品资料库查看当前档案。"
        actionLabel="返回资料库"
        onAction={() => navigate('/products')}
      />
    </SectionCard>
  )
}

/* ============================== 析微分析产品详情 ============================== */

/** 析微实时分析出的产品详情（档案头 + summary + 七维字符串列表）。 */
function AnalyzedDetail({ analyzed, onBack }: { analyzed: AnalyzedProduct; onBack: () => void }) {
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
        返回产品资料库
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
                可信度 {analyzed.confidence}%
              </span>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-caption font-medium text-amber-600">
                本次分析
              </span>
            </div>
            {analyzed.summary && <p className="mt-2.5 text-body text-sand-700">{analyzed.summary}</p>}
            <p className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption text-sand-500">
              <span className="inline-flex items-center gap-1.5">
                <AgentAvatar agent="xiwei" size={16} />
                由 析微 Agent 基于「{analyzed.fileName || '上传资料'}」实时分析构建
              </span>
              <span className="text-sand-300">·</span>
              <span>最近更新 {relativeTime(analyzed.analyzedAt)}</span>
              <span className="text-sand-300">·</span>
              <span className="text-pine-700">{analyzed.knowledgeCount} 条七维知识点</span>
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
  knowledge,
  knowledgeLoading,
  knowledgeError,
  parseJobs,
  parseJobsReady,
  error,
  onFilesChange,
  onParseJobsChange,
  onParseJobsReady,
  onKnowledgeChange,
  onKnowledgeLoadingChange,
  onKnowledgeErrorChange,
  onBack,
}: {
  product: ProductView
  files: readonly ProductFileView[]
  knowledge: readonly KnowledgeEntryView[]
  knowledgeLoading: boolean
  knowledgeError: string
  parseJobs: readonly ProductParseJobView[]
  parseJobsReady: boolean
  error: string
  onFilesChange: (files: readonly ProductFileView[]) => void
  onParseJobsChange: (jobs: readonly ProductParseJobView[]) => void
  onParseJobsReady: (ready: boolean) => void
  onKnowledgeChange: (entries: readonly KnowledgeEntryView[]) => void
  onKnowledgeLoadingChange: (loading: boolean) => void
  onKnowledgeErrorChange: (error: string) => void
  onBack: () => void
}) {
  const [generationOpen, setGenerationOpen] = useState(false)
  const [overviewExpanded, setOverviewExpanded] = useState(false)
  const [displayName, setDisplayName] = useState(product.name)
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameName, setRenameName] = useState(product.name)
  const [renaming, setRenaming] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [fileError, setFileError] = useState(error)
  const [removeTarget, setRemoveTarget] = useState<ProductFileView | null>(null)
  const [removing, setRemoving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [dimensionScores, setDimensionScores] = useState<ProductDimensionScores>()
  const [scoreLoading, setScoreLoading] = useState(true)
  const [scoreError, setScoreError] = useState(false)
  const [profileImages, setProfileImages] = useState<{
    avatar: ProductProfileImageState
    cover: ProductProfileImageState
  }>()
  const addMaterialPicker = useRef<() => void>(() => {})
  const growthRun = useGrowthRunRef(product.id)
  const refreshSequence = useRef(0)
  const parsedCount = files.filter((file) => file.status === 'PARSED' || hasSucceededParseJob(file, parseJobs)).length

  useEffect(() => {
    let active = true
    setDimensionScores(undefined)
    setScoreLoading(true)
    setScoreError(false)
    setProfileImages(undefined)

    void getProductDimensionScores(product.id)
      .then((projection) => {
        if (!active) return
        setDimensionScores(projection)
        setScoreError(false)
      })
      .catch(() => {
        if (active) setScoreError(true)
      })
      .finally(() => {
        if (active) setScoreLoading(false)
      })

    void getProductProfileImages(product.id)
      .then((images) => {
        if (active) setProfileImages({ avatar: images.avatar, cover: images.cover })
      })
      .catch(() => {
        // 视觉素材是可选增强；读取失败时交给 ProductGeneratedImage 的中性占位。
      })

    return () => { active = false }
  }, [product.id])

  const refreshKnowledge = useCallback(async () => {
    onKnowledgeLoadingChange(true)
    try {
      const page = await listProductKnowledge(product.id)
      onKnowledgeChange(page.items)
      onKnowledgeErrorChange('')
    } catch {
      onKnowledgeErrorChange('已解析产品知识暂时无法读取，请稍后重试。')
    } finally {
      onKnowledgeLoadingChange(false)
    }
  }, [onKnowledgeChange, onKnowledgeErrorChange, onKnowledgeLoadingChange, product.id])
  const refreshFiles = useCallback(async () => {
    const sequence = ++refreshSequence.current
    try {
      const [filePage, parseJobPage] = await Promise.all([
        listProductFiles(product.id),
        listProductParseJobs(product.id).catch(() => null),
      ])
      if (sequence !== refreshSequence.current) return
      onFilesChange(filePage.items)
      if (filePage.items.filter(({ status }) => status === 'PARSED').length > parsedCount) void refreshKnowledge()
      if (parseJobPage) {
        const listedJobIds = new Set(parseJobPage.items.map(({ id }) => id))
        const stillAccepted = parseJobs.filter(({ id, status }) => ['ACCEPTED', 'QUEUED', 'RUNNING'].includes(status)
          && !listedJobIds.has(id))
        onParseJobsChange([...parseJobPage.items, ...stillAccepted])
        onParseJobsReady(true)
        setFileError('')
      } else {
        onParseJobsReady(false)
        setFileError('解析任务状态暂时无法读取，正在自动重试…')
      }
    } catch (loadError) {
      if (sequence !== refreshSequence.current) return
      setFileError(loadError instanceof Error ? loadError.message : '资料状态刷新失败')
    }
  }, [onFilesChange, onParseJobsChange, onParseJobsReady, parseJobs, parsedCount, product.id, refreshKnowledge])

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
      setFileError('')
      void refreshFiles()
    } catch (parseError) {
      setFileError(parseError instanceof Error ? parseError.message : '解析任务启动失败')
    }
  }
  const removeFile = async () => {
    if (!removeTarget) return
    setRemoving(true)
    try {
      await removeProductFile(product.id, removeTarget.id)
      onFilesChange(files.filter(({ id }) => id !== removeTarget.id))
      setRemoveTarget(null)
      setFileError('')
      toast.success('资料已从该产品移除', { description: '原始文件字节未被删除。' })
    } catch (removeError) {
      setFileError(removeError instanceof Error ? removeError.message : '资料移除失败')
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
      toast.success('已重命名')
    } catch {
      toast.error('重命名失败，请稍后重试。')
    } finally {
      setRenaming(false)
    }
  }
  const deleteProduct = async () => {
    setDeleting(true)
    try {
      await archiveProduct(product.id)
      setDeleteOpen(false)
      toast.success('产品已删除')
      onBack()
    } catch {
      toast.error('删除产品失败，请稍后重试。')
    } finally {
      setDeleting(false)
    }
  }
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <Toaster position="top-right" richColors closeButton />
      <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-body-sm text-sand-500 hover:text-pine-700">
        <ArrowLeft size={14} /> 返回产品资料库
      </button>
      <section className="rounded-lg border border-sand-200 bg-white p-6 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-4">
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
                  <Pencil size={14} /> 重命名
                </Button>
              </div>
              {product.description && <p className="mt-2 max-w-3xl text-body text-sand-600">{product.description}</p>}
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-caption text-sand-600">
                <span className="inline-flex items-center gap-1 rounded-full bg-sand-100 px-2 py-0.5">
                  <File size={11} className="shrink-0 text-sand-400" aria-hidden="true" />
                  <span className="font-mono font-medium text-sand-900">{files.length}</span> 份资料
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-sand-100 px-2 py-0.5">
                  <Boxes size={11} className="shrink-0 text-sand-400" aria-hidden="true" />
                  <span className="font-mono font-medium text-sand-900">{product.knowledgePointCount}</span> 条知识点
                </span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium',
                    product.status === 'ACTIVE' ? 'bg-pine-50 text-pine-700' : 'bg-sand-100 text-sand-500',
                  )}
                >
                  {product.status === 'ACTIVE' ? '生效中' : '已删除'}
                </span>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-4">
            {/* 六维评分：后端没有数据的维度显式映射为 null，绝不当作 0。 */}
            <ProductRadarChart
              scores={dimensionScores ? radarScoresFromProjection(dimensionScores) : undefined}
              size={180}
              showLabels
              className="shrink-0"
            />
            <div className="flex flex-wrap items-center gap-2">
              {/*
                「添加资料」原本只在页面最底部，被资料列表和解析内容压住，等于没有。
                它是这个页面最高频的动作，放在主操作区最前面。底部那个按钮保留——
                在资料列表旁边就近操作也是合理的，两处指向同一个文件选择器。
              */}
              <Button
                variant="outline"
                onClick={() => addMaterialPicker.current()}
              >
                <Upload size={15} /> 添加资料
              </Button>
              <Button
                className="bg-pine-800 text-white hover:bg-pine-700"
                disabled={parsedCount === 0}
                title={parsedCount === 0 ? '至少需要一份已解析资料' : undefined}
                onClick={() => setGenerationOpen(true)}
              >
                <Sparkles size={15} /> 生成内容资产
              </Button>
              <Button
                type="button"
                variant="outline"
                className="border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 size={15} /> 删除产品
              </Button>
            </div>
          </div>
        </div>
      </section>
      <section className="mt-4 rounded-lg border border-sand-200 bg-white p-5 shadow-card" aria-labelledby="product-overview-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 id="product-overview-heading" className="text-h3 text-sand-900">产品简介 / 产品定位</h2>
            <p className="mt-1 text-caption text-sand-500">只展示资料中可追溯的事实证据</p>
          </div>
          {dimensionScores && (
            <span className="text-caption text-sand-500">
              {dimensionScores.materialSummary.parsed} / {dimensionScores.materialSummary.total} 份资料已解析
            </span>
          )}
        </div>
        {scoreLoading && !dimensionScores && <p className="mt-4 text-body-sm text-sand-500">正在读取产品简介…</p>}
        {!scoreLoading && scoreError && !dimensionScores && (
          <p className="mt-4 rounded-md border border-dashed border-sand-300 px-4 py-3 text-body-sm text-sand-500">产品简介暂时无法读取，请稍后重试。</p>
        )}
        {!scoreLoading && dimensionScores && !dimensionScores.overview.hasData && (
          <p className="mt-4 rounded-md border border-dashed border-sand-300 px-4 py-3 text-body-sm text-sand-500">暂无已解析的产品简介或定位证据。</p>
        )}
        {dimensionScores?.overview.hasData && (
          <>
            {/*
              这一段会把资料里的每一条事实都渲染出来，真实产品上是 134 条。全量铺开
              时它单独占了整页 86% 的高度，把「产品资料」和上传确认条推到 20 屏之外，
              等于把页面其余部分埋了。默认只给前 6 条，展开也钉死在一个滚动容器里。
            */}
            <div className={cn('mt-4 space-y-1.5', overviewExpanded && 'max-h-[560px] overflow-y-auto pr-1')}>
              {(overviewExpanded
                ? dimensionScores.overview.items
                : dimensionScores.overview.items.slice(0, OVERVIEW_COLLAPSED_COUNT)
              ).map((item, index) => (
                <article key={`${item.title}-${index}`} className="rounded-md border border-sand-200 bg-sand-50/50 px-3 py-1.5">
                  <h3 className="text-body-sm font-semibold text-sand-900">{item.title}</h3>
                  <p className="mt-0.5 whitespace-pre-wrap text-body-sm text-sand-700">{item.content}</p>
                  {/* 「来源」这两个字重复 134 遍不传递任何信息，来源本身压成内容下方一行小字。 */}
                  <p className="text-caption text-sand-500">
                    {item.sources.length > 0
                      ? item.sources.map((source, sourceIndex) => (
                        <span key={`${source.fileName}-${source.location}`}>
                          {sourceIndex > 0 && <span className="px-1 text-sand-300">·</span>}
                          <span className="text-sand-600">{source.fileName}</span>
                          <span className="px-1 text-sand-400">·</span>
                          <span>{source.location}</span>
                        </span>
                      ))
                      : <span className="text-sand-400">该条内容暂未定位到具体来源。</span>}
                  </p>
                </article>
              ))}
            </div>
            {dimensionScores.overview.items.length > OVERVIEW_COLLAPSED_COUNT && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => setOverviewExpanded((expanded) => !expanded)}
              >
                {overviewExpanded ? '收起' : `展开全部 ${dimensionScores.overview.items.length} 条`}
              </Button>
            )}
          </>
        )}
      </section>
      <section className="mt-4 rounded-lg border border-sand-200 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-h3 text-sand-900">产品资料</h2>
          <Button variant="outline" size="sm" onClick={() => addMaterialPicker.current()}>
            添加资料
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
          <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />刷新状态
        </Button>
        {fileError && <p role="alert" className="mt-2 text-caption text-red-700">{fileError}</p>}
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
                  <p className="truncate text-caption text-sand-500">{fileKindLabel(file.kind)} · 归属产品：{displayName}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600">{productFileStatusLabel(file, parseJobs)}</span>
                    {parseJobsReady && file.status === 'READY' && !isParseActive(file, parseJobs) && !hasSucceededParseJob(file, parseJobs) && (
                      <Button size="sm" variant="outline" onClick={() => void startParse(file)}>开始解析</Button>
                    )}
                    {parseProgress(file, parseJobs) !== undefined && (
                      <span className="font-mono text-caption text-sand-500">{parseProgress(file, parseJobs)}%</span>
                    )}
                    {parseError(file, parseJobs) && <span className="text-caption text-danger">{parseError(file, parseJobs)}</span>}
                    <Button size="sm" variant="outline" className="ml-auto text-danger hover:text-danger" onClick={() => setRemoveTarget(file)}>
                      <Trash2 size={13} /> 从该产品移除
                    </Button>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
        {parsedCount === 0 && <p className="mt-3 text-caption text-amber-700">资料尚未解析完成，完成后即可生成内容。</p>}
      </section>
      <div className="mt-4">
        <UploadPanel
          compact
          openPickerRef={addMaterialPicker}
          targetProductId={product.id}
          targetProductName={displayName}
          onCanonicalProductChanged={() => void refreshFiles()}
        />
      </div>
      {(() => {
        const evidenceJob = parseJobs.find((job) => job.type === 'product.prepare-evidence.v2'
          && job.status === 'SUCCEEDED' && job.result !== null)
        if (!evidenceJob) return null
        const sourceName = files.find(({ id }) => id === evidenceJob.productFileId)?.originalName
        const evidence = productEvidenceFromJob(evidenceJob, sourceName, { productId: product.id, jobId: evidenceJob.id })
        return <div className="mt-4"><ProductEvidencePanel evidence={evidence} /></div>
      })()}
      {growthRun && (
        <div className="mt-4">
          <GrowthRunPanel runId={growthRun.runId} />
        </div>
      )}
      {(knowledge.length > 0 || knowledgeLoading || knowledgeError) && (
        <div className="mt-4">
          <CanonicalKnowledgePanel
            entries={knowledge}
            files={files}
            loading={knowledgeLoading}
            error={knowledgeError}
            onRetry={() => void refreshKnowledge()}
          />
        </div>
      )}
      <ContentAssetWorkflowDialog
        open={generationOpen}
        onOpenChange={setGenerationOpen}
        initialProductId={product.id}
      />
      <AlertDialog open={removeTarget !== null} onOpenChange={(open) => !open && !removing && setRemoveTarget(null)}>
        <AlertDialogContent className="rounded-xl sm:max-w-[440px]">
          <AlertDialogHeader>
            <AlertDialogTitle>从该产品移除资料？</AlertDialogTitle>
            <AlertDialogDescription>
              这只会移除该资料与产品的关联，绝不会删除原始文件字节。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>取消</AlertDialogCancel>
            <AlertDialogAction className="bg-danger text-white hover:bg-danger/90" disabled={removing} onClick={(event) => {
              event.preventDefault()
              void removeFile()
            }}>
              {removing && <LoaderCircle className="animate-spin" />} {removing ? '正在移除…' : '确认移除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={renameOpen} onOpenChange={(open) => !open && !renaming && setRenameOpen(false)}>
        <AlertDialogContent className="rounded-xl sm:max-w-[440px]">
          <AlertDialogHeader>
            <AlertDialogTitle>重命名产品</AlertDialogTitle>
            <AlertDialogDescription>请输入新的产品名称。</AlertDialogDescription>
          </AlertDialogHeader>
          <Input
            aria-label="产品名称"
            value={renameName}
            onChange={(event) => setRenameName(event.target.value)}
            disabled={renaming}
            autoFocus
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={renaming}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={renaming || renameName.trim().length === 0}
              onClick={(event) => {
                event.preventDefault()
                void renameProduct()
              }}
            >
              {renaming && <LoaderCircle className="animate-spin" />} {renaming ? '正在保存…' : '确认重命名'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={deleteOpen} onOpenChange={(open) => !open && !deleting && setDeleteOpen(false)}>
        <AlertDialogContent className="rounded-xl sm:max-w-[440px]">
          <AlertDialogHeader>
            <AlertDialogTitle>删除产品？</AlertDialogTitle>
            <AlertDialogDescription>删除后该产品及其资料将不再显示。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-danger text-white hover:bg-danger/90"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault()
                void deleteProduct()
              }}
            >
              {deleting && <LoaderCircle className="animate-spin" />} {deleting ? '正在删除…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </motion.div>
  )
}

function hasSucceededParseJob(file: ProductFileView, parseJobs: readonly ProductParseJobView[]): boolean {
  return parseJobs.some(({ productFileId, status }) => productFileId === file.id && status === 'SUCCEEDED')
}

function productFileStatusLabel(file: ProductFileView, parseJobs: readonly ProductParseJobView[]): string {
  if (file.status === 'PARSED') return '已解析'
  if (file.status === 'FAILED') return '解析失败'
  if (hasSucceededParseJob(file, parseJobs)) return '已解析'
  const job = parseJobs.find(({ productFileId }) => productFileId === file.id)
  if (job?.status === 'DEAD' || job?.status === 'CANCELLED' || job?.status === 'BLOCKED') return '解析失败'
  if (job?.status === 'ACCEPTED') return '排队中'
  if (job?.status === 'QUEUED') return '已入队'
  if (job?.status === 'RUNNING' || file.status === 'PROCESSING') return '解析中'
  return '待解析'
}

function isParseActive(file: ProductFileView, parseJobs: readonly ProductParseJobView[]): boolean {
  const job = parseJobs.find(({ productFileId }) => productFileId === file.id)
  return job !== undefined && ['ACCEPTED', 'QUEUED', 'RUNNING'].includes(job.status)
}

function parseProgress(file: ProductFileView, parseJobs: readonly ProductParseJobView[]): number | undefined {
  if (hasSucceededParseJob(file, parseJobs)) return undefined
  const job = parseJobs.find(({ productFileId }) => productFileId === file.id)
  if (!job || job.status === 'DEAD' || job.status === 'CANCELLED' || job.status === 'BLOCKED') return undefined
  if (file.status === 'PARSED') return undefined
  return job.progress
}

function parseError(file: ProductFileView, parseJobs: readonly ProductParseJobView[]): string | undefined {
  if (file.status === 'FAILED') return '产品资料解析失败'
  const job = parseJobs.find(({ productFileId }) => productFileId === file.id)
  if (!job || !['DEAD', 'CANCELLED', 'BLOCKED'].includes(job.status)) return undefined
  return friendlyParseError(job.errorCode)
}

function friendlyParseError(code: string | null): string {
  const messages: Record<string, string> = {
    PARSE_DOCUMENT_ENCRYPTED: '文件已加密或受密码保护，无法安全解析。',
    PARSE_INVALID_DOCUMENT: '文件为空、损坏或不是有效的 Office/PDF/图片资料。',
    PARSE_MIME_MISMATCH: '文件内容与声明格式不一致。',
  }
  // 未收录的内部码不透传到界面。
  return messages[code ?? ''] ?? '产品资料解析失败'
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
