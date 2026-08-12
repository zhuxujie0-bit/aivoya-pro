import { createHash } from 'node:crypto'

import type {
  MemoryEventCandidateKey,
  MemoryEventCandidatePolicy,
  MemoryEventEvaluationKey,
  MemoryEventProjectionClaim,
} from '@aivoya/database'
import type { MemoryGateway } from '@aivoya/memory'

import { AgentMemoryAdmission } from './agent-memory-admission.js'
import type {
  AgentMemoryEventAdapter,
  ExperienceCandidate,
  RegisteredAgentMemoryProfile,
  UnifiedSystemEvent,
} from './memory-profile.js'

export type EvidenceVerification = Readonly<{ status: 'VERIFIED' | 'INVALID'; reason?: string }>

export interface EvidenceAuthority {
  readonly authorityId: string
  verify(input: Readonly<{
    authorityId: string
    tenantId: string
    sourceEventId: string
    entity?: ExperienceCandidate['entity']
    evidenceRefs: readonly string[]
  }>): Promise<EvidenceVerification>
}

export interface EvidenceAuthorityRegistry {
  get(authorityId: string): EvidenceAuthority
}

export type AgentMemoryProjectionErrorCode =
  | 'DUPLICATE_CANDIDATE_KEY'
  | 'ADAPTER_OUTPUT_DRIFT'

export class AgentMemoryProjectionError extends Error {
  constructor(readonly code: AgentMemoryProjectionErrorCode) {
    super(code)
    this.name = 'AgentMemoryProjectionError'
  }
}

type EvaluationReceipts = Readonly<{
  claim(input: MemoryEventEvaluationKey & Readonly<{
    leaseOwner: string
    now: Date
  }>): Promise<
    | Readonly<{ status: 'CLAIMED' | 'BUSY' }>
    | Readonly<{ status: 'ENUMERATED'; candidateCount: number; candidateManifestHash: string }>
  >
  enumerated(input: MemoryEventEvaluationKey & Readonly<{
    candidateCount: number
    candidateManifestHash: string
  }>): Promise<void>
  fail(input: MemoryEventEvaluationKey & Readonly<{ failureCode: string }>): Promise<void>
}>

type CandidateReceipts = Readonly<{
  claim(input: MemoryEventCandidateKey & MemoryEventCandidatePolicy & Readonly<{
    leaseOwner: string
    now: Date
  }>): Promise<MemoryEventProjectionClaim>
  complete(input: MemoryEventCandidateKey & Readonly<{ memoryRecordId: string }>): Promise<void>
  ignore(input: MemoryEventCandidateKey & Readonly<{ reason: string }>): Promise<void>
  fail(input: MemoryEventCandidateKey & Readonly<{ failureCode: string }>): Promise<void>
}>

export class AgentMemoryEventProjector {
  private readonly admission = new AgentMemoryAdmission()

  constructor(private readonly dependencies: Readonly<{
    evaluations: EvaluationReceipts
    candidates: CandidateReceipts
    gateway: Pick<MemoryGateway, 'record_experience'>
    authorities: EvidenceAuthorityRegistry
    leaseOwner: string
    onTelemetry: (event: Readonly<Record<string, unknown>>) => void
  }>) {}

  async project(
    registration: RegisteredAgentMemoryProfile,
    adapter: AgentMemoryEventAdapter,
    event: UnifiedSystemEvent,
  ): Promise<Readonly<{ enumerated: number; completed: number; ignored: number; failed: number }>> {
    const evaluationKey = this.evaluationKey(registration, adapter, event)
    const claim = await this.dependencies.evaluations.claim({
      ...evaluationKey, leaseOwner: this.dependencies.leaseOwner, now: new Date(),
    })
    if (claim.status === 'BUSY') return { enumerated: 0, completed: 0, ignored: 0, failed: 0 }

    let candidates: readonly ExperienceCandidate[]
    try {
      candidates = await adapter.loadCandidates(event)
    } catch (error) {
      if (claim.status === 'CLAIMED') {
        await this.dependencies.evaluations.fail({ ...evaluationKey, failureCode: 'ADAPTER_LOAD_FAILED' })
      }
      throw error
    }
    const manifest = candidateManifest(candidates)
    if (manifest.duplicate) {
      if (claim.status === 'CLAIMED') {
        await this.dependencies.evaluations.fail({
          ...evaluationKey, failureCode: 'DUPLICATE_CANDIDATE_KEY',
        })
      }
      throw new AgentMemoryProjectionError('DUPLICATE_CANDIDATE_KEY')
    }
    if (claim.status === 'ENUMERATED') {
      if (claim.candidateCount !== candidates.length || claim.candidateManifestHash !== manifest.hash) {
        throw new AgentMemoryProjectionError('ADAPTER_OUTPUT_DRIFT')
      }
    } else {
      await this.dependencies.evaluations.enumerated({
        ...evaluationKey, candidateCount: candidates.length, candidateManifestHash: manifest.hash,
      })
    }

    const result = { enumerated: candidates.length, completed: 0, ignored: 0, failed: 0 }
    for (const candidate of candidates) {
      let outcome: 'completed' | 'ignored' | 'failed'
      try {
        outcome = await this.projectCandidate(registration, adapter, event, candidate)
      } catch {
        outcome = 'failed'
        this.emit({
          code: 'MEMORY_CANDIDATE_PROJECTION_FAILED',
          tenantId: event.tenantId, sourceEventId: event.eventId,
          agentId: registration.profile.agentId,
          profileVersion: registration.profile.profileVersion,
          tuningVersion: registration.tuning.tuningVersion,
          adapterId: adapter.adapterId, adapterVersion: adapter.adapterVersion,
          admissionRuleId: candidate.admissionRuleId, candidateKey: candidate.candidateKey,
        })
      }
      result[outcome] += 1
    }
    return result
  }

  private async projectCandidate(
    registration: RegisteredAgentMemoryProfile,
    adapter: AgentMemoryEventAdapter,
    event: UnifiedSystemEvent,
    candidate: ExperienceCandidate,
  ): Promise<'completed' | 'ignored' | 'failed'> {
    const key = this.candidateKey(registration, event, candidate)
    const decision = this.admission.evaluate(registration, adapter.adapterId, candidate)
    const rule = registration.profile.experienceAdmissionPolicy.rules.find(
      ({ admissionRuleId }) => admissionRuleId === candidate.admissionRuleId,
    )
    const authorityId = rule?.evidence.authorityId ?? 'unresolved-authority'
    const policy = this.policy(registration, adapter, authorityId)
    const claim = await this.dependencies.candidates.claim({
      ...key, ...policy, leaseOwner: this.dependencies.leaseOwner, now: new Date(),
    })
    if (claim.status === 'COMPLETED') return 'completed'
    if (claim.status === 'IGNORED') return 'ignored'
    if (claim.status === 'BUSY') return 'failed'
    if (decision.status === 'IGNORED') {
      await this.dependencies.candidates.ignore({ ...key, reason: decision.reason })
      this.emit({ code: 'MEMORY_CANDIDATE_IGNORED', ...policy, ...key, reason: decision.reason })
      return 'ignored'
    }

    let verification: EvidenceVerification
    try {
      verification = await this.dependencies.authorities.get(decision.rule.evidence.authorityId).verify({
        authorityId: decision.rule.evidence.authorityId,
        tenantId: event.tenantId,
        sourceEventId: event.eventId,
        ...(candidate.entity === undefined ? {} : { entity: candidate.entity }),
        evidenceRefs: candidate.evidenceRefs,
      })
    } catch {
      await this.dependencies.candidates.fail({ ...key, failureCode: 'EVIDENCE_AUTHORITY_FAILED' })
      this.emit({ code: 'MEMORY_CANDIDATE_FAILED', ...policy, ...key, failureCode: 'EVIDENCE_AUTHORITY_FAILED' })
      return 'failed'
    }
    if (verification.status === 'INVALID') {
      await this.dependencies.candidates.ignore({ ...key, reason: 'EVIDENCE_INVALID' })
      this.emit({ code: 'MEMORY_CANDIDATE_IGNORED', ...policy, ...key, reason: 'EVIDENCE_INVALID' })
      return 'ignored'
    }
    try {
      const recorded = await this.dependencies.gateway.record_experience({
        tenantId: event.tenantId, agentId: registration.profile.agentId,
        actorKind: 'LONG_LIVED', actorId: event.actorId, requestId: event.eventId,
      }, {
        scope: candidate.scope, reason: candidate.reason,
        content: candidate.transferableGuidance, importance: candidate.importance,
        occurredAt: event.occurredAt.toISOString(),
        ...(candidate.taskId === undefined ? {} : { taskId: candidate.taskId }),
        ...(candidate.projectId === undefined ? {} : { projectId: candidate.projectId }),
        ...(candidate.entity === undefined ? {} : { entity: candidate.entity }),
        ...(candidate.outcome === undefined ? {} : { outcome: candidate.outcome }),
        sourceEventId: event.eventId, evidenceRefs: [...new Set(candidate.evidenceRefs)],
        metadata: {
          ...candidate.metadata,
          memoryProfileVersion: registration.profile.profileVersion,
          memoryProfileDigest: registration.profileDigest,
          memoryTuningVersion: registration.tuning.tuningVersion,
          memoryImportanceThreshold: registration.tuning.importanceThreshold,
          memoryAdapterId: adapter.adapterId,
          memoryAdapterVersion: adapter.adapterVersion,
          memoryAdmissionRuleId: candidate.admissionRuleId,
          memoryCandidateKey: candidate.candidateKey,
          memoryEvidenceAuthorityId: decision.rule.evidence.authorityId,
          sourceEventId: event.eventId,
        },
      })
      await this.dependencies.candidates.complete({ ...key, memoryRecordId: recorded.id })
      this.emit({ code: 'MEMORY_CANDIDATE_COMPLETED', ...policy, ...key })
      return 'completed'
    } catch {
      await this.dependencies.candidates.fail({ ...key, failureCode: 'MEMORY_WRITE_FAILED' })
      this.emit({ code: 'MEMORY_CANDIDATE_FAILED', ...policy, ...key, failureCode: 'MEMORY_WRITE_FAILED' })
      return 'failed'
    }
  }

  private evaluationKey(
    registration: RegisteredAgentMemoryProfile,
    adapter: AgentMemoryEventAdapter,
    event: UnifiedSystemEvent,
  ): MemoryEventEvaluationKey {
    return {
      tenantId: event.tenantId, sourceEventId: event.eventId,
      agentId: registration.profile.agentId, adapterId: adapter.adapterId,
      adapterVersion: adapter.adapterVersion,
    }
  }

  private candidateKey(
    registration: RegisteredAgentMemoryProfile,
    event: UnifiedSystemEvent,
    candidate: ExperienceCandidate,
  ): MemoryEventCandidateKey {
    return {
      tenantId: event.tenantId, sourceEventId: event.eventId,
      agentId: registration.profile.agentId, admissionRuleId: candidate.admissionRuleId,
      candidateKey: candidate.candidateKey,
    }
  }

  private policy(
    registration: RegisteredAgentMemoryProfile,
    adapter: AgentMemoryEventAdapter,
    evidenceAuthorityId: string,
  ): MemoryEventCandidatePolicy {
    return {
      profileVersion: registration.profile.profileVersion,
      profileDigest: registration.profileDigest,
      tuningVersion: registration.tuning.tuningVersion,
      importanceThreshold: registration.tuning.importanceThreshold,
      adapterId: adapter.adapterId, adapterVersion: adapter.adapterVersion, evidenceAuthorityId,
    }
  }

  private emit(value: Readonly<Record<string, unknown>>): void {
    try { this.dependencies.onTelemetry(value) } catch { /* telemetry is best effort */ }
  }
}

function candidateManifest(candidates: readonly ExperienceCandidate[]): { duplicate: boolean; hash: string } {
  const keys = candidates.map(({ admissionRuleId, candidateKey }) => `${admissionRuleId}\u0000${candidateKey}`)
  const serialized = candidates.map((candidate) => canonicalJson(candidate)).sort()
  return {
    duplicate: new Set(keys).size !== keys.length,
    hash: createHash('sha256').update(serialized.join('\n')).digest('hex'),
  }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}
