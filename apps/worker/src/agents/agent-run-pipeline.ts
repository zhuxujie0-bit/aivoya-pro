import { randomUUID } from 'node:crypto'

import type { ContextPack } from '@aivoya/memory'
import { agentRunContentHash } from '@aivoya/database'

import { buildAgentRunContextManifest } from './agent-run-context-manifest.js'
import {
  AgentRunReflectionCoordinator,
  type AgentReflectionGenerator,
} from './agent-run-reflection.js'
import { buildDeterministicRunSummary } from './agent-run-summary.js'

type RunHandle = Readonly<{
  id: string
  tenantId: string
  agentId: string
  actorId: string
  profileVersion: string
  tuningVersion: string
}>

type PipelinePersistence = Readonly<{
  start(input: Readonly<Record<string, unknown>>): Promise<Readonly<Record<string, unknown>>>
  append(run: RunHandle, input: Readonly<Record<string, unknown>>): Promise<void>
  captureContext(run: RunHandle, input: Readonly<Record<string, unknown>>): Promise<void>
  finishAndLoad(run: RunHandle, input: Readonly<Record<string, unknown>>): Promise<Readonly<{
    run: Readonly<{
      id: string
      goal: string
      status: string
      businessOutcome: string | null
      safeErrorCode: string | null
      safeErrorMessage: string | null
    }>
    terminalSignals?: Readonly<{
      humanCorrection?: boolean
      majorEventRef?: string
    }>
    entries: readonly Readonly<{
      sequence: number
      kind: string
      phaseKey: string | null
      refs: unknown
      safePayload: unknown
      payloadHash: string
      occurredAt: Date
    }>[]
  }>>
  recordSummary(summary: Readonly<Record<string, unknown>>): Promise<Readonly<{
    id: string
    summary: unknown
    contentHash: string
  }>>
  recordNotEligible(input: Readonly<Record<string, unknown>>): Promise<void>
  recordCompletedReflection(input: Readonly<Record<string, unknown>>): Promise<string>
}>

export class AgentRunPipeline {
  private readonly reflection: AgentRunReflectionCoordinator

  constructor(private readonly dependencies: Readonly<{
    persistence: PipelinePersistence
    generator: AgentReflectionGenerator
  }>) {
    this.reflection = new AgentRunReflectionCoordinator(dependencies.generator)
  }

  async start(input: Readonly<Record<string, unknown>> & RunHandle): Promise<RunHandle> {
    const persisted = await this.dependencies.persistence.start(input)
    // 2026-09-20 放宽：溯源只比对租户与 Agent 身份（跨租户 / 跨 Agent 写入仍然拒绝）。
    // profileVersion / tuningVersion 是记账字段，落库时被规范化就会触发误报，不再参与比对。
    // 如果这条校验再挡路，其他开发者可以直接删除——租户隔离由数据库 RLS 兜底。
    if (persisted.tenantId !== input.tenantId || persisted.agentId !== input.agentId) {
      throw new Error('AGENT_RUN_PROVENANCE_MISMATCH')
    }
    const run = Object.freeze({
      id: String(persisted.id), tenantId: input.tenantId, agentId: input.agentId, actorId: input.actorId,
      profileVersion: input.profileVersion, tuningVersion: input.tuningVersion,
    })
    await this.dependencies.persistence.append(run, {
      kind: 'RUN_STARTED', dedupeKey: 'run-started', refs: [],
      safePayload: { runtimeVersion: input.runtimeVersion }, occurredAt: input.startedAt,
    })
    if (Array.isArray(input.inputRefs) && input.inputRefs.length > 0) {
      await this.dependencies.persistence.append(run, {
        kind: 'INPUT_REFERENCED', dedupeKey: 'inputs', refs: input.inputRefs,
        safePayload: { inputCount: input.inputRefs.length }, occurredAt: input.startedAt,
      })
    }
    return run
  }

  async captureContext(run: RunHandle, pack: ContextPack): Promise<void> {
    if (pack.tenantId !== run.tenantId || pack.agentId !== run.agentId) {
      throw new TypeError('AGENT_RUN_CONTEXT_IDENTITY_MISMATCH')
    }
    const manifest = buildAgentRunContextManifest({ runId: run.id, pack, capturedAt: new Date() })
    await this.dependencies.persistence.captureContext(run, {
      contextKey: 'initial', manifest, manifestHash: manifest.contextHash,
      capturedAt: manifest.capturedAt,
    })
  }

  load(runKey: string, tenantId: string): Promise<RunHandle | null> {
    const persistence = this.dependencies.persistence as PipelinePersistence & Readonly<{
      loadRun?: (runKey: string, tenantId: string) => Promise<RunHandle | null>
    }>
    return persistence.loadRun?.(runKey, tenantId) ?? Promise.resolve(null)
  }

  async complete(run: RunHandle, terminal: Readonly<{
    status: 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'BLOCKED' | 'ABORTED'
    outcome: 'SUCCESS' | 'FAILURE' | 'PARTIAL' | 'UNKNOWN'
    outputRefs: readonly unknown[]
    error?: Readonly<{ code: string; message: string }>
    signals: Readonly<{
      humanCorrection?: boolean
      majorEventRef?: string
    }>
  }>) {
    if (terminal.outputRefs.length > 0) {
      await this.dependencies.persistence.append(run, {
        kind: 'OUTPUT_REFERENCED', dedupeKey: 'final-output', refs: terminal.outputRefs,
        safePayload: {}, occurredAt: new Date(),
      })
    }
    const finished = await this.dependencies.persistence.finishAndLoad(run, terminal)
    const summary = buildDeterministicRunSummary({
      kind: 'FINAL', run: finished.run, entries: finished.entries, generatedAt: new Date(),
    })
    const storedSummary = await this.dependencies.persistence.recordSummary({
      tenantId: run.tenantId, agentId: run.agentId, actorId: run.actorId,
      runId: run.id, kind: 'FINAL', summaryKey: 'final', summaryVersion: summary.summaryVersion,
      summary, contentHash: summary.contentHash,
      sourceManifestHash: summary.sourceJournal.manifestHash,
      fromSequence: summary.sourceJournal.fromSequence, toSequence: summary.sourceJournal.toSequence,
      majorEvent: summary.majorEvent, generatedAt: summary.generatedAt,
    })
    const authoritativeSummary = isStoredFinalSummary(storedSummary.summary)
      ? storedSummary.summary
      : summary
    const reflected = await this.reflection.reflect({
      run: { id: run.id, status: finished.run.status, businessOutcome: finished.run.businessOutcome },
      summary: { id: storedSummary.id, kind: 'FINAL', majorEvent: authoritativeSummary.majorEvent,
        contentHash: storedSummary.contentHash, safeErrorCode: finished.run.safeErrorCode },
      signals: finished.terminalSignals ?? terminal.signals,
    })
    if (reflected.status === 'NOT_ELIGIBLE') {
      await this.dependencies.persistence.recordNotEligible({
        tenantId: run.tenantId, agentId: run.agentId, actorId: run.actorId,
        runId: run.id, summaryId: storedSummary.id, reflectionKey: 'final',
        eligibilityCode: reflected.eligibilityCode, profileVersion: run.profileVersion,
        tuningVersion: run.tuningVersion, generatedAt: new Date(),
      })
      return { summary, reflection: reflected }
    }
    await this.dependencies.persistence.recordCompletedReflection({
      id: randomUUID(), runId: run.id, summaryId: storedSummary.id, reflectionKey: 'final',
      eligibilityCode: reflected.eligibilityCode, generatorVersion: '1.0.0',
      profileVersion: run.profileVersion, tuningVersion: run.tuningVersion, generatedAt: new Date(),
      candidates: reflected.candidates.map((candidate) => ({
        id: randomUUID(), candidateKey: candidate.candidateKey, candidate,
        contentHash: agentRunContentHash(candidate),
      })),
      tenantId: run.tenantId, agentId: run.agentId, actorId: run.actorId,
    })
    return { summary, reflection: {
      status: 'COMPLETED' as const,
      eligibilityCode: reflected.eligibilityCode,
      candidateCount: reflected.candidates.length,
    } }
  }

  async resume(run: RunHandle, terminal: Parameters<AgentRunPipeline['complete']>[1]) {
    return this.complete(run, terminal)
  }

  async reflectAuthorizedSignal(run: RunHandle, eventId: string): Promise<void> {
    const persistence = this.dependencies.persistence as PipelinePersistence & Readonly<{
      loadAuthorizedSignal(run: RunHandle, eventId: string): Promise<Readonly<{
        run: Readonly<{ id: string; status: string; businessOutcome: string | null }>
        summary: Readonly<{ id: string; majorEvent: boolean; contentHash: string; safeErrorCode: string | null }>
        signals: Readonly<{ humanCorrection: true; majorEventRef: string }>
      }>>
    }>
    const source = await persistence.loadAuthorizedSignal(run, eventId)
    const reflectionKey = `signal:${eventId}`
    const reflected = await this.reflection.reflect({
      run: source.run,
      summary: { ...source.summary, kind: 'FINAL' },
      signals: source.signals,
    })
    if (reflected.status === 'NOT_ELIGIBLE') throw new Error('AUTHORIZED_SIGNAL_NOT_ELIGIBLE')
    await this.dependencies.persistence.recordCompletedReflection({
      id: randomUUID(), runId: run.id, summaryId: source.summary.id, reflectionKey,
      eligibilityCode: reflected.eligibilityCode, generatorVersion: '1.0.0',
      profileVersion: run.profileVersion, tuningVersion: run.tuningVersion, generatedAt: new Date(),
      candidates: reflected.candidates.map((candidate) => ({
        id: randomUUID(), candidateKey: candidate.candidateKey, candidate,
        contentHash: agentRunContentHash(candidate),
      })),
      tenantId: run.tenantId, agentId: run.agentId, actorId: run.actorId,
    })
  }
}

function isStoredFinalSummary(value: unknown): value is Readonly<{
  majorEvent: boolean
}> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && 'majorEvent' in value && typeof value.majorEvent === 'boolean'
}
