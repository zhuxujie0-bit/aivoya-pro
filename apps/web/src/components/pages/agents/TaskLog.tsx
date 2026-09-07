import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Loader2, TriangleAlert } from 'lucide-react'
import { AGENTS, AGENT_MAP, type AgentKey } from '@/data/mock'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { GrowthRunStepStatus } from '@/lib/products/client'
import { cn } from '@/lib/utils'

const STATUS_META: Record<GrowthRunStepStatus, { label: string; className: string }> = {
  pending: { label: '待执行', className: 'bg-sand-100 text-sand-600' },
  running: { label: '运行中', className: 'bg-info-bg text-info' },
  done: { label: '成功', className: 'bg-success-bg text-success' },
  failed: { label: '失败', className: 'bg-danger-bg text-danger' },
}

export interface GrowthRunTaskItem {
  readonly id: string
  readonly agentKey: string
  readonly status: GrowthRunStepStatus
  readonly summary: string | null
  readonly startedAt: string | null
  readonly finishedAt: string | null
}

function formatTime(iso: string | null): string {
  const ts = Date.parse(iso ?? '')
  if (Number.isNaN(ts)) return '--:--:--'
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
}

interface TaskLogProps {
  /** 来自 growth-run 历史的步骤，按 finishedAt 倒序。 */
  items: readonly GrowthRunTaskItem[]
  loading: boolean
  /** 最近一次轮询失败。 */
  error: boolean
  /** 曾经成功过，当前展示的是上次已知数据。 */
  stale: boolean
  onGoReview: () => void
}

/** 实时任务流：真实 growth-run 步骤，30s 轮询刷新，无本地定时模拟插入。 */
export function TaskLog({ items, loading, error, stale }: TaskLogProps) {
  const [agentFilter, setAgentFilter] = useState<Set<AgentKey>>(new Set())
  const [statusFilter, setStatusFilter] = useState<'all' | GrowthRunStepStatus>('all')

  const filtered = useMemo(
    () =>
      items.filter(
        (l) =>
          (agentFilter.size === 0 || agentFilter.has(l.agentKey as AgentKey)) &&
          (statusFilter === 'all' || l.status === statusFilter),
      ),
    [items, agentFilter, statusFilter],
  )

  const toggleAgent = (key: AgentKey) => {
    setAgentFilter((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <section className="rounded-lg border border-sand-200 bg-white shadow-card">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-sand-200 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <h3 className="text-h3 text-sand-900">任务流 · 实时</h3>
          <span className="flex items-center gap-1.5 rounded-full bg-danger-bg px-2 py-0.5 text-micro-upper text-danger">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-danger" />
            </span>
            Live
          </span>
          {stale && (
            <span className="flex items-center gap-1 rounded-full bg-warning-bg px-2 py-0.5 text-caption text-warning">
              <TriangleAlert size={11} />
              数据可能非最新
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* Agent 多选头像组 */}
          <div className="flex items-center gap-1">
            {AGENTS.map((a) => {
              const on = agentFilter.has(a.key)
              return (
                <button
                  key={a.key}
                  type="button"
                  title={`${a.codename} · ${a.name}`}
                  onClick={() => toggleAgent(a.key)}
                  className={cn(
                    'flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[10px] font-medium text-white transition-all duration-fast',
                    agentFilter.size === 0 || on ? 'opacity-100' : 'opacity-30',
                  )}
                  style={{
                    backgroundColor: a.color,
                    boxShadow: on ? `0 0 0 2px #ffffff, 0 0 0 4px ${a.color}` : undefined,
                  }}
                >
                  {a.char}
                </button>
              )
            })}
            {agentFilter.size > 0 && (
              <button
                type="button"
                onClick={() => setAgentFilter(new Set())}
                className="cursor-pointer px-1 text-caption text-sand-500 hover:text-sand-800"
              >
                清除
              </button>
            )}
          </div>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | GrowthRunStepStatus)}>
            <SelectTrigger size="sm" className="h-8 w-[112px] border-sand-200 text-body-sm">
              <SelectValue placeholder="全部状态" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部状态</SelectItem>
              <SelectItem value="pending">待执行</SelectItem>
              <SelectItem value="running">运行中</SelectItem>
              <SelectItem value="done">成功</SelectItem>
              <SelectItem value="failed">失败</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </header>

      {/* 日志区：320px 内部滚动（data-lenis-prevent 不联动 Lenis） */}
      <div data-lenis-prevent className="h-[320px] overflow-y-auto px-5 py-1">
        {loading && items.length === 0 && (
          <div className="flex items-center justify-center gap-2 py-16 text-body-sm text-sand-500">
            <Loader2 size={16} className="animate-spin" />
            正在加载任务流…
          </div>
        )}

        {!loading && error && items.length === 0 && (
          <p className="py-12 text-center text-caption text-danger">任务流数据加载失败，请稍后重试</p>
        )}

        {!loading && (!error || items.length > 0) && (
          <AnimatePresence initial={false}>
            {filtered.map((log) => {
              const def = AGENT_MAP[log.agentKey as AgentKey]
              const meta = STATUS_META[log.status]
              return (
                <motion.div
                  key={log.id}
                  layout="position"
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.3 }}
                  className="border-b border-sand-100 last:border-0"
                >
                  <div className="flex min-h-9 items-center gap-2.5 py-1.5 transition-colors duration-fast hover:bg-sand-50">
                    <span className="shrink-0 font-mono text-caption text-sand-500">{formatTime(log.finishedAt ?? log.startedAt)}</span>
                    <span className="h-2 w-2 shrink-0 rounded-[3px]" style={{ backgroundColor: def?.color ?? '#948B77' }} />
                    <span className="shrink-0 text-body-sm font-medium text-sand-800">{def?.codename ?? log.agentKey}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body-sm text-sand-700">{log.summary?.trim() || '（无摘要）'}</p>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-caption font-medium',
                        meta.className,
                      )}
                    >
                      {meta.label}
                    </span>
                  </div>
                </motion.div>
              )
            })}
          </AnimatePresence>
        )}

        {!loading && !error && filtered.length === 0 && items.length === 0 && (
          <p className="py-12 text-center text-caption text-sand-500">当前暂无 Agent 运行记录</p>
        )}
        {!loading && filtered.length === 0 && items.length > 0 && (
          <p className="py-12 text-center text-caption text-sand-500">当前筛选条件下暂无日志</p>
        )}
      </div>
    </section>
  )
}
