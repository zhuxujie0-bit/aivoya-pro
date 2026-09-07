import { describe, expect, it } from 'vitest'

import {
  computeWeightedProgress,
  currentPhase,
  PHASES,
  type GenerationCheckpoint,
} from './generation-progress'

const ALL_STEPS = [
  'EVIDENCE',
  'IMAGE_GENERATION',
  'REGIONAL_COPY_ZH_CN',
  'REGIONAL_COPY_EN_US',
  'BROCHURE_SPEC_ZH_CN',
  'BROCHURE_SPEC_EN_US',
  'HTML_ZH_CN',
  'HTML_EN_US',
  'PDF_ZH_CN',
  'PDF_EN_US',
  'MANIFEST',
] as const

function checkpoints(overrides: Partial<Record<(typeof ALL_STEPS)[number], string>>): GenerationCheckpoint[] {
  return ALL_STEPS.map((step) => ({ step, status: overrides[step] ?? 'PENDING' }))
}

describe('PHASES', () => {
  it('sums the six phase weights to 100', () => {
    expect(PHASES.reduce((total, phase) => total + phase.weight, 0)).toBe(100)
  })
})

describe('computeWeightedProgress', () => {
  it('is 0 when every checkpoint is PENDING', () => {
    expect(computeWeightedProgress(checkpoints({}))).toBe(0)
  })

  it('counts a SUCCEEDED EVIDENCE checkpoint as its full 15-weight share', () => {
    expect(computeWeightedProgress(checkpoints({ EVIDENCE: 'SUCCEEDED' }))).toBe(15)
  })

  it('adds a half-weight contribution while IMAGE_GENERATION is RUNNING', () => {
    expect(computeWeightedProgress(checkpoints({
      EVIDENCE: 'SUCCEEDED',
      IMAGE_GENERATION: 'RUNNING',
    }))).toBe(30)
  })

  it('treats WAITING_PROVIDER the same as RUNNING (half weight)', () => {
    expect(computeWeightedProgress(checkpoints({
      EVIDENCE: 'SUCCEEDED',
      IMAGE_GENERATION: 'WAITING_PROVIDER',
    }))).toBe(30)
  })

  it('is 100 when every checkpoint is SUCCEEDED', () => {
    const all: Record<string, string> = {}
    for (const step of ALL_STEPS) all[step] = 'SUCCEEDED'
    expect(computeWeightedProgress(checkpoints(all))).toBe(100)
  })

  it('splits a multi-step phase weight evenly and only credits the SUCCEEDED step', () => {
    // REGIONAL_COPY phase weight 15 across 2 steps = 7.5 each; one SUCCEEDED rounds to 8 total
    // when nothing else contributes.
    expect(computeWeightedProgress(checkpoints({ REGIONAL_COPY_ZH_CN: 'SUCCEEDED' }))).toBe(8)
  })

  it('ignores unknown/future step names entirely', () => {
    const withUnknown: GenerationCheckpoint[] = [
      ...checkpoints({ EVIDENCE: 'SUCCEEDED' }),
      { step: 'SOME_FUTURE_STEP', status: 'SUCCEEDED' },
    ]
    expect(computeWeightedProgress(withUnknown)).toBe(15)
  })

  it('tolerates a shuffled/incomplete checkpoint list (missing steps default to PENDING)', () => {
    const shuffledPartial: GenerationCheckpoint[] = [
      { step: 'IMAGE_GENERATION', status: 'SUCCEEDED' },
      { step: 'EVIDENCE', status: 'SUCCEEDED' },
    ]
    expect(computeWeightedProgress(shuffledPartial)).toBe(45)
  })
})

describe('currentPhase', () => {
  it('reports the EVIDENCE phase (with no failure) when everything is still PENDING', () => {
    const result = currentPhase(checkpoints({}))
    expect(result.phase?.id).toBe('EVIDENCE')
    expect(result.state).toBe('PENDING')
  })

  it('reports null (all done) when every checkpoint is SUCCEEDED', () => {
    const all: Record<string, string> = {}
    for (const step of ALL_STEPS) all[step] = 'SUCCEEDED'
    expect(currentPhase(checkpoints(all)).phase).toBeNull()
  })

  it('identifies a FAILED phase as the current phase instead of skipping past it', () => {
    const result = currentPhase(checkpoints({
      EVIDENCE: 'SUCCEEDED',
      IMAGE_GENERATION: 'FAILED',
    }))
    expect(result.phase?.id).toBe('IMAGE_GENERATION')
    expect(result.state).toBe('FAILED')
  })

  it('reports WAITING when a step in the current phase is WAITING_PROVIDER', () => {
    const result = currentPhase(checkpoints({
      EVIDENCE: 'SUCCEEDED',
      IMAGE_GENERATION: 'WAITING_PROVIDER',
    }))
    expect(result.phase?.id).toBe('IMAGE_GENERATION')
    expect(result.state).toBe('WAITING')
  })

  it('is order-independent given the same checkpoint set', () => {
    const inOrder = currentPhase(checkpoints({ EVIDENCE: 'SUCCEEDED', IMAGE_GENERATION: 'RUNNING' }))
    const shuffled = currentPhase([
      { step: 'MANIFEST', status: 'PENDING' },
      { step: 'IMAGE_GENERATION', status: 'RUNNING' },
      { step: 'EVIDENCE', status: 'SUCCEEDED' },
    ])
    expect(shuffled.phase?.id).toBe(inOrder.phase?.id)
    expect(shuffled.state).toBe(inOrder.state)
  })
})
