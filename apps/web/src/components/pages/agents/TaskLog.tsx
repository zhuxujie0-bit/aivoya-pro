import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Undo2 } from 'lucide-react'
import { AGENTS, AGENT_MAP, type AgentKey } from '@/data/mock'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { INITIAL_LOGS, LOG_FEED_POOL, type LogStatus, type TaskLogEntry } from './data'
import { cn } from '@/lib/utils'

const STATUS_META: Record<LogStatus, { label: string; className: string }> = {
  success: { label: '成功', className: 'bg-success-bg text-success' },
  review: { label: '待审核', className: 'bg-warning-bg text-warning' },
  failed: { label: '失败', className: 'bg-danger-bg text-danger' },
  rolledback: { label: '已回滚', className: 'bg-sand-100 text-sand-600' },
}

function tickTime(prev: string, deltaSec: number): string {
  const [h, m, s] = prev.split(':').map(Number)
  const total = h * 3600 + m * 60 + s + deltaSec
  const fmt = (n: number) => String(n).padStart(2, '0')
  return `${fmt(Math.floor(total / 3600) % 24)}:${fmt(Math.floor(total / 60) % 60)}:${fmt(total % 60)}`
}

interface TaskLogProps {
  onGoReview: () => void
}

/** 实时任务日志（agents.md §Section 3：LIVE + 筛选 + 每 2.5s 模拟新增） */
export function TaskLog({ onGoReview }: TaskLogProps) {
  const [logs, setLogs] = useState<readonly TaskLogEntry[]>(INITIAL_LOGS)
  const [agentFilter, setAgentFilter] = useState<Set<AgentKey>>(new Set())
  const [statusFilter, setStatusFilter] = useState<'all' | LogStatus>('all')
  const [expanded, setExpanded] = useState<number | null>(null)
  const feedRef = useRef(0)
  const idRef = useRef(100)

  /* 每 2.5s 顶部插入 1 条新日志（文案池循环，时间戳递增） */
  useEffect(() => {
    const iv = window.setInterval(() => {
      if (document.hidden) return
      setLogs((prev) => {
        const tpl = LOG_FEED_POOL[feedRef.current % LOG_FEED_POOL.length]
        feedRef.current += 1
        const next: TaskLogEntry = {
          ...tpl,
          id: idRef.current++,
          time: tickTime(prev[0]?.time ?? '10:42:18', 2 + (feedRef.current % 4)),
        }
        return [next, ...prev].slice(0, 40)
      })
    }, 2500)
    return () => window.clearInterval(iv)
  }, [])

  const filtered = useMemo(
    () =>
      logs.filter(
        (l) =>
          (agentFilter.size === 0 || agentFilter.has(l.agent)) &&
          (statusFilter === 'all' || l.status === statusFilter),
      ),
    [logs, agentFilter, statusFilter],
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
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | LogStatus)}>
            <SelectTrigger size="sm" className="h-8 w-[112px] border-sand-200 text-body-sm">
              <SelectValue placeholder="全部状态" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部状态</SelectItem>
              <SelectItem value="success">成功</SelectItem>
              <SelectItem value="review">待审核</SelectItem>
              <SelectItem value="failed">失败</SelectItem>
              <SelectItem value="rolledback">已回滚</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </header>

      {/* 日志区：320px 内部滚动（data-lenis-prevent 不联动 Lenis） */}
      <div data-lenis-prevent className="h-[320px] overflow-y-auto px-5 py-1">
        <AnimatePresence initial={false}>
          {filtered.map((log) => {
            const def = AGENT_MAP[log.agent]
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
                  <span className="shrink-0 font-mono text-caption text-sand-500">{log.time}</span>
                  <span className="h-2 w-2 shrink-0 rounded-[3px]" style={{ backgroundColor: def.color }} />
                  <span className="shrink-0 text-body-sm font-medium text-sand-800">{def.codename}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body-sm text-sand-700">{log.text}</p>
                    <p className="truncate text-caption text-sand-400">{log.io}</p>
                  </div>
                  {log.status === 'rolledback' && <Undo2 size={12} className="shrink-0 text-sand-400" />}
                  <button
                    type="button"
                    onClick={() => {
                      if (log.status === 'review') onGoReview()
                      else if (log.status === 'failed') setExpanded((v) => (v === log.id ? null : log.id))
                    }}
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 text-caption font-medium',
                      meta.className,
                      (log.status === 'review' || log.status === 'failed') && 'cursor-pointer hover:opacity-80',
                    )}
                  >
                    {meta.label}
                  </button>
                </div>
                {log.status === 'failed' && expanded === log.id && log.failReason && (
                  <motion.p
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="mb-2 ml-[74px] rounded-md bg-danger-bg px-2.5 py-1.5 text-caption text-danger"
                  >
                    {log.failReason}
                  </motion.p>
                )}
              </motion.div>
            )
          })}
        </AnimatePresence>
        {filtered.length === 0 && (
          <p className="py-12 text-center text-caption text-sand-500">当前筛选条件下暂无日志</p>
        )}
      </div>
    </section>
  )
}
