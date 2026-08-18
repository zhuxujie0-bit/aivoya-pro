import type {
  ExperienceAdmissionRule,
  ExperienceCandidate,
  RegisteredAgentMemoryProfile,
} from './memory-profile.js'

export type AgentMemoryAdmissionIgnoredReason =
  | 'ADMISSION_RULE_NOT_FOUND'
  | 'ADAPTER_RULE_MISMATCH'
  | 'SCOPE_FORBIDDEN'
  | 'REASON_FORBIDDEN'
  | 'ENTITY_FORBIDDEN'
  | 'SHARED_MEMORY_WRITE_FORBIDDEN'
  | 'GUIDANCE_LENGTH_INVALID'
  | 'IMPORTANCE_BELOW_THRESHOLD'
  | 'EVIDENCE_COUNT_INVALID'
  | 'TRUSTED_METADATA_COLLISION'

export type AgentMemoryAdmissionDecision =
  | Readonly<{ status: 'ACCEPTED'; rule: ExperienceAdmissionRule }>
  | Readonly<{ status: 'IGNORED'; reason: AgentMemoryAdmissionIgnoredReason }>

const TRUSTED_METADATA_KEYS = new Set([
  'memoryProfileVersion', 'memoryProfileDigest', 'memoryTuningVersion',
  'memoryImportanceThreshold', 'memoryAdapterId', 'memoryAdapterVersion',
  'memoryAdmissionRuleId', 'memoryCandidateKey', 'memoryEvidenceAuthorityId', 'sourceEventId',
])

export class AgentMemoryAdmission {
  evaluate(
    registration: RegisteredAgentMemoryProfile,
    adapterId: string,
    candidate: ExperienceCandidate,
  ): AgentMemoryAdmissionDecision {
    const rule = registration.profile.experienceAdmissionPolicy.rules.find(
      ({ admissionRuleId }) => admissionRuleId === candidate.admissionRuleId,
    )
    if (!rule) return ignored('ADMISSION_RULE_NOT_FOUND')
    if (rule.adapterId !== adapterId) return ignored('ADAPTER_RULE_MISMATCH')
    if (!rule.allowedScopes.includes(candidate.scope)) return ignored('SCOPE_FORBIDDEN')
    if (!rule.allowedReasons.includes(candidate.reason)) return ignored('REASON_FORBIDDEN')
    if (!candidate.entity || !rule.allowedEntityTypes.includes(candidate.entity.type)) {
      return ignored('ENTITY_FORBIDDEN')
    }
    if (candidate.scope === 'PROJECT'
      && registration.profile.sharedMemoryPermissions.project !== 'READ_WRITE') {
      return ignored('SHARED_MEMORY_WRITE_FORBIDDEN')
    }
    if (candidate.scope === 'TENANT'
      && registration.profile.sharedMemoryPermissions.tenant !== 'READ_WRITE') {
      return ignored('SHARED_MEMORY_WRITE_FORBIDDEN')
    }
    const length = candidate.transferableGuidance.trim().length
    if (length < rule.transferableGuidance.minimumLength
      || length > rule.transferableGuidance.maximumLength) {
      return ignored('GUIDANCE_LENGTH_INVALID')
    }
    if (candidate.importance < registration.tuning.importanceThreshold) {
      return ignored('IMPORTANCE_BELOW_THRESHOLD')
    }
    const evidenceCount = new Set(candidate.evidenceRefs).size
    if ((rule.evidence.requirement === 'REQUIRED'
        && evidenceCount < (rule.evidence.minimumEvidenceCount ?? 1))
      || (rule.evidence.requirement === 'FORBIDDEN' && evidenceCount > 0)) {
      return ignored('EVIDENCE_COUNT_INVALID')
    }
    if (Object.keys(candidate.metadata).some((key) => TRUSTED_METADATA_KEYS.has(key))) {
      return ignored('TRUSTED_METADATA_COLLISION')
    }
    return { status: 'ACCEPTED', rule }
  }
}

function ignored(reason: AgentMemoryAdmissionIgnoredReason): AgentMemoryAdmissionDecision {
  return { status: 'IGNORED', reason }
}
