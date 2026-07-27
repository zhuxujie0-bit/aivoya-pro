import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { ShieldCheck } from 'lucide-react'
import { KPI, fmtNum } from '@/data/mock'
import { useCountUp } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface MiniStatProps {
  label: string
  value: number
  decimals?: number
  suffix?: string
  /** amber 强调（待审核） */
  accent?: boolean
  extra?: ReactNode
}

/** 迷你统计（data-md count-up + caption label） */
function MiniStat({ label, value, decimals = 0, suffix = '', accent = false, extra }: MiniStatProps) {
  const { ref, value: current } = useCountUp<HTMLDivElement>(value, { duration: 800, decimals })
  const display = `${fmtNum(Math.round(current * 10 ** decimals) / 10 ** decimals)}${suffix}`
  return (
    <div ref={ref} className="rounded-lg bg-sand-100/70 p-3.5">
      <p className="text-caption text-sand-600">{label}</p>
      <p className={cn('mt-1 font-display text-data-md', accent ? 'text-amber-600' : 'text-sand-900')}>
        {display}
        {extra}
      </p>
    </div>
  )
}

/** 今日任务概况（dashboard.md §4 右卡：2×2 迷你统计 + 等待人工授权提示条） */
export function TaskOverview() {
  const navigate = useNavigate()
  const a = KPI.agent
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <MiniStat label="今日执行任务" value={a.tasksToday} suffix=" 次" />
        <MiniStat label="任务成功率" value={a.successRate} decimals={1} suffix="%" />
        <MiniStat label="平均任务耗时" value={a.avgDuration} decimals={1} suffix="s" />
        <MiniStat label="待人工审核" value={a.pendingReview} accent />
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
            {a.pendingReview} 条外发内容待审核
          </p>
          <p className="text-caption text-sand-600">AI 生成 · 等待人工授权</p>
        </div>
        <Button
          size="sm"
          className="shrink-0 bg-pine-800 text-white hover:bg-pine-700"
          onClick={() => navigate('/agents')}
        >
          前往审核
        </Button>
      </motion.div>
    </div>
  )
}
