import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { AlertTriangle, Check, ChevronDown, Loader2 } from 'lucide-react'
import { AGENT_MAP, type AgentKey } from '@/data/mock'
import { useLanguage } from '@/i18n/LanguageProvider'
import { cn } from '@/lib/utils'

/* ============================== 类型 ============================== */

type AgentRunStatus = 'pending' | 'running' | 'done' | 'failed' | 'unavailable'
type RunStatus = 'running' | 'done' | 'failed'

interface AgentRunState {
  key: string
  name: string
  cnName: string
  status: AgentRunStatus
  output?: unknown
  summary?: string
  error?: string
}

interface RunResponse {
  ok?: boolean
  status?: RunStatus
  startedAt?: string
  agents?: AgentRunState[]
  error?: { message?: string }
}

const AGENT_KEYS = new Set<string>(Object.keys(AGENT_MAP))

function toAgentKey(key: string): AgentKey | undefined {
  return AGENT_KEYS.has(key) ? (key as AgentKey) : undefined
}

/* ============================== 输出渲染 ============================== */

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

/** 把某个 Agent 的结构化 JSON 输出渲染成人类可读的关键字段视图。 */
function AgentOutput({ agentKey, output }: { agentKey: string; output: unknown }) {
  const { t } = useLanguage()
  if (!isRecord(output)) {
    return <pre className="whitespace-pre-wrap break-words text-caption text-sand-600">{JSON.stringify(output, null, 2)}</pre>
  }

  const rows: React.ReactNode[] = []
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))

  if (agentKey === 'guanlan') {
    for (const m of list(output.targetMarkets)) {
      if (isRecord(m)) rows.push(<Kv key={rows.length} k={str(m.country)} v={str(m.reason)} />)
    }
    if (list(output.searchKeywords).length) {
      rows.push(<Chips key="kw" label={t('products.searchKeywords')} items={list(output.searchKeywords).map(str)} />)
    }
    if (list(output.timingSignals).length) {
      rows.push(<Chips key="ts" label={t('products.timingSignals')} items={list(output.timingSignals).map(str)} />)
    }
  } else if (agentKey === 'lieying') {
    for (const b of list(output.buyers)) {
      if (isRecord(b)) {
        rows.push(
          <Kv
            key={rows.length}
            k={`${str(b.company)} · ${str(b.country)}`}
            v={t('products.buyerFitDetails', { role: str(b.role), fit: str(b.whyFit) })}
            sub={str(b.contactHint)}
          />,
        )
      }
    }
  } else if (agentKey === 'zhiyin') {
    for (const s of list(output.scored)) {
      if (isRecord(s)) {
        rows.push(
          <Kv
            key={rows.length}
            k={`${str(s.company)}`}
            badge={t('products.scoreBadge', { score: str(s.score) })}
            v={t('products.scoredBuyerDetails', { priority: str(s.priority), maturity: str(s.purchaseMaturity), credibility: str(s.credibility) })}
            sub={str(s.valueHypothesis)}
          />,
        )
      }
    }
  } else if (agentKey === 'zhibi') {
    for (const o of list(output.outreach)) {
      if (isRecord(o)) {
        rows.push(
          <div key={rows.length} className="rounded-md border border-sand-200 bg-white p-2.5">
            <div className="mb-1 flex items-center gap-2">
              <span className="rounded bg-pine-100 px-1.5 py-0.5 text-caption font-medium text-pine-700">{str(o.channel)}</span>
              {str(o.subject) && <span className="truncate text-caption font-semibold text-sand-800">{str(o.subject)}</span>}
            </div>
            <p className="whitespace-pre-wrap text-caption text-sand-700">{str(o.body)}</p>
            {list(o.citesEvidence).length > 0 && (
              <Chips label={t('products.citedEvidence')} items={list(o.citesEvidence).map(str)} />
            )}
          </div>,
        )
      }
    }
  } else if (agentKey === 'shouheng') {
    const verdict = str(output.verdict)
    rows.push(
      <div key="verdict" className="mb-1">
        <span className={cn('rounded-full px-2 py-0.5 text-caption font-medium', verdict === 'pass' ? 'bg-success/10 text-success' : 'bg-amber-100 text-amber-600')}>
          {verdict === 'pass' ? t('products.compliancePassed') : t('products.needsCorrection')}
        </span>
      </div>,
    )
    for (const c of list(output.checks)) {
      if (isRecord(c)) rows.push(<Kv key={rows.length} k={`${c.ok ? '✓' : '✗'} ${str(c.item)}`} v={str(c.note)} />)
    }
    if (list(output.blockers).length) rows.push(<Chips key="bl" label={t('products.blockers')} items={list(output.blockers).map(str)} />)
  } else if (agentKey === 'feishu') {
    for (const p of list(output.plan)) {
      if (isRecord(p)) {
        rows.push(
          <Kv key={rows.length} k={t('products.audienceCount', { channel: str(p.channel), count: str(p.audienceCount) })} v={t('products.cadenceDetails', { schedule: str(p.scheduleHint), cadence: str(p.cadence) })} />,
        )
      }
    }
    if (str(output.note)) rows.push(<p key="note" className="text-caption text-sand-500">{str(output.note)}</p>)
  } else if (agentKey === 'fupan') {
    if (str(output.loopSummary)) rows.push(<p key="ls" className="text-caption text-sand-700">{str(output.loopSummary)}</p>)
    if (str(output.expectedReplyRate)) rows.push(<Kv key="rr" k={t('products.expectedReplyRate')} v={str(output.expectedReplyRate)} />)
    if (list(output.nextActions).length) rows.push(<Chips key="na" label={t('products.nextActions')} items={list(output.nextActions).map(str)} />)
  } else if (agentKey === 'xiwei') {
    const k = isRecord(output.knowledge) ? output.knowledge : {}
    const dims: Array<[string, unknown]> = [
      [t('products.dimension.facts'), k.facts], [t('products.dimension.advantages'), k.advantages],
      [t('products.dimension.benefits'), k.benefits], [t('products.dimension.roles'), k.roles],
      [t('products.dimension.scenarios'), k.scenarios], [t('products.dimension.limits'), k.limits],
      [t('products.dimension.credibility'), k.credibility],
    ]
    for (const [label, v] of dims) {
      if (list(v).length) rows.push(<Chips key={label} label={label} items={list(v).map(str)} />)
    }
  }

  if (rows.length === 0) {
    return <pre className="whitespace-pre-wrap break-words text-caption text-sand-600">{JSON.stringify(output, null, 2)}</pre>
  }
  return <div className="flex flex-col gap-1.5">{rows}</div>
}

function Kv({ k, v, sub, badge }: { k: string; v?: string; sub?: string; badge?: string }) {
  return (
    <div className="rounded-md bg-sand-50 px-2.5 py-1.5">
      <div className="flex items-center gap-2">
        <span className="text-caption font-medium text-sand-800">{k}</span>
        {badge && <span className="rounded-full bg-pine-600/10 px-1.5 py-0.5 font-mono text-caption text-pine-700">{badge}</span>}
      </div>
      {v && <p className="mt-0.5 text-caption text-sand-600">{v}</p>}
      {sub && <p className="mt-0.5 text-caption text-sand-500">{sub}</p>}
    </div>
  )
}

function Chips({ label, items }: { label: string; items: string[] }) {
  const { t } = useLanguage()
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-caption text-sand-500">{label}{t('products.labelSeparator')}</span>
      {items.map((it, i) => (
        <span key={i} className="rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-700">{it}</span>
      ))}
    </div>
  )
}

/* ============================== 单个 Agent 步骤 ============================== */

function StatusDot({ status }: { status: AgentRunStatus }) {
  if (status === 'done') {
    return (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-success text-white">
        <Check size={13} strokeWidth={3} />
      </span>
    )
  }
  if (status === 'running') {
    return (
      <span className="relative flex h-6 w-6 items-center justify-center rounded-full bg-amber-100 text-amber-600">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-30" />
        <Loader2 size={13} className="animate-spin" />
      </span>
    )
  }
  if (status === 'failed') {
    return (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-danger/10 text-danger">
        <AlertTriangle size={13} />
      </span>
    )
  }
  if (status === 'unavailable') {
    return <span className="flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-sand-300 text-sand-400"><span className="h-2 w-2 rounded-full bg-sand-300" /></span>
  }
  return <span className="flex h-6 w-6 items-center justify-center rounded-full bg-sand-100 text-sand-400"><span className="h-2 w-2 rounded-full bg-sand-400" /></span>
}

function AgentStep({ agent, isLast }: { agent: AgentRunState; isLast: boolean }) {
  const { t } = useLanguage()
  const agentKey = toAgentKey(agent.key)
  const def = agentKey
    ? AGENT_MAP[agentKey]
    : { char: '?', codename: agent.key, color: '#6C7A89' }
  const [open, setOpen] = useState(false)
  const hasOutput = agent.status === 'done' && agent.output !== undefined
  const canExpand = hasOutput || agent.status === 'failed'

  return (
    <li className="relative flex gap-3">
      {/* 竖线 */}
      {!isLast && <span className="absolute left-3 top-7 h-[calc(100%-4px)] w-px bg-sand-200" />}
      <div className="z-10 shrink-0"><StatusDot status={agent.status} /></div>
      <div className="min-w-0 flex-1 pb-3">
        <button
          type="button"
          disabled={!canExpand}
          onClick={() => canExpand && setOpen((v) => !v)}
          className={cn('flex w-full items-center gap-2 text-left', canExpand && 'cursor-pointer')}
        >
          <span
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded font-medium text-white"
            style={{ backgroundColor: def.color, fontSize: 10 }}
          >
            {def.char}
          </span>
          <span className="text-body-sm font-semibold text-sand-900">{def.codename}</span>
          <span className="truncate text-caption text-sand-500">{agent.name}</span>
          {agent.status === 'running' && <span className="text-caption text-amber-600">{t('products.agentRunning')}</span>}
          {agent.status === 'pending' && <span className="text-caption text-sand-400">{t('products.agentPending')}</span>}
          {agent.status === 'unavailable' && <span className="text-caption text-sand-400">{t('products.agentUnavailable')}</span>}
          {canExpand && (
            <ChevronDown size={14} className={cn('ml-auto shrink-0 text-sand-400 transition-transform', open && 'rotate-180')} />
          )}
        </button>
        {agent.summary && <p className="mt-1 text-caption text-sand-600">{agent.summary}</p>}
        {agent.status === 'failed' && agent.error && <p className="mt-1 text-caption text-danger">{agent.error}</p>}
        {open && hasOutput && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            className="mt-2 overflow-hidden rounded-md border border-sand-200 bg-sand-50/60 p-2.5"
          >
            <AgentOutput agentKey={agent.key} output={agent.output} />
          </motion.div>
        )}
      </div>
    </li>
  )
}

/* ============================== 面板 ============================== */

/** 8-Agent 增长工作流实时链路：给定 runId 轮询运行状态并渲染纵向时间线。 */
export function GrowthRunPanel({ runId, className }: { runId: string; className?: string }) {
  const { t } = useLanguage()
  const [agents, setAgents] = useState<AgentRunState[]>([])
  const [status, setStatus] = useState<RunStatus>('running')
  const stoppedRef = useRef(false)

  useEffect(() => {
    stoppedRef.current = false
    let timer: number | undefined
    const tick = async () => {
      if (stoppedRef.current) return
      try {
        const res = await fetch(`/api/v1/growth-run/jobs/${runId}`)
        const data = (await res.json()) as RunResponse
        if (Array.isArray(data.agents)) setAgents(data.agents)
        if (data.status) setStatus(data.status)
        if (data.status === 'done' || data.status === 'failed') return
      } catch {
        /* 忽略瞬时错误，继续轮询 */
      }
      timer = window.setTimeout(tick, 1500)
    }
    void tick()
    return () => {
      stoppedRef.current = true
      if (timer) window.clearTimeout(timer)
    }
  }, [runId])

  const doneCount = agents.filter((a) => a.status === 'done').length
  const total = agents.length || 8
  const unavailableCount = agents.filter((a) => a.status === 'unavailable').length
  const availableCount = Math.max(total - unavailableCount, 0)
  const unavailableSuffix = unavailableCount > 0
    ? t(unavailableCount === 1 ? 'products.unavailableAgentSuffixOne' : 'products.unavailableAgentSuffixMany', { count: unavailableCount })
    : ''

  return (
    <div className={cn('rounded-md border border-sand-200 bg-white p-4', className)}>
      <div className="mb-3 flex items-center justify-between">
        <div>
          <p className="text-body-sm font-semibold text-sand-800">{t('products.growthWorkflowTitle')}</p>
          <p className="text-caption text-sand-500">{t('products.growthWorkflowDescription')}</p>
        </div>
        <span
          className={cn(
            'rounded-full px-2.5 py-1 text-caption font-medium',
            status === 'running' && 'bg-amber-100 text-amber-600',
            status === 'done' && 'bg-success/10 text-success',
            status === 'failed' && 'bg-danger/10 text-danger',
          )}
        >
          {status === 'running'
            ? t('products.workflowRunningProgress', { done: doneCount, total: availableCount, unavailable: unavailableSuffix })
            : status === 'done'
              ? t('products.workflowDoneProgress', { done: doneCount, total: availableCount, unavailable: unavailableSuffix })
              : t('products.workflowPartiallyFailed', { unavailable: unavailableSuffix })}
        </span>
      </div>
      {agents.length === 0 ? (
        <div className="flex h-24 items-center justify-center text-caption text-sand-400">
          <Loader2 size={14} className="mr-1.5 animate-spin" />
          {t('products.startingAgents')}
        </div>
      ) : (
        <ul className="flex flex-col">
          {agents.map((a, i) => (
            <AgentStep key={a.key} agent={a} isLast={i === agents.length - 1} />
          ))}
        </ul>
      )}
    </div>
  )
}
