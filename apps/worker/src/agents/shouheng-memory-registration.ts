import { KnowledgeCorrectionMemoryAdapter, type KnowledgeCorrectionSourceLoader } from './knowledge-correction-memory-adapter.js'
import type { AgentMemoryProfile, AgentMemoryRegistration } from './memory-profile.js'
import { RunReflectionMemoryAdapter, type RunReflectionCandidateSource } from './run-reflection-memory-adapter.js'

// Security contract constants are intentionally explicit. Any Profile change must update both.
export const SHOUHENG_MEMORY_PROFILE_VERSION = '1.0.0+sha256.f6c7e5758b6f'
export const SHOUHENG_MEMORY_PROFILE_DIGEST = 'f6c7e5758b6fd88262a12484d79fe290f1bdd672251fed4e2a81a09edb91d9bf'

export function createShouhengMemoryRegistration(
  source: KnowledgeCorrectionSourceLoader,
  reflectionSource: RunReflectionCandidateSource = {
    loadReflectionCandidates: async () => [],
  },
): AgentMemoryRegistration {
  const base = profileBase()
  return {
    profile: { ...base, profileVersion: SHOUHENG_MEMORY_PROFILE_VERSION },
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
    agentId: 'shouheng', profileVersion: '0.0.0+sha256.000000000000',
    scopePolicy: {
      writableScopes: ['AGENT'],
      readableScopes: ['TASK', 'AGENT', 'TENANT', 'GLOBAL'],
    },
    relevantEntities: [
      { entityType: 'content', operations: ['RECALL'] },
      { entityType: 'policy', operations: ['RECALL'] },
      { entityType: 'compliance-review', operations: ['RECORD'] },
    ],
    recallPolicy: {
      requireEntityMatch: true, allowTaskMemory: true, allowProjectMemory: false,
      allowTenantMemory: true, allowGlobalMemory: true,
    },
    experienceAdmissionPolicy: { rules: [
      {
        admissionRuleId: 'human-knowledge-correction', adapterId: 'knowledge-correction',
        allowedScopes: ['AGENT'], allowedReasons: ['HUMAN_CORRECTION'],
        allowedEntityTypes: ['compliance-review'],
        evidence: { authorityId: 'knowledge-evidence', requirement: 'REQUIRED', minimumEvidenceCount: 1 },
        transferableGuidance: { minimumLength: 20, maximumLength: 2_000 },
      },
      {
        admissionRuleId: 'shouheng-run-reflection', adapterId: 'run-reflection',
        allowedScopes: ['AGENT'],
        allowedReasons: ['HUMAN_CORRECTION', 'IMPORTANT_FAILURE'],
        allowedEntityTypes: ['compliance-review'],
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
