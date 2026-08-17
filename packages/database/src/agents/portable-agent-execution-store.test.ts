import { describe, expect, it, vi } from 'vitest'

import type {
  PortableAgentModule,
  PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'
import type { AgentSkillInput } from '@aivoya/contracts'

import {
  PortableAgentExecutionStore,
  PortableAgentExecutionStoreError,
} from './portable-agent-execution-store.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const REQUEST_ID = '33333333-3333-4333-8333-333333333333'
const JOB_ID = '44444444-4444-4444-8444-444444444444'
const RUN_ID = '55555555-5555-4555-8555-555555555555'
const SKILL_RUN_ID = '66666666-6666-4666-8666-666666666666'
const NOW = '2026-08-13T09:00:00.000Z'

function evidence() {
  return {
    id: 'evidence-1',
    tenantId: TENANT_ID,
    referenceKind: 'knowledge_evidence' as const,
    sourceType: 'tenant_document' as const,
    sourceId: 'source-1',
    claim: 'The source supports the claim.',
    capturedAt: NOW,
    confidence: 0.9,
  }
}

function input(): AgentSkillInput {
  return {
    context: {
      tenantId: TENANT_ID,
      actorId: ACTOR_ID,
      agentId: 'xiwei',
      agentRunId: RUN_ID,
      skillRunId: SKILL_RUN_ID,
      productProfileVersion: 'profile/1',
      productProfileFingerprint: 'a'.repeat(64),
      idempotencyKey: 'portable-postgres-test',
      asOf: NOW,
    },
    data: { operation: 'build-product-profile', productId: 'product-1' },
    evidenceRefs: [evidence()],
  }
}

function prepared(overrides: Partial<PreparedAgentExecution> = {}): PreparedAgentExecution {
  return {
    tenantId: TENANT_ID,
    result: {
      status: 'completed',
      skillId: 'xiwei/build-product-profile',
      data: { artifactId: 'artifact-1' },
      evidenceRefs: [evidence()],
      telemetry: {
        durationMs: 10,
        toolCalls: 0,
        modelVersion: 'deterministic/1',
        promptVersion: 'none/1',
      },
      nextHandoffs: [],
    },
    artifacts: [{
      artifactId: 'artifact-1',
      entityId: 'product-1',
      artifactType: 'product-profile',
      schemaVersion: 'product-profile/1',
      version: 'profile/1',
      fingerprint: 'b'.repeat(64),
      canonicalJson: { productId: 'product-1' },
      evidenceIds: ['evidence-1'],
    }],
    domainMutations: [],
    evidenceProjections: [evidence()],
    ...overrides,
  }
}

function harness(
  moduleOutput: PreparedAgentExecution = prepared(),
  options: { readonly commitDomainMutations?: () => Promise<unknown> } = {},
) {
  const order: string[] = []
  const tx = {
    $queryRaw: vi.fn(async () => { order.push('set-context') }),
  }
  const prisma = {
    $transaction: async <T>(work: (transaction: typeof tx) => Promise<T>) => {
      order.push('transaction')
      return work(tx)
    },
  }
  const runs = {
    jobExecutionContext: vi.fn(async () => {
      order.push('claim')
      return { tenantId: TENANT_ID, actorId: ACTOR_ID, requestId: REQUEST_ID }
    }),
    fenceJobExecutionContext: vi.fn(async () => {
      order.push('fence')
      return { tenantId: TENANT_ID, actorId: ACTOR_ID, requestId: REQUEST_ID }
    }),
    getRun: vi.fn(async () => {
      order.push('run')
      return { backgroundJobId: JOB_ID, agentId: 'xiwei', safeInputSnapshot: { persisted: true } }
    }),
    startSkillRun: vi.fn(async () => {
      order.push('start-skill')
      return { replayed: false, skillRunId: SKILL_RUN_ID }
    }),
    startOrReplaySkillRun: vi.fn(async () => {
      order.push('start-or-replay-skill')
      return { replayed: false, skillRunId: SKILL_RUN_ID, attempt: 1 }
    }),
    findArtifactStorageId: vi.fn(async () => {
      order.push('find-artifact')
      return null
    }),
    appendArtifact: vi.fn(async (_tx, _context, draft) => {
      order.push('artifact')
      return { replayed: false, artifactId: draft.artifactId }
    }),
    finishSkillRun: vi.fn(async () => {
      order.push('finish-skill')
      return { replayed: false, primaryArtifactId: '77777777-7777-4777-8777-777777777777' }
    }),
    finishRun: vi.fn(async () => {
      order.push('finish-run')
      return { replayed: false }
    }),
  }
  const module: PortableAgentModule = {
    agentId: 'xiwei',
    moduleVersion: 'xiwei-runtime/1',
    skillIds: ['xiwei/build-product-profile'],
    prepare: vi.fn(async () => {
      order.push('prepare')
      return moduleOutput
    }),
  }
  const adapter = {
    reconstructInput: vi.fn(() => {
      order.push('reconstruct')
      return input()
    }),
    resolveSkillId: vi.fn(() => 'xiwei/build-product-profile' as const),
    buildReadPorts: vi.fn(async () => {
      order.push('ports')
      return {
        readArtifact: async () => { throw new Error('unused') },
        readEvidence: async () => { throw new Error('unused') },
        readSource: async () => { throw new Error('unused') },
        readProviderFixture: async () => { throw new Error('unused') },
      }
    }),
    validatePrepared: vi.fn(() => { order.push('validate-prepared') }),
    ...(options.commitDomainMutations
      ? { commitDomainMutations: vi.fn(options.commitDomainMutations) }
      : {}),
  }
  const store = new PortableAgentExecutionStore({
    prisma: prisma as never,
    runs: runs as never,
    module,
    adapter,
  })
  const execution = {
    claim: { jobId: JOB_ID, generation: 1, attemptNumber: 7 },
    agentRunId: RUN_ID,
    skillRunId: SKILL_RUN_ID,
    skillAttempt: 1,
    startedAt: NOW,
    completedAt: '2026-08-13T09:00:01.000Z',
  }
  return { store, execution, order, runs, adapter, module, prisma }
}

describe('PortableAgentExecutionStore', () => {
  it('coordinates one claimed transaction and persists the exact artifact evidence closure', async () => {
    const subject = harness()

    const outcome = await subject.store.executeClaimedRun(subject.execution)

    expect(outcome.storage).toMatchObject({
      skillRunReplayed: false,
      artifactsReplayed: false,
      primaryArtifactId: '77777777-7777-4777-8777-777777777777',
    })
    expect(subject.runs.appendArtifact).toHaveBeenCalledTimes(1)
    expect(subject.runs.appendArtifact.mock.calls[0]![2].evidenceRefs).toEqual([evidence()])
    expect(subject.order).toEqual([
      'transaction',
      'claim',
      'set-context', 'set-context', 'set-context',
      'run', 'reconstruct', 'start-or-replay-skill', 'ports', 'prepare', 'validate-prepared',
      'claim', 'fence', 'find-artifact', 'artifact', 'finish-skill', 'finish-run',
    ])
  })

  it('derives the Skill attempt from persisted SkillRun state instead of the job attempt or processor value', async () => {
    const subject = harness()
    const reclaimed = {
      ...subject.execution,
      claim: { ...subject.execution.claim, attemptNumber: 2 },
      skillAttempt: 99,
    }

    await subject.store.executeClaimedRun(reclaimed)

    expect(subject.runs.startOrReplaySkillRun).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.not.objectContaining({ attempt: expect.anything() }),
    )
    expect(subject.runs.startSkillRun).not.toHaveBeenCalled()
  })

  it('does not invoke the domain hook when Prepared carries zero mutations', async () => {
    const commitDomainMutations = vi.fn(async () => ({ unexpected: true }))
    const subject = harness(prepared({ domainMutations: [] }), { commitDomainMutations })

    await subject.store.executeClaimedRun(subject.execution)

    expect(commitDomainMutations).not.toHaveBeenCalled()
  })

  it('fails closed when Prepared contains mutations and the adapter has no domain commit hook', async () => {
    const mutation = {
      domainType: 'product-profile',
      identity: 'product-1:profile/1',
      schemaVersion: 'product-profile/1',
      version: 'profile/1',
      fingerprint: 'c'.repeat(64),
      canonicalJson: { productId: 'product-1' },
      evidenceIds: ['evidence-1'],
    }
    const subject = harness(prepared({ domainMutations: [mutation] }))

    await expect(subject.store.executeClaimedRun(subject.execution)).rejects.toMatchObject({
      code: 'PORTABLE_EXECUTION_DOMAIN_HOOK_MISSING',
    })
    expect(subject.runs.appendArtifact).not.toHaveBeenCalled()
    expect(subject.runs.finishSkillRun).not.toHaveBeenCalled()
    expect(subject.runs.finishRun).not.toHaveBeenCalled()
  })

  it('rejects a module Agent/Skill mismatch before module execution', async () => {
    const subject = harness()
    const mismatched = new PortableAgentExecutionStore({
      prisma: subject.prisma as never,
      runs: subject.runs as never,
      module: {
        ...subject.module,
        agentId: 'guanlan',
        skillIds: ['guanlan/research-market'],
      },
      adapter: subject.adapter,
    })

    const error = await mismatched.executeClaimedRun(subject.execution).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(PortableAgentExecutionStoreError)
    expect(error).toMatchObject({ code: 'PORTABLE_EXECUTION_RUN_MISMATCH' })
    expect(subject.module.prepare).not.toHaveBeenCalled()
  })
})
