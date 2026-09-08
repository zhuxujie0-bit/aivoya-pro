import { useMemo } from 'react'
import { motion } from 'framer-motion'
import { Check, Lock, X } from 'lucide-react'
import { toast } from 'sonner'
import { AGENT_MAP, type AgentKey } from '@/data/mock'
import { AgentAvatar } from '@/components/shared'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { AGENT_PROFILES, AGENT_PROFILE_MESSAGE_KEYS } from './data'
import type { GrowthRunAgentStats } from '@/lib/products/client'
import type { GrowthRunTaskItem } from './TaskLog'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const STATUS_LABEL_KEYS: Record<string, TranslationKey> = {
  RUNNING: 'agents.statusRunning',
  SUCCEEDED: 'agents.statusSucceeded',
  FAILED: 'agents.statusFailed',
  CANCELLED: 'agents.statusCancelled',
  BLOCKED: 'agents.statusBlocked',
  ABORTED: 'agents.statusAborted',
  pending: 'agents.statusPending',
  running: 'agents.statusRunning',
  done: 'agents.statusSucceeded',
  failed: 'agents.statusFailed',
}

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
  const { locale, t } = useLanguage()
  const def = agent ? AGENT_MAP[agent] : null
  const profile = agent ? AGENT_PROFILES[agent] : null
  const profileKeys = agent ? AGENT_PROFILE_MESSAGE_KEYS[agent] : null
  const summary = agent ? stats.find((item) => item.agentKey === agent) : undefined
  const isRunning = summary?.running ? summary.running > 0 : false
  const status = !statsLoading && !statsError && summary ? (isRunning ? 'running' : 'idle') : undefined
  const recentTasks = useMemo(() => {
    if (!agent) return []
    return recent.filter((run) => run.agentKey === agent).slice(0, 5)
  }, [agent, recent])

  const formatTime = (iso: string | null) => {
    const ts = Date.parse(iso ?? '')
    return Number.isNaN(ts) ? '--:--:--' : new Date(ts).toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', { hour12: false })
  }

  return (
    <Sheet open={agent != null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        data-lenis-prevent
        className="w-full gap-0 overflow-y-auto border-l-sand-200 bg-sand-50 p-0 sm:max-w-[560px]"
      >
        {def && profile && profileKeys && agent && (
          <div className="flex min-h-full flex-col">
            {/* 头部 */}
            <div className="border-b border-sand-200 bg-white px-6 pb-5 pt-6">
              <SheetTitle className="sr-only">{t('agents.drawerDetails', { agent: `${t(profileKeys.codename)} · ${t(profileKeys.name)}` })}</SheetTitle>
              <div className="flex items-start gap-4">
                <AgentAvatar agent={agent} size={48} status={takeover[agent] ? 'review' : status} />
                <div className="min-w-0 flex-1">
                  <h2 className="text-h2 text-sand-900">{t(profileKeys.codename)} · {t(profileKeys.name)}</h2>
                  <p className="mt-1 text-body-sm leading-6 text-sand-600">{t(profileKeys.dutyDetail)}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <span className={status === 'running'
                      ? 'flex items-center gap-1.5 rounded-full bg-success-bg px-2 py-0.5 text-caption text-success'
                      : 'flex items-center gap-1.5 rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600'}>
                      <span className={status === 'running' ? 'h-1.5 w-1.5 rounded-full bg-success' : 'h-1.5 w-1.5 rounded-full bg-sand-400'} />
                      {status === 'running' ? t('agents.statusRunning') : status === 'idle' ? t('agents.statusIdle') : '—'}
                    </span>
                    <span className="font-mono text-caption text-sand-500">
                      {statsLoading ? t('agents.loadingStats') : statsError ? t('agents.statsLoadFailed') : t('agents.statsSummary', { running: summary?.running ?? 0, succeeded: summary?.succeededLast24Hours ?? 0, failed: summary?.failedLast24Hours ?? 0 })}
                    </span>
                  </div>
                </div>
              </div>
              {/* 人工接管 */}
              <div className="mt-4 flex items-center justify-between rounded-lg border border-sand-200 bg-sand-50 px-4 py-3">
                <div>
                  <p className="text-body-sm font-semibold text-sand-900">{t('agents.manualTakeoverMode')}</p>
                  <p className="text-caption text-sand-500">{t('agents.takeoverDescription')}</p>
                </div>
                <Switch
                  checked={takeover[agent]}
                  onCheckedChange={(v) => {
                    onTakeover(agent, v)
                    toast.success(v ? t('agents.enteredTakeover', { agent: t(profileKeys.codename) }) : t('agents.resumedAutomatic', { agent: t(profileKeys.codename) }), {
                      description: v ? t('agents.takeoverQueueDescription') : t('agents.automaticExecutionDescription'),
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
                <h3 className="text-h3 text-sand-900">{t('agents.capabilityBoundaries')}</h3>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <div>
                    <p className="text-caption font-medium text-success">{t('agents.canDo')}</p>
                    <ul className="mt-1.5 space-y-1.5">
                      {profileKeys.canDo.map((key) => (
                        <li key={key} className="flex items-start gap-1.5 text-caption leading-5 text-sand-700">
                          <Check size={12} className="mt-0.5 shrink-0 text-success" />
                          {t(key)}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="text-caption font-medium text-danger">{t('agents.cannotDo')}</p>
                    <ul className="mt-1.5 space-y-1.5">
                      {profileKeys.cannotDo.map((key) => (
                        <li key={key} className="flex items-start gap-1.5 text-caption leading-5 text-sand-700">
                          <X size={12} className="mt-0.5 shrink-0 text-danger" />
                          {t(key)}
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
                    <p className="mt-0.5 text-caption text-sand-500">{t('agents.statusRunning')}</p>
                  </div>
                  <div className="rounded-lg border border-sand-200 bg-white p-3 text-center shadow-card">
                    <p className="font-display text-data-md text-success">{statsLoading || statsError ? '—' : summary?.succeededLast24Hours ?? 0}</p>
                    <p className="mt-0.5 text-caption text-sand-500">{t('agents.last24hSuccessCompact')}</p>
                  </div>
                  <div className="rounded-lg border border-sand-200 bg-white p-3 text-center shadow-card">
                    <p className="font-display text-data-md text-danger">{statsLoading || statsError ? '—' : summary?.failedLast24Hours ?? 0}</p>
                    <p className="mt-0.5 text-caption text-sand-500">{t('agents.last24hFailureCompact')}</p>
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
                <h3 className="text-h3 text-sand-900">{t('agents.recentTasks')}</h3>
                <div className="mt-2">
                  {recentLoading && recentTasks.length === 0 && <p className="py-4 text-center text-caption text-sand-500">{t('agents.loadingRecentRuns')}</p>}
                  {!recentLoading && recentError && recentTasks.length === 0 && <p className="py-4 text-center text-danger text-caption">{t('agents.recentRunRecordsLoadFailed')}</p>}
                  {!recentLoading && (!recentError || recentTasks.length > 0) && recentTasks.map((run) => (
                    <div key={run.id} className="flex items-center gap-2 border-b border-sand-100 py-2 last:border-0">
                      <span className="shrink-0 font-mono text-caption text-sand-500">{formatTime(run.finishedAt ?? run.startedAt)}</span>
                      <span className="h-2 w-2 shrink-0 rounded-[3px]" style={{ backgroundColor: def.color }} />
                      <p className="min-w-0 flex-1 truncate text-body-sm text-sand-700">{run.summary?.trim() || t('agents.noSummary')}</p>
                      <span className="shrink-0 text-caption text-sand-500">{Object.hasOwn(STATUS_LABEL_KEYS, run.status) ? t(STATUS_LABEL_KEYS[run.status]) : run.status}</span>
                    </div>
                  ))}
                  {!recentLoading && !recentError && recentTasks.length === 0 && <p className="py-4 text-center text-caption text-sand-500">{t('agents.agentNoRecentRuns')}</p>}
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
                    {t('agents.systemPromptReadOnly', { version: profile.promptVersion })}
                  </span>
                  <button
                    type="button"
                    onClick={() => toast.success(t('agents.changeRequestSubmitted'), { description: t('agents.promptChangeReview') })}
                    className="cursor-pointer rounded px-2 py-1 text-caption text-amber-300 transition-colors duration-fast hover:bg-white/10"
                  >
                    {t('agents.requestChange')}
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
