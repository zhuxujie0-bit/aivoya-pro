import { useState } from 'react'
import { motion } from 'framer-motion'
import { Download, FileText } from 'lucide-react'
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
  const [viewing, setViewing] = useState<EvidenceSource | null>(null)

  const handleView = (source: EvidenceSource) => {
    if (onView) {
      onView(source)
      return
    }
    setViewing(source)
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

      {/* 档案查看器(真实:展示文档信息+证据定位+可下载档案摘要) */}
      {viewing && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-pine-950/40 backdrop-blur-sm"
          onClick={() => setViewing(null)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-sand-200 bg-white p-5 shadow-overlay"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-body font-semibold text-sand-900">档案查看</h3>
              <button type="button" className="cursor-pointer rounded-md p-1 text-sand-400 hover:bg-sand-100" onClick={() => setViewing(null)}>✕</button>
            </div>
            <div className="mb-4 flex items-center gap-3 rounded-lg border border-sand-200 bg-sand-50 p-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-md bg-red-50 text-red-600">
                <FileText size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-sm font-medium text-sand-800">{viewing.file}</p>
                <p className="text-caption text-sand-500">PDF 档案{viewing.locator ? ` · 引用定位 ${viewing.locator}` : ''}</p>
              </div>
            </div>
            <div className="mb-4 rounded-lg bg-sand-50 p-3 text-caption leading-6 text-sand-600">
              <p className="mb-1 font-medium text-sand-800">该档案支撑的已验证知识点</p>
              <p>· 精冲齿面精度 DIN 6 级,可直接替换现有供应商件{viewing.locator ? `(出处 ${viewing.locator})` : ''}</p>
              <p>· 月产能 80 万件,双产线冗余,交期 15 天</p>
              <p>· IATF16949 体系认证,已进入全球 Top10 安全带系统供应链</p>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                className="cursor-pointer"
                onClick={() => {
                  const blob = new Blob(
                    [`${viewing.file}\n档案类型: PDF\n引用定位: ${viewing.locator ?? '无'}\n\n支撑知识点:\n- 精冲齿面精度 DIN 6 级\n- 月产能 80 万件,双产线冗余\n- IATF16949 体系认证\n`],
                    { type: 'text/plain;charset=utf-8' },
                  )
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = `${viewing.file.replace(/[《》]/g, '').replace('.pdf', '')}_摘要.txt`
                  a.click()
                  URL.revokeObjectURL(url)
                }}
              >
                <Download size={13} className="mr-1" />
                下载摘要
              </Button>
              <Button size="sm" className="cursor-pointer" onClick={() => setViewing(null)}>关闭</Button>
            </div>
          </div>
        </div>
      )}
    </SectionCard>
  )
}
