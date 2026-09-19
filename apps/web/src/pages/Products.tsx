import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Toaster } from 'sonner'
import { PageHeader } from '@/components/shared'
import { UploadPanel } from '@/components/pages/products/UploadPanel'
import { CanonicalProductCard } from '@/components/pages/products/CanonicalProductCard'
import { listProducts, type ProductView } from '@/lib/products/client'
import { useLanguage } from '@/i18n/LanguageProvider'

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
  error: boolean
  refresh: () => void
}

/** Load tenant-scoped products from the canonical API and refresh after upload or deletion. */
function useCanonicalProducts(): CanonicalProductsState {
  const [products, setProducts] = useState<readonly ProductView[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const disposed = useRef(false)
  const requestId = useRef(0)

  const refresh = useCallback(async () => {
    const currentRequestId = ++requestId.current
    setLoading(true)
    try {
      const page = await listProducts()
      if (disposed.current || currentRequestId !== requestId.current) return
      setProducts(page.items)
      setError(false)
    } catch {
      if (disposed.current || currentRequestId !== requestId.current) return
      setError(true)
    } finally {
      if (!disposed.current && currentRequestId === requestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    disposed.current = false

    const handleProductCreated = () => {
      void refresh()
    }

    window.addEventListener(PRODUCT_CREATED_EVENT, handleProductCreated)
    void refresh()
    return () => {
      disposed.current = true
      window.removeEventListener(PRODUCT_CREATED_EVENT, handleProductCreated)
    }
  }, [refresh])

  return { products, loading, error, refresh: () => { void refresh() } }
}

/** 产品资料库（products.md 视图 A：上传解析队列 + 产品档案网格） */
export default function Products() {
  const { t } = useLanguage()
  const canonical = useCanonicalProducts()
  const uploadRef = useRef<HTMLDivElement>(null)
  // 上传入口已经移到「上传与解析」卡自己的标题行上，页面这边不再需要代为唤起文件选择器。

  return (
    <motion.div variants={container} initial="hidden" animate="show">
      <Toaster position="top-right" richColors closeButton />
      <motion.div variants={section}>
        <PageHeader
          title={t('products.libraryTitle')}
          description={canonical.loading
            ? t('products.loadingKnowledgeProfiles')
            : canonical.error
              ? t('products.productsUnavailable')
              : t(canonical.products.length === 1 ? 'products.knowledgeProfileCountOne' : 'products.knowledgeProfileCountMany', { count: canonical.products.length })}
          /*
           * 顶栏不放上传按钮。这里原本并排两个：「批量导入」和「上传资料」，
           * 两者 onClick 都是同一个 triggerUpload，而它打开的又正是下方拖拽框的文件选择器——
           * 三个入口调用同一段代码，「批量导入」没有任何独立的批量或 CSV 逻辑。
           * 现在只留一个「上传资料」，并且挪到「上传与解析」那张卡的标题行右侧：
           * 它针对的就是那一块，跟着它走比留在页面顶端更好找。
           */
        />
      </motion.div>

      {/* Section A1 — 上传与解析状态区 */}
      <motion.div variants={section} ref={uploadRef}>
        <UploadPanel products={canonical.products} />
      </motion.div>

      {/* Section A2 — tenant-scoped canonical products */}
      <motion.section
        variants={section}
        className="mt-4"
        aria-labelledby="canonical-products-heading"
        data-testid="canonical-products-section"
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id="canonical-products-heading" className="text-h2 text-sand-900">{t('products.productProfiles')}</h2>
        </div>
        {canonical.loading && <p className="rounded-lg border border-dashed border-sand-300 p-6 text-body-sm text-sand-600">{t('products.loadingProductProfiles')}</p>}
        {!canonical.loading && canonical.error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-6 text-body-sm text-red-700">{t('products.productsUnavailable')}</p>
        )}
        {!canonical.loading && !canonical.error && canonical.products.length === 0 && (
          <p className="rounded-lg border border-dashed border-sand-300 p-6 text-body-sm text-sand-600">{t('products.noProductProfiles')}</p>
        )}
        {!canonical.loading && !canonical.error && canonical.products.length > 0 && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {canonical.products.map((product, index) => (
              <CanonicalProductCard key={product.id} product={product} index={index} onDeleted={canonical.refresh} />
            ))}
          </div>
        )}
      </motion.section>

    </motion.div>
  )
}
