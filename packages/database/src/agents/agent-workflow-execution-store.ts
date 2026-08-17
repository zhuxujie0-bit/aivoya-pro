import { createHash, randomUUID } from 'node:crypto'

import { Prisma } from '../generated/prisma/client.js'

type Tx = Prisma.TransactionClient

export const AGENT_WORKFLOW_EXECUTION_ERROR_CODES = Object.freeze([
  'AGENT_WORKFLOW_EXECUTION_VALIDATION',
  'AGENT_WORKFLOW_EXECUTION_CONFLICT',
  'AGENT_WORKFLOW_RUN_ATTEMPT_MISMATCH',
  'AGENT_WORKFLOW_EXECUTION_NOT_FOUND',
  'AGENT_SKILL_EXECUTION_CONFLICT',
  'AGENT_EXECUTION_ARTIFACT_CONFLICT',
  'AGENT_WORKFLOW_EXECUTION_NOT_FINISHABLE',
] as const)

export type AgentWorkflowExecutionErrorCode =
  (typeof AGENT_WORKFLOW_EXECUTION_ERROR_CODES)[number]

export class AgentWorkflowExecutionStoreError extends Error {
  constructor(
    readonly code: AgentWorkflowExecutionErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'AgentWorkflowExecutionStoreError'
  }
}

function fail(code: AgentWorkflowExecutionErrorCode, message: string): never {
  throw new AgentWorkflowExecutionStoreError(code, message)
}

export interface AgentWorkflowRequestIdentity {
  readonly agentId: string
  readonly contractVersion: string
  readonly schemaVersion: string
  readonly productProfileVersion: string
  readonly productProfileFingerprint: string
  readonly asOf: Date
  readonly safeInputSnapshot: unknown
}

export interface AgentWorkflowExecutionContext {
  readonly tenantId: string
  readonly agentId: string
  readonly actorId: string
  readonly requestId: string
}

export interface AgentWorkflowExecutionDraft extends AgentWorkflowRequestIdentity {
  readonly executionId: string
  readonly runAttemptId: string
  readonly ownerAgentRunId: string
  readonly idempotencyScope: string
  readonly idempotencyKey: string
  readonly correlationId?: string
  readonly backgroundJobId: string
  readonly jobGeneration: number
  readonly jobAttemptNumber: number
  readonly startedAt: Date
}

export interface AgentSkillExecutionDraft {
  readonly skillExecutionId: string
  readonly workflowExecutionId: string
  readonly workflowRunAttemptId: string
  readonly parentSkillExecutionId?: string
  readonly skillId: string
  readonly skillVersion: string
  readonly attempt: number
  readonly safeInputSnapshot: unknown
  readonly startedAt: Date
}

export interface AgentExecutionEvidenceDraft {
  readonly evidenceId: string
  readonly referenceKind: string
  readonly sourceType: string
  readonly sourceId: string
  readonly claim: string
  readonly capturedAt: Date
  readonly observedAt?: Date
  readonly expiresAt?: Date
  readonly confidence: number
  readonly critical?: boolean
}

export interface AgentExecutionArtifactDraft {
  readonly artifactId: string
  readonly workflowExecutionId: string
  readonly workflowRunAttemptId: string
  readonly skillExecutionId?: string
  readonly parentArtifactId?: string
  readonly artifactKey: string
  readonly artifactType: string
  readonly artifactVersion: string
  readonly schemaVersion: string
  readonly status: string
  readonly canonicalJson: unknown
  readonly nativeFingerprint?: string
  readonly evidenceRefs: readonly AgentExecutionEvidenceDraft[]
}

export function canonicalWorkflowRequestHash(identity: AgentWorkflowRequestIdentity): string {
  validateBounded(identity.agentId, 'agentId', 120)
  validateBounded(identity.contractVersion, 'contractVersion', 128)
  validateBounded(identity.schemaVersion, 'schemaVersion', 128)
  validateBounded(identity.productProfileVersion, 'productProfileVersion', 128)
  validateHash(identity.productProfileFingerprint, 'productProfileFingerprint')
  assertDate(identity.asOf, 'asOf')
  assertJsonValue(identity.safeInputSnapshot, 'safeInputSnapshot')
  return sha256(stableStringify({
    agentId: identity.agentId,
    contractVersion: identity.contractVersion,
    schemaVersion: identity.schemaVersion,
    productProfileVersion: identity.productProfileVersion,
    productProfileFingerprint: identity.productProfileFingerprint,
    asOf: identity.asOf.toISOString(),
    safeInputSnapshot: identity.safeInputSnapshot,
  }))
}

export class AgentWorkflowExecutionStore {
  async startOrReplayWorkflow(
    tx: Tx,
    context: AgentWorkflowExecutionContext,
    draft: AgentWorkflowExecutionDraft,
  ): Promise<{
      replayed: boolean
      attemptReplayed: boolean
      executionId: string
      runAttemptId: string
    }> {
    validateContext(context)
    validateUuid(draft.executionId, 'executionId')
    validateUuid(draft.runAttemptId, 'runAttemptId')
    validateUuid(draft.ownerAgentRunId, 'ownerAgentRunId')
    validateUuid(draft.backgroundJobId, 'backgroundJobId')
    validateBounded(draft.idempotencyScope, 'idempotencyScope', 192)
    if (!/^[\x20-\x7e]{1,128}$/u.test(draft.idempotencyKey)) {
      fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', 'idempotencyKey must be printable ASCII')
    }
    if (draft.agentId !== context.agentId) {
      fail('AGENT_WORKFLOW_RUN_ATTEMPT_MISMATCH', 'draft Agent does not match trusted Agent context')
    }
    if (!Number.isInteger(draft.jobGeneration) || draft.jobGeneration < 0
      || !Number.isInteger(draft.jobAttemptNumber) || draft.jobAttemptNumber < 1) {
      fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', 'job generation and attempt must be valid')
    }
    assertDate(draft.startedAt, 'startedAt')
    assertDate(draft.asOf, 'asOf')
    if (draft.correlationId !== undefined) validateUuid(draft.correlationId, 'correlationId')

    const owner = await tx.agentRun.findFirst({ where: {
      id: draft.ownerAgentRunId,
      tenantId: context.tenantId,
    } })
    const claimedJob = await tx.backgroundJob.findFirst({ where: {
      id: draft.backgroundJobId,
      tenantId: context.tenantId,
      status: 'RUNNING',
      generation: draft.jobGeneration,
      attemptCount: draft.jobAttemptNumber,
      requestedById: context.actorId,
      requestId: context.requestId,
      correlationId: draft.correlationId ?? null,
    } })
    if (!owner || owner.status !== 'RUNNING' || owner.agentId !== context.agentId
      || owner.jobId !== draft.backgroundJobId
      || owner.jobGeneration !== draft.jobGeneration
      || owner.jobAttemptNumber !== draft.jobAttemptNumber
      || !claimedJob) {
      fail(
        'AGENT_WORKFLOW_RUN_ATTEMPT_MISMATCH',
        'Owner Run, Agent and current Background Job claim coordinates must match',
      )
    }

    const requestHash = canonicalWorkflowRequestHash(draft)
    const inputFingerprint = sha256(stableStringify(draft.safeInputSnapshot))
    const idempotencyKeyHash = sha256(draft.idempotencyKey)
    const replayLockKey = [
      context.tenantId,
      context.agentId,
      draft.idempotencyScope.trim(),
      idempotencyKeyHash,
    ].join(':')
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${replayLockKey}, 0))::text`
    const existing = await tx.agentWorkflowExecution.findUnique({ where: {
      tenantId_agentId_idempotencyScope_idempotencyKeyHash: {
        tenantId: context.tenantId,
        agentId: context.agentId,
        idempotencyScope: draft.idempotencyScope.trim(),
        idempotencyKeyHash,
      },
    } })
    if (existing) {
      if (existing.requestHash !== requestHash
        || existing.asOf.getTime() !== draft.asOf.getTime()
        || existing.actorId !== context.actorId
        || existing.requestId !== context.requestId
        || existing.backgroundJobId !== draft.backgroundJobId
        || (existing.correlationId ?? null) !== (draft.correlationId ?? null)) {
        fail('AGENT_WORKFLOW_EXECUTION_CONFLICT', 'idempotent replay changed authoritative input')
      }
      const bound = await tx.agentWorkflowRunAttempt.findUnique({ where: {
        tenantId_agentRunId: { tenantId: context.tenantId, agentRunId: draft.ownerAgentRunId },
      } })
      if (bound && bound.workflowExecutionId !== existing.id) {
        fail('AGENT_WORKFLOW_RUN_ATTEMPT_MISMATCH', 'Owner Run is bound to another workflow execution')
      }
      if (bound) return {
        replayed: true,
        attemptReplayed: true,
        executionId: existing.id,
        runAttemptId: bound.id,
      }
      const attempt = await this.createRunAttempt(tx, context, draft, existing.id)
      return {
        replayed: true,
        attemptReplayed: false,
        executionId: existing.id,
        runAttemptId: attempt.id,
      }
    }

    try {
      const execution = await tx.agentWorkflowExecution.create({ data: {
        id: draft.executionId,
        tenantId: context.tenantId,
        agentId: context.agentId,
        actorId: context.actorId,
        idempotencyScope: draft.idempotencyScope.trim(),
        idempotencyKeyHash,
        requestHash,
        inputFingerprint,
        safeInputSnapshot: draft.safeInputSnapshot as Prisma.InputJsonValue,
        contractVersion: draft.contractVersion.trim(),
        schemaVersion: draft.schemaVersion.trim(),
        productProfileVersion: draft.productProfileVersion.trim(),
        productProfileFingerprint: draft.productProfileFingerprint,
        asOf: draft.asOf,
        requestId: context.requestId,
        correlationId: draft.correlationId ?? null,
        backgroundJobId: draft.backgroundJobId,
        status: 'running',
        receivedAt: draft.startedAt,
      } })
      const attempt = await this.createRunAttempt(tx, context, draft, execution.id)
      return {
        replayed: false,
        attemptReplayed: false,
        executionId: execution.id,
        runAttemptId: attempt.id,
      }
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        fail('AGENT_WORKFLOW_EXECUTION_CONFLICT', 'workflow execution identity is already bound')
      }
      throw error
    }
  }

  async startOrReplaySkill(
    tx: Tx,
    context: AgentWorkflowExecutionContext,
    draft: AgentSkillExecutionDraft,
  ): Promise<{ replayed: boolean, skillExecutionId: string }> {
    validateContext(context)
    validateUuid(draft.skillExecutionId, 'skillExecutionId')
    validateUuid(draft.workflowExecutionId, 'workflowExecutionId')
    validateUuid(draft.workflowRunAttemptId, 'workflowRunAttemptId')
    if (draft.parentSkillExecutionId !== undefined) {
      validateUuid(draft.parentSkillExecutionId, 'parentSkillExecutionId')
    }
    validateBounded(draft.skillId, 'skillId', 160)
    validateBounded(draft.skillVersion, 'skillVersion', 128)
    if (!draft.skillId.startsWith(`${context.agentId}/`)) {
      fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', 'Skill does not belong to trusted Agent')
    }
    if (!Number.isInteger(draft.attempt) || draft.attempt < 1) {
      fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', 'Skill attempt must be positive')
    }
    assertJsonValue(draft.safeInputSnapshot, 'safeInputSnapshot')
    const inputFingerprint = sha256(stableStringify(draft.safeInputSnapshot))
    const existing = await tx.agentSkillExecution.findUnique({ where: {
      tenantId_workflowExecutionId_skillId_attempt: {
        tenantId: context.tenantId,
        workflowExecutionId: draft.workflowExecutionId,
        skillId: draft.skillId.trim(),
        attempt: draft.attempt,
      },
    } })
    if (existing) {
      if (existing.inputFingerprint !== inputFingerprint
        || existing.workflowRunAttemptId !== draft.workflowRunAttemptId
        || existing.skillVersion !== draft.skillVersion.trim()
        || (existing.parentSkillExecutionId ?? null) !== (draft.parentSkillExecutionId ?? null)) {
        fail('AGENT_SKILL_EXECUTION_CONFLICT', 'Skill replay changed authoritative input')
      }
      return { replayed: true, skillExecutionId: existing.id }
    }
    try {
      const created = await tx.agentSkillExecution.create({ data: {
        id: draft.skillExecutionId,
        tenantId: context.tenantId,
        workflowExecutionId: draft.workflowExecutionId,
        workflowRunAttemptId: draft.workflowRunAttemptId,
        parentSkillExecutionId: draft.parentSkillExecutionId ?? null,
        skillId: draft.skillId.trim(),
        skillVersion: draft.skillVersion.trim(),
        inputFingerprint,
        safeInputSnapshot: draft.safeInputSnapshot as Prisma.InputJsonValue,
        attempt: draft.attempt,
        status: 'running',
        startedAt: draft.startedAt,
      } })
      return { replayed: false, skillExecutionId: created.id }
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        fail('AGENT_SKILL_EXECUTION_CONFLICT', 'Skill execution identity is already bound')
      }
      throw error
    }
  }

  async appendArtifact(
    tx: Tx,
    context: AgentWorkflowExecutionContext,
    draft: AgentExecutionArtifactDraft,
  ): Promise<{ replayed: boolean, artifactId: string }> {
    validateContext(context)
    validateUuid(draft.artifactId, 'artifactId')
    validateUuid(draft.workflowExecutionId, 'workflowExecutionId')
    validateUuid(draft.workflowRunAttemptId, 'workflowRunAttemptId')
    if (draft.skillExecutionId !== undefined) validateUuid(draft.skillExecutionId, 'skillExecutionId')
    if (draft.parentArtifactId !== undefined) validateUuid(draft.parentArtifactId, 'parentArtifactId')
    for (const [label, value, max] of [
      ['artifactKey', draft.artifactKey, 160],
      ['artifactType', draft.artifactType, 96],
      ['artifactVersion', draft.artifactVersion, 128],
      ['schemaVersion', draft.schemaVersion, 128],
      ['status', draft.status, 32],
    ] as const) validateBounded(value, label, max)
    assertJsonValue(draft.canonicalJson, 'canonicalJson')
    const contentFingerprint = sha256(stableStringify(draft.canonicalJson))
    const normalizedEvidence = draft.evidenceRefs.map(normalizeEvidence)
    const existing = await tx.agentExecutionArtifact.findUnique({ where: {
      tenantId_workflowExecutionId_artifactKey_artifactVersion: {
        tenantId: context.tenantId,
        workflowExecutionId: draft.workflowExecutionId,
        artifactKey: draft.artifactKey.trim(),
        artifactVersion: draft.artifactVersion.trim(),
      },
    } })
    if (existing) {
      const storedEvidence = await tx.agentExecutionArtifactEvidence.findMany({
        where: { tenantId: context.tenantId, artifactId: existing.id },
        orderBy: { evidenceId: 'asc' },
      })
      if (existing.contentFingerprint !== contentFingerprint
        || existing.workflowRunAttemptId !== draft.workflowRunAttemptId
        || (existing.skillExecutionId ?? null) !== (draft.skillExecutionId ?? null)
        || (existing.parentArtifactId ?? null) !== (draft.parentArtifactId ?? null)
        || existing.artifactType !== draft.artifactType.trim()
        || existing.status !== draft.status.trim()
        || existing.schemaVersion !== draft.schemaVersion.trim()
        || (existing.nativeFingerprint ?? null) !== (draft.nativeFingerprint ?? null)
        || evidenceFingerprint(storedEvidence) !== evidenceFingerprint(normalizedEvidence)) {
        fail('AGENT_EXECUTION_ARTIFACT_CONFLICT', 'Artifact replay changed content or evidence')
      }
      return { replayed: true, artifactId: existing.id }
    }
    try {
      const created = await tx.agentExecutionArtifact.create({ data: {
        id: draft.artifactId,
        tenantId: context.tenantId,
        workflowExecutionId: draft.workflowExecutionId,
        workflowRunAttemptId: draft.workflowRunAttemptId,
        skillExecutionId: draft.skillExecutionId ?? null,
        parentArtifactId: draft.parentArtifactId ?? null,
        artifactKey: draft.artifactKey.trim(),
        artifactType: draft.artifactType.trim(),
        artifactVersion: draft.artifactVersion.trim(),
        schemaVersion: draft.schemaVersion.trim(),
        contentFingerprint,
        nativeFingerprint: draft.nativeFingerprint ?? null,
        status: draft.status.trim(),
        canonicalJson: draft.canonicalJson as Prisma.InputJsonValue,
      } })
      for (const evidence of normalizedEvidence) {
        await tx.agentExecutionArtifactEvidence.create({ data: {
          id: randomUUID(),
          tenantId: context.tenantId,
          artifactId: created.id,
          ...evidence,
        } })
      }
      return { replayed: false, artifactId: created.id }
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        fail('AGENT_EXECUTION_ARTIFACT_CONFLICT', 'Artifact or evidence identity is already bound')
      }
      throw error
    }
  }

  async finishSkill(tx: Tx, context: AgentWorkflowExecutionContext, input: Readonly<{
    workflowExecutionId: string
    skillExecutionId: string
    status: 'completed' | 'needs_review' | 'stopped' | 'failed'
    primaryArtifactId: string
    completedAt: Date
    durationMs?: number
    toolCalls?: number
    modelVersion?: string
    promptVersion?: string
    nextHandoffs?: readonly unknown[]
    safeError?: Readonly<Record<string, unknown>>
  }>) {
    validateContext(context)
    const result = await tx.agentSkillExecution.updateMany({
      where: {
        id: input.skillExecutionId,
        tenantId: context.tenantId,
        workflowExecutionId: input.workflowExecutionId,
        status: 'running',
      },
      data: {
        status: input.status,
        primaryArtifactId: input.primaryArtifactId,
        completedAt: input.completedAt,
        ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
        ...(input.toolCalls === undefined ? {} : { toolCalls: input.toolCalls }),
        ...(input.modelVersion === undefined ? {} : { modelVersion: input.modelVersion }),
        ...(input.promptVersion === undefined ? {} : { promptVersion: input.promptVersion }),
        nextHandoffs: (input.nextHandoffs ?? []) as Prisma.InputJsonValue,
        ...(input.safeError === undefined
          ? {}
          : { safeError: input.safeError as Prisma.InputJsonValue }),
      },
    })
    if (result.count !== 1) {
      fail('AGENT_WORKFLOW_EXECUTION_NOT_FINISHABLE', 'Skill is missing or already terminal')
    }
    return tx.agentSkillExecution.findUniqueOrThrow({ where: { id: input.skillExecutionId } })
  }

  async finishWorkflow(tx: Tx, context: AgentWorkflowExecutionContext, input: Readonly<{
    workflowExecutionId: string
    status: 'completed' | 'needs_review' | 'stopped' | 'failed'
    completedAt: Date
    safeError?: Readonly<Record<string, unknown>>
  }>) {
    validateContext(context)
    const result = await tx.agentWorkflowExecution.updateMany({
      where: {
        id: input.workflowExecutionId,
        tenantId: context.tenantId,
        agentId: context.agentId,
        status: 'running',
      },
      data: {
        status: input.status,
        completedAt: input.completedAt,
        ...(input.safeError === undefined
          ? {}
          : { safeError: input.safeError as Prisma.InputJsonValue }),
      },
    })
    if (result.count !== 1) {
      fail('AGENT_WORKFLOW_EXECUTION_NOT_FINISHABLE', 'Workflow is missing or already terminal')
    }
    return tx.agentWorkflowExecution.findUniqueOrThrow({ where: { id: input.workflowExecutionId } })
  }

  private createRunAttempt(
    tx: Tx,
    context: AgentWorkflowExecutionContext,
    draft: AgentWorkflowExecutionDraft,
    workflowExecutionId: string,
  ) {
    return tx.agentWorkflowRunAttempt.create({ data: {
      id: draft.runAttemptId,
      tenantId: context.tenantId,
      workflowExecutionId,
      agentRunId: draft.ownerAgentRunId,
      agentId: context.agentId,
      backgroundJobId: draft.backgroundJobId,
      jobGeneration: draft.jobGeneration,
      jobAttemptNumber: draft.jobAttemptNumber,
      startedAt: draft.startedAt,
    } })
  }
}

function normalizeEvidence(input: AgentExecutionEvidenceDraft) {
  validateBounded(input.evidenceId, 'evidenceId', 256)
  validateBounded(input.referenceKind, 'referenceKind', 32)
  validateBounded(input.sourceType, 'sourceType', 32)
  validateBounded(input.sourceId, 'sourceId', 256)
  validateBounded(input.claim, 'claim', 10_000)
  assertDate(input.capturedAt, 'capturedAt')
  if (input.observedAt !== undefined) assertDate(input.observedAt, 'observedAt')
  if (input.expiresAt !== undefined) assertDate(input.expiresAt, 'expiresAt')
  if (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1) {
    fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', 'evidence confidence must be between 0 and 1')
  }
  return {
    evidenceId: input.evidenceId.trim(),
    referenceKind: input.referenceKind.trim(),
    sourceType: input.sourceType.trim(),
    sourceId: input.sourceId.trim(),
    claim: input.claim.trim(),
    capturedAt: input.capturedAt,
    observedAt: input.observedAt ?? null,
    expiresAt: input.expiresAt ?? null,
    confidence: input.confidence,
    critical: input.critical ?? false,
  }
}

function evidenceFingerprint(input: readonly unknown[]): string {
  return sha256(stableStringify(input.map((entry) => {
    const value = entry as Record<string, unknown>
    return {
      evidenceId: value.evidenceId,
      referenceKind: value.referenceKind,
      sourceType: value.sourceType,
      sourceId: value.sourceId,
      claim: value.claim,
      capturedAt: dateString(value.capturedAt),
      observedAt: dateString(value.observedAt),
      expiresAt: dateString(value.expiresAt),
      confidence: value.confidence,
      critical: value.critical,
    }
  }).sort((left, right) => String(left.evidenceId).localeCompare(String(right.evidenceId)))))
}

function dateString(value: unknown): string | null {
  return value instanceof Date ? value.toISOString() : value === null || value === undefined
    ? null
    : new Date(String(value)).toISOString()
}

function validateContext(context: AgentWorkflowExecutionContext): void {
  validateUuid(context.tenantId, 'tenantId')
  validateUuid(context.actorId, 'actorId')
  validateBounded(context.agentId, 'agentId', 120)
  validateBounded(context.requestId, 'requestId', 64)
}

function validateUuid(value: string, label: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) {
    fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', `${label} must be a UUID`)
  }
}

function validateHash(value: string, label: string): void {
  if (!/^[0-9a-f]{64}$/u.test(value)) {
    fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', `${label} must be a lowercase SHA-256 digest`)
  }
}

function validateBounded(value: string, label: string, max: number): void {
  if (typeof value !== 'string' || value.trim().length < 1 || value.trim().length > max) {
    fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', `${label} must be 1-${max} characters`)
  }
}

function assertDate(value: Date, label: string): void {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', `${label} must be a valid Date`)
  }
}

function assertJsonValue(value: unknown, label: string, seen = new Set<object>()): void {
  if (value === null || typeof value === 'boolean') return
  if (typeof value === 'string') {
    if (value.includes('://') && value.includes('?')) {
      const query = value.slice(value.indexOf('?') + 1)
      if (query.split('&').some((pair) => SENSITIVE_QUERY_KEY_PATTERN.test(pair.split('=', 1)[0] ?? ''))) {
        fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', `${label} must not contain credential URLs`)
      }
    }
    return
  }
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return
    fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', `${label} must be JSON-safe`)
  }
  if (typeof value !== 'object' || seen.has(value)) {
    fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', `${label} must be JSON-safe`)
  }
  seen.add(value)
  if (Array.isArray(value)) {
    for (const child of value) assertJsonValue(child, label, seen)
    return
  }
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    fail('AGENT_WORKFLOW_EXECUTION_VALIDATION', `${label} must be JSON-safe`)
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      fail(
        'AGENT_WORKFLOW_EXECUTION_VALIDATION',
        `${label} must not contain credentials, prompts or provider payloads`,
      )
    }
    assertJsonValue(child, label, seen)
  }
}

const SENSITIVE_KEY_PATTERN = /^(api[-_]?key|access[-_]?token|refresh[-_]?token|session[-_]?token|private[-_]?key|authorization|cookie|password|secret|credentials?|prompt|system[-_]?prompt|provider[-_]?payload|provider[-_]?response)$/iu
const SENSITIVE_QUERY_KEY_PATTERN = /^(api[-_]?key|access[-_]?token|refresh[-_]?token|private[-_]?key|token|secret|password|key|credential|credentials|sig|signature)$/iu

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function isUniqueViolation(error: unknown): error is { code: 'P2002' } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}
