import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { motion } from 'framer-motion'
import { RotateCcw } from 'lucide-react'
import { AGENT_MAP, type AgentKey } from '@/data/mock'
import { AGENT_RUNTIME_MAP } from './data'
import { cn } from '@/lib/utils'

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

interface EdgeDef { id: string; from: AgentKey; d: string; arrow: string; dashed?: boolean }

const EDGES: readonly EdgeDef[] = [
  { id: 'e1', from: 'xiwei',   d: 'M 144,76 L 316,76',   arrow: '308,70 316,76 308,82' },
  { id: 'e2', from: 'guanlan', d: 'M 404,76 L 576,76',   arrow: '568,70 576,76 568,82' },
  { id: 'e3', from: 'lieying', d: 'M 664,76 L 836,76',   arrow: '828,70 836,76 828,82' },
  { id: 'e4', from: 'zhiyin',  d: 'M 880,108 L 880,244', arrow: '874,236 880,244 886,236' },
  { id: 'e5', from: 'zhibi',   d: 'M 836,276 L 672,276', arrow: '680,270 672,276 680,282' },
  { id: 'e6', from: 'shouheng',d: 'M 568,276 L 404,276', arrow: '412,270 404,276 412,282' },
  { id: 'e7', from: 'feishu',  d: 'M 316,276 L 144,276', arrow: '152,270 144,276 152,282' },
  { id: 'e8', from: 'fupan',   d: 'M 100,244 C 40,230 40,122 100,108', arrow: '94,116 100,108 106,116', dashed: true },
] as const

interface TooltipState { key: AgentKey; x: number; y: number }

interface OrchestrationCanvasProps {
  onSelect: (agent: AgentKey) => void
  takeover: Record<AgentKey, boolean>
  pendingCount: number
}

/**
 * 协同工作流可视化（agents.md §Section 1）：
 * 八 Agent 节点 + 守衡菱形审核节点，任务包沿连线流动（dash 流动 + animateMotion），
 * 滚轮缩放 0.8-1.2x、拖拽平移、hover tooltip、点击打开详情 Drawer。
 */
export function OrchestrationCanvas({ onSelect, takeover, pendingCount }: OrchestrationCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [dims, setDims] = useState({ w: 1040, h: 380 })
  const [view, setView] = useState({ scale: 1, x: 0, y: 10 })
  const initedRef = useRef(false)
  const fitRef = useRef(1)
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ startX: number; startY: number; panX: number; panY: number; moved: boolean } | null>(null)
  const suppressClickRef = useRef(false)
  const [activeStep, setActiveStep] = useState(0)
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)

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

  /* 活动边轮换：8 条边中仅 3 条同时流动（design.md §6 动画预算） */
  useEffect(() => {
    const t = window.setInterval(() => setActiveStep((s) => s + 1), 2200)
    return () => window.clearInterval(t)
  }, [])
  const activeEdges = useMemo(
    () => new Set([activeStep % 8, (activeStep + 3) % 8, (activeStep + 6) % 8].map((i) => EDGES[i].id)),
    [activeStep],
  )
  const activeSources = useMemo(
    () => new Set(EDGES.filter((e) => activeEdges.has(e.id)).map((e) => e.from)),
    [activeEdges],
  )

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
        <div className="flex items-center gap-2.5">
          <h3 className="text-h3 text-sand-900">增长闭环编排</h3>
          <span className="flex items-center gap-1.5 rounded-full bg-success-bg px-2 py-0.5 text-caption text-success">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-75" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" />
            </span>
            实时运行中
          </span>
        </div>
        <div className="flex items-center gap-4">
          <span className="hidden items-center gap-4 text-caption text-sand-500 md:flex">
            <span className="flex items-center gap-1.5">
              <svg width="22" height="6" aria-hidden><line x1="0" y1="3" x2="22" y2="3" stroke="#265947" strokeWidth="2" /></svg>
              实线 = 数据流
            </span>
            <span className="flex items-center gap-1.5">
              <svg width="22" height="6" aria-hidden><line x1="0" y1="3" x2="22" y2="3" stroke="#D98E2B" strokeWidth="2" strokeDasharray="4 3" /></svg>
              虚线 = 审核节点 / 回流
            </span>
          </span>
          <button
            type="button"
            onClick={resetView}
            className="flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-800"
          >
            <RotateCcw size={12} />
            复位视图
          </button>
        </div>
      </header>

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
          {/* 连线层 */}
          <svg width={STAGE_W} height={STAGE_H} className="absolute inset-0" aria-hidden>
            {EDGES.map((e, i) => {
              const active = activeEdges.has(e.id)
              const color = e.dashed ? '#7AAE97' : AGENT_MAP[e.from].color
              return (
                <motion.g key={e.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.15 + i * 0.08, duration: 0.4 }}>
                  <path
                    d={e.d}
                    fill="none"
                    stroke={active ? color : '#D6CFC0'}
                    strokeWidth={active ? 2 : 1.5}
                    strokeDasharray={e.dashed || active ? '6 6' : undefined}
                    className={e.dashed || active ? 'animate-dash' : undefined}
                    strokeLinecap="round"
                  />
                  <polygon points={e.arrow} fill={active ? color : '#D6CFC0'} />
                  {/* 任务包：活动边上流动的小方块（2-4s 循环） */}
                  {active && (
                    <rect key={`${e.id}-${activeStep}`} width="7" height="7" x="-3.5" y="-3.5" rx="1.5" fill={color} opacity="0.9">
                      <animateMotion dur={`${2.4 + (i % 3) * 0.7}s`} repeatCount="indefinite" path={e.d} />
                    </rect>
                  )}
                </motion.g>
              )
            })}
            <text x="64" y="180" fontSize="10" fill="#948B77" fontFamily="IBM Plex Mono, monospace">数据回流</text>
          </svg>

          {/* 节点层 */}
          {NODES.map((n, i) => {
            const def = AGENT_MAP[n.key]
            const rt = AGENT_RUNTIME_MAP[n.key]
            const taken = takeover[n.key]
            if (n.diamond) {
              /* 守衡：菱形人工授权点 */
              return (
                <motion.div
                  key={n.key}
                  initial={{ opacity: 0, scale: 0 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.1 + i * 0.06, type: 'spring', stiffness: 300, damping: 20 }}
                  className="absolute flex w-[120px] flex-col items-center"
                  style={{ left: n.x - 60, top: n.y - 46 }}
                >
                  <button
                    type="button"
                    onClick={() => handleNodeClick(n.key)}
                    onPointerMove={nodeTooltip(n.key)}
                    onPointerLeave={() => setTooltip(null)}
                    className="relative cursor-pointer transition-transform duration-fast hover:scale-105"
                  >
                    <span
                      className={cn(
                        'flex h-[62px] w-[62px] rotate-45 items-center justify-center rounded-lg border-2 bg-white shadow-card',
                        taken ? 'border-amber-500 bg-amber-50' : 'border-amber-500',
                      )}
                    >
                      <span className="flex -rotate-45 flex-col items-center gap-0.5">
                        <span
                          className="flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-medium text-white"
                          style={{ backgroundColor: def.color }}
                        >
                          {def.char}
                        </span>
                        <span className="text-[11px] font-medium leading-none text-sand-800">{def.codename}</span>
                      </span>
                    </span>
                    {pendingCount > 0 && (
                      <span className="absolute -right-7 -top-2 rounded-full bg-amber-500 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-pine-950 shadow-card">
                        {pendingCount} 待审
                      </span>
                    )}
                  </button>
                  <span className="mt-2.5 text-caption font-medium text-amber-600">人工授权点</span>
                  <span className="font-mono text-[10px] text-sand-500">今日 {rt.today} 次</span>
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
              >
                <button
                  type="button"
                  onClick={() => handleNodeClick(n.key)}
                  onPointerMove={nodeTooltip(n.key)}
                  onPointerLeave={() => setTooltip(null)}
                  className="relative flex h-16 w-[88px] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 bg-white shadow-card transition-transform duration-fast hover:scale-105"
                  style={{
                    borderColor: def.color,
                    backgroundColor: activeSources.has(n.key) ? `${def.color}1A` : '#ffffff',
                  }}
                >
                  <span
                    className="flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-medium text-white"
                    style={{ backgroundColor: def.color }}
                  >
                    {def.char}
                  </span>
                  <span className="text-caption font-medium leading-none text-sand-800">{def.codename}</span>
                  {taken && (
                    <span className="absolute -top-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-amber-500 px-1.5 py-px text-[9px] font-semibold leading-tight text-pine-950">
                      已接管
                    </span>
                  )}
                </button>
                <p className="mt-1 text-right font-mono text-[10px] text-sand-500">今日 {rt.today} 次</p>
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
              const rt = AGENT_RUNTIME_MAP[tooltip.key]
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
                      <p className="text-body-sm font-semibold leading-tight">{def.codename} · {def.name}</p>
                      <p className="truncate text-caption text-pine-200">{def.duty}</p>
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-1 border-t border-white/10 pt-2 text-center">
                    <div><p className="font-mono text-[13px] font-medium">{rt.today}</p><p className="text-[10px] text-pine-200">今日任务</p></div>
                    <div><p className="font-mono text-[13px] font-medium">{rt.successRate}%</p><p className="text-[10px] text-pine-200">成功率</p></div>
                    <div><p className="font-mono text-[13px] font-medium">{rt.avgDuration}s</p><p className="text-[10px] text-pine-200">平均耗时</p></div>
                  </div>
                  <p className="mt-1.5 text-[11px] text-amber-300">点击查看详情与提示词配置</p>
                </>
              )
            })()}
          </div>
        )}
      </div>
    </section>
  )
}
