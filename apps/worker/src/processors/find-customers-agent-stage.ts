import { createHash, randomUUID } from 'node:crypto'

import type { ContextPack, MemoryEntityRef } from '@aivoya/memory'

import type { AgentMemoryRuntime } from '../agents/agent-memory-runtime.js'
import type { AgentRunPipeline } from '../agents/agent-run-pipeline.js'
import type { ProcessorContext } from './job-processor.js'

/**
 * Shared per-agent ceremony for the find-customers chain (观澜→猎影→知音).
 *
 * Mirrors ProductParseProcessor lines 140-232 / prepareMemory 268-290 EXACTLY:
 *   1. load|start the AgentRunPipeline run (per-agent runKey suffix so the three
 *      sequential runs never collide on one runKey), wrapped in try/catch —
 *      journaling is an observability boundary and must never block the chain.
 *   2. memoryRuntime.prepare({ ... entity, goal, query ... }) — degrades to an
 *      empty pack on gateway failure (returns memoryDegraded), so the chain still
 *      runs when Hindsight is down.
 *   3. captureContext(run, pack) — try/catch, degrades independently.
 *   4. run the caller-supplied WORK, feeding recalled memories forward.
 *   5. complete() via a safe wrapper — SUCCEEDED on success, FAILED (and CONTINUE
 *      the chain) on error, so downstream stages still receive upstream outputs.
 */

export type StageMemoryRuntime = Pick<AgentMemoryRuntime, 'prepare'>
export type StageRunPipeline = Pick<
  AgentRunPipeline,
  'start' | 'captureContext' | 'complete' | 'load'
>

type StageRunHandle = Awaited<ReturnType<StageRunPipeline['start']>>

export type AgentStageProfile = Readonly<{
  /** Canonical agent id (guanlan | lieying | zhiyin). */
  agentId: string
  /** Registration profileVersion — must match persistence.start() or start() throws. */
  profileVersion: string
  /** Registration profileDigest — journaled alongside the run. */
  profileDigest: string
  runPipeline: StageRunPipeline
}>

export type RunAgentStageInput<T> = Readonly<{
  profile: AgentStageProfile
  context: ProcessorContext
  actorId: string
  /** RECALL-permitted entity for this profile (market | company | opportunity). */
  entity: MemoryEntityRef
  goal: string
  /** Recall query; sliced to 4000 chars, mirroring prepareMemory. */
  query: string
  workingMemory?: readonly string[]
  /** Structured references to the upstream inputs this stage consumed. */
  inputRefs?: readonly StageRef[]
  /** The business work; receives the recalled context pack. */
  work: (pack: ContextPack) => Promise<StageWorkResult<T>>
}>

export type StageRef = Readonly<{
  kind: string
  id: string
  contentHash: string
  capturedAt: string
}>

export type StageWorkResult<T> = Readonly<{
  value: T
  /** Structured references to what this stage produced (journaled on SUCCESS). */
  outputRefs?: readonly StageRef[]
}>

export type AgentStageOutcome<T> = Readonly<{
  value: T | undefined
  runId: string | undefined
  status: 'SUCCEEDED' | 'FAILED'
  recalledCount: number
  error?: Readonly<{ code: string; message: string }>
}>

/**
 * Runs one agent stage end-to-end. NEVER throws — a stage failure resolves with
 * status:'FAILED' so the caller can continue the chain (growth-run parity).
 */
export async function runAgentStage<T>(
  memoryRuntime: StageMemoryRuntime | undefined,
  input: RunAgentStageInput<T>,
): Promise<AgentStageOutcome<T>> {
  const { profile, context, actorId, entity, goal, query, work } = input
  const runKey = stageRunKey(context, profile.agentId)

  let run: StageRunHandle | undefined
  try {
    run =
      (await profile.runPipeline.load(runKey, context.tenantId)) ??
      (await profile.runPipeline.start({
        id: randomUUID(),
        tenantId: context.tenantId,
        agentId: profile.agentId,
        actorId,
        runKey,
        chainId: context.jobId,
        jobId: context.jobId,
        jobGeneration: context.generation,
        jobAttemptNumber: context.attemptNumber,
        taskId: context.jobId,
        entityType: entity.type,
        entityId: entity.id,
        goal,
        profileVersion: profile.profileVersion,
        profileDigest: profile.profileDigest,
        tuningVersion: '1.0.0',
        runtimeVersion: 'agent-run-journal-v1',
        startedAt: new Date(),
        inputRefs: [...(input.inputRefs ?? [])],
      }))
  } catch (startError) {
    // Run journaling is an observability boundary and cannot block the chain.
    process.stdout.write(`[find-customers][${profile.agentId}] start() failed: ${startError instanceof Error ? startError.stack ?? startError.message : String(startError)}\n`)
  }

  const pack = await prepareStageMemory(memoryRuntime, {
    tenantId: context.tenantId,
    agentId: profile.agentId,
    actorId,
    requestId: context.jobId,
    entity,
    goal,
    query,
    ...(input.workingMemory ? { workingMemory: input.workingMemory } : {}),
  })
  const recalledCount = pack.memories.length

  if (run) {
    try {
      await profile.runPipeline.captureContext(run, pack)
    } catch (captureError) {
      // Context capture degrades independently from the business task.
      process.stdout.write(`[find-customers][${profile.agentId}] captureContext() failed: ${captureError instanceof Error ? captureError.stack ?? captureError.message : String(captureError)}\n`)
    }
  }

  try {
    const result = await work(pack)
    await safeComplete(profile.runPipeline, run, {
      status: 'SUCCEEDED',
      outcome: 'SUCCESS',
      outputRefs: [...(result.outputRefs ?? [])],
      signals: {},
    })
    return {
      value: result.value,
      runId: run?.id,
      status: 'SUCCEEDED',
      recalledCount,
    }
  } catch (caught) {
    const error = safeStageError(caught)
    await safeComplete(profile.runPipeline, run, {
      status: 'FAILED',
      outcome: 'FAILURE',
      outputRefs: [],
      signals: {},
      error,
    })
    return {
      value: undefined,
      runId: run?.id,
      status: 'FAILED',
      recalledCount,
      error,
    }
  }
}

type PrepareStageMemoryInput = Readonly<{
  tenantId: string
  agentId: string
  actorId: string
  requestId: string
  entity: MemoryEntityRef
  goal: string
  query: string
  workingMemory?: readonly string[]
}>

function prepareStageMemory(
  memoryRuntime: StageMemoryRuntime | undefined,
  input: PrepareStageMemoryInput,
): Promise<ContextPack> {
  if (!memoryRuntime) {
    return Promise.resolve(emptyStagePack(input))
  }
  return memoryRuntime.prepare({
    tenantId: input.tenantId,
    agentId: input.agentId,
    actorId: input.actorId,
    requestId: input.requestId,
    taskId: input.requestId,
    entity: input.entity,
    goal: input.goal,
    query: input.query.slice(0, 4_000),
    workingMemory: [...(input.workingMemory ?? [])],
    maxTokens: 2_048,
    maxMemoryItems: 8,
  })
}

async function safeComplete(
  pipeline: StageRunPipeline,
  run: StageRunHandle | undefined,
  terminal: Parameters<AgentRunPipeline['complete']>[1],
): Promise<void> {
  if (!run) return
  try {
    await pipeline.complete(run, terminal)
  } catch (completeError) {
    // Journal/Reflection is post-run observability; it cannot alter chain outcome.
    process.stdout.write(`[find-customers][complete] failed for run ${run.id}: ${completeError instanceof Error ? completeError.stack ?? completeError.message : String(completeError)}\n`)
  }
}

/** Per-agent runKey suffix keeps the three sequential runs from colliding. */
export function stageRunKey(context: ProcessorContext, agentId: string): string {
  return `job:${context.jobId}:${context.generation}:${context.attemptNumber}:${agentId}`
}

export function stageHashReference(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

/**
 * Deterministic UUIDv5 for a semantic artifact id (e.g. "market:precision-stamping").
 * The agent-run journal store requires reference ids to be UUIDs and the reference
 * kind to be in its allow-list; find-customers artifacts are logical (market/
 * company-search/opportunity), so we hash them into a stable v5 UUID under a fixed
 * namespace. Same semantic id → same UUID across runs (recall/lineage stays stable).
 */
export function stageArtifactId(semanticId: string): string {
  // Fixed namespace UUID for find-customers artifacts (v4, generated once).
  const namespace = '6f9619ff-8b86-d011-b42d-00c04fc964ff'
  const nsBytes = Buffer.from(namespace.replace(/-/g, ''), 'hex')
  const hash = createHash('sha1')
    .update(nsBytes)
    .update(Buffer.from(semanticId, 'utf8'))
    .digest()
  const bytes = hash.subarray(0, 16)
  bytes[6] = (bytes[6]! & 0x0f) | 0x50 // version 5
  bytes[8] = (bytes[8]! & 0x3f) | 0x80 // RFC 4122 variant
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function safeStageError(value: unknown): Readonly<{ code: string; message: string }> {
  if (value instanceof Error) {
    const maybeCode = (value as Error & { code?: unknown }).code
    const code = typeof maybeCode === 'string' ? maybeCode : 'FIND_CUSTOMERS_STAGE_FAILED'
    return { code, message: value.message.slice(0, 1_000) }
  }
  return { code: 'FIND_CUSTOMERS_STAGE_FAILED', message: 'Agent stage failed' }
}

function emptyStagePack(input: PrepareStageMemoryInput): ContextPack {
  return {
    tenantId: input.tenantId,
    agentId: input.agentId,
    taskId: input.requestId,
    entity: input.entity,
    goal: input.goal,
    workingMemory: [...(input.workingMemory ?? [])],
    businessFacts: [],
    memories: [],
    estimatedTokens: 64,
    maxTokens: 2_048,
  }
}
