import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Plus, Upload } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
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
  const openPicker = useRef<() => boolean>(() => false)
  const triggerUpload = () => {
    uploadRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    // 打不开就说为什么，别让人点了以为自己没点中。
    if (!openPicker.current()) toast.info(t('products.addMaterialsUnavailable'))
  }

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
          actions={
            <>
              <Button variant="outline" className="border-sand-300 text-sand-700 hover:bg-sand-100" onClick={triggerUpload}>
                <Upload size={15} />
                {t('products.bulkImport')}
              </Button>
              <Button className="bg-pine-800 text-white hover:bg-pine-700" onClick={triggerUpload}>
                <Plus size={15} />
                {t('products.uploadMaterials')}
              </Button>
            </>
          }
        />
      </motion.div>

      {/* Section A1 — 上传与解析状态区 */}
      <motion.div variants={section} ref={uploadRef}>
        <UploadPanel openPickerRef={openPicker} products={canonical.products} />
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
