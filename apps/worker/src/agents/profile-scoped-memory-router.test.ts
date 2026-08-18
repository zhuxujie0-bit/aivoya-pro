import { randomUUID } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { AgentMemoryRegistry, profileVersionFor } from './memory-profile-registry.js'
import type { AgentMemoryProfile, AgentMemoryRegistration } from './memory-profile.js'
import { ProfileScopedMemoryBankRouter } from './profile-scoped-memory-router.js'

describe('ProfileScopedMemoryBankRouter', () => {
  it('removes forbidden project, tenant, and global banks before Recall', () => {
    const registration = registrationWithReads(['TASK', 'AGENT'])
    const registered = new AgentMemoryRegistry([registration], ['knowledge-evidence']).get('analysis-agent')
    const router = new ProfileScopedMemoryBankRouter(registered.profile)

    const banks = router.routeRecall({
      tenantId: randomUUID(),
      agentId: 'analysis-agent',
      actorKind: 'LONG_LIVED',
      actorId: randomUUID(),
      requestId: randomUUID(),
    }, {
      query: 'current product tolerance',
      taskId: randomUUID(),
      projectId: randomUUID(),
      includeGlobal: true,
      maxItems: 8,
      maxTokens: 1_024,
    })

    expect(banks.map(({ bankClass }) => bankClass)).toEqual(['PRIVATE'])
    expect(banks[0]!.tagGroups).toEqual([{ or: [
      { tags: ['scope:agent'], match: 'all_strict' },
      expect.objectContaining({ tags: expect.arrayContaining(['scope:task']) }),
    ] }])
  })

  it('removes task tag groups when only Agent-private Recall is allowed', () => {
    const registration = registrationWithReads(['AGENT', 'TENANT'])
    const registered = new AgentMemoryRegistry([registration], ['knowledge-evidence']).get('analysis-agent')
    const router = new ProfileScopedMemoryBankRouter(registered.profile)

    const banks = router.routeRecall({
      tenantId: randomUUID(), agentId: 'analysis-agent', actorKind: 'LONG_LIVED',
      actorId: randomUUID(), requestId: randomUUID(),
    }, {
      query: 'current product tolerance', taskId: randomUUID(), includeGlobal: true,
      maxItems: 8, maxTokens: 1_024,
    })

    expect(banks.map(({ bankClass }) => bankClass)).toEqual(['PRIVATE', 'TENANT'])
    expect(banks[0]!.tagGroups).toEqual([{ or: [
      { tags: ['scope:agent'], match: 'all_strict' },
    ] }])
  })
})

export function registrationWithReads(readableScopes: AgentMemoryProfile['scopePolicy']['readableScopes']): AgentMemoryRegistration {
  const base: AgentMemoryProfile = {
    agentId: 'analysis-agent',
    profileVersion: 'placeholder',
    scopePolicy: { writableScopes: ['AGENT'], readableScopes },
    relevantEntities: [{ entityType: 'product', operations: ['RECALL'] }, {
      entityType: 'product-category', operations: ['RECORD'],
    }],
    recallPolicy: {
      requireEntityMatch: true,
      allowTaskMemory: readableScopes.includes('TASK'),
      allowProjectMemory: readableScopes.includes('PROJECT'),
      allowTenantMemory: readableScopes.includes('TENANT'),
      allowGlobalMemory: readableScopes.includes('GLOBAL'),
    },
    experienceAdmissionPolicy: { rules: [{
      admissionRuleId: 'human-correction', adapterId: 'knowledge-correction',
      allowedScopes: ['AGENT'], allowedReasons: ['HUMAN_CORRECTION'],
      allowedEntityTypes: ['product-category'],
      evidence: { authorityId: 'knowledge-evidence', requirement: 'REQUIRED', minimumEvidenceCount: 1 },
      transferableGuidance: { minimumLength: 20, maximumLength: 2_000 },
    }] },
    evidenceAuthority: { allowedAuthorities: ['knowledge-evidence'] },
    sharedMemoryPermissions: {
      project: readableScopes.includes('PROJECT') ? 'READ' : 'NONE',
      tenant: readableScopes.includes('TENANT') ? 'READ' : 'NONE',
      global: readableScopes.includes('GLOBAL') ? 'READ' : 'NONE',
    },
    subagentPolicy: { mayReceiveBusinessFacts: true, mayReceiveRecalledMemory: true, maxDelegationDepth: 1 },
  }
  const profile = { ...base, profileVersion: profileVersionFor(base, '1.0.0') }
  return {
    profile,
    tuning: {
      tuningVersion: '1.0.0', contextMaxTokens: 1_024, recallTopK: 4,
      importanceThreshold: 80, subagentContextMaxTokens: 384, subagentRecallTopK: 1,
    },
    eventAdapters: [{
      adapterId: 'knowledge-correction', adapterVersion: '1.0.0',
      selector: { eventName: 'knowledge.updated', aggregateType: 'knowledge_entry' },
      loadCandidates: async () => [],
    }],
  }
}
