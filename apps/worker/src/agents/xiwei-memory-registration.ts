import { KnowledgeCorrectionMemoryAdapter, type KnowledgeCorrectionSourceLoader } from './knowledge-correction-memory-adapter.js'
import { profileVersionFor } from './memory-profile-registry.js'
import type { AgentMemoryProfile, AgentMemoryRegistration } from './memory-profile.js'

export function createXiweiMemoryRegistration(
  source: KnowledgeCorrectionSourceLoader,
): AgentMemoryRegistration {
  const base: AgentMemoryProfile = {
    agentId: 'xiwei', profileVersion: 'placeholder',
    scopePolicy: {
      writableScopes: ['AGENT'],
      readableScopes: ['TASK', 'AGENT', 'TENANT', 'GLOBAL'],
    },
    relevantEntities: [
      { entityType: 'product', operations: ['RECALL'] },
      { entityType: 'product-category', operations: ['RECORD'] },
    ],
    recallPolicy: {
      requireEntityMatch: true, allowTaskMemory: true, allowProjectMemory: false,
      allowTenantMemory: true, allowGlobalMemory: true,
    },
    experienceAdmissionPolicy: { rules: [{
      admissionRuleId: 'human-knowledge-correction', adapterId: 'knowledge-correction',
      allowedScopes: ['AGENT'], allowedReasons: ['HUMAN_CORRECTION'],
      allowedEntityTypes: ['product-category'],
      evidence: { authorityId: 'knowledge-evidence', requirement: 'REQUIRED', minimumEvidenceCount: 1 },
      transferableGuidance: { minimumLength: 20, maximumLength: 2_000 },
    }] },
    evidenceAuthority: { allowedAuthorities: ['knowledge-evidence'] },
    sharedMemoryPermissions: { project: 'NONE', tenant: 'READ', global: 'READ' },
    subagentPolicy: {
      mayReceiveBusinessFacts: true, mayReceiveRecalledMemory: true, maxDelegationDepth: 1,
    },
  }
  const profile = { ...base, profileVersion: profileVersionFor(base, '1.0.0') }
  return {
    profile,
    tuning: {
      tuningVersion: '1.0.0', contextMaxTokens: 2_048, recallTopK: 8,
      importanceThreshold: 80, subagentContextMaxTokens: 768, subagentRecallTopK: 3,
    },
    eventAdapters: [new KnowledgeCorrectionMemoryAdapter(source)],
  }
}
