import { KnowledgeCorrectionMemoryAdapter, type KnowledgeCorrectionSourceLoader } from './knowledge-correction-memory-adapter.js'
import type { AgentMemoryProfile, AgentMemoryRegistration } from './memory-profile.js'
import { RunReflectionMemoryAdapter, type RunReflectionCandidateSource } from './run-reflection-memory-adapter.js'

// Security contract constants are intentionally explicit. Any Profile change must update both.
export const GUANLAN_MEMORY_PROFILE_VERSION = '1.0.0+sha256.99ba40b85dce'
export const GUANLAN_MEMORY_PROFILE_DIGEST = '99ba40b85dceedc592249349e7990287a0de733bb21fbe7fd72b207b2dfe3719'

export function createGuanlanMemoryRegistration(
  source: KnowledgeCorrectionSourceLoader,
  reflectionSource: RunReflectionCandidateSource = {
    loadReflectionCandidates: async () => [],
  },
): AgentMemoryRegistration {
  const base = profileBase()
  return {
    profile: { ...base, profileVersion: GUANLAN_MEMORY_PROFILE_VERSION },
    tuning: {
      tuningVersion: '1.0.0', contextMaxTokens: 2_048, recallTopK: 8,
      importanceThreshold: 80, subagentContextMaxTokens: 768, subagentRecallTopK: 3,
    },
    eventAdapters: [
      new KnowledgeCorrectionMemoryAdapter(source),
      new RunReflectionMemoryAdapter(reflectionSource),
    ],
  }
}

function profileBase(): AgentMemoryProfile {
  return {
    agentId: 'guanlan', profileVersion: '0.0.0+sha256.000000000000',
    scopePolicy: {
      writableScopes: ['AGENT'],
      readableScopes: ['TASK', 'AGENT', 'TENANT', 'GLOBAL'],
    },
    relevantEntities: [
      { entityType: 'market', operations: ['RECALL'] },
      { entityType: 'product-category', operations: ['RECORD'] },
    ],
    recallPolicy: {
      requireEntityMatch: true, allowTaskMemory: true, allowProjectMemory: false,
      allowTenantMemory: true, allowGlobalMemory: true,
    },
    experienceAdmissionPolicy: { rules: [
      {
        admissionRuleId: 'human-knowledge-correction', adapterId: 'knowledge-correction',
        allowedScopes: ['AGENT'], allowedReasons: ['HUMAN_CORRECTION'],
        allowedEntityTypes: ['product-category'],
        evidence: { authorityId: 'knowledge-evidence', requirement: 'REQUIRED', minimumEvidenceCount: 1 },
        transferableGuidance: { minimumLength: 20, maximumLength: 2_000 },
      },
      {
        admissionRuleId: 'guanlan-run-reflection', adapterId: 'run-reflection',
        allowedScopes: ['AGENT'],
        allowedReasons: ['HUMAN_CORRECTION', 'IMPORTANT_FAILURE'],
        allowedEntityTypes: ['product-category'],
        evidence: { authorityId: 'run-journal-evidence', requirement: 'REQUIRED', minimumEvidenceCount: 1 },
        transferableGuidance: { minimumLength: 20, maximumLength: 2_000 },
      },
    ] },
    evidenceAuthority: { allowedAuthorities: ['knowledge-evidence', 'run-journal-evidence'] },
    sharedMemoryPermissions: { project: 'NONE', tenant: 'READ', global: 'READ' },
    subagentPolicy: {
      mayReceiveBusinessFacts: true, mayReceiveRecalledMemory: true, maxDelegationDepth: 1,
    },
  }
}
