import { useMemo } from 'react'
import { motion } from 'framer-motion'
import { Check, Lock, X } from 'lucide-react'
import { toast } from 'sonner'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis } from 'recharts'
import { AGENT_MAP, type AgentKey } from '@/data/mock'
import { AgentAvatar } from '@/components/shared'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { AGENT_PROFILES, AGENT_RUNTIME_MAP, INITIAL_LOGS, buildDailySeries } from './data'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

interface AgentDrawerProps {
  agent: AgentKey | null
  onClose: () => void
  takeover: Record<AgentKey, boolean>
  onTakeover: (agent: AgentKey, value: boolean) => void
}

/** Agent 详情 Drawer（agents.md §Section 5：560px，能力边界 / 运行统计 / 最近任务 / 提示词） */
export function AgentDrawer({ agent, onClose, takeover, onTakeover }: AgentDrawerProps) {
  const def = agent ? AGENT_MAP[agent] : null
  const profile = agent ? AGENT_PROFILES[agent] : null
  const runtime = agent ? AGENT_RUNTIME_MAP[agent] : null

  const series = useMemo(
    () => (agent && runtime ? buildDailySeries(agent, runtime.today * 0.9) : []),
    [agent, runtime],
  )
  const recentTasks = useMemo(() => {
    if (!agent) return []
    const own = INITIAL_LOGS.filter((l) => l.agent === agent)
    const fill = INITIAL_LOGS.filter((l) => l.agent !== agent)
    return [...own, ...fill].slice(0, 5)
  }, [agent])

  return (
    <Sheet open={agent != null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        data-lenis-prevent
        data-lenis-prevent className="w-full gap-0 overflow-y-auto border-l-sand-200 bg-sand-50 p-0 sm:max-w-[560px]"
      >
        {def && profile && runtime && agent && (
          <div className="flex min-h-full flex-col">
            {/* 头部 */}
            <div className="border-b border-sand-200 bg-white px-6 pb-5 pt-6">
              <SheetTitle className="sr-only">{def.codename} · {def.name} 详情</SheetTitle>
              <div className="flex items-start gap-4">
                <AgentAvatar agent={agent} size={48} status={takeover[agent] ? 'review' : 'running'} />
                <div className="min-w-0 flex-1">
                  <h2 className="text-h2 text-sand-900">{def.codename} · {def.name}</h2>
                  <p className="mt-1 text-body-sm leading-6 text-sand-600">{profile.dutyDetail}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <span className="flex items-center gap-1.5 rounded-full bg-success-bg px-2 py-0.5 text-caption text-success">
                      <span className="h-1.5 w-1.5 rounded-full bg-success" />
                      运行中
                    </span>
                    <span className="font-mono text-caption text-sand-500">
                      今日 {runtime.today} · 成功率 {runtime.successRate}% · 均耗时 {runtime.avgDuration}s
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
                  {profile.stats.map((s) => (
                    <div key={s.label} className="rounded-lg border border-sand-200 bg-white p-3 text-center shadow-card">
                      <p className="font-display text-data-md text-sand-900">{s.value}</p>
                      <p className="mt-0.5 text-caption text-sand-500">{s.label}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 rounded-lg border border-sand-200 bg-white p-4 shadow-card">
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="text-h3 text-sand-900">近 30 天任务量</h3>
                    <span className="font-mono text-caption text-sand-500">单位：次/天</span>
                  </div>
                  <div className="h-[140px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={series as { day: string; tasks: number }[]} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                        <CartesianGrid vertical={false} stroke="#E8E3D6" strokeDasharray="3 3" />
                        <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: '#948B77' }} interval={5} />
                        <Tooltip
                          cursor={{ fill: 'rgba(38,89,71,0.06)' }}
                          contentStyle={{ background: '#071A15', border: 'none', borderRadius: 8, fontSize: 12, color: '#fff' }}
                          labelStyle={{ color: '#B7D2C5' }}
                          formatter={(v) => [`${v} 次`, '任务量']}
                        />
                        <Bar dataKey="tasks" fill={def.color} radius={[3, 3, 0, 0]} isAnimationActive animationDuration={700} />
                      </BarChart>
                    </ResponsiveContainer>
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
                  {recentTasks.map((log) => {
                    const logAgent = AGENT_MAP[log.agent]
                    return (
                      <div key={log.id} className="flex items-center gap-2 border-b border-sand-100 py-2 last:border-0">
                        <span className="shrink-0 font-mono text-caption text-sand-500">{log.time}</span>
                        <span className="h-2 w-2 shrink-0 rounded-[3px]" style={{ backgroundColor: logAgent.color }} />
                        <p className="min-w-0 flex-1 truncate text-body-sm text-sand-700">{log.text}</p>
                      </div>
                    )
                  })}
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
