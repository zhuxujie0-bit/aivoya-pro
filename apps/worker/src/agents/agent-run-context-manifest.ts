import { createHash } from 'node:crypto'

import type { ContextPack } from '@aivoya/memory'

export type MutableReferenceVersion = Readonly<{
  version?: number
  resourceVersion?: number
}>

export type ControlledRunReference = Readonly<{
  kind: string
  id: string
  version?: number
  resourceVersion?: number
  contentHash: string
  capturedAt: string
}>

export type AgentRunContextManifest = Readonly<{
  manifestVersion: '1.0.0'
  runId: string
  capturedAt: string
  tenantId: string
  agentId: string
  taskId?: string
  projectId?: string
  entity?: Readonly<{ type: string; id: string }>
  goalHash: string
  workingMemoryHash: string
  businessFacts: readonly Readonly<{
    id: string
    kind: string
    version?: number
    resourceVersion?: number
    contentHash: string
    capturedAt: string
    evidenceRefs: readonly string[]
    occurredAt?: string
  }>[]
  recalledMemories: readonly Readonly<{
    id: string
    externalMemoryId: string
    bankId: string
    sourceEventId?: string
    version?: number
    resourceVersion?: number
    contentHash: string
    capturedAt: string
    evidenceRefs: readonly string[]
  }>[]
  estimatedTokens: number
  maxTokens: number
  contextHash: string
}>

export function buildAgentRunContextManifest(input: Readonly<{
  runId: string
  pack: ContextPack
  capturedAt: Date
  referenceVersions?: Readonly<Record<string, MutableReferenceVersion>>
}>): AgentRunContextManifest {
  const capturedAt = input.capturedAt.toISOString()
  const versions = input.referenceVersions ?? {}
  const businessFacts = input.pack.businessFacts.map((fact) => ({
    id: fact.id,
    kind: fact.kind,
    ...versions[`business-fact:${fact.id}`],
    contentHash: hashJson({
      kind: fact.kind, text: fact.text, occurredAt: fact.occurredAt,
      evidenceRefs: [...fact.evidenceRefs].sort(), priority: fact.priority,
    }),
    capturedAt,
    evidenceRefs: Object.freeze([...fact.evidenceRefs]),
    ...(fact.occurredAt === undefined ? {} : { occurredAt: fact.occurredAt }),
  }))
  const recalledMemories = input.pack.memories.map((memory) => ({
    id: memory.sourceRecordId,
    externalMemoryId: memory.id,
    bankId: memory.bankId,
    ...versions[`memory:${memory.sourceRecordId}`],
    contentHash: hashJson({
      externalMemoryId: memory.id, bankId: memory.bankId, sourceRecordId: memory.sourceRecordId,
      sourceEventId: memory.sourceEventId, evidenceRefs: [...memory.evidenceRefs].sort(),
      type: memory.type, text: memory.text, context: memory.context,
      occurredAt: memory.occurredAt, score: memory.score,
    }),
    capturedAt,
    evidenceRefs: Object.freeze([...memory.evidenceRefs]),
    ...(memory.sourceEventId === undefined ? {} : { sourceEventId: memory.sourceEventId }),
  }))
  const base = {
    manifestVersion: '1.0.0' as const,
    runId: input.runId,
    capturedAt,
    tenantId: input.pack.tenantId,
    agentId: input.pack.agentId,
    ...(input.pack.taskId === undefined ? {} : { taskId: input.pack.taskId }),
    ...(input.pack.projectId === undefined ? {} : { projectId: input.pack.projectId }),
    ...(input.pack.entity === undefined ? {} : { entity: input.pack.entity }),
    goalHash: hashText(input.pack.goal),
    workingMemoryHash: hashJson(input.pack.workingMemory),
    businessFacts: Object.freeze(businessFacts),
    recalledMemories: Object.freeze(recalledMemories),
    estimatedTokens: input.pack.estimatedTokens,
    maxTokens: input.pack.maxTokens,
  }
  return Object.freeze({ ...base, contextHash: hashJson(base) })
}

export function assertControlledToolResultReference(reference: Readonly<{
  kind: string
  id: string
  version?: number
  resourceVersion?: number
  contentHash?: string
  capturedAt?: string
}>): asserts reference is ControlledRunReference {
  const controlledKind = reference.kind === 'knowledge-evidence'
    || reference.kind === 'controlled-artifact'
  const captured = reference.capturedAt !== undefined
    && !Number.isNaN(Date.parse(reference.capturedAt))
  if (!controlledKind || !reference.id.trim() || !/^[a-f0-9]{64}$/u.test(reference.contentHash ?? '')
    || !captured) {
    throw new TypeError('UNCONTROLLED_TOOL_RESULT_REFERENCE')
  }
}

function hashText(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function hashJson(value: unknown): string {
  return hashText(canonicalJson(value))
}

function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, child]) => child !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`).join(',')}}`
  return JSON.stringify(value)
}
