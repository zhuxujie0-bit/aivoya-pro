import { memo } from 'react'
import { motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { Handshake, MessageCircle, Radar, RefreshCw, Send, ShieldCheck } from 'lucide-react'
import { DemoBadge, useCountUp } from '@/components/shared'
import { fmtNum } from '@/data/mock'

/* ============================== 环形循环图 ============================== */

interface LoopNode {
  label: string
  icon: LucideIcon
  color: string
}

const NODES: readonly LoopNode[] = [
  { label: '发现', icon: Radar, color: '#D98E2B' },
  { label: '验证', icon: ShieldCheck, color: '#7AAE97' },
  { label: '触达', icon: Send, color: '#3D9A63' },
  { label: '回复', icon: MessageCircle, color: '#2B6C9C' },
  { label: '成交', icon: Handshake, color: '#BE4A38' },
  { label: '归因优化', icon: RefreshCw, color: '#E4A94F' },
]

const CX = 160
const CY = 160
const R = 106

function nodePos(i: number): { x: number; y: number } {
  const rad = ((-90 + i * 60) * Math.PI) / 180
  return { x: CX + R * Math.cos(rad), y: CY + R * Math.sin(rad) }
}

/** 中心呼吸 mark（4s，隔离为 memo 微组件，避免父级重渲染重置动画） */
const BreathingMark = memo(function BreathingMark() {
  return (
    <motion.g
      animate={{ scale: [1, 1.06, 1] }}
      transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
      style={{ transformOrigin: `${CX}px ${CY}px` }}
    >
      <image href="./logo-light.svg" x={CX - 14} y={CY - 22} width={28} height={28} />
      <text x={CX} y={CY + 24} textAnchor="middle" fontSize={11} fill="#7AAE97">
        数据回流
      </text>
    </motion.g>
  )
})

/** 环形循环图（analytics.md §6：6 节点圆环 + 双 dash 弧线反向流动） */
function LoopRing() {
  return (
    <motion.div
      initial={{ opacity: 0, rotate: -8 }}
      whileInView={{ opacity: 1, rotate: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
      className="mx-auto w-full max-w-[320px]"
    >
      <svg viewBox="0 0 320 320" className="block h-auto w-full" role="img" aria-label="数据回流循环图">
        {/* 基环 */}
        <circle cx={CX} cy={CY} r={R} fill="none" stroke="#12332A" strokeWidth={1.5} />
        {/* 两条 dash 弧线反向流动（3s 线性循环） */}
        <circle
          cx={CX} cy={CY} r={R} fill="none" stroke="#D98E2B" strokeWidth={1.5}
          strokeDasharray="6 6" className="animate-dash" style={{ animationDuration: '3s' }} opacity={0.85}
        />
        <circle
          cx={CX} cy={CY} r={R - 13} fill="none" stroke="#4A8A70" strokeWidth={1.5}
          strokeDasharray="6 6" className="animate-dash"
          style={{ animationDuration: '3s', animationDirection: 'reverse' }} opacity={0.7}
        />

        <BreathingMark />

        {/* 6 节点 */}
        {NODES.map((n, i) => {
          const { x, y } = nodePos(i)
          const Icon = n.icon
          return (
            <motion.g
              key={n.label}
              initial={{ opacity: 0, scale: 0 }}
              whileInView={{ opacity: 1, scale: 1 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.35, delay: 0.3 + i * 0.1, ease: [0.34, 1.56, 0.64, 1] }}
              style={{ transformOrigin: `${x}px ${y}px` }}
            >
              <circle cx={x} cy={y} r={25} fill="#0C2620" stroke="#1B4638" strokeWidth={1} />
              <Icon x={x - 9} y={y - 9} width={18} height={18} color={n.color} />
              <text x={x} y={y + 38} textAnchor="middle" fontSize={11} fill="#C9D8CE">
                {n.label}
              </text>
            </motion.g>
          )
        })}
      </svg>
    </motion.div>
  )
}

/* ============================== 左侧数据统计 ============================== */

interface DarkStatProps {
  label: string
  value: number
  decimals?: number
  prefix?: string
  suffix?: string
}

function DarkStat({ label, value, decimals = 0, prefix = '', suffix = '' }: DarkStatProps) {
  const { ref, value: current } = useCountUp<HTMLDivElement>(value, { duration: 800, decimals })
  const num = Math.round(current * 10 ** decimals) / 10 ** decimals
  return (
    <div ref={ref}>
      <p className="font-display text-data-md text-[#E9F0EA]">
        {prefix}
        {decimals > 0 ? num.toFixed(decimals) : fmtNum(num)}
        {suffix}
      </p>
      <p className="mt-0.5 text-caption text-[#7AAE97]">{label}</p>
    </div>
  )
}

const ITERATIONS: readonly { v: string; text: string }[] = [
  { v: 'v3.2', text: '回复模板权重更新' },
  { v: 'v3.1', text: '德国市场关键词扩充' },
  { v: 'v3.0', text: '评分模型上线' },
]

/** 数据回流正循环收官大卡（analytics.md §6：pine-950 深底，左 5 文案 / 右 6 循环图） */
export function LoopCard() {
  return (
    <section className="relative overflow-hidden rounded-xl bg-pine-950 p-6 md:p-10">
      {/* 极克制的深色层次光晕 */}
      <div
        className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full opacity-40"
        style={{ background: 'radial-gradient(circle, rgba(38,89,71,0.5) 0%, transparent 70%)' }}
      />
      <div className="relative grid grid-cols-1 items-center gap-10 lg:grid-cols-11">
        {/* 左：文案 + 数据 */}
        <div className="lg:col-span-5">
          <div className="flex items-center gap-2">
            <p className="text-micro-upper text-amber-400">Self-Improving Loop</p>
            <DemoBadge />
          </div>
          <h2 className="mt-2 text-h2 text-[#F2F7F4]">越用越准的增长飞轮</h2>
          <p className="mt-3 max-w-[440px] text-body-sm leading-relaxed text-[#9DB3A6]">
            每一次打开、点击、回复、询盘、成交都会反向归因到客户、渠道、内容与价值点，驱动 8 类 Agent 持续优化策略。
          </p>
          <div className="mt-6 flex flex-wrap gap-8">
            <DarkStat label="本月回流事件（条）" value={8214} />
            <DarkStat label="模型迭代（次）" value={2} />
            <DarkStat label="回复率提升" value={2.1} decimals={1} prefix="+" suffix="pt" />
          </div>
        </div>

        {/* 右：环形循环图 + 迭代记录 chips */}
        <div className="lg:col-span-6">
          <LoopRing />
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {ITERATIONS.map((it, i) => (
              <motion.span
                key={it.v}
                initial={{ opacity: 0, y: 8 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.3, delay: 0.4 + i * 0.08 }}
                className="inline-flex items-center gap-1.5 rounded-full border border-pine-700 bg-pine-900 px-3 py-1"
              >
                <span className="font-mono text-caption font-medium text-amber-400">{it.v}</span>
                <span className="text-caption text-[#C9D8CE]">{it.text}</span>
              </motion.span>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
