import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { motion } from 'framer-motion'
import { RotateCcw } from 'lucide-react'
import { AGENT_MAP, type AgentKey } from '@/data/mock'
import type { GrowthRunRecord, GrowthRunStepStatus } from '@/lib/products/client'
import { cn } from '@/lib/utils'
import { canvasNodeStyle, edgeTier } from './growth-run-visuals'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'
import { AGENT_PROFILE_MESSAGE_KEYS } from './data'

/* ============================== 画布几何（stage 1040×360，snake 三行流向） ============================== */

const STAGE_W = 1040
const STAGE_H = 360

interface NodeDef { key: AgentKey; x: number; y: number; diamond?: boolean }

const NODES: readonly NodeDef[] = [
  { key: 'xiwei', x: 100, y: 76 },
  { key: 'guanlan', x: 360, y: 76 },
  { key: 'lieying', x: 620, y: 76 },
  { key: 'zhiyin', x: 880, y: 76 },
  { key: 'zhibi', x: 880, y: 276 },
  { key: 'shouheng', x: 620, y: 276, diamond: true },
  { key: 'feishu', x: 360, y: 276 },
  { key: 'fupan', x: 100, y: 276 },
] as const

interface EdgeDef { id: string; from: AgentKey; to: AgentKey; d: string; arrow: string; dashed?: boolean }

const EDGES: readonly EdgeDef[] = [
  { id: 'e1', from: 'xiwei',   to: 'guanlan',  d: 'M 144,76 L 316,76',   arrow: '308,70 316,76 308,82' },
  { id: 'e2', from: 'guanlan', to: 'lieying',  d: 'M 404,76 L 576,76',   arrow: '568,70 576,76 568,82' },
  { id: 'e3', from: 'lieying', to: 'zhiyin',   d: 'M 664,76 L 836,76',   arrow: '828,70 836,76 828,82' },
  { id: 'e4', from: 'zhiyin',  to: 'zhibi',    d: 'M 880,108 L 880,244', arrow: '874,236 880,244 886,236' },
  { id: 'e5', from: 'zhibi',   to: 'shouheng', d: 'M 836,276 L 672,276', arrow: '680,270 672,276 680,282' },
  { id: 'e6', from: 'shouheng',to: 'feishu',   d: 'M 568,276 L 404,276', arrow: '412,270 404,276 412,282' },
  { id: 'e7', from: 'feishu',  to: 'fupan',    d: 'M 316,276 L 144,276', arrow: '152,270 144,276 152,282' },
  { id: 'e8', from: 'fupan',   to: 'xiwei',    d: 'M 100,244 C 40,230 40,122 100,108', arrow: '94,116 100,108 106,116', dashed: true },
] as const

interface TooltipState { key: AgentKey; x: number; y: number }

interface OrchestrationCanvasProps {
  onSelect: (agent: AgentKey) => void
  takeover: Record<AgentKey, boolean>
  pendingCount: number
  run?: GrowthRunRecord | null
  runLoading?: boolean
  runError?: boolean
}

const STEP_STATUS_META: Record<GrowthRunStepStatus, { labelKey: TranslationKey; className: string; dotClassName: string }> = {
  pending: { labelKey: 'agents.statusPending', className: 'bg-sand-100 text-sand-500', dotClassName: 'bg-sand-400' },
  running: { labelKey: 'agents.statusRunning', className: 'bg-info-bg text-info', dotClassName: 'bg-info' },
  done: { labelKey: 'agents.statusDone', className: 'bg-success-bg text-success', dotClassName: 'bg-success' },
  failed: { labelKey: 'agents.statusFailed', className: 'bg-danger-bg text-danger', dotClassName: 'bg-danger' },
}

// Intl 格式化器构造开销不小，按语言各建一次复用，不在每次渲染里 new。
const STARTED_AT_FORMAT: Intl.DateTimeFormatOptions = { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }
const STARTED_AT_FORMATTERS = {
  zh: new Intl.DateTimeFormat('zh-CN', STARTED_AT_FORMAT),
  en: new Intl.DateTimeFormat('en-US', STARTED_AT_FORMAT),
}

function formatStartedAt(value: string, locale: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return (locale === 'zh' ? STARTED_AT_FORMATTERS.zh : STARTED_AT_FORMATTERS.en).format(date)
}

function truncateRunId(id: string): string {
  return id.length > 20 ? `${id.slice(0, 12)}…${id.slice(-6)}` : id
}

/**
 * 协同工作流可视化（agents.md §Section 1）：
 * 八 Agent 节点 + 守衡菱形审核节点，任务包沿连线流动（dash 流动 + animateMotion），
 * 滚轮缩放 0.8-1.2x、拖拽平移、hover tooltip、点击打开详情 Drawer。
 */
export function OrchestrationCanvas({
  onSelect,
  takeover,
  pendingCount,
  run = null,
  runLoading = false,
  runError = false,
}: OrchestrationCanvasProps) {
  const { locale, t } = useLanguage()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [dims, setDims] = useState({ w: 1040, h: 380 })
  const [view, setView] = useState({ scale: 1, x: 0, y: 10 })
  const initedRef = useRef(false)
  const fitRef = useRef(1)
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ startX: number; startY: number; panX: number; panY: number; moved: boolean } | null>(null)
  const suppressClickRef = useRef(false)
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)
  const stepByAgent = new Map((run?.steps ?? []).map((step) => [step.agentKey, step]))

  /* 容器尺寸测量 + 初始适配缩放 */
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect
      const fit = Math.min(rect.width / STAGE_W, rect.height / STAGE_H)
      fitRef.current = fit
      setDims({ w: rect.width, h: rect.height })
      if (!initedRef.current) {
        initedRef.current = true
        setView({ scale: fit, x: (rect.width - STAGE_W * fit) / 2, y: (rect.height - STAGE_H * fit) / 2 })
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  /* 滚轮缩放（非 passive 监听以便 preventDefault） */
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const cx = e.clientX - rect.left
      const cy = e.clientY - rect.top
      setView((v) => {
        const next = Math.min(fitRef.current * 1.2, Math.max(fitRef.current * 0.8, v.scale * (1 - e.deltaY * 0.0012)))
        return { scale: next, x: cx - ((cx - v.x) * next) / v.scale, y: cy - ((cy - v.y) * next) / v.scale }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const resetView = () => {
    const fit = fitRef.current
    setView({ scale: fit, x: (dims.w - STAGE_W * fit) / 2, y: (dims.h - STAGE_H * fit) / 2 })
  }

  /* 拖拽平移（仅在空白处按下才启动，避免拦截节点按钮点击） */
  const onPointerDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('button, a, input')) return
    dragRef.current = { startX: e.clientX, startY: e.clientY, panX: view.x, panY: view.y, moved: false }
    setDragging(true)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = dragRef.current
    if (d) {
      const dx = e.clientX - d.startX
      const dy = e.clientY - d.startY
      if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true
      setView((v) => ({ ...v, x: d.panX + dx, y: d.panY + dy }))
      setTooltip(null)
    }
  }
  const onPointerUp = () => {
    if (dragRef.current?.moved) {
      suppressClickRef.current = true
      window.setTimeout(() => { suppressClickRef.current = false }, 60)
    }
    dragRef.current = null
    setDragging(false)
  }

  const nodeTooltip = (key: AgentKey) => (e: ReactPointerEvent) => {
    if (dragRef.current) return
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    setTooltip({
      key,
      x: Math.min(e.clientX - rect.left + 14, rect.width - 250),
      y: Math.min(e.clientY - rect.top + 14, rect.height - 130),
    })
  }

  const handleNodeClick = (key: AgentKey) => {
    if (suppressClickRef.current) return
    onSelect(key)
  }

  return (
    <section className="overflow-hidden rounded-lg border border-sand-200 bg-white shadow-card">
      {/* 标题行 + 图例 + 视图控制 */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-sand-200 px-5 py-3.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <h3 className="text-h3 text-sand-900">{t('agents.orchestrationTitle')}</h3>
          {run && (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-caption text-sand-500" data-testid="growth-run-identity">
              <span className="rounded bg-pine-50 px-1.5 py-0.5 font-mono text-pine-700" data-testid="growth-run-id" title={run.id}>
                {truncateRunId(run.id)}
              </span>
              <span className="max-w-[180px] truncate" data-testid="growth-run-product">{run.productName ?? t('agents.noLinkedProduct')}</span>
              <span className="text-sand-300" aria-hidden>·</span>
              <span>{t('agents.startedAt', { time: formatStartedAt(run.startedAt, locale) })}</span>
              <span className={cn('rounded-full px-2 py-0.5 font-medium', STEP_STATUS_META[run.status === 'done' ? 'done' : run.status === 'failed' ? 'failed' : 'running'].className)}>
                {run.status === 'done' ? t('agents.statusDone') : run.status === 'failed' ? t('agents.statusFailed') : run.status === 'running' ? t('agents.statusRunning') : run.status}
              </span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-4">
          <span className="hidden items-center gap-4 text-caption text-sand-500 md:flex">
            <span className="flex items-center gap-1.5">
              <svg width="22" height="6" aria-hidden><line x1="0" y1="3" x2="22" y2="3" stroke="#265947" strokeWidth="2" /></svg>
              {t('agents.solidLineDataFlow')}
            </span>
            <span className="flex items-center gap-1.5">
              <svg width="22" height="6" aria-hidden><line x1="0" y1="3" x2="22" y2="3" stroke="#D98E2B" strokeWidth="2" strokeDasharray="4 3" /></svg>
              {t('agents.dashedLineReviewLoop')}
            </span>
          </span>
          <button
            type="button"
            onClick={resetView}
            className="flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
          >
            <RotateCcw size={12} />
            {t('agents.resetView')}
          </button>
        </div>
      </header>

      {(runLoading || runError || !run) && (
        <div
          className={cn(
            'border-b px-5 py-2 text-caption',
            runError ? 'border-danger/20 bg-danger-bg text-danger' : runLoading ? 'border-info/20 bg-info-bg text-info' : 'border-sand-200 bg-sand-50 text-sand-500',
          )}
          role={runError ? 'alert' : undefined}
        >
          {t(runLoading ? 'agents.loadingRunRecords' : runError ? 'agents.runRecordsLoadFailed' : 'agents.noRunRecords')}
        </div>
      )}

      {/* 画布区 */}
      <div
        ref={containerRef}
        className={cn('relative h-[380px] touch-none overflow-hidden bg-sand-50/50', dragging ? 'cursor-grabbing' : 'cursor-grab')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => { onPointerUp(); setTooltip(null) }}
      >
        <div
          className="absolute left-0 top-0"
          style={{ width: STAGE_W, height: STAGE_H, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, transformOrigin: '0 0' }}
        >
          {/*
            连线层：三态而非八条一视同仁——已流过（下游已 done，静态实色）/
            当前活跃（上游 done、下游 running，明亮流动 + glow，是画布里
            仅次于运行节点的"次高音"）/ 未到达（含固定归为此档的回流虚线
            e8，因为它背后还没实现），一眼就能看出光带走到了第几步。
          */}
          <svg width={STAGE_W} height={STAGE_H} className="absolute inset-0" aria-hidden>
            <defs>
              {/* 活跃边是次要音，glow 强度收一档：更小的模糊半径、单层叠加（不再重复 blur 节点加倍强度）。 */}
              <filter id="growth-edge-glow" x="-80%" y="-80%" width="260%" height="260%">
                <feGaussianBlur in="SourceGraphic" stdDeviation="1.4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            {EDGES.map((e, i) => {
              const fromStatus = stepByAgent.get(e.from)?.status ?? 'pending'
              const toStatus = stepByAgent.get(e.to)?.status ?? 'pending'
              const tier = edgeTier(fromStatus, toStatus, Boolean(e.dashed))
              const litColor = e.dashed ? '#7AAE97' : AGENT_MAP[e.from].color
              const idleColor = e.dashed ? litColor : '#D9D2C2'
              const strokeColor = tier === 'idle' ? idleColor : litColor
              return (
                <motion.g
                  key={e.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.15 + i * 0.08, duration: 0.4 }}
                  data-edge-tier={tier}
                >
                  {tier === 'active' && (
                    <path d={e.d} fill="none" stroke={litColor} strokeWidth={1.6} strokeOpacity={0.85} strokeLinecap="round" />
                  )}
                  <path
                    d={e.d}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={tier === 'active' ? 3.2 : tier === 'passed' ? 2 : 1.4}
                    strokeOpacity={tier === 'idle' ? 0.55 : 1}
                    strokeDasharray={tier === 'active' ? (e.dashed ? '6 10' : '10 10') : e.dashed ? '6 6' : undefined}
                    strokeLinecap="round"
                    filter={tier === 'active' ? 'url(#growth-edge-glow)' : undefined}
                    className={tier === 'active' ? (e.dashed ? 'animate-growth-edge-flow-dashed' : 'animate-growth-edge-flow') : undefined}
                    data-testid={`growth-run-edge-flow-${e.id}`}
                    data-edge-tier={tier}
                  />
                  <polygon points={e.arrow} fill={strokeColor} opacity={tier === 'idle' ? 0.55 : 1} />
                </motion.g>
              )
            })}
            <text x="64" y="180" fontSize="10" fill="#948B77" fontFamily="IBM Plex Mono, monospace">{t('agents.dataFeedback')}</text>
          </svg>

          {/* 节点层 */}
          {NODES.map((n, i) => {
            const def = AGENT_MAP[n.key]
            const taken = takeover[n.key]
            const step = stepByAgent.get(n.key)
            const stepStatus = step?.status ?? 'pending'
            const knownStatus = Object.hasOwn(STEP_STATUS_META, stepStatus)
            const statusMeta = knownStatus ? STEP_STATUS_META[stepStatus] : STEP_STATUS_META.pending
            const statusLabel = knownStatus ? t(statusMeta.labelKey) : stepStatus
            const profileKeys = AGENT_PROFILE_MESSAGE_KEYS[n.key]
            const isRunning = stepStatus === 'running'
            if (n.diamond) {
              /* 守衡：菱形人工授权点。它的品牌色历来是 amber（不是 shouheng 在
                 AGENT_MAP 里偏灰的主题色），running 辉光延续这个既有识别色。 */
              const DIAMOND_COLOR = '#D98E2B'
              const diamondStyle = canvasNodeStyle(DIAMOND_COLOR, stepStatus)
              if (taken) diamondStyle.backgroundColor = '#FDF7EC'
              return (
                <motion.div
                  key={n.key}
                  initial={{ opacity: 0, scale: 0 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.1 + i * 0.06, type: 'spring', stiffness: 300, damping: 20 }}
                  className="absolute flex w-[120px] flex-col items-center"
                  style={{ left: n.x - 60, top: n.y - 46 }}
                  data-testid={`growth-run-node-${n.key}`}
                >
                  <button
                    type="button"
                    onClick={() => handleNodeClick(n.key)}
                    onPointerMove={nodeTooltip(n.key)}
                    onPointerLeave={() => setTooltip(null)}
                    aria-label={`${t(profileKeys.codename)} · ${t(profileKeys.name)} · ${statusLabel}`}
                    data-running={isRunning ? 'true' : undefined}
                    className="relative cursor-pointer transition-transform duration-fast hover:scale-105"
                  >
                    <span
                      data-testid={`growth-run-node-glow-${n.key}`}
                      style={diamondStyle}
                      className={cn(
                        'relative z-10 flex h-[62px] w-[62px] rotate-45 items-center justify-center rounded-lg border-2',
                        isRunning && 'animate-growth-node-glow',
                      )}
                    >
                      <span className="flex -rotate-45 flex-col items-center gap-0.5">
                        <span
                          className="flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-medium text-white"
                          style={{ backgroundColor: def.color }}
                        >
                          {def.char}
                        </span>
                        <span className="text-[11px] font-medium leading-none text-sand-800">{t(profileKeys.codename)}</span>
                      </span>
                    </span>
                    {pendingCount > 0 && (
                      <span className="absolute -right-7 -top-2 rounded-full bg-amber-500 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-pine-950 shadow-card">
                        {t('agents.pendingReviewCount', { count: pendingCount })}
                      </span>
                    )}
                  </button>
                  <span className="mt-2.5 text-caption font-medium text-amber-600">{t('agents.manualAuthorizationPoint')}</span>
                  <span className={cn('mt-1 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium', statusMeta.className)}>
                    <span className={cn('h-1.5 w-1.5 rounded-full', statusMeta.dotClassName)} />
                    {statusLabel}
                  </span>
                </motion.div>
              )
            }
            return (
              <motion.div
                key={n.key}
                initial={{ opacity: 0, scale: 0 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: 0.1 + i * 0.06, type: 'spring', stiffness: 300, damping: 20 }}
                className="absolute w-[88px]"
                style={{ left: n.x - 44, top: n.y - 32 }}
                data-testid={`growth-run-node-${n.key}`}
              >
                <button
                  type="button"
                  onClick={() => handleNodeClick(n.key)}
                  onPointerMove={nodeTooltip(n.key)}
                  onPointerLeave={() => setTooltip(null)}
                  aria-label={`${t(profileKeys.codename)} · ${t(profileKeys.name)} · ${statusLabel}`}
                  data-running={isRunning ? 'true' : undefined}
                  data-testid={`growth-run-node-glow-${n.key}`}
                  className={cn(
                    'relative flex h-16 w-[88px] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 transition-transform duration-fast hover:scale-105',
                    isRunning && 'animate-growth-node-glow',
                  )}
                  style={canvasNodeStyle(def.color, stepStatus)}
                >
                  <span
                    className="relative z-10 flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-medium text-white"
                    style={{ backgroundColor: def.color }}
                  >
                    {def.char}
                  </span>
                  <span className="relative z-10 text-caption font-medium leading-none text-sand-800">{t(profileKeys.codename)}</span>
                  {taken && (
                    <span className="absolute -top-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-amber-500 px-1.5 py-px text-[9px] font-semibold leading-tight text-pine-950">
                      {t('agents.statusTakenOver')}
                    </span>
                  )}
                </button>
                <span className={cn('mx-auto mt-1 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium', statusMeta.className)}>
                  <span className={cn('h-1.5 w-1.5 rounded-full', statusMeta.dotClassName)} />
                  {statusLabel}
                </span>
              </motion.div>
            )
          })}
        </div>

        {/* hover tooltip（跟随光标，HTML 层不受缩放影响） */}
        {tooltip && (
          <div
            className="pointer-events-none absolute z-10 w-[236px] rounded-lg border border-sand-200 bg-pine-950 p-3 text-white shadow-overlay"
            style={{ left: tooltip.x, top: tooltip.y }}
          >
            {(() => {
              const def = AGENT_MAP[tooltip.key]
              const profileKeys = AGENT_PROFILE_MESSAGE_KEYS[tooltip.key]
              return (
                <>
                  <div className="flex items-center gap-2">
                    <span
                      className="flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-medium text-white"
                      style={{ backgroundColor: def.color }}
                    >
                      {def.char}
                    </span>
                    <div className="min-w-0">
                      <p className="text-body-sm font-semibold leading-tight">{t(profileKeys.codename)} · {t(profileKeys.name)}</p>
                      <p className="truncate text-caption text-pine-200">{t(profileKeys.duty)}</p>
                    </div>
                  </div>
                  {stepByAgent.get(tooltip.key)?.summary && (
                    <p className="mt-2 border-t border-pine-800 pt-2 text-[11px] leading-relaxed text-pine-100" data-testid={`growth-run-summary-${tooltip.key}`}>
                      {stepByAgent.get(tooltip.key)?.summary}
                    </p>
                  )}
                  <p className="mt-1.5 text-[11px] text-amber-300">{t('agents.viewDetailsPrompt')}</p>
                </>
              )
            })()}
          </div>
        )}
      </div>
    </section>
  )
}
