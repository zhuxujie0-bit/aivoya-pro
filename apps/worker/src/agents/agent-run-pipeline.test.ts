import { randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { AgentRunPipeline } from './agent-run-pipeline.js'

describe('AgentRunPipeline', () => {
  const eventRef = 'system-event:11111111-1111-4111-8111-111111111111'
  it('records FINAL Summary but does not invoke or emit Reflection for ordinary success', async () => {
    const fixture = pipelineFixture()
    const run = await fixture.pipeline.start(runInput())
    await fixture.pipeline.captureContext(run, contextPack(run))
    const completed = await fixture.pipeline.complete(run, {
      status: 'SUCCEEDED', outcome: 'SUCCESS', outputRefs: [], signals: {},
    })

    expect(completed).toMatchObject({ summary: { kind: 'FINAL' }, reflection: {
      status: 'NOT_ELIGIBLE', eligibilityCode: 'ORDINARY_SUCCESS',
    } })
    expect(fixture.generator.generate).not.toHaveBeenCalled()
    expect(fixture.persistence.recordCompletedReflection).not.toHaveBeenCalled()
  })

  it('stages candidates and emits one Reflection Event for an important failed Run', async () => {
    const fixture = pipelineFixture([{ candidateKey: 'evidence-grounding' }])
    const run = await fixture.pipeline.start(runInput())
    const completed = await fixture.pipeline.complete(run, {
      status: 'FAILED', outcome: 'FAILURE', outputRefs: [],
      error: { code: 'PARSE_INVALID_EVIDENCE', message: 'Current Evidence was invalid.' }, signals: {},
    })

    expect(completed.reflection).toMatchObject({ status: 'COMPLETED', candidateCount: 1 })
    expect(fixture.generator.generate).toHaveBeenCalledOnce()
    expect(fixture.persistence.recordCompletedReflection).toHaveBeenCalledOnce()
  })

  it('can resume post-terminal Summary and Reflection stages idempotently', async () => {
    const fixture = pipelineFixture([{ candidateKey: 'evidence-grounding' }])
    const run = await fixture.pipeline.start(runInput())
    fixture.persistence.recordSummary.mockRejectedValueOnce(new Error('temporary summary outage'))
    const terminal = {
      status: 'FAILED' as const, outcome: 'FAILURE' as const, outputRefs: [],
      error: { code: 'PARSE_INVALID_EVIDENCE', message: 'Current Evidence invalid.' }, signals: {},
    }
    await expect(fixture.pipeline.complete(run, terminal)).rejects.toThrow('temporary summary outage')
    await expect(fixture.pipeline.resume(run, terminal)).resolves.toMatchObject({
      reflection: { status: 'COMPLETED', candidateCount: 1 },
    })
    expect(fixture.persistence.finishAndLoad).toHaveBeenCalledTimes(2)
  })

  it('uses the persisted terminal eligibility signals instead of changed retry input', async () => {
    const fixture = pipelineFixture([{ candidateKey: 'correction' }])
    fixture.persistence.finishAndLoad.mockResolvedValueOnce({
      run: {
        id: 'run-1', goal: 'Parse product', status: 'SUCCEEDED', businessOutcome: 'SUCCESS',
        safeErrorCode: null, safeErrorMessage: null,
      },
      terminalSignals: { humanCorrection: true, majorEventRef: eventRef },
      entries: [{
        sequence: 1, kind: 'RUN_TERMINATED', phaseKey: null, refs: [],
        safePayload: { humanCorrection: true, majorEventRef: eventRef },
        payloadHash: 'a'.repeat(64), occurredAt: new Date(),
      }],
    })
    const run = await fixture.pipeline.start(runInput())

    const completed = await fixture.pipeline.complete(run, {
      status: 'SUCCEEDED', outcome: 'SUCCESS', outputRefs: [], signals: {},
    })

    expect(completed.reflection).toMatchObject({
      status: 'COMPLETED', eligibilityCode: 'HUMAN_CORRECTION',
    })
  })

  it('uses the persisted Run ID and rejects a mismatched Context identity', async () => {
    const fixture = pipelineFixture()
    const input = runInput()
    const persistedId = randomUUID()
    fixture.persistence.start.mockResolvedValueOnce({ ...input, id: persistedId })
    const run = await fixture.pipeline.start(input)
    expect(run.id).toBe(persistedId)
    await expect(fixture.pipeline.captureContext(run, contextPack()))
      .rejects.toThrowError('AGENT_RUN_CONTEXT_IDENTITY_MISMATCH')
  })
})

function pipelineFixture(candidates: readonly Record<string, unknown>[] = []) {
  const entries = [{ sequence: 1, kind: 'RUN_STARTED', phaseKey: null, refs: [], safePayload: {},
    payloadHash: 'a'.repeat(64), occurredAt: new Date() }]
  const persistence = {
    start: vi.fn(async (input) => ({ ...input, id: input.id, status: 'RUNNING', businessOutcome: null,
      safeErrorCode: null, safeErrorMessage: null })),
    append: vi.fn(async () => undefined), captureContext: vi.fn(async () => undefined),
    finishAndLoad: vi.fn(async (_runId, terminal) => ({ run: {
      id: _runId, goal: 'Parse product.', status: terminal.status, businessOutcome: terminal.outcome,
      safeErrorCode: terminal.error?.code ?? null, safeErrorMessage: terminal.error?.message ?? null,
    }, entries })),
    recordSummary: vi.fn(async (input) => ({
      id: 'summary-1', summary: input.summary, contentHash: input.contentHash,
    })),
    recordNotEligible: vi.fn(async () => undefined), recordCompletedReflection: vi.fn(async () => 'reflection-1'),
  }
  const generator = { generate: vi.fn(async () => candidates.map((candidate) => ({
    candidateKey: String(candidate.candidateKey), admissionRuleId: 'xiwei-run-reflection',
    scope: 'AGENT' as const, reason: 'IMPORTANT_FAILURE' as const,
    transferableGuidance: 'Verify every extracted value against current product Evidence.',
    importance: 90, entity: { type: 'product-category', id: 'precision-component' },
    evidenceRefs: ['run-summary:summary-1'], metadata: {},
  }))) }
  return { persistence, generator, pipeline: new AgentRunPipeline({ persistence, generator }) }
}

function runInput() {
  return {
    id: randomUUID(), tenantId: randomUUID(), agentId: 'xiwei', actorId: randomUUID(),
    runKey: `manual:${randomUUID()}`, chainId: randomUUID(), goal: 'Parse product.',
    profileVersion: '2.0.0', profileDigest: 'a'.repeat(64), tuningVersion: '1.0.0',
    runtimeVersion: 'journal-v1', startedAt: new Date(), inputRefs: [],
  }
}

function contextPack(identity?: { tenantId: string; agentId: string }) {
  return { tenantId: identity?.tenantId ?? randomUUID(), agentId: identity?.agentId ?? 'xiwei', goal: 'Parse product.', workingMemory: [],
    businessFacts: [], memories: [], estimatedTokens: 20, maxTokens: 512 }
}
