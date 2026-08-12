import type {
  ContextPack,
  MemoryEntityRef,
  MemoryGateway,
  RecalledMemory,
} from '@aivoya/memory'

import type { AgentMemoryRegistry } from './memory-profile-registry.js'
import { AgentMemoryProfileRegistrationError } from './memory-profile-registry.js'
import type { RegisteredAgentMemoryProfile } from './memory-profile.js'
import type { ProfileScopedMemoryBankRouter } from './profile-scoped-memory-router.js'
import { ProfileScopedMemoryBankRouter as ScopedRouter } from './profile-scoped-memory-router.js'

export type AgentMemoryRuntimeError = Readonly<{
  code: 'AGENT_MEMORY_CONTEXT_UNAVAILABLE'
  agentId: string
  profileVersion: string
  tuningVersion: string
}>

export type AgentMemoryContextTelemetry = Readonly<{
  kind: 'AGENT_CONTEXT'
  agentId: string
  profileVersion: string
  profileDigest: string
  tuningVersion: string
  requestedContextTokens: number
  appliedContextTokens: number
  requestedTopK: number
  appliedTopK: number
  recalledCount: number
  admittedToContextCount: number
  filteredByScopeCount: number
  memoryDegraded: boolean
}>

export type SubagentContextTelemetry = Readonly<{
  kind: 'SUBAGENT_CONTEXT'
  parentAgentId: string
  profileVersion: string
  tuningVersion: string
  subagentRunId: string
  delegationDepth: number
  appliedContextTokens: number
  appliedTopK: number
}>

export type AgentMemoryRuntimeTelemetry = AgentMemoryContextTelemetry | SubagentContextTelemetry

export type PrepareAgentContextInput = Readonly<{
  tenantId: string
  agentId: string
  actorId: string
  requestId: string
  taskId?: string
  projectId?: string
  entity?: MemoryEntityRef
  goal: string
  query?: string
  workingMemory?: readonly string[]
  maxTokens?: number
  maxMemoryItems?: number
}>

export type AgentMemoryRuntimePolicyErrorCode =
  | 'AGENT_MEMORY_PROFILE_NOT_REGISTERED'
  | 'AGENT_MEMORY_ENTITY_FORBIDDEN'
  | 'SUBAGENT_MEMORY_POLICY_VIOLATION'

export class AgentMemoryRuntimePolicyError extends Error {
  constructor(readonly code: AgentMemoryRuntimePolicyErrorCode) {
    super(code)
    this.name = 'AgentMemoryRuntimePolicyError'
  }
}

type GatewayBinding = Readonly<{
  gateway: MemoryGateway
  router: ProfileScopedMemoryBankRouter
}>

type RegistryDependencies = Readonly<{
  registry: AgentMemoryRegistry
  gatewayFor: (agentId: string) => GatewayBinding
  onError: (error: AgentMemoryRuntimeError) => void
  onTelemetry: (telemetry: AgentMemoryRuntimeTelemetry) => void
}>

type TransitionalDependencies = Readonly<{
  gateway: MemoryGateway
  onError: (error: AgentMemoryRuntimeError) => void
}>

export class AgentMemoryRuntime {
  constructor(private readonly dependencies: RegistryDependencies | TransitionalDependencies) {}

  async prepare(input: PrepareAgentContextInput): Promise<ContextPack> {
    const registration = this.registration(input.agentId)
    assertRecallEntity(registration.profile, input.entity)
    const requestedContextTokens = input.maxTokens ?? registration.tuning.contextMaxTokens
    const requestedTopK = input.maxMemoryItems ?? registration.tuning.recallTopK
    const maxTokens = Math.min(requestedContextTokens, registration.tuning.contextMaxTokens)
    const maxMemoryItems = Math.min(requestedTopK, registration.tuning.recallTopK)
    const workingMemory = cleanWorkingMemory(input.workingMemory)
    const context = {
      tenantId: input.tenantId,
      agentId: input.agentId,
      actorKind: 'LONG_LIVED' as const,
      actorId: input.actorId,
      requestId: input.requestId,
    }
    const includeGlobal = registration.profile.recallPolicy.allowGlobalMemory
    const recallInput = {
      query: input.query?.trim() || input.goal.trim(),
      goal: input.goal,
      maxTokens: Math.max(128, Math.floor(maxTokens * 0.5)),
      maxItems: maxMemoryItems,
      includeGlobal,
      ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
      ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
      ...(input.entity === undefined ? {} : { entity: input.entity }),
    }
    const binding = this.gatewayFor(input.agentId, registration)
    try {
      const pack = await binding.gateway.build_context(context, {
        goal: input.goal,
        maxTokens,
        maxMemoryItems,
        includeGlobal,
        ...(input.query === undefined ? {} : { query: input.query }),
        ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.entity === undefined ? {} : { entity: input.entity }),
        ...(workingMemory.length === 0 ? {} : { workingMemory }),
      })
      const allowedBanks = binding.router.allowedBankIds(context, recallInput)
      const memories = pack.memories.filter(({ bankId }) => allowedBanks.has(bankId))
      const filteredByScopeCount = pack.memories.length - memories.length
      const result = frozenPack({ ...pack, memories })
      this.emit({
        kind: 'AGENT_CONTEXT', agentId: input.agentId,
        profileVersion: registration.profile.profileVersion,
        profileDigest: registration.profileDigest,
        tuningVersion: registration.tuning.tuningVersion,
        requestedContextTokens, appliedContextTokens: maxTokens,
        requestedTopK, appliedTopK: maxMemoryItems,
        recalledCount: pack.memories.length,
        admittedToContextCount: memories.length,
        filteredByScopeCount, memoryDegraded: false,
      })
      return result
    } catch {
      this.dependencies.onError({
        code: 'AGENT_MEMORY_CONTEXT_UNAVAILABLE', agentId: input.agentId,
        profileVersion: registration.profile.profileVersion,
        tuningVersion: registration.tuning.tuningVersion,
      })
      this.emit({
        kind: 'AGENT_CONTEXT', agentId: input.agentId,
        profileVersion: registration.profile.profileVersion,
        profileDigest: registration.profileDigest,
        tuningVersion: registration.tuning.tuningVersion,
        requestedContextTokens, appliedContextTokens: maxTokens,
        requestedTopK, appliedTopK: maxMemoryItems,
        recalledCount: 0, admittedToContextCount: 0, filteredByScopeCount: 0,
        memoryDegraded: true,
      })
      return frozenPack({
        tenantId: input.tenantId,
        agentId: input.agentId,
        goal: input.goal.trim(),
        workingMemory,
        businessFacts: [],
        memories: [],
        estimatedTokens: estimate([input.goal, ...workingMemory]),
        maxTokens,
        ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.entity === undefined ? {} : { entity: input.entity }),
      })
    }
  }

  subagentContext(
    parent: ContextPack,
    input: Readonly<{
      subagentRunId: string
      delegationDepth: number
      maxMemoryItems: number
      maxTokens: number
    }>,
  ): ContextPack {
    const registration = this.registration(parent.agentId)
    if (!isAuditId(input.subagentRunId)
      || !Number.isInteger(input.delegationDepth) || input.delegationDepth < 1
      || input.delegationDepth > registration.profile.subagentPolicy.maxDelegationDepth
      || !Number.isInteger(input.maxMemoryItems) || input.maxMemoryItems < 0
      || !Number.isInteger(input.maxTokens) || input.maxTokens < 128) {
      throw new AgentMemoryRuntimePolicyError('SUBAGENT_MEMORY_POLICY_VIOLATION')
    }
    const maxTokens = Math.min(input.maxTokens, registration.tuning.subagentContextMaxTokens)
    const maxMemoryItems = Math.min(input.maxMemoryItems, registration.tuning.subagentRecallTopK)
    let used = estimate([parent.goal, ...parent.workingMemory])
    const businessFacts = [] as ContextPack['businessFacts'][number][]
    if (registration.profile.subagentPolicy.mayReceiveBusinessFacts) {
      for (const fact of parent.businessFacts) {
        const cost = estimate([fact.text, ...fact.evidenceRefs])
        if (used + cost <= maxTokens) {
          businessFacts.push(fact)
          used += cost
        }
      }
    }
    const memories: RecalledMemory[] = []
    if (registration.profile.subagentPolicy.mayReceiveRecalledMemory) {
      for (const memory of [...parent.memories]
        .sort((left, right) => right.score - left.score)
        .slice(0, maxMemoryItems)) {
        const cost = estimate([memory.text])
        if (used + cost <= maxTokens) {
          memories.push(memory)
          used += cost
        }
      }
    }
    const result = frozenPack({
      ...parent,
      businessFacts,
      memories,
      estimatedTokens: Math.min(used, maxTokens),
      maxTokens,
    })
    this.emit({
      kind: 'SUBAGENT_CONTEXT', parentAgentId: parent.agentId,
      profileVersion: registration.profile.profileVersion,
      tuningVersion: registration.tuning.tuningVersion,
      subagentRunId: input.subagentRunId,
      delegationDepth: input.delegationDepth,
      appliedContextTokens: maxTokens,
      appliedTopK: maxMemoryItems,
    })
    return result
  }

  private registration(agentId: string) {
    if (!('registry' in this.dependencies)) return transitionalRegistration(agentId)
    try {
      return this.dependencies.registry.get(agentId)
    } catch (error) {
      if (error instanceof AgentMemoryProfileRegistrationError) {
        throw new AgentMemoryRuntimePolicyError('AGENT_MEMORY_PROFILE_NOT_REGISTERED')
      }
      throw error
    }
  }

  private emit(telemetry: AgentMemoryRuntimeTelemetry): void {
    if (!('onTelemetry' in this.dependencies)) return
    try { this.dependencies.onTelemetry(telemetry) } catch { /* telemetry cannot affect execution */ }
  }

  private gatewayFor(agentId: string, registration: RegisteredAgentMemoryProfile): GatewayBinding {
    if ('gatewayFor' in this.dependencies) return this.dependencies.gatewayFor(agentId)
    return { gateway: this.dependencies.gateway, router: new ScopedRouter(registration.profile) }
  }
}

function assertRecallEntity(
  profile: ReturnType<AgentMemoryRegistry['get']>['profile'],
  entity: MemoryEntityRef | undefined,
): void {
  if (!entity) return
  const permitted = profile.relevantEntities.some(({ entityType, operations }) => (
    entityType === entity.type && operations.includes('RECALL')
  ))
  if (!permitted) throw new AgentMemoryRuntimePolicyError('AGENT_MEMORY_ENTITY_FORBIDDEN')
}

function cleanWorkingMemory(values: readonly string[] | undefined): readonly string[] {
  return Object.freeze((values ?? []).map((value) => value.trim()).filter(Boolean))
}

function frozenPack(pack: ContextPack): ContextPack {
  return Object.freeze({
    ...pack,
    workingMemory: Object.freeze([...pack.workingMemory]),
    businessFacts: Object.freeze([...pack.businessFacts]),
    memories: Object.freeze([...pack.memories]),
  })
}

function estimate(values: readonly string[]): number {
  return values.reduce((total, value) => total + Math.ceil(value.length / 4) + 2, 24)
}

function isAuditId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f-]{27}$/iu.test(value)
    || /^[0-9A-HJKMNP-TV-Z]{26}$/iu.test(value)
}

function transitionalRegistration(agentId: string): RegisteredAgentMemoryProfile {
  return {
    profileDigest: 'transitional-runtime-registration',
    profile: {
      agentId,
      profileVersion: '0.0.0+sha256.000000000000',
      scopePolicy: {
        writableScopes: ['TASK', 'AGENT', 'PROJECT', 'TENANT'],
        readableScopes: ['TASK', 'AGENT', 'PROJECT', 'TENANT', 'GLOBAL'],
      },
      relevantEntities: [
        { entityType: 'product', operations: ['RECALL'] },
        { entityType: 'product-category', operations: ['RECORD'] },
      ],
      recallPolicy: {
        requireEntityMatch: false,
        allowTaskMemory: true,
        allowProjectMemory: true,
        allowTenantMemory: true,
        allowGlobalMemory: true,
      },
      experienceAdmissionPolicy: { rules: [] },
      evidenceAuthority: { allowedAuthorities: [] },
      sharedMemoryPermissions: { project: 'READ_WRITE', tenant: 'READ_WRITE', global: 'READ' },
      subagentPolicy: {
        mayReceiveBusinessFacts: true,
        mayReceiveRecalledMemory: true,
        maxDelegationDepth: 1,
      },
    },
    tuning: {
      tuningVersion: '0.0.0', contextMaxTokens: 2_048, recallTopK: 8,
      importanceThreshold: 1, subagentContextMaxTokens: 512, subagentRecallTopK: 2,
    },
    eventAdapters: [],
  }
}
