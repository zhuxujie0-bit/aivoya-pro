import { useState } from 'react'
import { motion } from 'framer-motion'
import { Settings2 } from 'lucide-react'
import { AGENTS, AGENT_MAP, type AgentKey } from '@/data/mock'
import { AgentAvatar, type AgentStatus } from '@/components/shared'
import { cn } from '@/lib/utils'
import {
  RUN_STATUS_LABEL,
  toKindSummaryMap,
  toLatestRunByKind,
  type AgentKindSummary,
  type AgentRecentRunItem,
} from './agent-run-helpers'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

interface AgentGridProps {
  onSelect: (agent: AgentKey) => void
  takeover: Record<AgentKey, boolean>
  /** 来自 /agent-runs/summary.byKind（真实数据，30s 轮询）。 */
  byKind: readonly AgentKindSummary[]
  /** 来自 /agent-runs（近期运行列表，真实数据，30s 轮询）。 */
  recent: readonly AgentRecentRunItem[]
}

/** 八 Agent 状态网格：真实运行中/近 24h 成功/近 24h 失败计数 + 最近一次运行摘要（无动画、无定时插入）。 */
export function AgentGrid({ onSelect, takeover, byKind, recent }: AgentGridProps) {
  const kindMap = toKindSummaryMap(byKind)
  const latestMap = toLatestRunByKind(recent)
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {AGENTS.map((a, i) => (
        <AgentCard
          key={a.key}
          agentKey={a.key}
          index={i}
          taken={takeover[a.key]}
          summary={kindMap[a.key]}
          latest={latestMap[a.key]}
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
  latest,
  onSelect,
}: {
  agentKey: AgentKey
  index: number
  taken: boolean
  summary: Omit<AgentKindSummary, 'kind'>
  latest: AgentRecentRunItem | undefined
  onSelect: (agent: AgentKey) => void
}) {
  const def = AGENT_MAP[agentKey]
  const status: AgentStatus = taken ? 'review' : summary.running > 0 ? 'running' : 'idle'
  const statusText = taken ? '已接管' : summary.running > 0 ? '运行中' : '空闲'
  const [hover, setHover] = useState(false)

  const latestText = latest
    ? `[${RUN_STATUS_LABEL[latest.status]}] ${latest.summary?.trim() || '（无摘要）'}`
    : '近期暂无运行记录'

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.4, delay: index * 0.06, ease: EASE }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={() => onSelect(agentKey)}
      className={cn(
        'group cursor-pointer rounded-lg border bg-white p-4 shadow-card transition-all duration-fast',
        'hover:-translate-y-0.5 hover:shadow-raised',
        taken ? 'border-amber-400' : 'border-sand-200',
      )}
    >
      {/* 顶行：头像 + 名称 + 状态 */}
      <div className="flex items-start justify-between gap-2">
        <AgentAvatar agent={agentKey} size={32} showName status={status} className="min-w-0" />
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
          <p className="font-mono text-[15px] font-medium leading-5 text-sand-900">{summary.running}</p>
          <p className="mt-0.5 text-caption text-sand-500">运行中</p>
        </div>
        <div>
          <p className="font-mono text-[15px] font-medium leading-5 text-success">{summary.succeededLast24Hours}</p>
          <p className="mt-0.5 text-caption text-sand-500">近 24h 成功</p>
        </div>
        <div>
          <p className="font-mono text-[15px] font-medium leading-5 text-danger">{summary.failedLast24Hours}</p>
          <p className="mt-0.5 text-caption text-sand-500">近 24h 失败</p>
        </div>
      </div>

      {/* 底部：职责简述 + hover 配置入口 */}
      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="min-w-0 flex-1 truncate text-[10px] text-sand-400">{def.duty}</p>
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
          配置
        </button>
      </div>
    </motion.div>
  )
}
