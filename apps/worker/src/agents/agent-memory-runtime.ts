import type {
  ContextPack,
  MemoryEntityRef,
  MemoryGateway,
  RecalledMemory,
} from '@aivoya/memory'

import type { CoreAgent } from './agent-catalog.js'

export type AgentMemoryRuntimeError = Readonly<{
  code: 'AGENT_MEMORY_CONTEXT_UNAVAILABLE'
  agentId: string
}>

export type PrepareAgentContextInput = Readonly<{
  tenantId: string
  agent: CoreAgent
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
  includeGlobal?: boolean
}>

export class AgentMemoryRuntime {
  constructor(private readonly dependencies: Readonly<{
    gateway: MemoryGateway
    onError: (error: AgentMemoryRuntimeError) => void
  }>) {}

  async prepare(input: PrepareAgentContextInput): Promise<ContextPack> {
    const maxTokens = input.maxTokens ?? 2_048
    const workingMemory = cleanWorkingMemory(input.workingMemory)
    try {
      return await this.dependencies.gateway.build_context({
        tenantId: input.tenantId,
        agentId: input.agent.id,
        actorKind: 'LONG_LIVED',
        actorId: input.actorId,
        requestId: input.requestId,
      }, {
        goal: input.goal,
        maxTokens,
        maxMemoryItems: input.maxMemoryItems ?? 8,
        includeGlobal: input.includeGlobal ?? true,
        ...(input.query === undefined ? {} : { query: input.query }),
        ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.entity === undefined ? {} : { entity: input.entity }),
        ...(workingMemory.length === 0 ? {} : { workingMemory }),
      })
    } catch {
      this.dependencies.onError({ code: 'AGENT_MEMORY_CONTEXT_UNAVAILABLE', agentId: input.agent.id })
      return frozenPack({
        tenantId: input.tenantId,
        agentId: input.agent.id,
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
    budget: Readonly<{ maxMemoryItems: number; maxTokens: number }>,
  ): ContextPack {
    if (!Number.isInteger(budget.maxMemoryItems) || budget.maxMemoryItems < 0
      || !Number.isInteger(budget.maxTokens) || budget.maxTokens < 128) {
      throw new RangeError('Invalid subagent context budget')
    }
    let used = estimate([parent.goal, ...parent.workingMemory])
    const businessFacts = [] as ContextPack['businessFacts'][number][]
    for (const fact of parent.businessFacts) {
      const cost = estimate([fact.text, ...fact.evidenceRefs])
      if (used + cost <= budget.maxTokens) {
        businessFacts.push(fact)
        used += cost
      }
    }
    const memories: RecalledMemory[] = []
    for (const memory of [...parent.memories]
      .sort((left, right) => right.score - left.score)
      .slice(0, budget.maxMemoryItems)) {
      const cost = estimate([memory.text])
      if (used + cost <= budget.maxTokens) {
        memories.push(memory)
        used += cost
      }
    }
    return frozenPack({
      ...parent,
      businessFacts,
      memories,
      estimatedTokens: Math.min(used, budget.maxTokens),
      maxTokens: budget.maxTokens,
    })
  }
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
