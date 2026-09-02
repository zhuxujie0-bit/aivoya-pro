import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Plus, Upload } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { PRODUCTS } from '@/data/mock'
import { UploadPanel } from '@/components/pages/products/UploadPanel'
import { CanonicalProductCard } from '@/components/pages/products/CanonicalProductCard'
import { ProductCard } from '@/components/pages/products/ProductCard'
import { useAnalyzedProducts } from '@/lib/products/useAnalyzedProducts'
import { removeAnalyzedProduct } from '@/lib/products/analyzed-store'
import { analyzedDimensionScores, analyzedToProfile, relativeTime } from '@/components/pages/products/analyzed-card'
import { listProducts, type ProductView } from '@/lib/products/client'

const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.08 } },
}
const section = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: [0.16, 1, 0.3, 1] as [number, number, number, number] } },
}

const PRODUCT_CREATED_EVENT = 'aivoya:product-created'

interface CanonicalProductsState {
  products: readonly ProductView[]
  loading: boolean
  error: string | null
}

/** Load tenant-scoped products from the canonical API and refresh after upload. */
function useCanonicalProducts(): CanonicalProductsState {
  const [products, setProducts] = useState<readonly ProductView[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let disposed = false
    let requestId = 0

    const refresh = async () => {
      const currentRequestId = ++requestId
      setLoading(true)
      try {
        const page = await listProducts()
        if (disposed || currentRequestId !== requestId) return
        setProducts(page.items)
        setError(null)
      } catch {
        if (disposed || currentRequestId !== requestId) return
        setError('真实产品暂时无法加载')
      } finally {
        if (!disposed && currentRequestId === requestId) setLoading(false)
      }
    }

    const handleProductCreated = () => {
      void refresh()
    }

    window.addEventListener(PRODUCT_CREATED_EVENT, handleProductCreated)
    void refresh()
    return () => {
      disposed = true
      window.removeEventListener(PRODUCT_CREATED_EVENT, handleProductCreated)
    }
  }, [])

  return { products, loading, error }
}

/** 产品资料库（products.md 视图 A：上传解析队列 + 产品档案网格） */
export default function Products() {
  const analyzed = useAnalyzedProducts()
  const canonical = useCanonicalProducts()
  const uploadRef = useRef<HTMLDivElement>(null)
  const openPicker = useRef<() => void>(() => {})
  const triggerUpload = () => {
    uploadRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    openPicker.current()
  }

  return (
    <motion.div variants={container} initial="hidden" animate="show">
      <Toaster position="top-right" richColors closeButton />
      <motion.div variants={section}>
        <PageHeader
          title="产品资料库"
          description={canonical.loading
            ? '正在加载真实产品知识档案…'
            : canonical.error
              ? `${canonical.error}；演示数据仍可查看`
              : `${canonical.products.length} 个真实产品知识档案 · 演示数据另列`}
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
        <UploadPanel openPickerRef={openPicker} />
      </motion.div>

      {/* Section A2 — tenant-scoped canonical products */}
      <motion.section
        variants={section}
        className="mt-4"
        aria-labelledby="canonical-products-heading"
        data-testid="canonical-products-section"
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id="canonical-products-heading" className="text-h2 text-sand-900">真实产品（Canonical）</h2>
          <span className="text-caption text-sand-500">来自产品 API</span>
        </div>
        {canonical.loading && <p className="rounded-lg border border-dashed border-sand-300 p-6 text-body-sm text-sand-600">正在加载真实产品…</p>}
        {!canonical.loading && canonical.error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-6 text-body-sm text-red-700">{canonical.error}</p>
        )}
        {!canonical.loading && !canonical.error && canonical.products.length === 0 && (
          <p className="rounded-lg border border-dashed border-sand-300 p-6 text-body-sm text-sand-600">暂无真实产品，请上传资料创建。</p>
        )}
        {!canonical.loading && !canonical.error && canonical.products.length > 0 && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {canonical.products.map((product, index) => (
              <CanonicalProductCard key={product.id} product={product} index={index} />
            ))}
          </div>
        )}
      </motion.section>

      {/* Section A3 — legacy local analysis and static demo cards, explicitly non-canonical */}
      <motion.section variants={section} className="mt-8" aria-labelledby="demo-products-heading">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id="demo-products-heading" className="text-h2 text-sand-900">演示产品（Mock）</h2>
          <span className="text-caption text-sand-500">非真实产品数据</span>
        </div>
        {analyzed.length > 0 && (
          <div className="mb-6">
            <h3 className="mb-3 text-body-sm font-medium text-sand-700">本地分析记录（非 Canonical）</h3>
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
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {PRODUCTS.map((p, i) => (
            <ProductCard key={p.id} product={p} index={analyzed.length + i} serviceTag={p.id === 'mold'} />
          ))}
        </div>
      </motion.section>
    </motion.div>
  )
}
