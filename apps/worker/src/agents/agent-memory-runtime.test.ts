import { randomUUID } from 'node:crypto'

import type { ContextPack, MemoryGateway } from '@aivoya/memory'
import { describe, expect, it, vi } from 'vitest'

import { CORE_AGENTS } from './agent-catalog.js'
import { AgentMemoryRuntime } from './agent-memory-runtime.js'

describe('AgentMemoryRuntime', () => {
  it('prepares a bounded Xiwei context under the stable long-lived identity', async () => {
    const tenantId = randomUUID()
    const actorId = randomUUID()
    const requestId = randomUUID()
    const productId = randomUUID()
    const pack = contextPack({ tenantId, agentId: 'xiwei', taskId: requestId, productId })
    const gateway = gatewayWithBuild(vi.fn(async () => pack))
    const runtime = new AgentMemoryRuntime({ gateway, onError: vi.fn() })

    await expect(runtime.prepare({
      tenantId,
      agent: CORE_AGENTS.xiwei,
      actorId,
      requestId,
      taskId: requestId,
      entity: { type: 'product', id: productId },
      goal: 'Extract evidence-grounded product knowledge.',
      query: 'precision gear tolerance attributes',
      workingMemory: ['Only current segments are valid citations.'],
    })).resolves.toBe(pack)

    expect(gateway.build_context).toHaveBeenCalledWith({
      tenantId,
      agentId: 'xiwei',
      actorKind: 'LONG_LIVED',
      actorId,
      requestId,
    }, {
      taskId: requestId,
      entity: { type: 'product', id: productId },
      goal: 'Extract evidence-grounded product knowledge.',
      query: 'precision gear tolerance attributes',
      workingMemory: ['Only current segments are valid citations.'],
      maxTokens: 2_048,
      maxMemoryItems: 8,
      includeGlobal: true,
    })
  })

  it('degrades an unexpected memory failure without failing agent execution', async () => {
    const onError = vi.fn()
    const runtime = new AgentMemoryRuntime({
      gateway: gatewayWithBuild(vi.fn(async () => { throw new Error('provider secret') })),
      onError,
    })
    const tenantId = randomUUID()
    const requestId = randomUUID()

    const pack = await runtime.prepare({
      tenantId,
      agent: CORE_AGENTS.xiwei,
      actorId: randomUUID(),
      requestId,
      taskId: requestId,
      goal: 'Extract product knowledge.',
      workingMemory: ['current evidence remains authoritative'],
    })

    expect(pack).toMatchObject({
      tenantId,
      agentId: 'xiwei',
      taskId: requestId,
      businessFacts: [],
      memories: [],
      workingMemory: ['current evidence remains authoritative'],
    })
    expect(onError).toHaveBeenCalledWith({ code: 'AGENT_MEMORY_CONTEXT_UNAVAILABLE', agentId: 'xiwei' })
  })

  it('gives a dynamic subagent only a frozen bounded context view', () => {
    const pack = contextPack({
      tenantId: randomUUID(),
      agentId: 'xiwei',
      taskId: randomUUID(),
      productId: randomUUID(),
      memories: Array.from({ length: 5 }, (_, index) => memory(`memory-${index}`, 10 - index)),
    })
    const runtime = new AgentMemoryRuntime({ gateway: gatewayWithBuild(vi.fn()), onError: vi.fn() })

    const view = runtime.subagentContext(pack, { maxMemoryItems: 2, maxTokens: 512 })

    expect(view.memories.map(({ id }) => id)).toEqual(['memory-0', 'memory-1'])
    expect(view.maxTokens).toBe(512)
    expect(view.estimatedTokens).toBeLessThanOrEqual(512)
    expect(Object.isFrozen(view)).toBe(true)
    expect('gateway' in view).toBe(false)
    expect('record_experience' in view).toBe(false)
  })
})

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
