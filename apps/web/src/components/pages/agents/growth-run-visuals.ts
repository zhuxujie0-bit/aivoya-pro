import type { CSSProperties } from 'react'
import type { GrowthRunStepStatus } from '@/lib/products/client'
import { hexToRgba, mixHex } from '@/lib/utils'

/**
 * 编排画布 / Agent 卡片的「运行中辉光」视觉规格集中定义于此，
 * 避免 OrchestrationCanvas 与 AgentGrid 各写一套、颜色/节奏跑偏。
 *
 * 设计要点（对应铭哥的六条升级要求）：
 * - 呼吸只动亮度：所有 box-shadow 层的模糊/扩散半径固定不变，
 *   两个关键帧之间只切换 `--glow-*-lo` / `--glow-*-hi` 两组预算好的颜色透明度。
 * - 非对称呼吸：亮起快（~300ms）、暗下去慢（~1.7s），整体周期 2s，
 *   落在铭哥要求的 1.8-2.2s 区间；关键帧节奏见 tailwind.config.js 的
 *   `growth-node-glow`。
 * - 浅底对比：running 态的卡片底色主动压深（与 pine-900 混合），
 *   否则辉光在 sand/白底上会糊成一团脏影。
 * - 知音（红色 Agent）running 时把辉光的核心色往暖白偏，避免被读成
 *   "告警红"；failed 态则完全不发光，统一换成实心 danger 红边 + 静止，
 *   和"发光=在跑"做语义区隔。
 */

export const CARD_SHADOW = '0 1px 2px rgba(28,25,21,0.04), 0 1px 3px rgba(28,25,21,0.05)'
export const DANGER_COLOR = '#BE4A38'
const DEEP_BACKDROP = '#0C2620' // pine-900：running 节点压深底色的基准
const WARM_WHITE = '#F6D9A8' // 知音红 running 时的暖白偏移目标

/** running 态使用的核心辉光色：红色 Agent 往暖白偏，避免读成"告警"。 */
function glowBaseColor(agentColor: string): string {
  return agentColor.toUpperCase() === DANGER_COLOR ? mixHex(agentColor, WARM_WHITE, 0.45) : agentColor
}

export interface NodeGlowVars extends CSSProperties {
  '--glow-core-lo'?: string
  '--glow-core-hi'?: string
  '--glow-mid-lo'?: string
  '--glow-mid-hi'?: string
  '--glow-outer-lo'?: string
  '--glow-outer-hi'?: string
}

/**
 * 编排画布节点（矩形 / 守衡菱形）的内联样式：边框、底色、box-shadow 呼吸变量、
 * 状态切换的 transition。running→done 的"熄灭"依赖这里统一挂的
 * transition，配合外层把 `animate-growth-node-glow` 类摘掉即可自然过渡。
 */
export function canvasNodeStyle(agentColor: string, status: GrowthRunStepStatus): NodeGlowVars {
  const failed = status === 'failed'
  const running = status === 'running'
  const style: NodeGlowVars = {
    borderColor: failed ? DANGER_COLOR : agentColor,
    backgroundColor: running ? mixHex(DEEP_BACKDROP, agentColor, 0.22) : '#ffffff',
    boxShadow: CARD_SHADOW,
    transitionProperty: 'border-color, background-color, box-shadow, transform',
    transitionDuration: '360ms, 360ms, 360ms, 200ms',
    transitionTimingFunction: 'ease-out, ease-out, ease-out, ease-out',
  }
  if (running) {
    const base = glowBaseColor(agentColor)
    const core = mixHex(base, '#FFFFFF', 0.6)
    style['--glow-core-lo'] = hexToRgba(core, 0.5)
    style['--glow-core-hi'] = hexToRgba(core, 0.95)
    style['--glow-mid-lo'] = hexToRgba(base, 0.26)
    style['--glow-mid-hi'] = hexToRgba(base, 0.62)
    style['--glow-outer-lo'] = hexToRgba(base, 0.1)
    style['--glow-outer-hi'] = hexToRgba(base, 0.3)
  }
  return style
}

/** AgentGrid 卡片：白底网格，压深整卡会牵连一堆内部文字对比度，
 * 改用更饱和的实边 + 轻微底色提示 + 外部柔光（在卡片间的 sand-50 缝隙里可见）。 */
export function gridCardStyle(agentColor: string, running: boolean): NodeGlowVars {
  const style: NodeGlowVars = {
    borderColor: running ? agentColor : undefined,
    backgroundColor: running ? hexToRgba(agentColor, 0.05) : undefined,
    boxShadow: CARD_SHADOW,
    transitionProperty: 'border-color, background-color, box-shadow',
    transitionDuration: '360ms, 360ms, 360ms',
    transitionTimingFunction: 'ease-out, ease-out, ease-out',
  }
  if (running) {
    const base = glowBaseColor(agentColor)
    const core = mixHex(base, '#FFFFFF', 0.6)
    style['--glow-core-lo'] = hexToRgba(core, 0.6)
    style['--glow-core-hi'] = hexToRgba(core, 1)
    style['--glow-mid-lo'] = hexToRgba(base, 0.22)
    style['--glow-mid-hi'] = hexToRgba(base, 0.5)
    style['--glow-outer-lo'] = hexToRgba(base, 0.08)
    style['--glow-outer-hi'] = hexToRgba(base, 0.22)
  }
  return style
}

/** running 节点在深底上需要浅色文字，其余状态维持原本的深色文字。 */
export function nodeTextClassName(status: GrowthRunStepStatus): string {
  return status === 'running' ? 'text-sand-50' : 'text-sand-800'
}

export type EdgeTier = 'idle' | 'passed' | 'active'

/**
 * 连线三态：已流过（下游已 done，静态实色）/ 当前活跃（上游 done、下游
 * running，明亮流动 + glow）/ 未到达（含固定归类为"未到达"的回流虚线
 * e8，因为它背后还没实现），不再八条一视同仁。
 */
export function edgeTier(fromStatus: GrowthRunStepStatus, toStatus: GrowthRunStepStatus, dashed: boolean): EdgeTier {
  if (dashed) return 'idle'
  if (fromStatus === 'done' && toStatus === 'running') return 'active'
  if (fromStatus === 'done') return 'passed'
  return 'idle'
}
