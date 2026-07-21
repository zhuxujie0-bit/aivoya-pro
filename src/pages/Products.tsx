import { useRef } from 'react'
import { motion } from 'framer-motion'
import { Plus, Upload } from 'lucide-react'
import { Toaster } from 'sonner'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { PRODUCTS } from '@/data/mock'
import { UploadPanel } from '@/components/pages/products/UploadPanel'
import { ProductCard } from '@/components/pages/products/ProductCard'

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
  const uploadRef = useRef<HTMLDivElement>(null)
  const scrollToUpload = () => uploadRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })

  return (
    <motion.div variants={container} initial="hidden" animate="show">
      <Toaster position="top-right" richColors closeButton />
      <motion.div variants={section}>
        <PageHeader
          title="产品资料库"
          description="4 个产品知识档案 · 351 条结构化知识点 · 平均可信度 90%"
          actions={
            <>
              <Button variant="outline" className="border-sand-300 text-sand-700 hover:bg-sand-100" onClick={scrollToUpload}>
                <Upload size={15} />
                批量导入
              </Button>
              <Button className="bg-pine-800 text-white hover:bg-pine-700" onClick={scrollToUpload}>
                <Plus size={15} />
                上传资料
              </Button>
            </>
          }
        />
      </motion.div>

      {/* Section A1 — 上传与解析状态区 */}
      <motion.div variants={section} ref={uploadRef}>
        <UploadPanel />
      </motion.div>

      {/* Section A2 — 产品知识档案网格（2×2，≥1280px 一行 4） */}
      <motion.div variants={section} className="mt-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {PRODUCTS.map((p, i) => (
            <ProductCard key={p.id} product={p} index={i} serviceTag={p.id === 'mold'} />
          ))}
        </div>
      </motion.div>
    </motion.div>
  )
}
