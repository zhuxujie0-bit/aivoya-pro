import { describe, expect, it } from 'vitest'

import {
  AgentMemoryProfileRegistrationError,
  AgentMemoryRegistry,
  profileVersionFor,
} from './memory-profile-registry.js'
import type { AgentMemoryProfile, AgentMemoryRegistration } from './memory-profile.js'

describe('AgentMemoryRegistry', () => {
  it('returns a deeply frozen validated registration snapshot', () => {
    const registration = validRegistration()
    const registry = new AgentMemoryRegistry([registration], ['knowledge-evidence'])

    const stored = registry.get('analysis-agent')

    expect(stored.profile.agentId).toBe('analysis-agent')
    expect(stored.profileDigest).toMatch(/^[a-f0-9]{64}$/u)
    expect(Object.isFrozen(stored)).toBe(true)
    expect(Object.isFrozen(stored.profile)).toBe(true)
    expect(Object.isFrozen(stored.profile.experienceAdmissionPolicy.rules)).toBe(true)
    expect(Object.isFrozen(stored.tuning)).toBe(true)
    expect(Object.isFrozen(stored.eventAdapters)).toBe(true)
    expect(Object.isFrozen(stored.eventAdapters[0])).toBe(true)
    expect(Object.isFrozen(stored.eventAdapters[0]!.selector)).toBe(true)
    expect(Object.isFrozen(stored.eventAdapters[0]!.loadCandidates)).toBe(false)
  })

  it('snapshots Adapter security fields so post-registration mutation cannot change routing', () => {
    const registration = validRegistration()
    const adapter = registration.eventAdapters[0] as {
      adapterId: string
      selector: { eventName: string; aggregateType: string }
    }
    const stored = new AgentMemoryRegistry([registration], ['knowledge-evidence']).get('analysis-agent')

    adapter.adapterId = 'mutated-adapter'
    adapter.selector.eventName = 'mutated.event'

    expect(stored.eventAdapters[0]).toMatchObject({
      adapterId: 'knowledge-correction',
      selector: { eventName: 'knowledge.updated', aggregateType: 'knowledge_entry' },
    })
  })

  it.each([
    ['agent', (first: AgentMemoryRegistration) => [first, validRegistration()] as const],
    ['adapter', (first: AgentMemoryRegistration) => [{
      ...first,
      eventAdapters: [first.eventAdapters[0]!, first.eventAdapters[0]!],
    }] as const],
    ['selector', (first: AgentMemoryRegistration) => [{
      ...first,
      eventAdapters: [
        first.eventAdapters[0]!,
        { ...first.eventAdapters[0]!, adapterId: 'second-adapter' },
      ],
    }] as const],
    ['rule', (first: AgentMemoryRegistration) => [{
      ...first,
      profile: withVersion({
        ...first.profile,
        experienceAdmissionPolicy: { rules: [
          first.profile.experienceAdmissionPolicy.rules[0]!,
          first.profile.experienceAdmissionPolicy.rules[0]!,
        ] },
      }),
    }] as const],
  ])('rejects duplicate %s registration keys', (_kind, registrations) => {
    const first = validRegistration()

    expect(() => new AgentMemoryRegistry(registrations(first), ['knowledge-evidence']))
      .toThrow(AgentMemoryProfileRegistrationError)
  })

  it('rejects a rule that references a missing Adapter or Evidence Authority', () => {
    const registration = validRegistration()
    const missingAdapter = replaceRule(registration, { adapterId: 'missing-adapter' })
    const missingAuthority = replaceRule(registration, {
      evidence: { authorityId: 'missing-authority', requirement: 'REQUIRED', minimumEvidenceCount: 1 },
    })

    expect(() => new AgentMemoryRegistry([missingAdapter], ['knowledge-evidence']))
      .toThrowError(expect.objectContaining({ code: 'MEMORY_PROFILE_ADAPTER_NOT_REGISTERED' }))
    expect(() => new AgentMemoryRegistry([missingAuthority], ['knowledge-evidence']))
      .toThrowError(expect.objectContaining({ code: 'MEMORY_PROFILE_AUTHORITY_NOT_REGISTERED' }))
  })

  it('rejects writable GLOBAL scope and shared Scope contradictions', () => {
    const registration = validRegistration()
    const globalWrite = {
      ...registration,
      profile: withVersion({
        ...registration.profile,
        scopePolicy: { ...registration.profile.scopePolicy, writableScopes: ['GLOBAL'] as never },
      }),
    }
    const tenantContradiction = {
      ...registration,
      profile: withVersion({
        ...registration.profile,
        sharedMemoryPermissions: { ...registration.profile.sharedMemoryPermissions, tenant: 'READ' },
      }),
    }

    expect(() => new AgentMemoryRegistry([globalWrite], ['knowledge-evidence']))
      .toThrow(AgentMemoryProfileRegistrationError)
    expect(() => new AgentMemoryRegistry([tenantContradiction], ['knowledge-evidence']))
      .toThrowError(expect.objectContaining({ code: 'MEMORY_PROFILE_SCOPE_CONTRADICTION' }))
  })

  it('rejects security-contract drift under an old profileVersion', () => {
    const registration = validRegistration()
    const drifted = {
      ...registration,
      profile: {
        ...registration.profile,
        sharedMemoryPermissions: { ...registration.profile.sharedMemoryPermissions, tenant: 'READ' as const },
      },
    }

    expect(() => new AgentMemoryRegistry([drifted], ['knowledge-evidence']))
      .toThrowError(expect.objectContaining({ code: 'MEMORY_PROFILE_VERSION_DIGEST_MISMATCH' }))
  })
})

function validRegistration(): AgentMemoryRegistration {
  const profile = withVersion({
    agentId: 'analysis-agent',
    profileVersion: 'placeholder',
    scopePolicy: {
      writableScopes: ['AGENT', 'TENANT'],
      readableScopes: ['TASK', 'AGENT', 'TENANT', 'GLOBAL'],
    },
    relevantEntities: [{ entityType: 'product-category', operations: ['RECALL', 'RECORD'] }],
    recallPolicy: {
      requireEntityMatch: true,
      allowTaskMemory: true,
      allowProjectMemory: false,
      allowTenantMemory: true,
      allowGlobalMemory: true,
    },
    experienceAdmissionPolicy: { rules: [{
      admissionRuleId: 'human-correction',
      adapterId: 'knowledge-correction',
      allowedScopes: ['AGENT'],
      allowedReasons: ['HUMAN_CORRECTION'],
      allowedEntityTypes: ['product-category'],
      evidence: { authorityId: 'knowledge-evidence', requirement: 'REQUIRED', minimumEvidenceCount: 1 },
      transferableGuidance: { minimumLength: 20, maximumLength: 2_000 },
    }] },
    evidenceAuthority: { allowedAuthorities: ['knowledge-evidence'] },
    sharedMemoryPermissions: { project: 'NONE', tenant: 'READ_WRITE', global: 'READ' },
    subagentPolicy: {
      mayReceiveBusinessFacts: true,
      mayReceiveRecalledMemory: true,
      maxDelegationDepth: 1,
    },
  })
  return {
    profile,
    tuning: {
      tuningVersion: '1.0.0',
      contextMaxTokens: 2_048,
      recallTopK: 8,
      importanceThreshold: 80,
      subagentContextMaxTokens: 768,
      subagentRecallTopK: 3,
    },
    eventAdapters: [{
      adapterId: 'knowledge-correction',
      adapterVersion: '1.0.0',
      selector: { eventName: 'knowledge.updated', aggregateType: 'knowledge_entry' },
      loadCandidates: async () => [],
    }],
  }
}

function replaceRule(
  registration: AgentMemoryRegistration,
  changes: Partial<AgentMemoryProfile['experienceAdmissionPolicy']['rules'][number]>,
): AgentMemoryRegistration {
  return {
    ...registration,
    profile: withVersion({
      ...registration.profile,
      experienceAdmissionPolicy: { rules: [{
        ...registration.profile.experienceAdmissionPolicy.rules[0]!,
        ...changes,
      }] },
    }),
  }
}

function withVersion(profile: AgentMemoryProfile): AgentMemoryProfile {
  return { ...profile, profileVersion: profileVersionFor(profile, '1.0.0') }
}
