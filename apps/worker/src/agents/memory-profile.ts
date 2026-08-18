import type {
  ExperienceReason,
  MemoryEntityRef,
  MemoryScope,
} from '@aivoya/memory'

export type WritableMemoryScope = Exclude<MemoryScope, 'GLOBAL'>
export type MemoryEntityOperation = 'RECALL' | 'RECORD'
export type SharedMemoryPermission = 'NONE' | 'READ' | 'READ_WRITE'

export type ExperienceAdmissionRule = Readonly<{
  admissionRuleId: string
  adapterId: string
  allowedScopes: readonly WritableMemoryScope[]
  allowedReasons: readonly ExperienceReason[]
  allowedEntityTypes: readonly string[]
  evidence: Readonly<{
    authorityId: string
    requirement: 'REQUIRED' | 'OPTIONAL' | 'FORBIDDEN'
    minimumEvidenceCount?: number
  }>
  transferableGuidance: Readonly<{
    minimumLength: number
    maximumLength: number
  }>
}>

export type AgentMemoryProfile = Readonly<{
  agentId: string
  profileVersion: string
  scopePolicy: Readonly<{
    writableScopes: readonly WritableMemoryScope[]
    readableScopes: readonly MemoryScope[]
  }>
  relevantEntities: readonly Readonly<{
    entityType: string
    operations: readonly MemoryEntityOperation[]
  }>[]
  recallPolicy: Readonly<{
    requireEntityMatch: boolean
    allowTaskMemory: boolean
    allowProjectMemory: boolean
    allowTenantMemory: boolean
    allowGlobalMemory: boolean
  }>
  experienceAdmissionPolicy: Readonly<{
    rules: readonly ExperienceAdmissionRule[]
  }>
  evidenceAuthority: Readonly<{
    allowedAuthorities: readonly string[]
  }>
  sharedMemoryPermissions: Readonly<{
    project: SharedMemoryPermission
    tenant: SharedMemoryPermission
    global: Exclude<SharedMemoryPermission, 'READ_WRITE'>
  }>
  subagentPolicy: Readonly<{
    mayReceiveBusinessFacts: boolean
    mayReceiveRecalledMemory: boolean
    maxDelegationDepth: number
  }>
}>

export type AgentMemoryRuntimeTuning = Readonly<{
  tuningVersion: string
  contextMaxTokens: number
  recallTopK: number
  importanceThreshold: number
  subagentContextMaxTokens: number
  subagentRecallTopK: number
}>

export type UnifiedSystemEvent = Readonly<{
  tenantId: string
  eventId: string
  actorId: string
  occurredAt: Date
  name: string
  aggregateType: string
  aggregateId: string
  publicPayload: Readonly<Record<string, unknown>>
}>

export type ExperienceCandidate = Readonly<{
  candidateKey: string
  admissionRuleId: string
  scope: WritableMemoryScope
  reason: ExperienceReason
  transferableGuidance: string
  importance: number
  entity?: MemoryEntityRef
  taskId?: string
  projectId?: string
  outcome?: 'SUCCESS' | 'FAILURE' | 'PARTIAL' | 'UNKNOWN'
  evidenceRefs: readonly string[]
  metadata: Readonly<Record<string, unknown>>
}>

export type AgentMemoryEventAdapter = Readonly<{
  adapterId: string
  adapterVersion: string
  selector: Readonly<{
    eventName: string
    aggregateType: string
  }>
  loadCandidates(event: UnifiedSystemEvent): Promise<readonly ExperienceCandidate[]>
}>

export type AgentMemoryRegistration = Readonly<{
  profile: AgentMemoryProfile
  tuning: AgentMemoryRuntimeTuning
  eventAdapters: readonly AgentMemoryEventAdapter[]
}>

export type RegisteredAgentMemoryProfile = AgentMemoryRegistration & Readonly<{
  profileDigest: string
}>

