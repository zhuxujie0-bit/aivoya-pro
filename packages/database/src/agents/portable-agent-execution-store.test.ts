import { randomUUID } from 'node:crypto'

import type { PortableAgentModule, PreparedAgentExecution } from '@aivoya/agent-portable-runtime'
import type { AgentSkillInput } from '@aivoya/contracts'
import { describe, expect, it, vi } from 'vitest'

import { PortableAgentExecutionStore } from './portable-agent-execution-store.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const JOB_ID = '33333333-3333-4333-8333-333333333333'
const RUN_ID = '44444444-4444-4444-8444-444444444444'
const WORKFLOW_ID = '55555555-5555-4555-8555-555555555555'
const RUN_ATTEMPT_ID = '66666666-6666-4666-8666-666666666666'
const SKILL_ID = 'xiwei/build-product-profile' as const
const SKILL_EXECUTION_ID = '77777777-7777-4777-8777-777777777777'
const PRIMARY_ID = '88888888-8888-4888-8888-888888888888'
const NOW = '2026-08-14T07:00:00.000Z'

function evidence() {
  return { id: 'evidence-1', tenantId: TENANT_ID, referenceKind: 'knowledge_evidence' as const,
    sourceType: 'tenant_document' as const, sourceId: 'source-1', claim: 'Grounded claim.',
    capturedAt: NOW, confidence: 0.9 }
}

function input(): AgentSkillInput {
  return { context: { tenantId: TENANT_ID, actorId: ACTOR_ID, agentId: 'xiwei',
    agentRunId: RUN_ID, skillRunId: SKILL_EXECUTION_ID, productProfileVersion: 'profile/1',
    productProfileFingerprint: 'a'.repeat(64), idempotencyKey: 'portable-test', asOf: NOW },
  data: { operation: 'build-product-profile' }, evidenceRefs: [evidence()] }
}

function prepared(): PreparedAgentExecution {
  return { tenantId: TENANT_ID, result: { status: 'completed', skillId: SKILL_ID,
    data: { productId: 'product-1' }, evidenceRefs: [evidence()], telemetry: {
      durationMs: 12, toolCalls: 0, modelVersion: 'deterministic/1', promptVersion: 'none/1',
    }, nextHandoffs: [] }, artifacts: [{ artifactId: 'product-profile', entityId: 'product-1',
      artifactType: 'product-profile', schemaVersion: 'product-profile/1', version: 'profile/1',
      fingerprint: 'b'.repeat(64), canonicalJson: { productId: 'product-1' },
      evidenceIds: ['evidence-1'] }], domainMutations: [], evidenceProjections: [evidence()] }
}

function harness() {
  const order: string[] = []
  const tx = {
    $queryRaw: vi.fn(async () => { order.push('query') }),
    backgroundJob: { findUnique: vi.fn(async () => { order.push('claim'); return {
      id: JOB_ID, tenantId: TENANT_ID, generation: 0, attemptCount: 1, status: 'RUNNING',
      requestedById: ACTOR_ID, requestId: 'request-1', correlationId: null,
    } }) },
    agentRun: { findFirst: vi.fn(async () => { order.push('owner'); return {
      id: RUN_ID, status: 'RUNNING', agentId: 'xiwei', tenantId: TENANT_ID,
      jobId: JOB_ID, jobGeneration: 0, jobAttemptNumber: 1,
    } }) },
    agentWorkflowExecution: { findUniqueOrThrow: vi.fn(), findFirst: vi.fn() },
    agentSkillExecution: { findFirst: vi.fn() },
    agentExecutionArtifact: { findFirst: vi.fn() },
  }
  const prisma = { $transaction: vi.fn(async (work) => { order.push('transaction'); return work(tx) }) }
  const workflows = {
    startOrReplayWorkflow: vi.fn(async () => { order.push('workflow'); return {
      replayed: false, attemptReplayed: false, executionId: WORKFLOW_ID, runAttemptId: RUN_ATTEMPT_ID,
    } }),
    startOrReplaySkill: vi.fn(async () => { order.push('skill'); return {
      replayed: false, skillExecutionId: SKILL_EXECUTION_ID,
    } }),
    appendArtifact: vi.fn(async (_tx, _context, draft) => { order.push(`artifact:${draft.artifactKey}`); return {
      replayed: false, artifactId: draft.artifactId,
    } }),
    finishSkill: vi.fn(async () => { order.push('finish-skill') }),
    finishWorkflow: vi.fn(async () => { order.push('finish-workflow') }),
  }
  const module: PortableAgentModule = { agentId: 'xiwei', moduleVersion: 'xiwei/1', skillIds: [SKILL_ID],
    prepare: vi.fn(async () => { order.push('prepare'); return prepared() }) }
  const adapter = {
    reconstructInput: vi.fn(() => { order.push('input'); return input() }),
    resolveSkillId: vi.fn(() => SKILL_ID),
    buildReadPorts: vi.fn(async () => { order.push('ports'); return {} as never }),
    validatePrepared: vi.fn(() => { order.push('validate') }),
  }
  const store = new PortableAgentExecutionStore({ prisma: prisma as never, workflows: workflows as never,
    module, adapter })
  const execution = { claim: { tenantId: TENANT_ID, jobId: JOB_ID, generation: 0, attemptNumber: 1 },
    ownerAgentRunId: RUN_ID, workflowExecutionId: WORKFLOW_ID, workflowRunAttemptId: RUN_ATTEMPT_ID,
    skillExecutionId: SKILL_EXECUTION_ID, primaryArtifactId: PRIMARY_ID,
    skillAttempt: 1, idempotencyScope: 'job',
    idempotencyKey: 'portable-test', contractVersion: 'contract/1', schemaVersion: 'schema/1',
    productProfileVersion: 'profile/1', productProfileFingerprint: 'a'.repeat(64),
    asOf: new Date(NOW), safeInputSnapshot: { operation: 'build-product-profile' },
    startedAt: new Date(NOW), completedAt: new Date('2026-08-14T07:00:01.000Z') }
  return { store, execution, tx, workflows, module, adapter, order }
}

describe('PortableAgentExecutionStore', () => {
  it('prepares, revalidates and fences the claim before committing domain/artifact/evidence/Skill/Workflow in one transaction', async () => {
    const subject = harness()
    const result = await subject.store.executeClaimed(subject.execution)

    expect(result).toMatchObject({ replayed: false, status: 'completed', primaryArtifactId: PRIMARY_ID })
    expect(subject.workflows.appendArtifact).toHaveBeenCalledTimes(2)
    expect(subject.workflows.appendArtifact.mock.calls[0]![2]).toMatchObject({
      artifactId: PRIMARY_ID, artifactKey: 'primary-result', artifactType: 'agent-skill-result',
      canonicalJson: prepared().result,
    })
    expect(subject.order).toEqual([
      'transaction', 'query', 'claim', 'query', 'query', 'query', 'query', 'owner', 'workflow', 'input',
      'skill', 'ports', 'prepare', 'validate', 'query', 'claim',
      'artifact:primary-result', 'artifact:product-profile', 'finish-skill', 'finish-workflow',
    ])
  })

  it('rolls back the whole core transaction when artifact persistence fails', async () => {
    const subject = harness()
    subject.workflows.appendArtifact.mockRejectedValueOnce(new Error('artifact unavailable'))
    await expect(subject.store.executeClaimed(subject.execution)).rejects.toThrow('artifact unavailable')
    expect(subject.workflows.finishSkill).not.toHaveBeenCalled()
    expect(subject.workflows.finishWorkflow).not.toHaveBeenCalled()
  })

  it('returns an exact terminal replay without preparing or mutating domain data', async () => {
    const subject = harness()
    subject.workflows.startOrReplayWorkflow.mockResolvedValueOnce({ replayed: true,
      attemptReplayed: false, executionId: WORKFLOW_ID, runAttemptId: randomUUID() })
    subject.tx.agentWorkflowExecution.findUniqueOrThrow.mockResolvedValueOnce({ status: 'completed', safeError: null })
    subject.tx.agentSkillExecution.findFirst.mockResolvedValueOnce({ primaryArtifactId: PRIMARY_ID })

    await expect(subject.store.executeClaimed(subject.execution)).resolves.toMatchObject({
      replayed: true, status: 'completed', primaryArtifactId: PRIMARY_ID,
    })
    expect(subject.module.prepare).not.toHaveBeenCalled()
    expect(subject.adapter.reconstructInput).toHaveBeenCalledOnce()
    expect(subject.workflows.appendArtifact).not.toHaveBeenCalled()
  })

  it('fails before prepare when the trusted claim or Owner Run coordinates changed', async () => {
    const subject = harness()
    subject.tx.agentRun.findFirst.mockResolvedValueOnce(null)
    await expect(subject.store.executeClaimed(subject.execution)).rejects.toThrow('PORTABLE_EXECUTION_OWNER_RUN_MISMATCH')
    expect(subject.module.prepare).not.toHaveBeenCalled()
  })

  it('propagates changed-input replay conflict before module preparation', async () => {
    const subject = harness()
    subject.workflows.startOrReplayWorkflow.mockRejectedValueOnce(
      Object.assign(new Error('changed authoritative input'), { code: 'AGENT_WORKFLOW_EXECUTION_CONFLICT' }),
    )
    await expect(subject.store.executeClaimed(subject.execution)).rejects.toMatchObject({
      code: 'AGENT_WORKFLOW_EXECUTION_CONFLICT',
    })
    expect(subject.module.prepare).not.toHaveBeenCalled()
  })

  it('persists and returns only the sanitized failure envelope', async () => {
    const subject = harness()
    subject.module.prepare.mockResolvedValueOnce({ tenantId: TENANT_ID, result: {
      status: 'failed', skillId: SKILL_ID, data: {}, evidenceRefs: [], telemetry: {
        durationMs: 4, toolCalls: 0, modelVersion: 'deterministic/1', promptVersion: 'none/1',
      }, nextHandoffs: [], error: { code: 'SAFE_FAILURE', message: 'Safe failure.', retryable: false },
    }, artifacts: [], domainMutations: [], evidenceProjections: [] })

    await expect(subject.store.executeClaimed(subject.execution)).resolves.toMatchObject({
      status: 'failed', safeError: { code: 'SAFE_FAILURE', message: 'Safe failure.' },
    })
    expect(subject.workflows.appendArtifact.mock.calls[0]![2].canonicalJson).toMatchObject({
      status: 'failed', error: { code: 'SAFE_FAILURE', message: 'Safe failure.', retryable: false },
    })
  })
})
