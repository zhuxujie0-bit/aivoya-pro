import { KnowledgeCorrectionMemoryAdapter, type KnowledgeCorrectionSourceLoader } from './knowledge-correction-memory-adapter.js'
import type { AgentMemoryProfile, AgentMemoryRegistration } from './memory-profile.js'
import { RunReflectionMemoryAdapter, type RunReflectionCandidateSource } from './run-reflection-memory-adapter.js'

// Security contract constants are intentionally explicit. Any Profile change must update both.
export const ZHIBI_MEMORY_PROFILE_VERSION = '1.0.0+sha256.7315e79a2103'
export const ZHIBI_MEMORY_PROFILE_DIGEST = '7315e79a210314ebec18144984999909ec39017d9a51237e903871e9c1358257'

export function createZhibiMemoryRegistration(
  source: KnowledgeCorrectionSourceLoader,
  reflectionSource: RunReflectionCandidateSource = {
    loadReflectionCandidates: async () => [],
  },
): AgentMemoryRegistration {
  const base = profileBase()
  return {
    profile: { ...base, profileVersion: ZHIBI_MEMORY_PROFILE_VERSION },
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
    agentId: 'zhibi', profileVersion: '0.0.0+sha256.000000000000',
    scopePolicy: {
      writableScopes: ['AGENT'],
      readableScopes: ['TASK', 'AGENT', 'TENANT', 'GLOBAL'],
    },
    relevantEntities: [
      { entityType: 'content', operations: ['RECALL'] },
      { entityType: 'conversation', operations: ['RECALL'] },
      { entityType: 'content-drafting', operations: ['RECORD'] },
    ],
    recallPolicy: {
      requireEntityMatch: true, allowTaskMemory: true, allowProjectMemory: false,
      allowTenantMemory: true, allowGlobalMemory: true,
    },
    experienceAdmissionPolicy: { rules: [
      {
        admissionRuleId: 'human-knowledge-correction', adapterId: 'knowledge-correction',
        allowedScopes: ['AGENT'], allowedReasons: ['HUMAN_CORRECTION'],
        allowedEntityTypes: ['content-drafting'],
        evidence: { authorityId: 'knowledge-evidence', requirement: 'REQUIRED', minimumEvidenceCount: 1 },
        transferableGuidance: { minimumLength: 20, maximumLength: 2_000 },
      },
      {
        admissionRuleId: 'zhibi-run-reflection', adapterId: 'run-reflection',
        allowedScopes: ['AGENT'],
        allowedReasons: ['HUMAN_CORRECTION', 'IMPORTANT_FAILURE'],
        allowedEntityTypes: ['content-drafting'],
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
