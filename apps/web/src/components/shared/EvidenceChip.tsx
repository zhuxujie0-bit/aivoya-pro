import { Database, FileText, Link2, Video } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export interface EvidenceItem {
  /** 来源文件名 */
  file: string
  type?: 'pdf' | 'video' | 'record'
  /** 页码 / 帧 / 区间定位 */
  locator?: string
  /** 提取摘要（截断 2 行） */
  summary: string
  /** 置信度 0-100 */
  confidence: number
  /** 提取时间（mono 展示） */
  time: string
}

const TYPE_ICONS: Record<NonNullable<EvidenceItem['type']>, LucideIcon> = {
  pdf: FileText,
  video: Video,
  record: Database,
}

/** 默认证据链（取自 design.md §10 来源文件，页面可按 AI 输出内容传入自定义 items） */
export const DEFAULT_EVIDENCE: readonly EvidenceItem[] = [
  {
    file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.12',
    summary: '精冲齿板采用 DC04 钢，齿形精度 IT7 级，冲裁断面光洁度 Ra0.8μm，适配座椅调角器核心工况。',
    confidence: 96, time: '2025-01-14 09:32',
  },
  {
    file: '《IATF16949 证书扫描件.pdf》', type: 'pdf',
    summary: 'IATF16949 质量管理体系认证，覆盖精密冲压件与精冲模具的设计、制造全流程。',
    confidence: 94, time: '2025-01-14 09:32',
  },
  {
    file: '海关出口记录 2023-2024', type: 'record',
    summary: '2023-2024 年对德国出口精冲件 48 批次，平均交付周期 21 天，零批次质量索赔。',
    confidence: 91, time: '2025-01-14 09:33',
  },
] as const

interface EvidenceChipProps {
  /** 证据条数（默认取 items.length） */
  count?: number
  items?: readonly EvidenceItem[]
  className?: string
}

/**
 * 证据溯源链（design.md §7.4）：AI 生成内容旁的 chip，点击弹 Popover 纵向链条。
 * 全站凡 AI 输出（价值主张、邮件正文、匹配理由、回复建议）必须带此组件。
 */
export function EvidenceChip({ count, items = DEFAULT_EVIDENCE, className }: EvidenceChipProps) {
  const n = count ?? items.length
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex cursor-pointer items-center gap-1 rounded-full bg-pine-100 px-2 py-0.5 text-caption text-pine-700 transition-colors duration-fast hover:bg-pine-200',
            className,
          )}
        >
          <Link2 size={11} />
          证据 {n}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[340px] rounded-lg border-sand-200 p-0 shadow-overlay">
        <div className="border-b border-sand-200 px-4 py-2.5">
          <p className="text-body-sm font-semibold text-sand-900">证据溯源链</p>
          <p className="text-caption text-sand-500">AI 生成 · 可溯源 · 共 {n} 条来源</p>
        </div>
        <div data-lenis-prevent className="max-h-[320px] overflow-y-auto px-4 py-3">
          {items.slice(0, n).map((item, i) => {
            const Icon = TYPE_ICONS[item.type ?? 'pdf']
            return (
              <div key={`${item.file}-${i}`} className="relative flex gap-3 pb-4 last:pb-1">
                {i < Math.min(n, items.length) - 1 && (
                  <span className="absolute left-[11px] top-6 h-[calc(100%-20px)] border-l border-dashed border-sand-300" />
                )}
                <span className="relative flex h-[23px] w-[23px] shrink-0 items-center justify-center rounded-md bg-pine-50 text-pine-600">
                  <Icon size={12} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-caption font-medium text-sand-800">{item.file}</p>
                    {item.locator && (
                      <span className="shrink-0 rounded bg-sand-100 px-1 py-px font-mono text-[10px] text-sand-600">
                        {item.locator}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 line-clamp-2 text-caption text-sand-600">{item.summary}</p>
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-caption text-success">置信度 {item.confidence}%</span>
                    <span className="font-mono text-[10px] text-sand-500">{item.time}</span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
