import { describe, expect, it, vi } from 'vitest'

import {
  AgentRunReflectionCoordinator,
  evaluateReflectionEligibility,
} from './agent-run-reflection.js'

describe('Agent Run Reflection', () => {
  const eventRef = 'system-event:11111111-1111-4111-8111-111111111111'
  it('does not invoke the generator for an ordinary successful FINAL Run', async () => {
    const generator = { generate: vi.fn() }
    const coordinator = new AgentRunReflectionCoordinator(generator)
    const result = await coordinator.reflect({
      run: run('SUCCEEDED', 'SUCCESS'), summary: summary('FINAL', false), signals: {},
    })

    expect(result).toEqual({ status: 'NOT_ELIGIBLE', eligibilityCode: 'ORDINARY_SUCCESS' })
    expect(generator.generate).not.toHaveBeenCalled()
  })

  it.each([
    ['FAILED', 'FAILURE', {}, 'IMPORTANT_FAILURE'],
    ['BLOCKED', 'UNKNOWN', {}, 'IMPORTANT_FAILURE'],
    ['SUCCEEDED', 'PARTIAL', {}, 'PARTIAL_OUTCOME'],
    ['SUCCEEDED', 'SUCCESS', { humanCorrection: true, majorEventRef: eventRef }, 'HUMAN_CORRECTION'],
  ] as const)('admits %s/%s with deterministic signal %j', async (
    status, outcome, signals, eligibilityCode,
  ) => {
    const generator = { generate: vi.fn(async () => [{
      candidateKey: 'lesson-1', admissionRuleId: 'run-reflection', scope: 'AGENT',
      reason: eligibilityCode, transferableGuidance: 'Always verify the current product Evidence.',
      importance: 90, evidenceRefs: ['run-summary:summary-1'], metadata: {},
    }]) }
    const result = await new AgentRunReflectionCoordinator(generator).reflect({
      run: run(status, outcome), summary: summary('FINAL', false), signals,
    })

    expect(result).toMatchObject({ status: 'COMPLETED', eligibilityCode, candidates: [{
      candidateKey: 'lesson-1',
    }] })
    expect(generator.generate).toHaveBeenCalledOnce()
  })

  it('rejects ordinary PHASE summaries and admits only an explicitly major phase with provenance', () => {
    expect(evaluateReflectionEligibility({
      run: run('RUNNING', null), summary: summary('PHASE', false), signals: {},
    })).toEqual({ eligible: false, code: 'PHASE_NOT_MAJOR' })
    expect(evaluateReflectionEligibility({
      run: run('RUNNING', null), summary: summary('PHASE', true),
      signals: { majorEventRef: eventRef },
    })).toEqual({ eligible: true, code: 'MAJOR_PHASE_EVENT' })
    expect(evaluateReflectionEligibility({
      run: run('RUNNING', null), summary: summary('PHASE', true), signals: {},
    })).toEqual({ eligible: false, code: 'MAJOR_EVENT_PROVENANCE_REQUIRED' })
  })

  it('requires Event or Outcome provenance for explicit FINAL eligibility signals', () => {
    expect(evaluateReflectionEligibility({
      run: run('SUCCEEDED', 'SUCCESS'), summary: summary('FINAL', false),
      signals: { humanCorrection: true },
    })).toEqual({ eligible: false, code: 'SIGNAL_PROVENANCE_REQUIRED' })
  })
})

function run(status: string, businessOutcome: string | null) {
  return { id: 'run-1', status, businessOutcome }
}

function summary(kind: 'PHASE' | 'FINAL', majorEvent: boolean) {
  return { id: 'summary-1', kind, majorEvent, contentHash: 'a'.repeat(64) }
}
