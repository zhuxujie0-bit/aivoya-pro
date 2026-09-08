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
  const count = options.filter((o) => selected.has(o)).length
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-sand-300 bg-white px-3 text-body-sm text-sand-700 transition-colors duration-fast hover:border-sand-400',
            count > 0 && 'border-pine-600 bg-pine-50 text-pine-700',
            className,
          )}
        >
          {label}
          {count > 0 && (
            <span className="rounded-full bg-pine-600 px-1.5 font-mono text-[10px] font-semibold leading-4 text-white">
              {count}
            </span>
          )}
          <ChevronDown size={13} className="text-sand-400" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[180px] rounded-lg border-sand-200 p-1 shadow-overlay">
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
