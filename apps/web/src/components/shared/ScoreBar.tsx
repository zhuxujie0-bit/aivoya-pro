/* eslint-disable react-refresh/only-export-components */

import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
import { scoreColor } from './score-color'

interface ScoreBarProps {
  value: number | null
  /** mini：56px×4px 条形（表格内）；gauge：72px 环形（详情） */
  variant?: 'mini' | 'gauge'
  /** gauge 形态下显示的标签 */
  label?: string
  className?: string
}

/** 评分条/环（design.md §7.3：入场 bar 宽 / gauge 圆弧 0→值 700ms） */
export function ScoreBar({ value, variant = 'mini', label, className }: ScoreBarProps) {
  const plottedValue = value ?? 0
  const color = scoreColor(plottedValue)

  if (variant === 'gauge') {
    const size = 72
    const stroke = 6
    const r = (size - stroke) / 2
    const c = 2 * Math.PI * r
    return (
      <div className={cn('flex flex-col items-center gap-1.5', className)}>
        <div className="relative" style={{ width: size, height: size }}>
          <svg width={size} height={size} className="-rotate-90">
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#E8E3D6" strokeWidth={stroke} />
            <motion.circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={color}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={c}
              initial={{ strokeDashoffset: c }}
              whileInView={{ strokeDashoffset: c * (1 - plottedValue / 100) }}
              viewport={{ once: true, amount: 0.4 }}
              transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
            />
          </svg>
          <span
            className="absolute inset-0 flex items-center justify-center font-mono text-[15px] font-medium text-sand-900"
          >
            {value ?? '—'}
          </span>
        </div>
        {label && <span className="text-caption text-sand-600">{label}</span>}
      </div>
    )
  }

  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span className="h-1 w-14 overflow-hidden rounded-full bg-sand-200">
        <motion.span
          className="block h-full rounded-full"
          style={{ backgroundColor: color }}
          initial={{ width: 0 }}
          whileInView={{ width: `${plottedValue}%` }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
        />
      </span>
      <span className="font-mono text-caption text-sand-700">{value ?? '—'}</span>
    </span>
  )
}
