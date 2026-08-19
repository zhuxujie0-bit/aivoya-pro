import { randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { RunReflectionMemoryAdapter } from './run-reflection-memory-adapter.js'

describe('RunReflectionMemoryAdapter', () => {
  it('only translates immutable candidates loaded from the stored Reflection', async () => {
    const reflectionId = randomUUID()
    const loaded = [{
      candidateKey: 'evidence-grounding', admissionRuleId: 'xiwei-run-reflection',
      scope: 'AGENT' as const, reason: 'IMPORTANT_FAILURE' as const,
      transferableGuidance: 'When extraction evidence is insufficient, stop and request current Evidence.',
      importance: 92, entity: { type: 'product-category', id: 'precision-component' },
      evidenceRefs: [`run-summary:${randomUUID()}`], metadata: { reflectionId },
    }]
    const source = { loadReflectionCandidates: vi.fn(async () => loaded) }
    const adapter = new RunReflectionMemoryAdapter(source)
    const event = {
      tenantId: randomUUID(), eventId: randomUUID(), actorId: randomUUID(), occurredAt: new Date(),
      name: 'agent.reflection.completed', aggregateType: 'agent_reflection', aggregateId: reflectionId,
      publicPayload: { reflectionId },
    }

    await expect(adapter.loadCandidates(event)).resolves.toEqual(loaded)
    expect(source.loadReflectionCandidates).toHaveBeenCalledWith(event)
    expect(adapter).toMatchObject({
      adapterId: 'run-reflection', adapterVersion: '1.0.0',
      selector: { eventName: 'agent.reflection.completed', aggregateType: 'agent_reflection' },
    })
  })

  it('returns nothing for a mismatched event payload', async () => {
    const source = { loadReflectionCandidates: vi.fn() }
    const adapter = new RunReflectionMemoryAdapter(source)
    await expect(adapter.loadCandidates({
      tenantId: randomUUID(), eventId: randomUUID(), actorId: randomUUID(), occurredAt: new Date(),
      name: 'agent.reflection.completed', aggregateType: 'agent_reflection', aggregateId: randomUUID(),
      publicPayload: { reflectionId: randomUUID() },
    })).resolves.toEqual([])
    expect(source.loadReflectionCandidates).not.toHaveBeenCalled()
  })
})
