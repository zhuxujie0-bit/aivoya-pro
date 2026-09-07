import type { CSSProperties } from 'react'
import type { GrowthRunStepStatus } from '@/lib/products/client'
import { hexToRgba, mixHex } from '@/lib/utils'

/**
 * 编排画布「运行中辉光」视觉规格集中定义于此。
 *
 * 铭哥验收后的重定参数（第二轮，优先于更早的六条升级）：
 * - 5s 呼吸周期（12 次/分钟，落在静息呼吸区间，远离 0.4-0.8Hz 的告警闪烁频段），
 *   吸呼比不对称：亮起 ~2s、暗下 ~3s（呼气更长，副交感感更强），
 *   缓动统一用 `ease-in-out`，不再用带 overshoot 的弹性曲线——那是"脉冲"
 *   语汇，不是"呼吸"语汇。
 * - 亮度大幅收敛：两层阴影（锐边高光 + 一层小半径柔光，blur ≤ 8px /
 *   spread ≤ 2px），不再要三层里那个 24px/8px 的大外圈光晕。alpha 峰值
 *   压低（核心 ≤0.55、柔光 ≤0.35），谷值约为峰值一半，明暗差是"轻微
 *   起伏"而不是"明灭"。
 * - **不再压深 running 节点底色**——铭哥要保留节点原本配色的识别度，
 *   压深会改变识别色，所以背景永远是白色，文字也不再切浅色。
 * - 知音（红色 Agent）running 时仍把辉光核心色往暖白偏，避免被读成
 *   "告警红"；failed 态仍然完全不发光，统一实心 danger 红边 + 静止——
 *   这两条语义处理铭哥确认是对的，予以保留。
 */

export const CARD_SHADOW = '0 1px 2px rgba(28,25,21,0.04), 0 1px 3px rgba(28,25,21,0.05)'
export const DANGER_COLOR = '#BE4A38'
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
}

/**
 * 编排画布节点（矩形 / 守衡菱形）的内联样式：边框、白底、box-shadow 呼吸变量、
 * 状态切换的 transition。running→done 的"熄灭"依赖这里统一挂的
 * transition，配合外层把 `animate-growth-node-glow` 类摘掉即可自然过渡。
 */
export function canvasNodeStyle(agentColor: string, status: GrowthRunStepStatus): NodeGlowVars {
  const failed = status === 'failed'
  const running = status === 'running'
  const style: NodeGlowVars = {
    borderColor: failed ? DANGER_COLOR : agentColor,
    backgroundColor: '#ffffff',
    boxShadow: CARD_SHADOW,
    transitionProperty: 'border-color, background-color, box-shadow, transform',
    transitionDuration: '360ms, 360ms, 360ms, 200ms',
    transitionTimingFunction: 'ease-out, ease-out, ease-out, ease-out',
  }
  if (running) {
    const base = glowBaseColor(agentColor)
    const core = mixHex(base, '#FFFFFF', 0.6)
    style['--glow-core-hi'] = hexToRgba(core, 0.55)
    style['--glow-core-lo'] = hexToRgba(core, 0.26)
    style['--glow-mid-hi'] = hexToRgba(base, 0.35)
    style['--glow-mid-lo'] = hexToRgba(base, 0.17)
  }
  return style
}

/**
 * AgentGrid 卡片：铭哥明确要求"下方模块保持不动，只需要状态数字持续显示"，
 * 所以这里只给 running 状态一个静态的实边框 + 极浅底色提示，不带任何动效。
 */
export function gridCardRunningStyle(agentColor: string): CSSProperties {
  return {
    borderColor: agentColor,
    backgroundColor: hexToRgba(agentColor, 0.05),
    boxShadow: CARD_SHADOW,
  }
}

export type EdgeTier = 'idle' | 'passed' | 'active'

/**
 * 连线三态：已流过（下游已 done，静态实色）/ 当前活跃（上游 done、下游
 * running，明亮流动 + glow）/ 未到达（含固定归类为"未到达"的回流虚线
 * e8，因为它背后还没实现），不再八条一视同仁。判定逻辑本身铭哥没有要求改，
 * 维持不变。
 */
export function edgeTier(fromStatus: GrowthRunStepStatus, toStatus: GrowthRunStepStatus, dashed: boolean): EdgeTier {
  if (dashed) return 'idle'
  if (fromStatus === 'done' && toStatus === 'running') return 'active'
  if (fromStatus === 'done') return 'passed'
  return 'idle'
}
