import { useState } from 'react'
import { motion } from 'framer-motion'
import { Settings2 } from 'lucide-react'
import { AGENTS, AGENT_MAP, type AgentKey } from '@/data/mock'
import { AgentAvatar, type AgentStatus } from '@/components/shared'
import { cn } from '@/lib/utils'
import type { GrowthRunAgentStats } from '@/lib/products/client'
import { gridCardRunningStyle } from './growth-run-visuals'
import { useLanguage } from '@/i18n/LanguageProvider'
import { AGENT_PROFILE_MESSAGE_KEYS } from './data'
import type { TranslationKey } from '@/i18n/types'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const STATUS_LABEL_KEYS: Record<string, TranslationKey> = {
  pending: 'agents.statusPending',
  running: 'agents.statusRunning',
  done: 'agents.statusSucceeded',
  failed: 'agents.statusFailed',
}

interface AgentGridProps {
  onSelect: (agent: AgentKey) => void
  takeover: Record<AgentKey, boolean>
  stats: readonly GrowthRunAgentStats[]
  loading: boolean
  error: boolean
}

/** 八 Agent 状态网格：真实运行中/近 24h 成功/近 24h 失败计数 + 最近一次运行摘要（无动画、无定时插入）。 */
export function AgentGrid({ onSelect, takeover, stats, loading, error }: AgentGridProps) {
  const statsMap = new Map(stats.map((item) => [item.agentKey, item]))
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {AGENTS.map((a, i) => (
        <AgentCard
          key={a.key}
          agentKey={a.key}
          index={i}
          taken={takeover[a.key]}
          summary={statsMap.get(a.key)}
          loading={loading}
          error={error}
          onSelect={onSelect}
        />
      ))}
    </div>
  )
}

function AgentCard({
  agentKey,
  index,
  taken,
  summary,
  loading,
  error,
  onSelect,
}: {
  agentKey: AgentKey
  index: number
  taken: boolean
  summary: GrowthRunAgentStats | undefined
  loading: boolean
  error: boolean
  onSelect: (agent: AgentKey) => void
}) {
  const { t } = useLanguage()
  const def = AGENT_MAP[agentKey]
  const profileKeys = AGENT_PROFILE_MESSAGE_KEYS[agentKey]
  const unavailable = loading || error
  const resolvedSummary = summary ?? {
    agentKey,
    running: 0,
    succeededLast24Hours: 0,
    failedLast24Hours: 0,
    latest: null,
  }
  const status: AgentStatus = taken ? 'review' : !unavailable && resolvedSummary.running > 0 ? 'running' : 'idle'
  const statusText = t(taken ? 'agents.statusTakenOver' : loading ? 'agents.statusLoading' : error ? 'agents.statusLoadFailed' : !summary ? 'agents.statusNoRecords' : resolvedSummary.running > 0 ? 'agents.statusRunning' : 'agents.statusIdle')
  const [hover, setHover] = useState(false)

  const latestText = loading
    ? t('agents.loadingRunRecordsEllipsis')
    : error
      ? t('agents.recentRunRecordsLoadFailed')
      : resolvedSummary.latest
        ? `[${Object.hasOwn(STATUS_LABEL_KEYS, resolvedSummary.latest.status) ? t(STATUS_LABEL_KEYS[resolvedSummary.latest.status]) : resolvedSummary.latest.status}] ${resolvedSummary.latest.summary?.trim() || t('agents.noSummary')}`
        : t('agents.noRecentRunRecords')

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.4, delay: index * 0.06, ease: EASE }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={() => onSelect(agentKey)}
      data-testid={`agent-card-${agentKey}`}
      data-running={status === 'running' ? 'true' : undefined}
      className={cn(
        'group cursor-pointer rounded-lg border bg-white p-4 shadow-card transition-all duration-fast',
        'hover:-translate-y-0.5 hover:shadow-raised',
        taken ? 'border-amber-400' : status !== 'running' && 'border-sand-200',
      )}
      /* 铭哥明确要求：下方 Agent 卡片保持静态，不带任何动效——只留一个
         实边框 + 极浅底色区分 running，状态数字照常刷新即可。 */
      style={!taken && status === 'running' ? gridCardRunningStyle(def.color) : undefined}
    >
      {/* 顶行：头像 + 名称 + 状态 */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <AgentAvatar agent={agentKey} size={32} status={status} />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-body-sm font-semibold text-sand-900">{t(profileKeys.codename)} · {t(profileKeys.name)}</span>
            <span className="truncate text-caption text-sand-500">{t(profileKeys.duty)}</span>
          </span>
        </div>
        <span
          className={cn(
            'mt-0.5 shrink-0 text-caption',
            status === 'running' && 'text-success',
            status === 'review' && 'text-amber-600',
            status === 'idle' && 'text-sand-500',
          )}
        >
          {statusText}
        </span>
      </div>

      {/* 最近一次运行摘要（真实数据，无打字机动画） */}
      <div className="mt-3 flex h-[30px] items-center rounded-md bg-sand-50 px-2">
        <p className="truncate font-mono text-caption text-sand-700">{latestText}</p>
      </div>

      {/* 指标行：真实运行中 / 近 24h 成功 / 近 24h 失败 */}
      <div className="mt-3 grid grid-cols-3 gap-1 text-center">
        <div>
          <p className="font-mono text-[15px] font-medium leading-5 text-sand-900">{unavailable ? '—' : resolvedSummary.running}</p>
          <p className="mt-0.5 text-caption text-sand-500">{t('agents.statusRunning')}</p>
        </div>
        <div>
          <p className="font-mono text-[15px] font-medium leading-5 text-success">{unavailable ? '—' : resolvedSummary.succeededLast24Hours}</p>
          <p className="mt-0.5 text-caption text-sand-500">{t('agents.last24hSucceeded')}</p>
        </div>
        <div>
          <p className="font-mono text-[15px] font-medium leading-5 text-danger">{unavailable ? '—' : resolvedSummary.failedLast24Hours}</p>
          <p className="mt-0.5 text-caption text-sand-500">{t('agents.last24hFailed')}</p>
        </div>
      </div>

      {/* 底部：职责简述 + hover 配置入口 */}
      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="min-w-0 flex-1 truncate text-[10px] text-sand-400">{t(profileKeys.duty)}</p>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onSelect(agentKey)
          }}
          className={cn(
            'flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-caption text-sand-600 transition-all duration-fast hover:bg-sand-100 hover:text-sand-900',
            hover ? 'opacity-100' : 'opacity-0',
          )}
        >
          <Settings2 size={12} />
          {t('agents.configure')}
        </button>
      </div>
    </motion.div>
  )
}
