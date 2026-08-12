import { createHash } from 'node:crypto'

import type { Prisma } from '../generated/prisma/client.js'

export type AgentRunReference = Readonly<{
  kind: string
  id: string
  version?: number
  resourceVersion?: number
  contentHash?: string
  capturedAt: string
}>

export class AgentRunJournalStore {
  async createRun(tx: Prisma.TransactionClient, input: Readonly<{
    id: string; tenantId: string; agentId: string; actorKind: 'LONG_LIVED' | 'SUBAGENT'
    runKey?: string; chainId: string; parentRunId?: string; causedByRunId?: string
    subagentRunId?: string; jobId?: string; jobGeneration?: number; jobAttemptNumber?: number
    taskId?: string; projectId?: string; entityType?: string; entityId?: string; goal: string
    profileVersion: string; profileDigest: string; tuningVersion: string; runtimeVersion: string
    startedAt: Date
  }>) {
    const runKey = input.runKey ?? jobRunKey(input)
    const key = { tenantId: input.tenantId, agentId: input.agentId, runKey }
    const existing = await tx.agentRun.findUnique({ where: { tenantId_agentId_runKey: key } })
    if (existing) return { run: existing, deduplicated: true }
    try {
      const run = await tx.agentRun.create({ data: {
        ...input, runKey, goal: input.goal.trim(),
      } })
      return { run, deduplicated: false }
    } catch (error: unknown) {
      if (!isUniqueViolation(error)) throw error
      const raced = await tx.agentRun.findUnique({ where: { tenantId_agentId_runKey: key } })
      if (!raced) throw error
      return { run: raced, deduplicated: true }
    }
  }

  async append(tx: Prisma.TransactionClient, input: Readonly<{
    id: string; tenantId: string; runId: string
    kind: 'RUN_STARTED' | 'INPUT_REFERENCED' | 'CONTEXT_PREPARED' | 'TOOL_CALL_STARTED'
      | 'TOOL_RESULT_REFERENCED' | 'EVENT_LINKED' | 'OUTPUT_REFERENCED'
      | 'OUTCOME_RECORDED' | 'PHASE_COMPLETED' | 'RUN_TERMINATED'
    phaseKey?: string; dedupeKey: string; refs: readonly AgentRunReference[]
    safePayload: Readonly<Record<string, unknown>>; occurredAt: Date
  }>) {
    assertToolResultReferences(input.kind, input.refs)
    assertJournalPayload(input.kind, input.safePayload)
    assertJournalReferences(input.refs)
    assertJournalReferenceKinds(input.kind, input.refs)
    const key = { tenantId: input.tenantId, runId: input.runId, dedupeKey: input.dedupeKey }
    const existing = await tx.agentRunJournalEntry.findUnique({
      where: { tenantId_runId_dedupeKey: key },
    })
    if (existing) return { entry: existing, deduplicated: true }
    const payloadHash = hashJson({ kind: input.kind, refs: input.refs, safePayload: input.safePayload })
    const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM agent_runs WHERE id = ${input.runId}::uuid FOR UPDATE
    `
    if (!locked) throw new Error('AGENT_RUN_NOT_FOUND')
    const latest = await tx.agentRunJournalEntry.aggregate({
      where: { runId: input.runId }, _max: { sequence: true },
    })
    try {
      const entry = await tx.agentRunJournalEntry.create({ data: {
        id: input.id, tenantId: input.tenantId, runId: input.runId,
        sequence: (latest._max.sequence ?? 0) + 1, kind: input.kind,
        ...(input.phaseKey === undefined ? {} : { phaseKey: input.phaseKey }),
        dedupeKey: input.dedupeKey, refs: input.refs as unknown as Prisma.InputJsonValue,
        safePayload: input.safePayload as Prisma.InputJsonObject,
        payloadHash, occurredAt: input.occurredAt,
      } })
      return { entry, deduplicated: false }
    } catch (error: unknown) {
      if (!isUniqueViolation(error)) throw error
      const raced = await tx.agentRunJournalEntry.findUnique({
        where: { tenantId_runId_dedupeKey: key },
      })
      if (!raced) throw error
      return { entry: raced, deduplicated: true }
    }
  }

  getRun(tx: Prisma.TransactionClient, id: string) {
    return tx.agentRun.findUnique({ where: { id } })
  }

  listEntries(tx: Prisma.TransactionClient, runId: string) {
    return tx.agentRunJournalEntry.findMany({ where: { runId }, orderBy: { sequence: 'asc' } })
  }

  async finishRun(tx: Prisma.TransactionClient, input: Readonly<{
    runId: string; status: 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'BLOCKED' | 'ABORTED'
    businessOutcome: 'SUCCESS' | 'FAILURE' | 'PARTIAL' | 'UNKNOWN'
    finishedAt: Date; safeErrorCode?: string; safeErrorMessage?: string
  }>) {
    const result = await tx.agentRun.updateMany({ where: { id: input.runId, status: 'RUNNING' }, data: {
      status: input.status, businessOutcome: input.businessOutcome, finishedAt: input.finishedAt,
      ...(input.safeErrorCode === undefined ? {} : { safeErrorCode: input.safeErrorCode }),
      ...(input.safeErrorMessage === undefined ? {} : { safeErrorMessage: input.safeErrorMessage }),
    } })
    if (result.count !== 1) throw new Error('AGENT_RUN_STATE_CONFLICT')
    return tx.agentRun.findUniqueOrThrow({ where: { id: input.runId } })
  }

  async markArchived(tx: Prisma.TransactionClient, input: Readonly<{
    runId: string; objectKey: string; archiveSha256: string; archiveBytes: bigint; archivedAt: Date
  }>) {
    const result = await tx.agentRun.updateMany({
      where: { id: input.runId, status: { not: 'RUNNING' }, archiveState: 'LIVE' },
      data: {
        archiveState: 'ARCHIVED', archiveObjectKey: input.objectKey,
        archiveSha256: input.archiveSha256, archiveBytes: input.archiveBytes,
        archivedAt: input.archivedAt,
      },
    })
    if (result.count !== 1) throw new Error('AGENT_RUN_ARCHIVE_CONFLICT')
    return tx.agentRun.findUniqueOrThrow({ where: { id: input.runId } })
  }
}

const SAFE_PAYLOAD_FIELDS: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  RUN_STARTED: new Set(['runtimeVersion']),
  INPUT_REFERENCED: new Set(['inputCount']),
  CONTEXT_PREPARED: new Set(['contextKey', 'businessFactCount', 'memoryCount']),
  TOOL_CALL_STARTED: new Set(['toolName', 'callId']),
  TOOL_RESULT_REFERENCED: new Set(['toolName', 'callId', 'status']),
  EVENT_LINKED: new Set(['eventName']),
  OUTPUT_REFERENCED: new Set(['outputType']),
  OUTCOME_RECORDED: new Set(['outcome']),
  PHASE_COMPLETED: new Set(['phaseKey', 'majorEvent']),
  RUN_TERMINATED: new Set([
    'status', 'outcome', 'errorCode', 'humanCorrection', 'majorEventRef',
  ]),
})

function assertJournalPayload(kind: string, payload: Readonly<Record<string, unknown>>): void {
  const allowed = SAFE_PAYLOAD_FIELDS[kind]
  const values = Object.entries(payload)
  if (!allowed || values.some(([key, value]) => (
    !allowed.has(key) || !isSafeScalar(value)
  )) || (payload.majorEventRef !== undefined && !isStableSignalReference(payload.majorEventRef))
    || Buffer.byteLength(JSON.stringify(payload), 'utf8') > 8_192) {
    throw new TypeError('UNSAFE_AGENT_RUN_JOURNAL_PAYLOAD')
  }
}

const REFERENCE_KINDS: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  RUN_STARTED: new Set<string>(),
  INPUT_REFERENCED: new Set(['product-file', 'product', 'knowledge-evidence', 'controlled-artifact']),
  CONTEXT_PREPARED: new Set(['context-manifest']),
  TOOL_CALL_STARTED: new Set<string>(),
  TOOL_RESULT_REFERENCED: new Set(['knowledge-evidence', 'controlled-artifact']),
  EVENT_LINKED: new Set(['system-event']),
  OUTPUT_REFERENCED: new Set(['product', 'knowledge-version', 'controlled-artifact']),
  OUTCOME_RECORDED: new Set(['system-event', 'audit-event', 'knowledge-version']),
  PHASE_COMPLETED: new Set(['system-event', 'audit-event']),
  RUN_TERMINATED: new Set(['system-event', 'product']),
})

function assertJournalReferenceKinds(kind: string, refs: readonly AgentRunReference[]): void {
  const allowed = REFERENCE_KINDS[kind]
  if (!allowed || refs.some((reference) => !allowed.has(reference.kind) || !isUuid(reference.id))) {
    throw new TypeError('UNSAFE_AGENT_RUN_JOURNAL_REFERENCE_KIND')
  }
}

function isStableSignalReference(value: unknown): boolean {
  return typeof value === 'string'
    && /^system-event:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
}

function assertJournalReferences(refs: readonly AgentRunReference[]): void {
  if (refs.length > 100 || refs.some((reference) => (
    !/^[a-z0-9][a-z0-9._-]{0,79}$/u.test(reference.kind)
    || !reference.id.trim() || reference.id.length > 240
    || Number.isNaN(Date.parse(reference.capturedAt))
    || (reference.contentHash !== undefined && !/^[a-f0-9]{64}$/u.test(reference.contentHash))
    || (reference.version !== undefined && (!Number.isInteger(reference.version) || reference.version < 0))
    || (reference.resourceVersion !== undefined
      && (!Number.isInteger(reference.resourceVersion) || reference.resourceVersion < 0))
  )) || Buffer.byteLength(JSON.stringify(refs), 'utf8') > 32_768) {
    throw new TypeError('UNSAFE_AGENT_RUN_JOURNAL_REFERENCE')
  }
}

function isSafeScalar(value: unknown): boolean {
  return value === null || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value))
    || (typeof value === 'string' && value.length <= 1_000)
}

function assertToolResultReferences(
  kind: string,
  refs: readonly AgentRunReference[],
): void {
  if (kind !== 'TOOL_RESULT_REFERENCED') return
  if (refs.length === 0 || refs.some((reference) => (
    (reference.kind !== 'knowledge-evidence' && reference.kind !== 'controlled-artifact')
    || !/^[a-f0-9]{64}$/u.test(reference.contentHash ?? '')
    || Number.isNaN(Date.parse(reference.capturedAt))
  ))) {
    throw new TypeError('UNCONTROLLED_TOOL_RESULT_REFERENCE')
  }
}

function jobRunKey(input: { jobId?: string; jobGeneration?: number; jobAttemptNumber?: number }): string {
  if (!input.jobId || input.jobGeneration === undefined || input.jobAttemptNumber === undefined) {
    throw new TypeError('A non-job Agent Run requires runKey')
  }
  return `job:${input.jobId}:${input.jobGeneration}:${input.jobAttemptNumber}`
}

function hashJson(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`).join(',')}}`
  return JSON.stringify(value)
}

function isUniqueViolation(error: unknown): error is { code: 'P2002' } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}
