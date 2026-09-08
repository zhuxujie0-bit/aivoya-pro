import type { ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { fmtNum } from '@/data/mock'
import { useLanguage } from '@/i18n/LanguageProvider'

export interface FilterChip {
  key: string
  label: string
  onRemove?: () => void
}

interface FilterBarProps {
  searchPlaceholder?: string
  searchValue?: string
  onSearchChange?: (v: string) => void
  /** Select / 下拉多选等筛选控件插槽 */
  filters?: ReactNode
  /** 已选值 chip（X 可除） */
  chips?: readonly FilterChip[]
  onReset?: () => void
  /** 结果计数（使用千分位展示） */
  total?: number
  className?: string
}

/** 筛选条（design.md §7.9：搜索 200px + 筛选控件 + chip 化已选值 + 重置 + 结果计数） */
export function FilterBar({
  searchPlaceholder,
  searchValue,
  onSearchChange,
  filters,
  chips,
  onReset,
  total,
  className,
}: FilterBarProps) {
  const { t } = useLanguage()
  const resolvedSearchPlaceholder = searchPlaceholder === undefined
    ? t('shared.searchPlaceholder')
    : searchPlaceholder
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sand-400" />
        <input
          type="text"
          value={searchValue}
          onChange={(e) => onSearchChange?.(e.target.value)}
          placeholder={resolvedSearchPlaceholder}
          className="h-9 w-[200px] rounded-md border border-sand-300 bg-white pl-8 pr-3 text-body-sm text-sand-800 placeholder:text-sand-400 focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20"
        />
      </div>
      {filters}
      {chips?.map((chip) => (
        <span
          key={chip.key}
          className="inline-flex h-7 items-center gap-1 rounded-full bg-pine-100 pl-2.5 pr-1.5 text-caption text-pine-700"
        >
          {chip.label}
          {chip.onRemove && (
            <button
              type="button"
              onClick={chip.onRemove}
              className="cursor-pointer rounded-full p-0.5 hover:bg-pine-200"
              aria-label={t('shared.removeFilter', { filter: chip.label })}
            >
              <X size={11} />
            </button>
          )}
        </span>
      ))}
      <div className="ml-auto flex items-center gap-3">
        {onReset && (
          <button
            type="button"
            onClick={onReset}
            className="cursor-pointer text-body-sm text-sand-500 transition-colors duration-fast hover:text-sand-800"
          >
            {t('shared.reset')}
          </button>
        )}
        {total !== undefined && (
          <span className="text-caption text-sand-500">
            {t(total === 1 ? 'shared.oneResultTotal' : 'shared.resultTotal', { count: fmtNum(total) })}
          </span>
        )}
      </div>
    </div>
  )
}
