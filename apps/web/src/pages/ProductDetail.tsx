import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { motion } from 'framer-motion'
import { ArrowLeft, Boxes, Download, LoaderCircle, Pencil, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import type { KnowledgeEntryView, ProductFileView, ProductParseJobView, ProductView } from '@aivoya/contracts/products'
import { AgentAvatar, EmptyState, SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { EVIDENCE_SOURCES, PRODUCTS } from '@/data/mock'
import {
  PRODUCT_SOURCE_COUNT, PRODUCT_TAGS, PRODUCT_UPDATED_AT, type DimensionKey,
} from '@/components/pages/products/data'
import { KnowledgePanel } from '@/components/pages/products/KnowledgePanel'
import { ProductManualPanel } from '@/components/pages/products/ProductManualPanel'
import { ValueGeneratorModal } from '@/components/pages/products/ValueGeneratorModal'
import { AnalyzedKnowledgePanel } from '@/components/pages/products/AnalyzedKnowledgePanel'
import { useAnalyzedProduct } from '@/lib/products/useAnalyzedProducts'
import type { AnalyzedProduct } from '@/lib/products/analyzed-store'
import { ANALYZED_FALLBACK_COVER, relativeTime } from '@/components/pages/products/analyzed-card'
import { GrowthRunPanel } from '@/components/pages/products/GrowthRunPanel'
import { useGrowthRunRef } from '@/lib/products/useGrowthRun'
import {
  archiveProduct, getProduct, listProductFiles, listProductKnowledge, listProductParseJobs,
  removeProductFile, startProductFileParse, updateProductName,
} from '@/lib/products/client'
import { ContentAssetWorkflowDialog } from '@/components/pages/content/ContentAssetWorkflowDialog'
import { ProductEvidencePanel } from '@/components/pages/products/ProductEvidencePanel'
import { productEvidenceFromJob } from '@/components/pages/products/product-evidence'
import { CanonicalKnowledgePanel } from '@/components/pages/products/CanonicalKnowledgePanel'

/** 知识档案详情（products.md 视图 B：档案头 + 七维价值结构 + 价值主张生成器） */
export default function ProductDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const product = PRODUCTS.find((p) => p.id === id)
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
  const [dim, setDim] = useState<DimensionKey>('advantages')
  const [genOpen, setGenOpen] = useState(false)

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

  if (!product && canonicalPending) {
    return <SectionCard noPadding><div className="p-8 text-body-sm text-sand-500">正在读取产品档案…</div></SectionCard>
  }

  if (!product && canonicalProduct && canonicalRequestId === id && canonicalProduct.id === id && canonicalProduct.status !== 'ACTIVE') {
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

  if (!product && canonicalProduct && canonicalRequestId === id && canonicalProduct.id === id) {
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

  // 析微分析产品（不在 data.ts demo 中）：渲染实时分析详情视图，避免 demo 数据假设导致崩溃
  if (!product && analyzed) {
    return <AnalyzedDetail analyzed={analyzed} onBack={() => navigate('/products')} />
  }

  if (!product) {
    return (
      <SectionCard noPadding>
        <EmptyState
          icon={Boxes}
          title="未找到该产品档案"
          description="档案可能已被移除，返回产品资料库查看全部 4 个产品知识档案。"
          actionLabel="返回资料库"
          onAction={() => navigate('/products')}
        />
      </SectionCard>
    )
  }

  const tags = PRODUCT_TAGS[product.id] ?? []
  const updatedAt = PRODUCT_UPDATED_AT[product.id] ?? '2 小时前'
  const sourceCount = PRODUCT_SOURCE_COUNT[product.id] ?? 12

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
    >
      <Toaster position="top-right" richColors closeButton />

      {/* 返回 */}
      <button
        type="button"
        onClick={() => navigate('/products')}
        className="mb-3 inline-flex cursor-pointer items-center gap-1 text-body-sm text-sand-500 transition-colors duration-fast hover:text-pine-700"
      >
        <ArrowLeft size={14} />
        返回产品资料库
      </button>

      {/* Section B0 — 档案头 */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="rounded-lg border border-sand-200 bg-white p-6 shadow-card"
      >
        <div className="flex flex-wrap items-start gap-5">
          <img
            src={product.cover}
            alt={product.name}
            className="h-24 w-24 shrink-0 rounded-md border border-sand-200 object-cover"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-h1 text-sand-900">{product.name}</h1>
              <span className="rounded-full bg-success px-2 py-0.5 text-caption font-medium text-white">
                可信度 {product.confidence}%
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {tags.map((t, i) => (
                <motion.span
                  key={t}
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.25, ease: [0.34, 1.56, 0.64, 1], delay: 0.15 + 0.04 * i }}
                  className="rounded-full bg-sand-100 px-2.5 py-0.5 text-caption text-sand-700"
                >
                  {t}
                </motion.span>
              ))}
            </div>
            <p className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption text-sand-500">
              <span className="inline-flex items-center gap-1.5">
                <AgentAvatar agent="xiwei" size={16} />
                由 析微 Agent 基于 {sourceCount} 份资料构建
              </span>
              <span className="text-sand-300">·</span>
              <span>最近更新 {updatedAt}</span>
              <span className="text-sand-300">·</span>
              <span className="text-pine-700">{product.knowledgePoints} 条知识点全部可溯源</span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              className="border-sand-300 text-sand-700 hover:bg-sand-100"
              onClick={() =>
                toast.info('导出任务已创建', { description: '档案 PDF 生成后将发送至 zhangrui@jingcheng-auto.com' })
              }
            >
              <Download size={15} />
              导出档案
            </Button>
            <Button className="bg-amber-500 text-pine-950 hover:bg-amber-400" onClick={() => setGenOpen(true)}>
              <Sparkles size={15} />
              按角色生成价值主张
            </Button>
          </div>
        </div>
      </motion.section>

      {/* Section B1 — 七维价值结构 */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.1 }}
        className="mt-4"
      >
        <KnowledgePanel productId={product.id} active={dim} onChange={setDim} />
      </motion.div>

      {/* Section B2 — 产品手册 / 档案资料（PDF） */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1], delay: 0.2 }}
        className="mt-4"
      >
        <ProductManualPanel sources={EVIDENCE_SOURCES} />
      </motion.div>

      {/* Section B3 — 价值主张生成器 Modal */}
      <ValueGeneratorModal open={genOpen} onOpenChange={setGenOpen} productName={product.name} />
    </motion.div>
  )
}

/* ============================== 析微分析产品详情 ============================== */

/** 析微实时分析出的产品详情（档案头 + summary + 七维字符串列表）。 */
function AnalyzedDetail({ analyzed, onBack }: { analyzed: AnalyzedProduct; onBack: () => void }) {
  const cover = analyzed.thumbnailDataUrl ?? ANALYZED_FALLBACK_COVER
  const [genOpen, setGenOpen] = useState(false)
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
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              className="border-sand-300 text-sand-700 hover:bg-sand-100"
              onClick={() =>
                toast.info('导出任务已创建', { description: '档案 PDF 生成后将发送至 zhangrui@jingcheng-auto.com' })
              }
            >
              <Download size={15} />
              导出档案
            </Button>
            <Button className="bg-amber-500 text-pine-950 hover:bg-amber-400" onClick={() => setGenOpen(true)}>
              <Sparkles size={15} />
              按角色生成价值主张
            </Button>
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

      <ValueGeneratorModal open={genOpen} onOpenChange={setGenOpen} productName={analyzed.productName} />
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
  const growthRun = useGrowthRunRef(product.id)
  const refreshSequence = useRef(0)
  const parsedCount = files.filter((file) => file.status === 'PARSED' || hasSucceededParseJob(file, parseJobs)).length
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
          <div>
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
            <p className="mt-2 text-caption text-sand-500">{files.length} 份资料 · {product.knowledgePointCount} 条知识点</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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
      </section>
      <section className="mt-4 rounded-lg border border-sand-200 bg-white p-5 shadow-card">
        <h2 className="text-h3 text-sand-900">产品资料</h2>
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
        <ul className="mt-3 space-y-2">
          {files.map((file) => (
            <li key={file.id} className="flex items-center justify-between rounded-md border border-sand-200 px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-body-sm text-sand-800">{file.originalName}</span>
                <span className="block text-caption text-sand-500">归属产品：{displayName}</span>
              </span>
              <span className="flex items-center gap-2">
                <span className="rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600">{productFileStatusLabel(file, parseJobs)}</span>
                {parseJobsReady && file.status === 'READY' && !isParseActive(file, parseJobs) && !hasSucceededParseJob(file, parseJobs) && (
                  <Button size="sm" variant="outline" onClick={() => void startParse(file)}>开始解析</Button>
                )}
                {parseProgress(file, parseJobs) !== undefined && (
                  <span className="font-mono text-caption text-sand-500">{parseProgress(file, parseJobs)}%</span>
                )}
                {parseError(file, parseJobs) && <span className="text-caption text-danger">{parseError(file, parseJobs)}</span>}
                <Button size="sm" variant="outline" className="text-danger hover:text-danger" onClick={() => setRemoveTarget(file)}>
                  <Trash2 size={13} /> 从该产品移除
                </Button>
              </span>
            </li>
          ))}
        </ul>
        {parsedCount === 0 && <p className="mt-3 text-caption text-amber-700">资料尚未解析完成，完成后即可生成内容。</p>}
      </section>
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
