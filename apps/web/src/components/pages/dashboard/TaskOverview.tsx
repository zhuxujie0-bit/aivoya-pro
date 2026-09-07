import type { ReactNode } from 'react'
import { motion } from 'framer-motion'
import { ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'

interface MiniStatProps {
  label: string
  value: string
  /** amber 强调（待审核） */
  accent?: boolean
  extra?: ReactNode
}

/** 迷你统计（data-md count-up + caption label） */
function MiniStat({ label, value, accent = false, extra }: MiniStatProps) {
  return (
    <div className="rounded-lg bg-sand-100/70 p-3.5">
      <p className="text-caption text-sand-600">{label}</p>
      <p className={cn('mt-1 font-display text-data-md', accent ? 'text-amber-600' : 'text-sand-900')}>
        {value}
        {extra}
      </p>
    </div>
  )
}

/** 今日任务概况（dashboard.md §4 右卡：2×2 迷你统计 + 等待人工授权提示条） */
export function TaskOverview() {
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <MiniStat label="今日执行任务" value="—" />
        <MiniStat label="任务成功率" value="—" />
        <MiniStat label="平均任务耗时" value="—" />
        <MiniStat label="待人工审核" value="—" accent />
      </div>

      {/* 等待人工授权提示条 */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ duration: 0.4, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="mt-auto flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3.5"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-amber-100">
          <ShieldCheck size={17} className="text-amber-600" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-body-sm font-semibold text-sand-900">
            暂无审核统计数据
          </p>
          <p className="text-caption text-sand-600">当前摘要接口未提供待审核数量</p>
        </div>
      </motion.div>
    </div>
  )
}
