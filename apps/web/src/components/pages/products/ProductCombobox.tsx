import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'

import { useLanguage } from '@/i18n/LanguageProvider'
import { cn } from '@/lib/utils'

/**
 * 选择已有产品。
 *
 * 原来是一个搜索框加一张常驻列表：不点也占着版面，产品一多就是一段小滚动条，
 * 而用户想要的是"点一下看看有哪些，边打边缩小范围"。
 *
 * 按 WAI-ARIA 的 combobox 模式实现：点输入框即展开全部候选，输入实时过滤，
 * 上下键移动、回车选中、Esc 收起、失焦收起。匹配用子串而非前缀——
 * 客户常常只记得名字中间那几个字（「绝缘铜」要能命中「澄川 BX-240 绝缘铜母排组件」）。
 */

export interface ProductComboboxOption {
  readonly id: string
  readonly name: string
}

export interface ProductComboboxProps {
  options: readonly ProductComboboxOption[]
  selectedId: string
  onSelect: (id: string) => void
  /** 受控的输入内容，父层同时用它做「将添加到…」的提示。 */
  query: string
  onQueryChange: (value: string) => void
  className?: string
}

export function ProductCombobox({
  options, selectedId, onSelect, query, onQueryChange, className,
}: ProductComboboxProps) {
  const { t } = useLanguage()
  const listboxId = useId()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  const matches = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return options
    return options.filter((option) => option.name.toLocaleLowerCase().includes(needle))
  }, [options, query])

  // 候选变了就把高亮拉回第一项，否则会停在一个已经不存在的位置上：用 query 给 activeIndex
  // 定版本，query 一变、还没写入新的 activeState 之前，activeIndex 就先落回 0，不用专门的重置 effect。
  const [activeState, setActiveState] = useState<{ query: string; index: number }>({ query, index: 0 })
  const activeIndex = activeState.query === query ? activeState.index : 0
  const setActiveIndex = (update: number | ((previous: number) => number)) => {
    setActiveState((prev) => {
      const current = prev.query === query ? prev.index : 0
      return { query, index: typeof update === 'function' ? update(current) : update }
    })
  }

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const selected = options.find((option) => option.id === selectedId)

  const commit = (option: ProductComboboxOption) => {
    // 顺序不能反：父层的 onQueryChange 会顺手清掉已选产品（手动改搜索词时那是对的），
    // 先 onSelect 再 onQueryChange 等于自己把刚选中的清掉。
    onQueryChange(option.name)
    onSelect(option.id)
    setOpen(false)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) { setOpen(true); return }
      if (matches.length === 0) return
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex((previous) => (previous + delta + matches.length) % matches.length)
      return
    }
    if (event.key === 'Enter' && open) {
      const option = matches[activeIndex]
      if (option) { event.preventDefault(); commit(option) }
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <div className="relative">
        <input
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-label={t('products.searchExistingProducts')}
          value={query}
          onChange={(event) => { onQueryChange(event.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder={t('products.searchByProductName')}
          className="h-9 w-full rounded-md border border-sand-300 bg-white pl-3 pr-8 text-body-sm font-normal outline-none focus:border-pine-600 focus:ring-2 focus:ring-pine-200"
        />
        <ChevronDown
          size={15}
          aria-hidden
          className={cn('pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-sand-400 transition-transform', open && 'rotate-180')}
        />
      </div>
      {open && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-md border border-sand-200 bg-white py-1 shadow-lg"
        >
          {matches.length === 0 && (
            <li className="px-3 py-2 text-caption text-sand-500">{t('products.noMatchingProducts')}</li>
          )}
          {matches.map((option, index) => (
            <li key={option.id} role="option" aria-selected={option.id === selectedId}>
              <button
                type="button"
                // 用 mousedown 提交：等到 click 时输入框已经先失焦，下拉就被收起来了。
                onMouseDown={(event) => { event.preventDefault(); commit(option) }}
                onMouseEnter={() => setActiveIndex(index)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-body-sm transition-colors',
                  index === activeIndex ? 'bg-pine-50 text-pine-800' : 'text-sand-700',
                )}
              >
                <span className="truncate">{option.name}</span>
                {option.id === selectedId && <Check size={14} className="shrink-0" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && !open && (
        <p className="mt-1 truncate text-caption text-sand-500">
          {t('products.willAddTo', { product: selected.name })}
        </p>
      )}
    </div>
  )
}
