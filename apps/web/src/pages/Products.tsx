import { useRef } from 'react'
import { motion } from 'framer-motion'
import { Plus, Upload } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { PRODUCTS } from '@/data/mock'
import { UploadPanel } from '@/components/pages/products/UploadPanel'
import { ProductCard } from '@/components/pages/products/ProductCard'
import { useAnalyzedProducts } from '@/lib/products/useAnalyzedProducts'
import { removeAnalyzedProduct } from '@/lib/products/analyzed-store'
import { analyzedDimensionScores, analyzedToProfile, relativeTime } from '@/components/pages/products/analyzed-card'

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
  const analyzed = useAnalyzedProducts()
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
          description={
            analyzed.length > 0
              ? `${PRODUCTS.length + analyzed.length} 个产品知识档案（含本次分析 ${analyzed.length} 个） · 由析微 Agent 结构化`
              : '4 个产品知识档案 · 351 条结构化知识点 · 平均可信度 90%'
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
        <UploadPanel openPickerRef={openPicker} />
      </motion.div>

      {/* Section A2 — 产品知识档案网格（2×2，≥1280px 一行 4） */}
      <motion.div variants={section} className="mt-4">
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
