import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  PortableAgentModuleRegistry,
  type PortableAgentModule,
  type PortableReadPorts,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'
import type { AgentId, AgentSkillId } from '@aivoya/contracts'

import {
  ChainDefinitionError,
  PortableChainOrchestrator,
  type PortableChainDefinition,
  type PortableChainRunRequest,
} from './orchestrator.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const WORKFLOW_RUN_ID = '33333333-3333-4333-8333-333333333333'
const FINGERPRINT = 'a'.repeat(64)

const emptyPorts: PortableReadPorts = {
  readArtifact: async () => { throw new Error('not used') },
  readEvidence: async () => { throw new Error('not used') },
  readSource: async () => { throw new Error('not used') },
  readProviderFixture: async () => { throw new Error('not used') },
}

function evidence(id: string) {
  return {
    id,
    tenantId: TENANT_ID,
    referenceKind: 'human_review' as const,
    sourceType: 'human' as const,
    sourceId: id,
    claim: `Evidence for ${id}`,
    capturedAt: '2026-08-17T09:00:00.000Z',
    confidence: 1,
  }
}

function prepared(
  skillId: AgentSkillId,
  status: 'completed' | 'needs_review' | 'stopped' | 'failed',
  data: Record<string, unknown>,
): PreparedAgentExecution {
  const ref = evidence(`evidence-${skillId.replace('/', '-')}`)
  return {
    tenantId: TENANT_ID,
    result: {
      status,
      skillId,
      data,
      evidenceRefs: [ref],
      telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'fake/1', promptVersion: 'fake/1' },
      nextHandoffs: [],
      ...(status === 'failed'
        ? { error: { code: 'fake_failure', message: 'The injected module failed.', retryable: false } }
        : {}),
    },
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [ref],
  }
}

function fakeModule(
  agentId: AgentId,
  skillId: AgentSkillId,
  calls: string[],
  run: (data: Record<string, unknown>) => PreparedAgentExecution,
): PortableAgentModule {
  return {
    agentId,
    moduleVersion: 'fake/1',
    skillIds: [skillId],
    prepare: async (_context, input) => {
      calls.push(skillId)
      return run(input.data)
    },
  }
}

function definition(): PortableChainDefinition {
  return {
    schemaVersion: 'agent-chain-definition/1',
    chainId: 'three-step-outreach',
    version: '1.0.0',
    expectedFinalStatus: 'completed',
    steps: [
      {
        stepId: 'research',
        agentId: 'guanlan',
        skillId: 'guanlan/research-target-market',
        input: { brief: { $from: 'workflow', path: ['brief'] } },
        expected: { status: 'completed', data: { market: 'EU' } },
      },
      {
        stepId: 'draft-review',
        agentId: 'shouheng',
        skillId: 'shouheng/open-review-gate',
        input: { market: { $from: 'step', stepId: 'research', path: ['result', 'data', 'market'] } },
        waitForApproval: 'outreach-review',
        expected: { status: 'completed', data: { reviewId: 'review-1' } },
      },
      {
        stepId: 'schedule',
        agentId: 'feishu',
        skillId: 'feishu/schedule-approved-outreach',
        requiresApproval: 'outreach-review',
        input: {
          reviewId: { $from: 'step', stepId: 'draft-review', path: ['result', 'data', 'reviewId'] },
          reviewToken: { $from: 'approval', approvalKey: 'outreach-review' },
        },
        expected: { status: 'completed', data: { scheduled: true } },
      },
    ],
  }
}

function request(
  outputRoot: string,
  registry: PortableAgentModuleRegistry,
  approvals: Record<string, Record<string, unknown>> = { 'outreach-review': { reviewId: 'review-1' } },
): PortableChainRunRequest {
  return {
    definition: definition(),
    workflowRunId: WORKFLOW_RUN_ID,
    context: {
      tenantId: TENANT_ID,
      actorId: ACTOR_ID,
      productProfileVersion: 'profile/1',
      productProfileFingerprint: FINGERPRINT,
      asOf: '2026-08-17T09:00:00.000Z',
    },
    input: { brief: 'Find European buyers' },
    approvals,
    moduleRegistry: registry,
    ports: emptyPorts,
    outputRoot,
  }
}

function successfulRegistry(calls: string[]) {
  return new PortableAgentModuleRegistry([
    fakeModule('guanlan', 'guanlan/research-target-market', calls, () =>
      prepared('guanlan/research-target-market', 'completed', { market: 'EU' })),
    fakeModule('shouheng', 'shouheng/open-review-gate', calls, () =>
      prepared('shouheng/open-review-gate', 'completed', { reviewId: 'review-1' })),
    fakeModule('feishu', 'feishu/schedule-approved-outreach', calls, (data) => {
      expect(data.reviewToken).toEqual({ reviewId: 'review-1' })
      return prepared('feishu/schedule-approved-outreach', 'completed', { scheduled: true })
    }),
  ])
}

describe('PortableChainOrchestrator', () => {
  it('runs a data-defined three-step chain using only injected modules', async () => {
    const calls: string[] = []
    const root = await mkdtemp(join(tmpdir(), 'agent-chain-success-'))
    const result = await PortableChainOrchestrator.run(request(join(root, 'run'), successfulRegistry(calls)))

    expect(calls).toEqual([
      'guanlan/research-target-market',
      'shouheng/open-review-gate',
      'feishu/schedule-approved-outreach',
    ])
    expect(result.record.status).toBe('completed')
    expect(result.record.steps).toHaveLength(3)
    expect(result.record.differences).toEqual([])
  })

  it('waits at the middle approval gate and resumes without replaying prior steps', async () => {
    const firstCalls: string[] = []
    const root = await mkdtemp(join(tmpdir(), 'agent-chain-approval-'))
    const outputRoot = join(root, 'run')
    const first = await PortableChainOrchestrator.run(request(outputRoot, successfulRegistry(firstCalls), {}))

    expect(firstCalls).toEqual(['guanlan/research-target-market', 'shouheng/open-review-gate'])
    expect(first.record.status).toBe('waiting_approval')
    expect(first.record.terminal).toEqual({
      kind: 'waiting_approval',
      stepId: 'draft-review',
      approvalKey: 'outreach-review',
      reason: 'external human approval has not been provided',
    })

    const resumedCalls: string[] = []
    const resumed = await PortableChainOrchestrator.run(request(
      outputRoot,
      successfulRegistry(resumedCalls),
      { 'outreach-review': { reviewId: 'review-1' } },
    ))
    expect(resumedCalls).toEqual(['feishu/schedule-approved-outreach'])
    expect(resumed.record.status).toBe('completed')
  })

  it('records a Skill refusal separately from a Skill failure', async () => {
    const stoppedModule = fakeModule('guanlan', 'guanlan/research-target-market', [], () =>
      prepared('guanlan/research-target-market', 'stopped', {
        reasonCode: 'language_missing',
        reason: '没有目标语言，无法生成可用话术。',
      }))
    const stoppedRoot = await mkdtemp(join(tmpdir(), 'agent-chain-stopped-'))
    const stopped = await PortableChainOrchestrator.run(request(
      join(stoppedRoot, 'run'),
      new PortableAgentModuleRegistry([stoppedModule]),
    ))
    expect(stopped.record.status).toBe('stopped')
    expect(stopped.record.terminal).toEqual({
      kind: 'stopped',
      stepId: 'research',
      reason: { reasonCode: 'language_missing', reason: '没有目标语言，无法生成可用话术。' },
    })

    const failedRoot = await mkdtemp(join(tmpdir(), 'agent-chain-failed-'))
    const failed = await PortableChainOrchestrator.run(request(
      join(failedRoot, 'run'),
      new PortableAgentModuleRegistry([
        fakeModule('guanlan', 'guanlan/research-target-market', [], () =>
          prepared('guanlan/research-target-market', 'failed', {})),
      ]),
    ))
    expect(failed.record.status).toBe('failed')
    expect(failed.record.terminal).toEqual({
      kind: 'failed',
      stepId: 'research',
      error: { code: 'fake_failure', message: 'The injected module failed.', retryable: false },
    })
  })

  it('records thrown module errors as failures without inventing a Skill refusal', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agent-chain-thrown-'))
    const module = fakeModule('guanlan', 'guanlan/research-target-market', [], () => {
      throw new Error('provider transport unavailable')
    })
    const result = await PortableChainOrchestrator.run(request(
      join(root, 'run'),
      new PortableAgentModuleRegistry([module]),
    ))

    expect(result.record.steps).toEqual([])
    expect(result.record.status).toBe('failed')
    expect(result.record.terminal).toEqual({
      kind: 'failed',
      stepId: 'research',
      error: { code: 'module_execution_failed', message: 'provider transport unavailable', retryable: false },
    })
  })

  it('keeps needs_review distinct from both approval waiting and failure', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agent-chain-review-'))
    const module = fakeModule('guanlan', 'guanlan/research-target-market', [], () =>
      prepared('guanlan/research-target-market', 'needs_review', { reason: 'Evidence needs a human reading.' }))
    const result = await PortableChainOrchestrator.run(request(
      join(root, 'run'),
      new PortableAgentModuleRegistry([module]),
    ))

    expect(result.record.status).toBe('waiting_review')
    expect(result.record.terminal).toEqual({
      kind: 'waiting_review',
      stepId: 'research',
      reason: { reason: 'Evidence needs a human reading.' },
    })
  })

  it('writes byte-identical records and JSON differences for identical runs', async () => {
    const firstRoot = await mkdtemp(join(tmpdir(), 'agent-chain-determinism-a-'))
    const secondRoot = await mkdtemp(join(tmpdir(), 'agent-chain-determinism-b-'))
    await PortableChainOrchestrator.run(request(join(firstRoot, 'run'), successfulRegistry([])))
    await PortableChainOrchestrator.run(request(join(secondRoot, 'run'), successfulRegistry([])))

    const [firstRecord, secondRecord, firstDiff, secondDiff] = await Promise.all([
      readFile(join(firstRoot, 'run', 'run.json')),
      readFile(join(secondRoot, 'run', 'run.json')),
      readFile(join(firstRoot, 'run', 'differences.json')),
      readFile(join(secondRoot, 'run', 'differences.json')),
    ])
    expect(firstRecord.equals(secondRecord)).toBe(true)
    expect(firstDiff.equals(secondDiff)).toBe(true)
    expect(JSON.parse(firstDiff.toString('utf8'))).toEqual({
      schemaVersion: 'agent-chain-differences/1',
      chainId: 'three-step-outreach',
      workflowRunId: WORKFLOW_RUN_ID,
      differences: [],
    })
  })

  it('lists every exact expected-versus-actual mismatch', async () => {
    const calls: string[] = []
    const registry = successfulRegistry(calls)
    const changed = definition()
    changed.steps[0]!.expected = { status: 'completed', data: { market: 'APAC', language: 'zh' } }
    const root = await mkdtemp(join(tmpdir(), 'agent-chain-diff-'))
    const runRequest = request(join(root, 'run'), registry)
    runRequest.definition = changed
    const result = await PortableChainOrchestrator.run(runRequest)

    expect(result.record.differences).toEqual([
      {
        path: '/steps/research/result/data/language',
        kind: 'missing_actual',
        expected: 'zh',
      },
      {
        path: '/steps/research/result/data/market',
        kind: 'value_mismatch',
        expected: 'APAC',
        actual: 'EU',
      },
    ])
  })

  it('rejects a definition that can reach an approval-required step without its earlier gate', async () => {
    const invalid = definition()
    delete invalid.steps[1]!.waitForApproval
    const root = await mkdtemp(join(tmpdir(), 'agent-chain-invalid-'))
    const runRequest = request(join(root, 'run'), successfulRegistry([]))
    runRequest.definition = invalid
    await expect(PortableChainOrchestrator.run(runRequest)).rejects.toBeInstanceOf(ChainDefinitionError)
  })
})
