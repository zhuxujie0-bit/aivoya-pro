import { useMemo } from 'react'
import { motion } from 'framer-motion'
import { Check, Lock, X } from 'lucide-react'
import { toast } from 'sonner'
import { AGENT_MAP, type AgentKey } from '@/data/mock'
import { AgentAvatar } from '@/components/shared'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { AGENT_PROFILES } from './data'
import type { GrowthRunAgentStats } from '@/lib/products/client'
import type { GrowthRunTaskItem } from './TaskLog'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

interface AgentDrawerProps {
  agent: AgentKey | null
  onClose: () => void
  takeover: Record<AgentKey, boolean>
  onTakeover: (agent: AgentKey, value: boolean) => void
  stats: readonly GrowthRunAgentStats[]
  recent: readonly GrowthRunTaskItem[]
  statsLoading: boolean
  statsError: boolean
  recentLoading: boolean
  recentError: boolean
}

/** Agent 详情 Drawer（agents.md §Section 5：560px，能力边界 / 运行统计 / 最近任务 / 提示词） */
export function AgentDrawer({ agent, onClose, takeover, onTakeover, stats, recent, statsLoading, statsError, recentLoading, recentError }: AgentDrawerProps) {
  const def = agent ? AGENT_MAP[agent] : null
  const profile = agent ? AGENT_PROFILES[agent] : null
  const summary = agent ? stats.find((item) => item.agentKey === agent) : undefined
  const isRunning = summary?.running ? summary.running > 0 : false
  const status = !statsLoading && !statsError && summary ? (isRunning ? 'running' : 'idle') : undefined
  const recentTasks = useMemo(() => {
    if (!agent) return []
    return recent.filter((run) => run.agentKey === agent).slice(0, 5)
  }, [agent, recent])

  const formatTime = (iso: string | null) => {
    const ts = Date.parse(iso ?? '')
    return Number.isNaN(ts) ? '--:--:--' : new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
  }

  return (
    <Sheet open={agent != null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        data-lenis-prevent
        className="w-full gap-0 overflow-y-auto border-l-sand-200 bg-sand-50 p-0 sm:max-w-[560px]"
      >
        {def && profile && agent && (
          <div className="flex min-h-full flex-col">
            {/* 头部 */}
            <div className="border-b border-sand-200 bg-white px-6 pb-5 pt-6">
              <SheetTitle className="sr-only">{def.codename} · {def.name} 详情</SheetTitle>
              <div className="flex items-start gap-4">
                <AgentAvatar agent={agent} size={48} status={takeover[agent] ? 'review' : status} />
                <div className="min-w-0 flex-1">
                  <h2 className="text-h2 text-sand-900">{def.codename} · {def.name}</h2>
                  <p className="mt-1 text-body-sm leading-6 text-sand-600">{profile.dutyDetail}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <span className={status === 'running'
                      ? 'flex items-center gap-1.5 rounded-full bg-success-bg px-2 py-0.5 text-caption text-success'
                      : 'flex items-center gap-1.5 rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600'}>
                      <span className={status === 'running' ? 'h-1.5 w-1.5 rounded-full bg-success' : 'h-1.5 w-1.5 rounded-full bg-sand-400'} />
                      {status === 'running' ? '运行中' : status === 'idle' ? '空闲' : '—'}
                    </span>
                    <span className="font-mono text-caption text-sand-500">
                      {statsLoading ? '正在加载统计…' : statsError ? '统计加载失败' : `运行中 ${summary?.running ?? 0} · 近24h成功 ${summary?.succeededLast24Hours ?? 0} · 近24h失败 ${summary?.failedLast24Hours ?? 0}`}
                    </span>
                  </div>
                </div>
              </div>
              {/* 人工接管 */}
              <div className="mt-4 flex items-center justify-between rounded-lg border border-sand-200 bg-sand-50 px-4 py-3">
                <div>
                  <p className="text-body-sm font-semibold text-sand-900">人工接管模式</p>
                  <p className="text-caption text-sand-500">开启后该 Agent 所有任务均需人工确认</p>
                </div>
                <Switch
                  checked={takeover[agent]}
                  onCheckedChange={(v) => {
                    onTakeover(agent, v)
                    toast.success(v ? `${def.codename} 已进入人工接管` : `${def.codename} 已恢复自动运行`, {
                      description: v ? '其任务将全部转入人工审核队列' : '任务恢复按编排自动执行',
                    })
                  }}
                />
              </div>
            </div>

            <div className="flex flex-col gap-4 px-6 py-5">
              {/* 能力边界 */}
              <motion.section
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: 0.07, ease: EASE }}
                className="rounded-lg border border-sand-200 bg-sand-50 p-4"
              >
                <h3 className="text-h3 text-sand-900">能力边界</h3>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <div>
                    <p className="text-caption font-medium text-success">可做</p>
                    <ul className="mt-1.5 space-y-1.5">
                      {profile.canDo.map((c) => (
                        <li key={c} className="flex items-start gap-1.5 text-caption leading-5 text-sand-700">
                          <Check size={12} className="mt-0.5 shrink-0 text-success" />
                          {c}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="text-caption font-medium text-danger">不可做</p>
                    <ul className="mt-1.5 space-y-1.5">
                      {profile.cannotDo.map((c) => (
                        <li key={c} className="flex items-start gap-1.5 text-caption leading-5 text-sand-700">
                          <X size={12} className="mt-0.5 shrink-0 text-danger" />
                          {c}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </motion.section>

              {/* 运行统计 */}
              <motion.section
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: 0.14, ease: EASE }}
              >
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border border-sand-200 bg-white p-3 text-center shadow-card">
                    <p className="font-display text-data-md text-sand-900">{statsLoading || statsError ? '—' : summary?.running ?? 0}</p>
                    <p className="mt-0.5 text-caption text-sand-500">运行中</p>
                  </div>
                  <div className="rounded-lg border border-sand-200 bg-white p-3 text-center shadow-card">
                    <p className="font-display text-data-md text-success">{statsLoading || statsError ? '—' : summary?.succeededLast24Hours ?? 0}</p>
                    <p className="mt-0.5 text-caption text-sand-500">近24h成功</p>
                  </div>
                  <div className="rounded-lg border border-sand-200 bg-white p-3 text-center shadow-card">
                    <p className="font-display text-data-md text-danger">{statsLoading || statsError ? '—' : summary?.failedLast24Hours ?? 0}</p>
                    <p className="mt-0.5 text-caption text-sand-500">近24h失败</p>
                  </div>
                </div>
              </motion.section>

              {/* 最近任务 */}
              <motion.section
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: 0.21, ease: EASE }}
                className="rounded-lg border border-sand-200 bg-white p-4 shadow-card"
              >
                <h3 className="text-h3 text-sand-900">最近任务</h3>
                <div className="mt-2">
                  {recentLoading && recentTasks.length === 0 && <p className="py-4 text-center text-caption text-sand-500">正在加载近期运行记录…</p>}
                  {!recentLoading && recentError && recentTasks.length === 0 && <p className="py-4 text-center text-danger text-caption">运行记录加载失败，请稍后重试</p>}
                  {!recentLoading && (!recentError || recentTasks.length > 0) && recentTasks.map((run) => (
                    <div key={run.id} className="flex items-center gap-2 border-b border-sand-100 py-2 last:border-0">
                      <span className="shrink-0 font-mono text-caption text-sand-500">{formatTime(run.finishedAt ?? run.startedAt)}</span>
                      <span className="h-2 w-2 shrink-0 rounded-[3px]" style={{ backgroundColor: def.color }} />
                      <p className="min-w-0 flex-1 truncate text-body-sm text-sand-700">{run.summary?.trim() || '（无摘要）'}</p>
                      <span className="shrink-0 text-caption text-sand-500">{run.status === 'done' ? '成功' : run.status === 'failed' ? '失败' : run.status === 'running' ? '运行中' : '待执行'}</span>
                    </div>
                  ))}
                  {!recentLoading && !recentError && recentTasks.length === 0 && <p className="py-4 text-center text-caption text-sand-500">该 Agent 暂无近期运行记录</p>}
                </div>
              </motion.section>

              {/* 提示词配置（只读） */}
              <motion.section
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: 0.3, ease: EASE }}
                className="overflow-hidden rounded-lg bg-pine-950 shadow-card"
              >
                <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
                  <span className="flex items-center gap-1.5 text-caption text-pine-200">
                    <Lock size={11} />
                    系统提示词 {profile.promptVersion} · 只读
                  </span>
                  <button
                    type="button"
                    onClick={() => toast.success('已提交修改申请', { description: '系统提示词修改需管理员双人复核后生效' })}
                    className="cursor-pointer rounded px-2 py-1 text-caption text-amber-300 transition-colors duration-fast hover:bg-white/10"
                  >
                    申请修改
                  </button>
                </div>
                <pre className="whitespace-pre-wrap px-4 py-3 font-mono text-caption leading-5 text-pine-200">
                  {profile.prompt}
                </pre>
              </motion.section>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
