import { randomUUID } from 'node:crypto'

import type { ContextPack, MemoryGateway } from '@aivoya/memory'
import { describe, expect, it, vi } from 'vitest'

import { AgentMemoryRuntime, AgentMemoryRuntimePolicyError } from './agent-memory-runtime.js'
import { AgentMemoryRegistry } from './memory-profile-registry.js'
import { ProfileScopedMemoryBankRouter } from './profile-scoped-memory-router.js'
import { registrationWithReads } from './profile-scoped-memory-router.test.js'

describe('AgentMemoryRuntime', () => {
  it('caps context budgets by Tuning and records Profile telemetry', async () => {
    const tenantId = randomUUID()
    const actorId = randomUUID()
    const requestId = randomUUID()
    const productId = randomUUID()
    const pack = contextPack({ tenantId, agentId: 'analysis-agent', taskId: requestId, productId })
    const gateway = gatewayWithBuild(vi.fn(async () => pack))
    const fixture = runtimeFixture(gateway)

    await expect(fixture.runtime.prepare({
      tenantId,
      agentId: 'analysis-agent',
      actorId,
      requestId,
      taskId: requestId,
      entity: { type: 'product', id: productId },
      goal: 'Extract evidence-grounded product knowledge.',
      query: 'precision gear tolerance attributes',
      workingMemory: ['Only current segments are valid citations.'], maxTokens: 4_096, maxMemoryItems: 12,
    })).resolves.toStrictEqual(pack)

    expect(gateway.build_context).toHaveBeenCalledWith({
      tenantId,
      agentId: 'analysis-agent',
      actorKind: 'LONG_LIVED',
      actorId,
      requestId,
    }, {
      taskId: requestId,
      entity: { type: 'product', id: productId },
      goal: 'Extract evidence-grounded product knowledge.',
      query: 'precision gear tolerance attributes',
      workingMemory: ['Only current segments are valid citations.'],
      maxTokens: 1_024,
      maxMemoryItems: 4,
      includeGlobal: false,
    })
    expect(fixture.onTelemetry).toHaveBeenCalledWith(expect.objectContaining({
      agentId: 'analysis-agent', profileVersion: expect.stringContaining('1.0.0+sha256.'),
      tuningVersion: '1.0.0', requestedContextTokens: 4_096, appliedContextTokens: 1_024,
      requestedTopK: 12, appliedTopK: 4, memoryDegraded: false,
    }))
  })

  it('degrades an unexpected memory failure without failing agent execution', async () => {
    const onError = vi.fn()
    const fixture = runtimeFixture(gatewayWithBuild(vi.fn(async () => { throw new Error('provider secret') })), onError)
    const tenantId = randomUUID()
    const requestId = randomUUID()
    const productId = randomUUID()

    const pack = await fixture.runtime.prepare({
      tenantId,
      agentId: 'analysis-agent',
      actorId: randomUUID(),
      requestId,
      taskId: requestId,
      entity: { type: 'product', id: productId },
      goal: 'Extract product knowledge.',
      workingMemory: ['current evidence remains authoritative'],
    })

    expect(pack).toMatchObject({
      tenantId,
      agentId: 'analysis-agent',
      taskId: requestId,
      entity: { type: 'product', id: productId },
      businessFacts: [],
      memories: [],
      workingMemory: ['current evidence remains authoritative'],
    })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      code: 'AGENT_MEMORY_CONTEXT_UNAVAILABLE', agentId: 'analysis-agent',
      profileVersion: expect.stringContaining('1.0.0+sha256.'), tuningVersion: '1.0.0',
    }))
    expect(fixture.onTelemetry).toHaveBeenCalledWith(expect.objectContaining({ memoryDegraded: true }))
  })

  it('filters a returned Memory from a forbidden bank as defense-in-depth', async () => {
    const tenantId = randomUUID()
    const requestId = randomUUID()
    const productId = randomUUID()
    const pack = contextPack({
      tenantId, agentId: 'analysis-agent', taskId: requestId, productId,
      memories: [{ ...memory('forbidden', 10), bankId: 'forbidden-tenant-bank' }],
    })
    const gateway = gatewayWithBuild(vi.fn(async () => pack))
    const fixture = runtimeFixture(gateway)

    const result = await fixture.runtime.prepare({
      tenantId, agentId: 'analysis-agent', actorId: randomUUID(), requestId,
      taskId: requestId, entity: { type: 'product', id: productId }, goal: 'Extract product knowledge.',
    })

    expect(result.memories).toEqual([])
    expect(fixture.onTelemetry).toHaveBeenCalledWith(expect.objectContaining({ filteredByScopeCount: 1 }))
  })

  it('fails closed when a Gateway returns a ContextPack for another identity', async () => {
    const tenantId = randomUUID()
    const productId = randomUUID()
    const pack = contextPack({
      tenantId: randomUUID(), agentId: 'other-agent', taskId: randomUUID(), productId,
    })
    const onError = vi.fn()
    const fixture = runtimeFixture(gatewayWithBuild(vi.fn(async () => pack)), onError)

    const result = await fixture.runtime.prepare({
      tenantId, agentId: 'analysis-agent', actorId: randomUUID(), requestId: randomUUID(),
      taskId: randomUUID(), entity: { type: 'product', id: productId }, goal: 'Extract product knowledge.',
    })

    expect(result).toMatchObject({ tenantId, agentId: 'analysis-agent', businessFacts: [], memories: [] })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'AGENT_MEMORY_CONTEXT_UNAVAILABLE' }))
  })

  it('rejects unknown Agents and irrelevant Entities instead of degrading policy', async () => {
    const fixture = runtimeFixture(gatewayWithBuild(vi.fn()))
    const input = {
      tenantId: randomUUID(), agentId: 'unknown', actorId: randomUUID(), requestId: randomUUID(),
      goal: 'Extract product knowledge.',
    }
    await expect(fixture.runtime.prepare(input)).rejects.toMatchObject({ code: 'AGENT_MEMORY_PROFILE_NOT_REGISTERED' })
    await expect(fixture.runtime.prepare({
      ...input, agentId: 'analysis-agent', entity: { type: 'customer', id: randomUUID() },
    })).rejects.toMatchObject({ code: 'AGENT_MEMORY_ENTITY_FORBIDDEN' })
    expect(fixture.onError).not.toHaveBeenCalled()
  })

  it('requires a relevant Entity when the Profile recall policy requires one', async () => {
    const fixture = runtimeFixture(gatewayWithBuild(vi.fn()))

    await expect(fixture.runtime.prepare({
      tenantId: randomUUID(), agentId: 'analysis-agent', actorId: randomUUID(),
      requestId: randomUUID(), goal: 'Extract product knowledge.',
    })).rejects.toMatchObject({ code: 'AGENT_MEMORY_ENTITY_FORBIDDEN' })
  })

  it('gives a dynamic subagent only an audited frozen bounded context view', () => {
    const pack = contextPack({
      tenantId: randomUUID(),
      agentId: 'analysis-agent',
      taskId: randomUUID(),
      productId: randomUUID(),
      memories: Array.from({ length: 5 }, (_, index) => memory(`memory-${index}`, 10 - index)),
    })
    const fixture = runtimeFixture(gatewayWithBuild(vi.fn()))

    const view = fixture.runtime.subagentContext(pack, {
      subagentRunId: randomUUID(), delegationDepth: 1, maxMemoryItems: 2, maxTokens: 512,
    })

    expect(view.memories.map(({ id }) => id)).toEqual(['memory-0'])
    expect(view.maxTokens).toBe(384)
    expect(view.estimatedTokens).toBeLessThanOrEqual(384)
    expect(Object.isFrozen(view)).toBe(true)
    expect('gateway' in view).toBe(false)
    expect('record_experience' in view).toBe(false)
    expect(fixture.onTelemetry).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'SUBAGENT_CONTEXT', parentAgentId: 'analysis-agent', subagentRunId: expect.any(String),
      delegationDepth: 1,
    }))
    expect(() => fixture.runtime.subagentContext(pack, {
      subagentRunId: randomUUID(), delegationDepth: 2, maxMemoryItems: 1, maxTokens: 256,
    })).toThrow(AgentMemoryRuntimePolicyError)
  })
})

function runtimeFixture(gateway: MemoryGateway, onError = vi.fn()) {
  const registration = registrationWithReads(['TASK', 'AGENT'])
  const registry = new AgentMemoryRegistry([registration], ['knowledge-evidence'])
  const profile = registry.get('analysis-agent')
  const router = new ProfileScopedMemoryBankRouter(profile.profile)
  const onTelemetry = vi.fn()
  return {
    runtime: new AgentMemoryRuntime({
      registry, gatewayFor: () => ({ gateway, router }), onError, onTelemetry,
    }),
    onError,
    onTelemetry,
  }
}

function gatewayWithBuild(build: ReturnType<typeof vi.fn>) {
  return {
    build_context: build,
    record_experience: vi.fn(),
    recall: vi.fn(),
    invalidate: vi.fn(),
    feedback: vi.fn(),
  } as unknown as MemoryGateway & { build_context: typeof build }
}

function contextPack(input: {
  tenantId: string
  agentId: string
  taskId: string
  productId: string
  memories?: ContextPack['memories']
}): ContextPack {
  return {
    tenantId: input.tenantId,
    agentId: input.agentId,
    taskId: input.taskId,
    entity: { type: 'product', id: input.productId },
    goal: 'Extract evidence-grounded product knowledge.',
    workingMemory: [],
    businessFacts: [],
    memories: input.memories ?? [],
    estimatedTokens: 100,
    maxTokens: 2_048,
  }
}

function memory(id: string, score: number): ContextPack['memories'][number] {
  return {
    id,
    bankId: 'bank',
    sourceRecordId: randomUUID(),
    evidenceRefs: [],
    type: 'experience',
    text: `${id} transferable correction guidance`,
    score,
  }
}
