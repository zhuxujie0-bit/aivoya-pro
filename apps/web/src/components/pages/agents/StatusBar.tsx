import { motion } from 'framer-motion'
import { ArrowRight, Bot, CircleCheck, ShieldCheck, Timer } from 'lucide-react'
import { AGENTS, fmtNum, KPI } from '@/data/mock'
import { DemoBadge, useCountUp } from '@/components/shared'
import { cn } from '@/lib/utils'

/** 8 类预设 Agent 的总数（design.md §2.4，固定值，不随后端数据变化）。 */
const TOTAL_AGENT_KINDS = AGENTS.length

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

function CountCell({ value, decimals = 0, suffix = '' }: { value: number; decimals?: number; suffix?: string }) {
  const { ref, value: v } = useCountUp<HTMLSpanElement>(value, { duration: 800, decimals })
  return (
    <span ref={ref} className="font-display text-data-md text-sand-900">
      {fmtNum(Math.round(v * 10 ** decimals) / 10 ** decimals)}{suffix}
    </span>
  )
}

interface StatusBarProps {
  /** 运行中 Agent 数（来自 /agent-runs/summary.statusCounts.RUNNING，30s 轮询；无数据时为 0）。 */
  runningCount: number
  pendingCount: number
  onGoReview: () => void
}

/** 全局状态条（agents.md §Section 0：4 格横排，stagger 60ms + count-up） */
export function StatusBar({ runningCount, pendingCount, onGoReview }: StatusBarProps) {
  const allIdle = runningCount === 0
  const cells = [
    {
      key: 'agents',
      icon: Bot,
      label: '运行中 Agent',
      value: (
        <span className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            {!allIdle && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-75" />}
            <span className={cn('relative inline-flex h-2.5 w-2.5 rounded-full', allIdle ? 'bg-sand-300' : 'bg-success')} />
          </span>
          <span className="font-display text-data-md text-sand-900">
            {runningCount}/{TOTAL_AGENT_KINDS}
          </span>
        </span>
      ),
      note: allIdle ? '当前无运行中任务' : `${TOTAL_AGENT_KINDS - runningCount} 个空闲`,
      noteClass: allIdle ? 'text-sand-500' : 'text-success',
    },
    {
      key: 'tasks',
      icon: Timer,
      label: (
        <span className="inline-flex items-center gap-1.5">
          今日任务
          <DemoBadge />
        </span>
      ),
      value: <CountCell value={KPI.agent.tasksToday} />,
      note: '↑ 18% 较昨日',
      noteClass: 'text-success',
    },
    {
      key: 'rate',
      icon: CircleCheck,
      label: (
        <span className="inline-flex items-center gap-1.5">
          任务成功率
          <DemoBadge />
        </span>
      ),
      value: <CountCell value={KPI.agent.successRate} decimals={1} suffix="%" />,
      note: `平均耗时 ${KPI.agent.avgDuration}s`,
      noteClass: 'text-sand-500',
    },
    {
      key: 'review',
      icon: ShieldCheck,
      label: '待人工审核',
      value: (
        <span className={cn('font-display text-data-md', pendingCount > 0 ? 'text-amber-600' : 'text-success')}>
          {pendingCount}
        </span>
      ),
      note: pendingCount > 0 ? '未授权内容不会外发' : '队列已清空',
      noteClass: pendingCount > 0 ? 'text-amber-600' : 'text-success',
      action: pendingCount > 0,
    },
  ] as const

  return (
    <div className="grid grid-cols-2 gap-3 rounded-lg border border-sand-200 bg-white p-2 shadow-card lg:grid-cols-4">
      {cells.map((cell, i) => (
        <motion.div
          key={cell.key}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: i * 0.06, ease: EASE }}
          className="flex items-center gap-3 rounded-md px-4 py-3"
        >
          <span className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-md',
            cell.key === 'review' ? 'bg-amber-100 text-amber-600' : 'bg-pine-50 text-pine-600',
          )}>
            <cell.icon size={16} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-caption text-sand-600">{cell.label}</span>
            {cell.value}
            <span className={cn('mt-0.5 block text-caption', cell.noteClass)}>{cell.note}</span>
          </span>
          {'action' in cell && cell.action && (
            <button
              type="button"
              onClick={onGoReview}
              className="flex shrink-0 cursor-pointer items-center gap-1 self-center rounded-md bg-amber-500 px-2.5 py-1.5 text-caption font-medium text-pine-950 transition-colors duration-fast hover:bg-amber-400"
            >
              去处理
              <ArrowRight size={12} />
            </button>
          )}
        </motion.div>
      ))}
    </div>
  )
}
