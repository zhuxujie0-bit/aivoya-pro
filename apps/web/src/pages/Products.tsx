import { useCallback, useEffect, useRef } from 'react'
import { useCachedResource } from '@/lib/cache/use-cached-resource'
import { invalidateResourceCache } from '@/lib/cache/resource-cache'

const PRODUCTS_CACHE_KEY = PRODUCTS_LIST_CACHE_KEY
import { motion } from 'framer-motion'
import { Toaster } from 'sonner'
import { PageHeader } from '@/components/shared'
import { UploadPanel } from '@/components/pages/products/UploadPanel'
import { CanonicalProductCard } from '@/components/pages/products/CanonicalProductCard'
import { listProducts, type ProductView } from '@/lib/products/client'
import { PRODUCTS_LIST_CACHE_KEY } from '@/lib/products/cache-keys'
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

/**
 * Load tenant-scoped products from the canonical API and refresh after upload or deletion.
 *
 * 走 useCachedResource 而不是各自的 useState+useEffect：路由切走时组件会卸载，原来的写法
 * 会连同已取到的数据一起丢掉，切回来只能从头再请求——而云端单次 API 往返实测 1.1–2.0 秒。
 * 缓存活在模块作用域，因此切回来首帧就有内容，后台再悄悄刷新。见 lib/cache/resource-cache.ts。
 */
function useCanonicalProducts(): CanonicalProductsState {
  const { data, loading, error, refresh } = useCachedResource(
    PRODUCTS_CACHE_KEY,
    useCallback(async () => (await listProducts()).items, []),
  )

  useEffect(() => {
    // 上传/删除产品后由 UploadPanel 派发；缓存必须一并失效，否则刷新回来的仍是旧列表。
    const handleProductCreated = () => {
      invalidateResourceCache(PRODUCTS_CACHE_KEY)
      refresh()
    }
    window.addEventListener(PRODUCT_CREATED_EVENT, handleProductCreated)
    return () => window.removeEventListener(PRODUCT_CREATED_EVENT, handleProductCreated)
  }, [refresh])

  return { products: data ?? [], loading, error, refresh }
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
        {/*
          加载态用与真实卡片**同网格、同高度**的骨架，而不是一条细长的文字框。

          原来那行提示只有一行高，真实内容是四列卡片网格——内容到达时整块猛地撑开，
          下方全部位移。NN/g 的对比研究里骨架屏被感知为更快、用户更满意，原因正在于此：
          转圈和单行提示只说明"有事在发生"，给不出结构；骨架把即将到来的形状先占住，
          内容落位时什么都不跳。要点是骨架必须是**像素级替身**——同样的列数、间距与卡高，
          否则它自己就成了新的跳动源。
        */}
        {canonical.loading && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label={t('products.loadingProductProfiles')} aria-busy="true">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="h-[292px] animate-pulse rounded-lg border border-sand-200 bg-sand-100" aria-hidden />
            ))}
          </div>
        )}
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
