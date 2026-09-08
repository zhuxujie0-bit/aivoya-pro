import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import type { AgentRunReadStatus } from '@aivoya/contracts/agent-runs'
import type { AgentKey } from '@/data/mock'
import { AgentAvatar } from '@/components/shared'
import type { AgentRecentRunItem } from '@/components/pages/agents/agent-run-helpers'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'

const AGENT_TEXT_KEYS: Record<AgentKey, { codename: string; name: string }> = {
  xiwei: { codename: 'shared.agentXiwei', name: 'shared.agentProductAnalysis' },
  guanlan: { codename: 'shared.agentGuanlan', name: 'shared.agentMarketResearch' },
  lieying: { codename: 'shared.agentLieying', name: 'shared.agentCustomerSearch' },
  zhiyin: { codename: 'shared.agentZhiyin', name: 'shared.agentValueMatching' },
  zhibi: { codename: 'shared.agentZhibi', name: 'shared.agentContentCreation' },
  shouheng: { codename: 'shared.agentShouheng', name: 'shared.agentComplianceReview' },
  feishu: { codename: 'shared.agentShijie', name: 'shared.agentOutreachExecution' },
  fupan: { codename: 'shared.agentFupan', name: 'shared.agentPerformanceOptimization' },
}

const STATUS_STYLES: Record<AgentRunReadStatus, string> = {
  RUNNING: 'bg-info-bg text-info',
  SUCCEEDED: 'bg-success-bg text-success',
  FAILED: 'bg-danger-bg text-danger',
  CANCELLED: 'bg-sand-100 text-sand-500',
  BLOCKED: 'bg-warning-bg text-warning',
  ABORTED: 'bg-sand-100 text-sand-500',
}

const STATUS_LABEL_KEYS: Record<AgentRunReadStatus, string> = {
  RUNNING: 'dashboard.agentStatusRunning',
  SUCCEEDED: 'dashboard.agentStatusSucceeded',
  FAILED: 'dashboard.agentStatusFailed',
  CANCELLED: 'dashboard.agentStatusCancelled',
  BLOCKED: 'dashboard.agentStatusBlocked',
  ABORTED: 'dashboard.agentStatusAborted',
}

interface AgentLiveFeedProps {
  items: readonly AgentRecentRunItem[]
  loading: boolean
  error: boolean
}

function formatTime(iso: string, locale: 'zh' | 'en'): string {
  const ts = Date.parse(iso)
  return Number.isNaN(ts) ? '--:--:--' : new Date(ts).toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', { hour12: false })
}

/** AI Agent 动态流：只展示轮询得到的近期 agent runs，无记录时显示空状态。 */
export function AgentLiveFeed({ items, loading, error }: AgentLiveFeedProps) {
  const navigate = useNavigate()
  const { locale, t } = useLanguage()

  return (
    <div className="relative">
      <div className="h-[320px] overflow-hidden pr-1">
        {loading && items.length === 0 && (
          <p className="py-12 text-center text-caption text-sand-500">{t('dashboard.agentFeedLoading')}</p>
        )}
        {!loading && error && items.length === 0 && (
          <p className="py-12 text-center text-caption text-danger">{t('dashboard.agentFeedLoadFailed')}</p>
        )}
        {!loading && !error && items.length === 0 && (
          <p className="py-12 text-center text-caption text-sand-500">{t('dashboard.agentFeedEmpty')}</p>
        )}
        {items.length > 0 && (
          <ul className="flex flex-col gap-0.5">
            {items.map((item, index) => {
              const agent = item.kind as AgentKey
              const keys = Object.hasOwn(AGENT_TEXT_KEYS, agent) ? AGENT_TEXT_KEYS[agent] : undefined
              const codename = keys ? t(keys.codename) : item.kind
              const name = keys ? t(keys.name) : item.kind
              return (
                <motion.li
                  key={item.id}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.3, delay: index < 6 ? index * 0.04 : 0, ease: [0.16, 1, 0.3, 1] }}
                  className="group flex items-start gap-2.5 rounded-md px-2 py-2 transition-colors duration-fast hover:bg-sand-100"
                >
                  <button
                    type="button"
                    onClick={() => navigate('/agents')}
                    className="mt-0.5 shrink-0 cursor-pointer"
                    aria-label={t('dashboard.viewAgent', { agent: name })}
                  >
                    <AgentAvatar agent={agent} size={24} status={item.status === 'RUNNING' ? 'running' : 'idle'} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-body-sm font-semibold text-sand-900">
                        {codename} · {name}
                      </span>
                      <span className="shrink-0 font-mono text-caption text-sand-500">{formatTime(item.updatedAt, locale)}</span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <p className="min-w-0 flex-1 truncate text-body-sm text-sand-700" title={item.summary ?? undefined}>
                        {item.summary?.trim() || t('dashboard.agentSummaryEmpty')}
                      </p>
                      <span className={cn('shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-3', STATUS_STYLES[item.status])}>
                        {t(STATUS_LABEL_KEYS[item.status])}
                      </span>
                    </div>
                  </div>
                </motion.li>
              )
            })}
          </ul>
        )}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-white to-transparent" />
    </div>
  )
}
