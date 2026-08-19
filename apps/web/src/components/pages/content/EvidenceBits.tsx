/**
 * 内容资产：AI 溯源徽章 + 证据链列表（与 shared/EvidenceChip 同构，支持自定义触发器文案）。
 */
import { Database, FileText, Link2, Video } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { EvidenceItem } from '@/components/shared'
import { cn } from '@/lib/utils'

const TYPE_ICONS: Record<NonNullable<EvidenceItem['type']>, LucideIcon> = {
  pdf: FileText,
  video: Video,
  record: Database,
}

/** 证据链纵向列表（design.md §7.4：来源图标 + 文件名 + 定位 + 摘要 + 置信度 + 时间，虚线串联） */
export function EvidenceChainList({ items, className }: { items: readonly EvidenceItem[]; className?: string }) {
  return (
    <div className={cn(className)}>
      {items.map((item, i) => {
        const Icon = TYPE_ICONS[item.type ?? 'pdf']
        return (
          <div key={`${item.file}-${i}`} className="relative flex gap-3 pb-4 last:pb-0">
            {i < items.length - 1 && (
              <span className="absolute left-[11px] top-6 h-[calc(100%-20px)] border-l border-dashed border-sand-300" />
            )}
            <span className="relative flex h-[23px] w-[23px] shrink-0 items-center justify-center rounded-md bg-pine-50 text-pine-600">
              <Icon size={12} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <p className="truncate text-caption font-medium text-sand-800">
                  {item.file}
                  {item.locator && <span className="ml-1 font-mono text-sand-500">{item.locator}</span>}
                </p>
                <span className="shrink-0 font-mono text-[11px] text-pine-600">{item.confidence}%</span>
              </div>
              <p className="mt-0.5 line-clamp-2 text-caption leading-4 text-sand-600">{item.summary}</p>
              <p className="mt-0.5 font-mono text-[10px] text-sand-400">提取于 {item.time}</p>
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** 「AI 生成 · 可溯源」徽章（content.md §2：pine-100 底 Link2 图标，点击弹溯源 Popover） */
export function AiTraceBadge({ items, className }: { items: readonly EvidenceItem[]; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'inline-flex cursor-pointer items-center gap-1 rounded-full bg-pine-100/95 px-2 py-0.5 text-[11px] font-medium text-pine-700 shadow-card transition-colors duration-fast hover:bg-pine-200',
            className,
          )}
        >
          <Link2 size={10} />
          AI 生成 · 可溯源
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] rounded-lg border-sand-200 p-0 shadow-overlay" onClick={(e) => e.stopPropagation()}>
        <div className="border-b border-sand-200 px-4 py-2.5">
          <p className="text-body-sm font-semibold text-sand-900">证据溯源链</p>
          <p className="text-caption text-sand-500">AI 生成 · 可溯源 · 共 {items.length} 条来源</p>
        </div>
        <div data-lenis-prevent className="max-h-[320px] overflow-y-auto px-4 py-3">
          <EvidenceChainList items={items} />
        </div>
      </PopoverContent>
    </Popover>
  )
}
