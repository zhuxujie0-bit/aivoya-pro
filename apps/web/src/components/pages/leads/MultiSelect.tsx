import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

interface MultiSelectProps {
  /** 触发按钮文案（如「国家」） */
  label: string
  options: readonly string[]
  selected: ReadonlySet<string>
  onToggle: (value: string) => void
  renderOption?: (value: string) => string
  className?: string
}

/** 下拉多选（leads.md §3：已选值由 FilterBar chip 化展示，此处按钮显示计数） */
export function MultiSelect({ label, options, selected, onToggle, renderOption = (value) => value, className }: MultiSelectProps) {
  const picked = options.filter((o) => selected.has(o))
  const count = picked.length
  // 筛选状态长在触发它的控件上（Excel 的列头筛选就是这个模型），不另起一排标签：
  // 「国家: Canada」自己说明了归属，和分组、阶段各自的选中值不会混成一片分不清谁是谁。
  // 选中多项时显示「首项 +N」，避免把控件撑长。
  const summary = count === 0
    ? null
    : count === 1
      ? renderOption(picked[0]!)
      : `${renderOption(picked[0]!)} +${count - 1}`
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={count > 0 ? `${label}: ${picked.map(renderOption).join('、')}` : label}
          className={cn(
            'flex h-9 max-w-[220px] cursor-pointer items-center gap-1.5 rounded-md border border-sand-300 bg-white px-3 text-body-sm text-sand-700 transition-colors duration-fast hover:border-sand-400',
            count > 0 && 'border-pine-600 bg-pine-50 text-pine-700',
            className,
          )}
        >
          <span className="shrink-0">{label}</span>
          {summary && (
            <span className="truncate font-medium">: {summary}</span>
          )}
          <ChevronDown size={13} className="shrink-0 text-sand-400" />
        </button>
      </PopoverTrigger>
      {/*
        选项多时（国家有几十个）必须自己滚：没有高度上限的话，浮层会一路撑出视口，
        鼠标滚轮落在它上面滚的却是背后的页面与表格——看起来就是「滚动区域和鼠标位置不一致」。

        高度不写死，用 Radix 按当前视口与触发位置算出的可用高度：窗口大就多显示、
        小屏或贴近底部时自动收窄，始终保证浮层完整落在可视区内。写法与本项目
        ui/select.tsx 一致（「全部分组」正因为用了它才没这个毛病）。
        overscroll-contain 挡住滚到底后把滚动继续传给页面。
      */}
      <PopoverContent
        align="start"
        collisionPadding={8}
        style={{ maxHeight: 'var(--radix-popover-content-available-height)' }}
        className="w-[180px] overflow-y-auto overscroll-contain rounded-lg border-sand-200 p-1 shadow-overlay"
      >
        {options.map((opt) => {
          const active = selected.has(opt)
          return (
            <button
              key={opt}
              type="button"
              onClick={() => onToggle(opt)}
              className={cn(
                'flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-body-sm transition-colors duration-fast',
                active ? 'bg-pine-50 text-pine-700' : 'text-sand-700 hover:bg-sand-100',
              )}
            >
              <span
                className={cn(
                  'flex h-3.5 w-3.5 items-center justify-center rounded-[4px] border',
                  active ? 'border-pine-600 bg-pine-600 text-white' : 'border-sand-300 bg-white',
                )}
              >
                {active && <Check size={10} strokeWidth={3} />}
              </span>
              {renderOption(opt)}
            </button>
          )
        })}
      </PopoverContent>
    </Popover>
  )
}
