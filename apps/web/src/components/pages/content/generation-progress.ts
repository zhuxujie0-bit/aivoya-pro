/**
 * Pure computation layer for the node-level generation progress indicator (GenerationProgress.tsx).
 * Kept dependency-free from the checkpoint step/status enums in @aivoya/contracts and
 * lib/content-assets/client.ts on purpose: this module only cares about the string values it
 * recognizes and silently ignores anything else, so it stays robust to unknown/future steps
 * without importing extra types.
 */

export interface GenerationCheckpoint {
  readonly step: string
  readonly status: string
}

export type PhaseId =
  | 'EVIDENCE'
  | 'IMAGE_GENERATION'
  | 'REGIONAL_COPY'
  | 'LAYOUT'
  | 'PDF'
  | 'MANIFEST'

export interface PhaseDefinition {
  readonly id: PhaseId
  /** User-facing Chinese phase name. */
  readonly label: string
  /** Share of the overall 0-100 progress this phase represents. All weights sum to 100. */
  readonly weight: number
  /** Underlying checkpoint steps this phase is derived from, in the backend's fixed order. */
  readonly steps: readonly string[]
  /** One-line description of what is happening while this phase is the active one. */
  readonly description: string
}

/**
 * 11 backend checkpoint steps regrouped into 6 user-readable phases, weighted by real observed
 * duration share (IMAGE_GENERATION is the heaviest at 30). Weights sum to 100.
 */
export const PHASES: readonly PhaseDefinition[] = [
  {
    id: 'EVIDENCE',
    label: '读取资料与识别产品',
    weight: 15,
    steps: ['EVIDENCE'],
    description: '正在读取产品资料，识别关键信息…',
  },
  {
    id: 'IMAGE_GENERATION',
    label: '生成产品图',
    weight: 30,
    steps: ['IMAGE_GENERATION'],
    description: '正在调用图像模型生成多角度产品图…',
  },
  {
    id: 'REGIONAL_COPY',
    label: '撰写双语文案',
    weight: 15,
    steps: ['REGIONAL_COPY_ZH_CN', 'REGIONAL_COPY_EN_US'],
    description: '正在撰写中英文产品文案…',
  },
  {
    id: 'LAYOUT',
    label: '排版设计',
    weight: 20,
    steps: ['BROCHURE_SPEC_ZH_CN', 'BROCHURE_SPEC_EN_US', 'HTML_ZH_CN', 'HTML_EN_US'],
    description: '正在设计版式与页面布局…',
  },
  {
    id: 'PDF',
    label: '渲染 PDF',
    weight: 15,
    steps: ['PDF_ZH_CN', 'PDF_EN_US'],
    description: '正在渲染中英文 PDF 文件…',
  },
  {
    id: 'MANIFEST',
    label: '打包交付',
    weight: 5,
    steps: ['MANIFEST'],
    description: '正在打包并生成交付清单…',
  },
] as const

export type PhaseRenderState = 'DONE' | 'ACTIVE' | 'WAITING' | 'FAILED' | 'PENDING'

export interface PhaseState {
  readonly phase: PhaseDefinition
  readonly state: PhaseRenderState
}

export interface CurrentPhaseInfo {
  /** The first phase that is not yet fully SUCCEEDED. `null` means every phase is done. */
  readonly phase: PhaseDefinition | null
  readonly state: PhaseRenderState
}

/**
 * Weighted 0-100 progress. Each phase's weight is split evenly across its own steps (fixed
 * denominator — the phase's step count — not how many of those steps happen to be present in
 * `checkpoints`). A step contributes its full per-step share when SUCCEEDED, half when
 * RUNNING/WAITING_PROVIDER, and nothing for PENDING, FAILED, SUBMISSION_UNKNOWN, or when the step
 * is missing from `checkpoints` entirely. Steps in `checkpoints` that aren't part of any phase
 * (unknown/future steps) are ignored. Result is rounded to the nearest integer.
 */
export function computeWeightedProgress(checkpoints: readonly GenerationCheckpoint[]): number {
  const statusByStep = buildStatusMap(checkpoints)
  let total = 0
  for (const phase of PHASES) {
    const perStepWeight = phase.weight / phase.steps.length
    for (const step of phase.steps) {
      const status = statusByStep.get(step) ?? 'PENDING'
      if (status === 'SUCCEEDED') total += perStepWeight
      else if (status === 'RUNNING' || status === 'WAITING_PROVIDER' || status === 'SUBMISSION_UNKNOWN') total += perStepWeight / 2
    }
  }
  return Math.round(total)
}

/** Per-phase render state for the 6-step progress bar, in fixed PHASES order. */
export function computePhaseStates(checkpoints: readonly GenerationCheckpoint[]): readonly PhaseState[] {
  const statusByStep = buildStatusMap(checkpoints)
  return PHASES.map((phase) => {
    const statuses = phase.steps.map((step) => statusByStep.get(step) ?? 'PENDING')
    return { phase, state: phaseRenderState(statuses) }
  })
}

/** The first not-yet-complete phase (what the headline "current phase" label should show). */
export function currentPhase(checkpoints: readonly GenerationCheckpoint[]): CurrentPhaseInfo {
  const states = computePhaseStates(checkpoints)
  const active = states.find(({ state }) => state !== 'DONE')
  return active ? { phase: active.phase, state: active.state } : { phase: null, state: 'DONE' }
}

function phaseRenderState(statuses: readonly string[]): PhaseRenderState {
  if (statuses.every((status) => status === 'SUCCEEDED')) return 'DONE'
  if (statuses.some((status) => status === 'FAILED')) return 'FAILED'
  if (statuses.some((status) => status === 'WAITING_PROVIDER' || status === 'SUBMISSION_UNKNOWN')) return 'WAITING'
  if (statuses.some((status) => status === 'RUNNING')) return 'ACTIVE'
  return 'PENDING'
}

function buildStatusMap(checkpoints: readonly GenerationCheckpoint[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const { step, status } of checkpoints) map.set(step, status)
  return map
}
