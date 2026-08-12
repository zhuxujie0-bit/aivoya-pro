import { KnowledgeCorrectionMemoryAdapter, type KnowledgeCorrectionSourceLoader } from './knowledge-correction-memory-adapter.js'
import type { AgentMemoryProfile, AgentMemoryRegistration } from './memory-profile.js'
import { RunReflectionMemoryAdapter, type RunReflectionCandidateSource } from './run-reflection-memory-adapter.js'

// Security contract constants are intentionally explicit. Any Profile change must update both.
export const XIWEI_MEMORY_PROFILE_VERSION = '2.1.0+sha256.b670547d6456'
export const XIWEI_MEMORY_PROFILE_DIGEST = 'b670547d645694cd1d9a61190e445c4fa4f257a6c4a8aa1402e00eca96a41906'

export function createXiweiMemoryRegistration(
  source: KnowledgeCorrectionSourceLoader,
  reflectionSource: RunReflectionCandidateSource = {
    loadReflectionCandidates: async () => [],
  },
): AgentMemoryRegistration {
  const base = profileBase()
  return {
    profile: { ...base, profileVersion: XIWEI_MEMORY_PROFILE_VERSION },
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
    agentId: 'xiwei', profileVersion: '0.0.0+sha256.000000000000',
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
    experienceAdmissionPolicy: { rules: [
      {
        admissionRuleId: 'human-knowledge-correction', adapterId: 'knowledge-correction',
        allowedScopes: ['AGENT'], allowedReasons: ['HUMAN_CORRECTION'],
        allowedEntityTypes: ['product-category'],
        evidence: { authorityId: 'knowledge-evidence', requirement: 'REQUIRED', minimumEvidenceCount: 1 },
        transferableGuidance: { minimumLength: 20, maximumLength: 2_000 },
      },
      {
        admissionRuleId: 'xiwei-run-reflection', adapterId: 'run-reflection',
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
