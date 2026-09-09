import { motion } from 'framer-motion'
import { ArrowRight, Bot, CircleCheck, ShieldCheck, Timer } from 'lucide-react'
import { AGENTS } from '@/data/mock'
import { cn } from '@/lib/utils'
import { formatAgentDurationLocalized, formatAgentSuccessRate } from './agent-run-helpers'
import { useLanguage } from '@/i18n/LanguageProvider'

/** 8 类预设 Agent 的总数（design.md §2.4，固定值，不随后端数据变化）。 */
const TOTAL_AGENT_KINDS = AGENTS.length

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

interface StatusBarProps {
  /** 运行中步骤数（来自 growth-run/agent-stats，30s 轮询）。 */
  runningCount: number | null
  today: {
    executionCount: number
    successRate: number | null
    averageDurationMs: number | null
  } | null
  pendingCount: number
  onGoReview: () => void
  loading?: boolean
  error?: boolean
}

/** 全局状态条（agents.md §Section 0：4 格横排，stagger 60ms + count-up） */
export function StatusBar({ runningCount, today, pendingCount, onGoReview, loading = false, error = false }: StatusBarProps) {
  const { t } = useLanguage()
  const allIdle = runningCount === 0
  const unavailable = loading || error || runningCount === null
  const unavailableNote = t(error ? 'agents.dataLoadFailed' : loading ? 'agents.dataLoading' : 'agents.dataUnavailable')
  const cells = [
    {
      key: 'agents',
      icon: Bot,
      label: t('agents.runningAgents'),
      value: (
        <span className="flex items-center gap-2">
          {/* 静态点：「谁在跑」已经由画布节点的辉光和卡片边框表达，这里再闪一次
              就是同一条信息在第三个地方抢注意力。只保留颜色区分。 */}
          <span className="relative flex h-2.5 w-2.5">
            <span className={cn('relative inline-flex h-2.5 w-2.5 rounded-full', allIdle || unavailable ? 'bg-sand-300' : 'bg-success')} />
          </span>
          <span className="font-display text-data-md text-sand-900">
            {unavailable ? '—' : `${runningCount}/${TOTAL_AGENT_KINDS}`}
          </span>
        </span>
      ),
      note: unavailable ? unavailableNote : allIdle ? t('agents.noRunningTasks') : t('agents.idleCount', { count: TOTAL_AGENT_KINDS - runningCount }),
      noteClass: unavailable ? 'text-danger' : allIdle ? 'text-sand-500' : 'text-success',
    },
    {
      key: 'tasks',
      icon: Timer,
      label: t('cx-observability.agentTasksToday'),
      value: <span className="font-display text-data-md text-sand-900">{today ? today.executionCount : '—'}</span>,
      note: unavailable ? unavailableNote : today ? t('agents.averageDuration', { duration: formatAgentDurationLocalized(today.averageDurationMs, t) }) : t('agents.dataUnavailable'),
      noteClass: unavailable || !today ? 'text-danger' : 'text-sand-500',
    },
    {
      key: 'rate',
      icon: CircleCheck,
      label: t('cx-observability.agentTaskSuccessRate'),
      value: <span className="font-display text-data-md text-sand-900">{formatAgentSuccessRate(today?.successRate)}</span>,
      note: unavailable ? unavailableNote : today ? t('agents.averageDuration', { duration: formatAgentDurationLocalized(today.averageDurationMs, t) }) : t('agents.dataUnavailable'),
      noteClass: unavailable || !today ? 'text-danger' : 'text-sand-500',
    },
    {
      key: 'review',
      icon: ShieldCheck,
      label: t('agents.pendingManualReview'),
      value: (
        <span className={cn('font-display text-data-md', pendingCount > 0 ? 'text-amber-600' : 'text-success')}>
          {pendingCount}
        </span>
      ),
      note: pendingCount > 0 ? t('agents.unauthorizedNotSent') : t('agents.queueCleared'),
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
              {t('agents.goProcess')}
              <ArrowRight size={12} />
            </button>
          )}
        </motion.div>
      ))}
    </div>
  )
}
