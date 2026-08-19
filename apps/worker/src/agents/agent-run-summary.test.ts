import { describe, expect, it } from 'vitest'

import { buildDeterministicRunSummary } from './agent-run-summary.js'

describe('deterministic Agent Run Summary', () => {
  it('builds a bounded FINAL summary from safe Journal fields and references', () => {
    const entries = Array.from({ length: 30 }, (_, index) => ({
      sequence: index + 1,
      kind: index === 29 ? 'RUN_TERMINATED' : 'EVENT_LINKED',
      phaseKey: null,
      refs: [{ kind: 'system-event', id: `event-${index}`, contentHash: `${index}`.padStart(64, '0'),
        capturedAt: '2026-08-12T09:00:00.000Z' }],
      safePayload: index === 29 ? { status: 'FAILED', errorCode: 'EVIDENCE_INVALID' } : {},
      payloadHash: `${index}`.padStart(64, 'a'),
      occurredAt: new Date(`2026-08-12T09:${String(index).padStart(2, '0')}:00.000Z`),
    }))

    const summary = buildDeterministicRunSummary({
      kind: 'FINAL', run: {
        id: 'run-1', goal: 'Extract evidence-grounded knowledge.', status: 'FAILED',
        businessOutcome: 'FAILURE', safeErrorCode: 'EVIDENCE_INVALID',
        safeErrorMessage: 'Evidence did not support the output.',
      }, entries, generatedAt: new Date('2026-08-12T10:00:00.000Z'),
    })

    expect(summary).toMatchObject({
      summaryVersion: '1.0.0', kind: 'FINAL', runId: 'run-1', status: 'FAILED',
      outcome: 'FAILURE', majorEvent: false, sourceJournal: {
        fromSequence: 1, toSequence: 30, entryCount: 30,
        manifestHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
      exceptions: [{ code: 'EVIDENCE_INVALID', message: 'Evidence did not support the output.' }],
    })
    expect(summary.actions).toHaveLength(20)
    expect(summary.contentHash).toMatch(/^[a-f0-9]{64}$/)
  })

  it('limits PHASE summaries to the selected phase and preserves a major-event marker', () => {
    const summary = buildDeterministicRunSummary({
      kind: 'PHASE', phaseKey: 'evidence-check', majorEvent: true,
      run: { id: 'run-1', goal: 'Check evidence.', status: 'RUNNING', businessOutcome: null,
        safeErrorCode: null, safeErrorMessage: null },
      entries: [
        entry(1, 'draft'), entry(2, 'evidence-check'), entry(3, 'evidence-check'),
      ], generatedAt: new Date('2026-08-12T10:00:00.000Z'),
    })

    expect(summary).toMatchObject({ kind: 'PHASE', phaseKey: 'evidence-check', majorEvent: true,
      sourceJournal: { fromSequence: 2, toSequence: 3, entryCount: 2 } })
  })
})

function entry(sequence: number, phaseKey: string) {
  return {
    sequence, phaseKey, kind: 'PHASE_COMPLETED', refs: [], safePayload: {},
    payloadHash: `${sequence}`.padStart(64, '0'), occurredAt: new Date(),
  }
}
