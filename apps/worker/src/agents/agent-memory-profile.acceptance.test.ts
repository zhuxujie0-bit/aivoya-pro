import { randomUUID } from 'node:crypto'

import type { ContextPack, MemoryGateway } from '@aivoya/memory'
import { describe, expect, it, vi } from 'vitest'

import { AgentMemoryEventProjector } from './agent-memory-event-projector.js'
import { AgentMemoryRuntime } from './agent-memory-runtime.js'
import { AgentMemoryRegistry, profileVersionFor } from './memory-profile-registry.js'
import type { AgentMemoryRegistration, ExperienceCandidate } from './memory-profile.js'
import { ProfileScopedMemoryBankRouter } from './profile-scoped-memory-router.js'
import { registrationWithReads } from './profile-scoped-memory-router.test.js'

describe('Agent Memory Profile acceptance', () => {
  it('onboards a second Agent by registration without changing Runtime or Projector', async () => {
    const first = registrationWithReads(['TASK', 'AGENT'])
    const candidates = [candidate('decision-a'), candidate('decision-b')]
    const second = secondAgentRegistration(candidates)
    const registry = new AgentMemoryRegistry([first, second], ['knowledge-evidence'])
    const registered = registry.get('second-agent')
    const tenantId = randomUUID()
    const productId = randomUUID()
    const gateway = gatewayForPack({
      tenantId, agentId: 'second-agent', entity: { type: 'product', id: productId },
      goal: 'Analyze current evidence.', workingMemory: [], businessFacts: [], memories: [],
      estimatedTokens: 30, maxTokens: 512,
    })
    const router = new ProfileScopedMemoryBankRouter(registered.profile)
    const runtime = new AgentMemoryRuntime({
      registry,
      gatewayFor: (agentId) => {
        expect(agentId).toBe('second-agent')
        return { gateway, router }
      },
      onError: vi.fn(), onTelemetry: vi.fn(),
    })

    await expect(runtime.prepare({
      tenantId, agentId: 'second-agent', actorId: randomUUID(), requestId: randomUUID(),
      entity: { type: 'product', id: productId }, goal: 'Analyze current evidence.',
    })).resolves.toMatchObject({ agentId: 'second-agent', memories: [] })
    expect(router.routeRecall({
      tenantId, agentId: 'second-agent', actorKind: 'LONG_LIVED',
      actorId: randomUUID(), requestId: randomUUID(),
    }, {
      query: 'evidence', projectId: randomUUID(), includeGlobal: true, maxItems: 8, maxTokens: 512,
    }).map(({ bankClass }) => bankClass)).toEqual(['PRIVATE'])

    const evaluations = {
      claim: vi.fn(async () => ({ status: 'CLAIMED' as const })),
      enumerated: vi.fn(async () => undefined), fail: vi.fn(async () => undefined),
    }
    const candidateReceipts = {
      claim: vi.fn(async () => ({ status: 'CLAIMED' as const })),
      complete: vi.fn(async () => undefined), ignore: vi.fn(async () => undefined),
      fail: vi.fn(async () => undefined),
    }
    const projector = new AgentMemoryEventProjector({
      evaluations, candidates: candidateReceipts, gateway,
      authorities: { get: () => ({
        authorityId: 'knowledge-evidence', verify: async () => ({ status: 'VERIFIED' }),
      }) },
      leaseOwner: 'acceptance-worker', onTelemetry: vi.fn(),
    })
    await expect(projector.project(registered, registered.eventAdapters[0]!, {
      tenantId, eventId: randomUUID(), actorId: randomUUID(), occurredAt: new Date(),
      name: 'analysis.completed', aggregateType: 'analysis', aggregateId: randomUUID(), publicPayload: {},
    })).resolves.toEqual({ enumerated: 2, completed: 2, ignored: 0, failed: 0 })
    expect(gateway.record_experience).toHaveBeenCalledTimes(2)
  })
})

function secondAgentRegistration(candidates: readonly ExperienceCandidate[]): AgentMemoryRegistration {
  const template = registrationWithReads(['TASK', 'AGENT'])
  const base = {
    ...template.profile,
    agentId: 'second-agent',
    profileVersion: 'placeholder',
    experienceAdmissionPolicy: { rules: [{
      ...template.profile.experienceAdmissionPolicy.rules[0]!,
      adapterId: 'analysis-outcome',
    }] },
  }
  return {
    profile: { ...base, profileVersion: profileVersionFor(base, '1.0.0') },
    tuning: template.tuning,
    eventAdapters: [{
      adapterId: 'analysis-outcome', adapterVersion: '1.0.0',
      selector: { eventName: 'analysis.completed', aggregateType: 'analysis' },
      loadCandidates: async () => candidates,
    }],
  }
}

function candidate(candidateKey: string): ExperienceCandidate {
  return {
    candidateKey, admissionRuleId: 'human-correction', scope: 'AGENT', reason: 'HUMAN_CORRECTION',
    transferableGuidance: 'Use this high-value decision pattern only after checking current Evidence.',
    importance: 95, entity: { type: 'product-category', id: 'precision-component' },
    evidenceRefs: [`knowledge-evidence:${randomUUID()}`], metadata: {},
  }
}

function gatewayForPack(pack: ContextPack) {
  return {
    build_context: vi.fn(async () => pack),
    record_experience: vi.fn(async () => ({
      id: randomUUID(), state: 'ACTIVE' as const, deduplicated: false,
    })),
    recall: vi.fn(), invalidate: vi.fn(), feedback: vi.fn(),
  } as unknown as MemoryGateway & {
    build_context: ReturnType<typeof vi.fn>
    record_experience: ReturnType<typeof vi.fn>
  }
}
