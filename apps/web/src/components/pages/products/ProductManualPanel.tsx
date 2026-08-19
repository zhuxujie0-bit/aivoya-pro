import { motion } from 'framer-motion'
import { Download, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import type { EvidenceSource } from '@/data/mock'

export interface ProductManualPanelProps {
  /** 档案来源列表（可含 pdf / video / record，组件内部只挑 pdf 渲染成手册卡片） */
  sources: readonly EvidenceSource[]
  /** 点击「查看/下载」回调；不传则默认弹 toast 演示提示。以后接真实 fileUrl 只需替换此实现。 */
  onView?: (source: EvidenceSource) => void
  className?: string
}

/**
 * 产品手册 / 档案资料区块（贴合「可溯源档案」设计）。
 * 只渲染 type==='pdf' 的档案为文件卡片：PDF 图标 + 文件名 + 页码定位 + 查看/下载按钮。
 * mock 阶段没有真实 PDF，按钮走 toast 演示；预留 onView(fileUrl) 接口便于后续接真实后端。
 */
export function ProductManualPanel({ sources, onView, className }: ProductManualPanelProps) {
  const manuals = sources.filter((s) => s.type === 'pdf')

  const handleView = (source: EvidenceSource) => {
    if (onView) {
      onView(source)
      return
    }
    toast.info(`正在打开 ${source.file}（演示）`, {
      description: '这是演示环境，接入真实 PDF 后将在此处查看或下载原文件。',
    })
  }

  return (
    <SectionCard
      title="产品手册 / 档案资料"
      description="AI 构建档案所引用的 PDF 原始资料，可查看或下载原文件"
      contentClassName="p-5"
      className={className}
    >
      {manuals.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-sand-300 py-10 text-center">
          <FileText size={28} className="text-sand-400" />
          <p className="mt-2.5 text-body-sm font-medium text-sand-700">暂无产品手册</p>
          <p className="mt-1 text-caption text-sand-500">该产品档案暂未关联 PDF 手册资料</p>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {manuals.map((m, i) => (
            <motion.li
              key={m.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1], delay: 0.05 * i }}
              className="flex items-center gap-3 rounded-lg border border-sand-200 bg-sand-50 p-3 transition-colors duration-fast hover:border-pine-300 hover:bg-white"
            >
              {/* PDF 用红色文档色图标区分 */}
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-red-50 text-red-600">
                <FileText size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="min-w-0 truncate text-body-sm font-medium text-sand-800">{m.file}</p>
                  {m.locator && (
                    <span className="shrink-0 rounded bg-sand-100 px-1 py-px font-mono text-[10px] text-sand-600">
                      {m.locator}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-caption text-sand-500">PDF 档案</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 border-sand-300 text-pine-700 hover:bg-pine-50"
                onClick={() => handleView(m)}
              >
                <Download size={13} />
                查看/下载
              </Button>
            </motion.li>
          ))}
        </ul>
      )}
    </SectionCard>
  )
}
