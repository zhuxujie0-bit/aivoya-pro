import { useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  BadgeCheck, Linkedin, Mail, MessageCircle, Radar, Upload, Users, Wrench, Zap,
} from 'lucide-react'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'

/* ============================== 归因流数据（analytics.md §4：本月 6 笔成交） ============================== */

interface FlowNode {
  id: string
  label: string
  value: number
  icon: LucideIcon
  iconColor: string
}

interface Flow {
  from: string
  to: string
  value: number
  tip: string
}

const SOURCES: readonly FlowNode[] = [
  { id: 'search', label: '搜索发现', value: 4, icon: Radar, iconColor: '#6E6656' },
  { id: 'import', label: '导入', value: 1, icon: Upload, iconColor: '#6E6656' },
  { id: 'referral', label: '转介绍', value: 1, icon: Users, iconColor: '#6E6656' },
]

const CHANNEL_NODES: readonly FlowNode[] = [
  { id: 'email', label: 'Email', value: 3, icon: Mail, iconColor: '#265947' },
  { id: 'linkedin', label: 'LinkedIn', value: 2, icon: Linkedin, iconColor: '#2B6C9C' },
  { id: 'whatsapp', label: 'WhatsApp', value: 1, icon: MessageCircle, iconColor: '#3D9A63' },
]

const VALUE_NODES: readonly FlowNode[] = [
  { id: 'iatf', label: 'IATF16949 认证', value: 3, icon: BadgeCheck, iconColor: '#B96A14' },
  { id: 'machining', label: '免机加工精度', value: 2, icon: Wrench, iconColor: '#B96A14' },
  { id: 'sample', label: '48h 打样', value: 1, icon: Zap, iconColor: '#B96A14' },
]

/** 流带（数值与节点合计一致；tip 为 hover 口径说明） */
const FLOWS1: readonly Flow[] = [
  { from: 'search', to: 'email', value: 2, tip: '搜索发现 → Email → IATF16949：2 笔 $214,000' },
  { from: 'search', to: 'linkedin', value: 1, tip: '搜索发现 → LinkedIn → IATF16949：1 笔' },
  { from: 'search', to: 'whatsapp', value: 1, tip: '搜索发现 → WhatsApp → 免机加工精度：1 笔' },
  { from: 'import', to: 'email', value: 1, tip: '导入 → Email → 免机加工精度：1 笔' },
  { from: 'referral', to: 'linkedin', value: 1, tip: '转介绍 → LinkedIn → 48h 打样：1 笔' },
]

const FLOWS2: readonly Flow[] = [
  { from: 'email', to: 'iatf', value: 2, tip: '搜索发现 → Email → IATF16949：2 笔 $214,000' },
  { from: 'email', to: 'machining', value: 1, tip: '导入 → Email → 免机加工精度：1 笔' },
  { from: 'linkedin', to: 'iatf', value: 1, tip: '搜索发现 → LinkedIn → IATF16949：1 笔' },
  { from: 'linkedin', to: 'sample', value: 1, tip: '转介绍 → LinkedIn → 48h 打样：1 笔' },
  { from: 'whatsapp', to: 'machining', value: 1, tip: '搜索发现 → WhatsApp → 免机加工精度：1 笔' },
]

/* ============================== 布局计算 ============================== */

const VW = 640
const VH = 320
const UNIT = 34
const GAP = 14
const NODE_W = 128
const COL_X = [26, 256, 486] as const
const START_Y = (VH - (6 * UNIT + 2 * GAP)) / 2

interface LaidNode extends FlowNode {
  x: number
  y: number
  h: number
}

function layoutColumn(nodes: readonly FlowNode[], x: number): LaidNode[] {
  let y = START_Y
  return nodes.map((n) => {
    const h = n.value * UNIT
    const laid: LaidNode = { ...n, x, y, h }
    y += h + GAP
    return laid
  })
}

const LAID_SOURCES = layoutColumn(SOURCES, COL_X[0])
const LAID_CHANNELS = layoutColumn(CHANNEL_NODES, COL_X[1])
const LAID_VALUES = layoutColumn(VALUE_NODES, COL_X[2])

interface Band extends Flow {
  x1: number
  y1: number
  x2: number
  y2: number
  th: number
}

function computeBands(flows: readonly Flow[], fromNodes: LaidNode[], toNodes: LaidNode[]): Band[] {
  const fromOffsets: Record<string, number> = {}
  const toOffsets: Record<string, number> = {}
  return flows.map((f) => {
    const from = fromNodes.find((n) => n.id === f.from)
    const target = toNodes.find((n) => n.id === f.to)
    if (!from || !target) throw new Error(`bad flow ${f.from}->${f.to}`)
    const th = f.value * UNIT
    const fo = fromOffsets[f.from] ?? 0
    const to = toOffsets[f.to] ?? 0
    fromOffsets[f.from] = fo + th
    toOffsets[f.to] = to + th
    return {
      ...f,
      th,
      x1: from.x + NODE_W,
      y1: from.y + fo + th / 2,
      x2: target.x,
      y2: target.y + to + th / 2,
    }
  })
}

const BANDS: readonly Band[] = [
  ...computeBands(FLOWS1, LAID_SOURCES, LAID_CHANNELS),
  ...computeBands(FLOWS2, LAID_CHANNELS, LAID_VALUES),
]

function bandPath(b: Band): string {
  const dx = (b.x2 - b.x1) * 0.45
  return `M${b.x1},${b.y1} C${b.x1 + dx},${b.y1} ${b.x2 - dx},${b.y2} ${b.x2},${b.y2}`
}

/* ============================== 组件 ============================== */

const COLUMNS: readonly { title: string; nodes: LaidNode[] }[] = [
  { title: '来源', nodes: LAID_SOURCES },
  { title: '渠道', nodes: LAID_CHANNELS },
  { title: '价值点', nodes: LAID_VALUES },
]

/**
 * 成交归因流（analytics.md §4）：三段式流向图（来源 → 渠道 → 价值点），
 * SVG 流带（宽按量分，pine-300 → amber-300 渐变），hover 提亮 + tooltip。
 */
export function AttributionFlow() {
  const [active, setActive] = useState<number | null>(null)
  const [tipPos, setTipPos] = useState<{ x: number; y: number } | null>(null)

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${VW} ${VH}`}
        className="block h-auto w-full"
        role="img"
        aria-label="成交归因流"
        onMouseLeave={() => {
          setActive(null)
          setTipPos(null)
        }}
      >
        <defs>
          <linearGradient id="attrFlowGrad" gradientUnits="userSpaceOnUse" x1={COL_X[0]} y1={0} x2={COL_X[2] + NODE_W} y2={0}>
            <stop offset="0%" stopColor="#7AAE97" stopOpacity={0.55} />
            <stop offset="100%" stopColor="#EFC27E" stopOpacity={0.65} />
          </linearGradient>
        </defs>

        {/* 列标题 */}
        {COLUMNS.map((col, i) => (
          <text
            key={col.title}
            x={COL_X[i] + NODE_W / 2}
            y={26}
            textAnchor="middle"
            fontSize={11}
            fill="#948B77"
            fontWeight={500}
          >
            {col.title}
          </text>
        ))}

        {/* 流带 */}
        {BANDS.map((b, i) => (
          <motion.path
            key={`${b.from}-${b.to}`}
            d={bandPath(b)}
            fill="none"
            stroke="url(#attrFlowGrad)"
            strokeWidth={b.th}
            strokeLinecap="butt"
            className="cursor-pointer transition-opacity duration-fast"
            opacity={active === null ? 0.85 : active === i ? 1 : 0.25}
            initial={{ pathLength: 0 }}
            whileInView={{ pathLength: 1 }}
            viewport={{ once: true, amount: 0.3 }}
            transition={{ duration: 1.2, delay: 0.2 + i * 0.12, ease: [0.16, 1, 0.3, 1] }}
            onMouseEnter={(e) => {
              setActive(i)
              const rect = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect()
              setTipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top })
            }}
            onMouseMove={(e) => {
              const rect = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect()
              setTipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top })
            }}
            onMouseLeave={() => {
              setActive(null)
              setTipPos(null)
            }}
          />
        ))}

        {/* 节点 chips */}
        {COLUMNS.flatMap((col) =>
          col.nodes.map((n, ni) => {
            const Icon = n.icon
            return (
              <motion.g
                key={n.id}
                initial={{ opacity: 0, scale: 0.85 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true, amount: 0.4 }}
                transition={{ duration: 0.35, delay: ni * 0.06, ease: [0.34, 1.56, 0.64, 1] }}
                style={{ transformOrigin: `${n.x + NODE_W / 2}px ${n.y + n.h / 2}px` }}
              >
                <rect
                  x={n.x}
                  y={n.y}
                  width={NODE_W}
                  height={n.h}
                  rx={8}
                  fill="#ffffff"
                  stroke="#E8E3D6"
                  strokeWidth={1}
                />
                <Icon x={n.x + 10} y={n.y + n.h / 2 - 6.5} width={13} height={13} color={n.iconColor} />
                <text
                  x={n.x + NODE_W / 2 + 5}
                  y={n.y + n.h / 2 - 1}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={500}
                  fill="#2E2A23"
                >
                  {n.label}
                </text>
                <text
                  x={n.x + NODE_W / 2 + 5}
                  y={n.y + n.h / 2 + 13}
                  textAnchor="middle"
                  fontSize={10}
                  fill="#948B77"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {n.value} 笔
                </text>
              </motion.g>
            )
          }),
        )}
      </svg>

      {/* 悬浮 tooltip */}
      {active !== null && tipPos && (
        <div
          className={cn(
            'pointer-events-none absolute z-10 max-w-[240px] rounded-lg bg-pine-950 px-2.5 py-1.5',
            'text-caption text-white shadow-raised',
          )}
          style={{ left: tipPos.x + 12, top: tipPos.y - 14 }}
        >
          {BANDS[active].tip}
        </div>
      )}

      <p className="mt-1 text-caption text-sand-500">
        本月 <span className="font-mono font-medium text-sand-700">6</span> 笔成交 · 金额{' '}
        <span className="font-mono font-medium text-sand-700">$486,000</span> · hover 流带查看路径明细
      </p>
    </div>
  )
}
