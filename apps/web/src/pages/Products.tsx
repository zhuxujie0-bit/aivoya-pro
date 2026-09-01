import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { Boxes, ChevronRight, Plus, Upload } from 'lucide-react'
import type { ProductView } from '@aivoya/contracts/products'
import { Toaster, toast } from 'sonner'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { PRODUCTS } from '@/data/mock'
import { UploadPanel } from '@/components/pages/products/UploadPanel'
import { ProductCard } from '@/components/pages/products/ProductCard'
import { useAnalyzedProducts } from '@/lib/products/useAnalyzedProducts'
import { removeAnalyzedProduct } from '@/lib/products/analyzed-store'
import { analyzedDimensionScores, analyzedToProfile, relativeTime } from '@/components/pages/products/analyzed-card'
import { listProducts } from '@/lib/products/client'

const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.08 } },
}
const section = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: [0.16, 1, 0.3, 1] as [number, number, number, number] } },
}

/** 产品资料库（products.md 视图 A：上传解析队列 + 产品档案网格） */
export default function Products() {
  const navigate = useNavigate()
  const analyzed = useAnalyzedProducts()
  const [canonicalProducts, setCanonicalProducts] = useState<readonly ProductView[]>([])
  const [canonicalError, setCanonicalError] = useState('')
  const [canonicalLoaded, setCanonicalLoaded] = useState(false)
  const uploadRef = useRef<HTMLDivElement>(null)
  const openPicker = useRef<() => void>(() => {})
  const triggerUpload = () => {
    uploadRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    openPicker.current()
  }

  const refreshCanonical = useCallback(async () => {
    try {
      const page = await listProducts()
      setCanonicalProducts(page.items)
      setCanonicalError('')
    } catch (error) {
      setCanonicalError(error instanceof Error ? error.message : 'canonical 产品资料读取失败')
    } finally {
      setCanonicalLoaded(true)
    }
  }, [])

  useEffect(() => {
    let active = true
    void listProducts().then((page) => {
      if (active) { setCanonicalProducts(page.items); setCanonicalError('') }
    }).catch((error: unknown) => {
      if (active) setCanonicalError(error instanceof Error ? error.message : 'canonical 产品资料读取失败')
    }).finally(() => { if (active) setCanonicalLoaded(true) })
    return () => { active = false }
  }, [])

  return (
    <motion.div variants={container} initial="hidden" animate="show">
      <Toaster position="top-right" richColors closeButton />
      <motion.div variants={section}>
        <PageHeader
          title="产品资料库"
          description={
            canonicalProducts.length > 0
              ? `${canonicalProducts.length} 个 canonical 产品档案 · ${canonicalProducts.reduce((total, item) => total + item.knowledgePointCount, 0)} 条已持久化知识`
              : canonicalLoaded ? '暂无 canonical 产品档案，上传资料后可在此查看' : '正在读取 canonical 产品资料库…'
          }
          actions={
            <>
              <Button variant="outline" className="border-sand-300 text-sand-700 hover:bg-sand-100" onClick={triggerUpload}>
                <Upload size={15} />
                批量导入
              </Button>
              <Button className="bg-pine-800 text-white hover:bg-pine-700" onClick={triggerUpload}>
                <Plus size={15} />
                上传资料
              </Button>
            </>
          }
        />
      </motion.div>

      {/* Section A1 — 上传与解析状态区 */}
      <motion.div variants={section} ref={uploadRef}>
        <UploadPanel openPickerRef={openPicker} onCanonicalProductChanged={() => void refreshCanonical()} />
      </motion.div>

      {canonicalError && <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-caption text-amber-800">canonical 产品资料读取失败：{canonicalError}</p>}

      {canonicalProducts.length > 0 && (
        <motion.section variants={section} className="mt-4">
          <h2 className="mb-2 text-body-sm font-semibold text-sand-700">已持久化产品档案</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {canonicalProducts.map((item) => (
              <article key={item.id} className="rounded-lg border border-pine-200 bg-white p-4 shadow-card">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-md bg-pine-50 text-pine-700"><Boxes size={18} /></span>
                  <h3 className="min-w-0 flex-1 truncate text-h3 text-sand-900">{item.name}</h3>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 text-caption text-sand-600">
                  <div className="rounded-md bg-sand-50 p-2"><span className="font-mono text-pine-700">{item.sourceFileCount}</span>份产品资料</div>
                  <div className="rounded-md bg-sand-50 p-2"><span className="font-mono text-pine-700">{item.knowledgePointCount}</span>条知识点</div>
                </div>
                <button type="button" onClick={() => navigate(`/products/${item.id}`)} className="mt-3 inline-flex items-center gap-1 text-body-sm font-medium text-pine-700">
                  查看档案 <ChevronRight size={13} />
                </button>
              </article>
            ))}
          </div>
        </motion.section>
      )}

      {/* Section A2 — 产品知识档案网格（2×2，≥1280px 一行 4） */}
      <motion.div variants={section} className="mt-6">
        <h2 className="mb-2 text-body-sm font-semibold text-sand-500">本次分析与演示产品</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {analyzed.map((a, i) => (
            <ProductCard
              key={a.id}
              product={analyzedToProfile(a)}
              index={i}
              analyzedTag
              scores={analyzedDimensionScores(a)}
              updatedAtLabel={relativeTime(a.analyzedAt)}
              onDelete={() => {
                // 删除只影响知识档案本身；已生成的资产保留其 productId（文件夹回落为显示原始 id，可用拖拽重新归类）
                if (window.confirm(`确定删除产品档案「${a.productName}」？此操作不可撤销。`)) {
                  removeAnalyzedProduct(a.id)
                  toast.success(`已删除「${a.productName}」`)
                }
              }}
            />
          ))}
          {PRODUCTS.map((p, i) => (
            <ProductCard key={p.id} product={p} index={analyzed.length + i} serviceTag={p.id === 'mold'} />
          ))}
        </div>
      </motion.div>
    </motion.div>
  )
}
