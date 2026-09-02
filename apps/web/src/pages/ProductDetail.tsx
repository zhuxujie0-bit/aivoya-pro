import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { motion } from 'framer-motion'
import { ArrowLeft, Boxes, Download, Sparkles } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { AgentAvatar, EmptyState, SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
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
  getProduct,
  getProductJob,
  listProductFiles,
  listProductParseJobs,
  type ProductJob,
  type ProductView,
} from '@/lib/products/client'
import { ProductEvidencePanel } from '@/components/pages/products/ProductEvidencePanel'
import { productEvidenceFromJob } from '@/components/pages/products/product-evidence'

/** 知识档案详情（products.md 视图 B：档案头 + 七维价值结构 + 价值主张生成器） */
export default function ProductDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const product = PRODUCTS.find((p) => p.id === id)
  const analyzed = useAnalyzedProduct(id)
  const [dim, setDim] = useState<DimensionKey>('advantages')
  const [genOpen, setGenOpen] = useState(false)
  const [canonicalProduct, setCanonicalProduct] = useState<ProductView | null>(null)
  const [canonicalJob, setCanonicalJob] = useState<ProductJob | null>(null)
  const [canonicalFileName, setCanonicalFileName] = useState<string | undefined>(undefined)
  const [canonicalError, setCanonicalError] = useState<string | null>(null)
  const canonicalId = id !== undefined && UUID_PATTERN.test(id) ? id : undefined

  useEffect(() => {
    if (!canonicalId) return
    let cancelled = false
    Promise.all([
      getProduct(canonicalId),
      listProductFiles(canonicalId),
      listProductParseJobs(canonicalId),
    ]).then(([loadedProduct, files, jobs]) => {
      if (cancelled) return
      setCanonicalProduct(loadedProduct)
      setCanonicalFileName(files.items[0]?.originalName)
      setCanonicalJob(jobs.items.find((job) => job.type === 'product.prepare-evidence.v2') ?? jobs.items[0] ?? null)
    }).catch(() => {
      if (!cancelled) setCanonicalError('产品档案加载失败，请稍后重试')
    })
    return () => { cancelled = true }
  }, [canonicalId])

  useEffect(() => {
    if (!canonicalJob || !isActiveJob(canonicalJob.status)) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void getProductJob(canonicalJob.id).then((next) => {
        if (!cancelled) setCanonicalJob(next)
      }).catch(() => undefined)
    }, 1_500)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [canonicalJob])

  if (canonicalId) {
    return (
      <CanonicalProductDetail
        product={canonicalProduct}
        job={canonicalJob}
        fileName={canonicalFileName}
        error={canonicalError}
        onBack={() => navigate('/products')}
      />
    )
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

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

function isActiveJob(status: ProductJob['status']): boolean {
  return status === 'ACCEPTED' || status === 'QUEUED' || status === 'RUNNING'
}

function CanonicalProductDetail({
  product,
  job,
  fileName,
  error,
  onBack,
}: {
  product: ProductView | null
  job: ProductJob | null
  fileName?: string
  error: string | null
  onBack: () => void
}) {
  const evidence = job?.type === 'product.prepare-evidence.v2' && job.result
    ? productEvidenceFromJob(job, fileName, product ? { productId: product.id, jobId: job.id } : undefined)
    : undefined
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }}>
      <button
        type="button"
        onClick={onBack}
        className="mb-3 inline-flex cursor-pointer items-center gap-1 text-body-sm text-sand-500 transition-colors duration-fast hover:text-pine-700"
      >
        <ArrowLeft size={14} />
        返回产品资料库
      </button>
      {error && <p role="alert" className="rounded-md border border-danger/30 bg-danger/5 p-4 text-body-sm text-danger">{error}</p>}
      {product && (
        <section className="rounded-lg border border-sand-200 bg-white p-6 shadow-card">
          <div className="flex flex-wrap items-start gap-5">
            <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-md bg-pine-50 text-pine-700">
              <Boxes size={28} />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-h1 text-sand-900">{product.name}</h1>
              {product.description && <p className="mt-2.5 text-body text-sand-700">{product.description}</p>}
              <p className="mt-2.5 text-caption text-sand-500">
                {product.sourceFileCount} 份资料 · {product.knowledgePointCount} 条知识点 · 证据状态以最新任务为准
              </p>
            </div>
          </div>
        </section>
      )}
      {job && isActiveJob(job.status) && (
        <div className="mt-4 rounded-lg border border-info/30 bg-info-bg p-5">
          <p className="text-body-sm font-medium text-info">析微证据任务{JOB_STATUS_LABELS[job.status]}</p>
          <p className="mt-1 font-mono text-caption text-sand-600">{job.progress}% · 进度来自后台 job</p>
        </div>
      )}
      {job && isTerminalEvidenceJob(job) && evidence && (
        <div className="mt-4">
          <ProductEvidencePanel evidence={evidence} />
        </div>
      )}
      {!job && !error && <p className="mt-4 rounded-lg border border-dashed border-sand-300 p-6 text-center text-caption text-sand-500">暂无解析任务</p>}
    </motion.div>
  )
}

const JOB_STATUS_LABELS: Readonly<Record<ProductJob['status'], string>> = {
  ACCEPTED: '已接收',
  QUEUED: '排队中',
  RUNNING: '进行中',
  SUCCEEDED: '已完成',
  DEAD: '失败',
  CANCELLED: '已取消',
  BLOCKED: '已阻塞',
}

function isTerminalEvidenceJob(job: ProductJob): boolean {
  return job.status === 'SUCCEEDED' || job.status === 'DEAD' || job.status === 'CANCELLED' || job.status === 'BLOCKED'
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
