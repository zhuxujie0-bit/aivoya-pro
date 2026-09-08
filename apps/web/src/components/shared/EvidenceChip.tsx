import { Database, FileText, Link2, Video } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useLanguage } from '@/i18n/LanguageProvider'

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
export function EvidenceChip({ count, items = [], className }: EvidenceChipProps) {
  const { t } = useLanguage()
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
          {t(n === 1 ? 'shared.oneEvidence' : 'shared.evidenceCount', { count: n })}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[340px] rounded-lg border-sand-200 p-0 shadow-overlay">
        <div className="border-b border-sand-200 px-4 py-2.5">
          <p className="text-body-sm font-semibold text-sand-900">{t('shared.contentSources')}</p>
          <p className="text-caption text-sand-500">{t(n === 1 ? 'shared.oneItemTotal' : 'shared.itemTotal', { count: n })}</p>
        </div>
        <div data-lenis-prevent className="max-h-[320px] overflow-y-auto px-4 py-3">
          {items.length === 0 && (
            <p className="py-3 text-center text-caption text-sand-500">{t('shared.evidenceDetailsUnavailable')}</p>
          )}
          {items.slice(0, n).map((item, i) => {
            const type = item.type ?? 'pdf'
            const Icon = Object.hasOwn(TYPE_ICONS, type) ? TYPE_ICONS[type] : FileText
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
                    <span className="text-caption text-success">{t('shared.confidencePercent', { confidence: item.confidence })}</span>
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
