import {
  parsePreparedAgentExecutionForScope,
  PortablePreparedResultValidationError,
  portableArtifactStorageId,
  type PortableAgentModule,
  type PortableReadPorts,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'
import type { AgentSkillId, AgentSkillInput } from '@aivoya/contracts'

import type { DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import {
  AgentWorkflowExecutionStore,
  type AgentExecutionEvidenceDraft,
  type AgentWorkflowExecutionContext,
} from './agent-workflow-execution-store.js'

type Tx = Prisma.TransactionClient

export const PORTABLE_AGENT_EXECUTION_STORE_ERROR_CODES = Object.freeze([
  'PORTABLE_EXECUTION_VALIDATION',
  'PORTABLE_EXECUTION_CLAIM_MISMATCH',
  'PORTABLE_EXECUTION_OWNER_RUN_MISMATCH',
  'PORTABLE_EXECUTION_PREPARED_INVALID',
  'PORTABLE_EXECUTION_DOMAIN_HOOK_MISSING',
  'PORTABLE_EXECUTION_REPLAY_INCOMPLETE',
] as const)

export type PortableAgentExecutionStoreErrorCode =
  (typeof PORTABLE_AGENT_EXECUTION_STORE_ERROR_CODES)[number]

export class PortableAgentExecutionStoreError extends Error {
  constructor(readonly code: PortableAgentExecutionStoreErrorCode, message: string = code) {
    super(message)
    this.name = 'PortableAgentExecutionStoreError'
  }
}

function fail(code: PortableAgentExecutionStoreErrorCode, message: string = code): never {
  throw new PortableAgentExecutionStoreError(code, message)
}

export type PortableJobClaim = Readonly<{
  tenantId: string
  jobId: string
  generation: number
  attemptNumber: number
}>

export type PortableClaimedExecution = Readonly<{
  claim: PortableJobClaim
  ownerAgentRunId: string
  workflowExecutionId: string
  workflowRunAttemptId: string
  skillExecutionId: string
  primaryArtifactId: string
  skillAttempt: number
  idempotencyScope: string
  idempotencyKey: string
  contractVersion: string
  schemaVersion: string
  productProfileVersion: string
  productProfileFingerprint: string
  asOf: Date
  safeInputSnapshot: unknown
  startedAt: Date
  completedAt: Date
}>

export interface PortableAgentExecutionAdapter<TDomain = unknown> {
  reconstructInput(snapshot: unknown, identity: Readonly<{
    agentRunId: string
    skillRunId: string
  }>): AgentSkillInput
  resolveSkillId(input: AgentSkillInput): AgentSkillId
  buildReadPorts(tx: Tx, context: AgentWorkflowExecutionContext, input: AgentSkillInput): Promise<PortableReadPorts>
  validatePrepared?(
    context: AgentWorkflowExecutionContext,
    input: AgentSkillInput,
    prepared: PreparedAgentExecution,
  ): void | Promise<void>
  commitDomainMutations?(
    tx: Tx,
    context: AgentWorkflowExecutionContext,
    input: AgentSkillInput,
    prepared: PreparedAgentExecution,
  ): Promise<TDomain | undefined>
}

type WorkflowStore = Pick<AgentWorkflowExecutionStore,
  | 'startOrReplayWorkflow'
  | 'startOrReplaySkill'
  | 'appendArtifact'
  | 'finishSkill'
  | 'finishWorkflow'
>

export type PortableClaimedExecutionOutcome<TDomain = unknown> = Readonly<{
  replayed: boolean
  workflowExecutionId: string
  workflowRunAttemptId: string
  status: 'completed' | 'needs_review' | 'stopped' | 'failed'
  primaryArtifactId: string
  artifactIds: Readonly<Record<string, string>>
  safeError?: Readonly<{ code: string, message: string }>
  domain?: TDomain
}>

export class PortableAgentExecutionStore<TDomain = unknown> {
  private readonly workflows: WorkflowStore

  constructor(private readonly options: Readonly<{
    prisma: DatabaseClient
    module: PortableAgentModule
    adapter: PortableAgentExecutionAdapter<TDomain>
    workflows?: WorkflowStore
  }>) {
    this.workflows = options.workflows ?? new AgentWorkflowExecutionStore()
  }

  executeClaimed(execution: PortableClaimedExecution): Promise<PortableClaimedExecutionOutcome<TDomain>> {
    validateExecution(execution)
    return this.options.prisma.$transaction(async (tx) => {
      // The claimed tenant is used only to narrow forced RLS. Actor/request/Agent
      // authority is still derived from the persisted BackgroundJob below.
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${execution.claim.tenantId}, true)`
      const trusted = await loadTrustedClaim(tx, execution.claim)
      const context: AgentWorkflowExecutionContext = {
        tenantId: trusted.tenantId,
        actorId: trusted.actorId,
        requestId: trusted.requestId,
        agentId: this.options.module.agentId,
      }
      await installTrustedScope(tx, context)
      const owner = await tx.agentRun.findFirst({ where: {
        id: execution.ownerAgentRunId,
        tenantId: trusted.tenantId,
        agentId: this.options.module.agentId,
        status: 'RUNNING',
        jobId: execution.claim.jobId,
        jobGeneration: execution.claim.generation,
        jobAttemptNumber: execution.claim.attemptNumber,
      } })
      if (!owner) fail('PORTABLE_EXECUTION_OWNER_RUN_MISMATCH')

      const workflow = await this.workflows.startOrReplayWorkflow(tx, context, {
        executionId: execution.workflowExecutionId,
        runAttemptId: execution.workflowRunAttemptId,
        ownerAgentRunId: execution.ownerAgentRunId,
        agentId: this.options.module.agentId,
        idempotencyScope: execution.idempotencyScope,
        idempotencyKey: execution.idempotencyKey,
        contractVersion: execution.contractVersion,
        schemaVersion: execution.schemaVersion,
        productProfileVersion: execution.productProfileVersion,
        productProfileFingerprint: execution.productProfileFingerprint,
        asOf: execution.asOf,
        safeInputSnapshot: execution.safeInputSnapshot,
        ...(trusted.correlationId ? { correlationId: trusted.correlationId } : {}),
        backgroundJobId: execution.claim.jobId,
        jobGeneration: execution.claim.generation,
        jobAttemptNumber: execution.claim.attemptNumber,
        startedAt: execution.startedAt,
      })
      const input = this.options.adapter.reconstructInput(execution.safeInputSnapshot, {
        agentRunId: execution.ownerAgentRunId,
        skillRunId: execution.skillExecutionId,
      })
      const skillId = this.options.adapter.resolveSkillId(input)
      validateInputScope(input, trusted, this.options.module, execution, skillId)
      if (workflow.replayed) {
        const terminal = await tx.agentWorkflowExecution.findUniqueOrThrow({
          where: { id: workflow.executionId }, select: { status: true, safeError: true },
        })
        if (terminal.status !== 'running') {
          return this.loadTerminalReplay(tx, workflow, terminal.status, terminal.safeError, skillId)
        }
      }
      const skill = await this.workflows.startOrReplaySkill(tx, context, {
        skillExecutionId: execution.skillExecutionId,
        workflowExecutionId: workflow.executionId,
        workflowRunAttemptId: workflow.runAttemptId,
        skillId,
        skillVersion: this.options.module.moduleVersion,
        attempt: execution.skillAttempt,
        safeInputSnapshot: input,
        startedAt: execution.startedAt,
      })
      const ports = await this.options.adapter.buildReadPorts(tx, context, input)
      const rawPrepared = await this.options.module.prepare(
        structuredClone(input.context),
        structuredClone(input),
        ports,
        Object.freeze({ agentId: this.options.module.agentId, skillId }),
      )
      let prepared: PreparedAgentExecution
      try {
        prepared = parsePreparedAgentExecutionForScope(rawPrepared, { tenantId: trusted.tenantId, skillId })
      } catch (error) {
        if (error instanceof PortablePreparedResultValidationError) {
          fail('PORTABLE_EXECUTION_PREPARED_INVALID', error.message)
        }
        throw error
      }
      await this.options.adapter.validatePrepared?.(context, input, prepared)

      await tx.$queryRaw`SELECT id FROM background_jobs WHERE id = ${execution.claim.jobId}::uuid FOR UPDATE`
      const fenced = await loadTrustedClaim(tx, execution.claim)
      if (!sameTrustedClaim(fenced, trusted)) fail('PORTABLE_EXECUTION_CLAIM_MISMATCH')

      if (prepared.domainMutations.length > 0 && !this.options.adapter.commitDomainMutations) {
        fail('PORTABLE_EXECUTION_DOMAIN_HOOK_MISSING')
      }
      const domain = prepared.domainMutations.length > 0
        ? await this.options.adapter.commitDomainMutations!(tx, context, input, prepared)
        : undefined
      const evidenceRefs = prepared.result.evidenceRefs.map(toEvidenceDraft)
      const primary = await this.workflows.appendArtifact(tx, context, {
        artifactId: execution.primaryArtifactId,
        workflowExecutionId: workflow.executionId,
        workflowRunAttemptId: workflow.runAttemptId,
        skillExecutionId: skill.skillExecutionId,
        artifactKey: 'primary-result',
        artifactType: 'agent-skill-result',
        artifactVersion: `${this.options.module.moduleVersion}:${execution.skillAttempt}`,
        schemaVersion: execution.schemaVersion,
        status: 'final',
        canonicalJson: {
          ...prepared.result,
        },
        evidenceRefs,
      })
      const artifactIds: Record<string, string> = {}
      const projections = new Map(prepared.evidenceProjections.map((ref) => [ref.id, ref]))
      for (const artifact of prepared.artifacts) {
        const appended = await this.workflows.appendArtifact(tx, context, {
          artifactId: portableArtifactStorageId({
            tenantId: trusted.tenantId,
            agentRunId: workflow.executionId,
            artifactKey: artifact.artifactId,
            artifactVersion: artifact.version,
          }),
          workflowExecutionId: workflow.executionId,
          workflowRunAttemptId: workflow.runAttemptId,
          skillExecutionId: skill.skillExecutionId,
          parentArtifactId: primary.artifactId,
          artifactKey: artifact.artifactId,
          artifactType: artifact.artifactType,
          artifactVersion: artifact.version,
          schemaVersion: artifact.schemaVersion,
          status: 'final',
          canonicalJson: artifact.canonicalJson,
          nativeFingerprint: artifact.fingerprint,
          evidenceRefs: artifact.evidenceIds.map((id) => {
            const ref = projections.get(id)
            if (!ref) fail('PORTABLE_EXECUTION_PREPARED_INVALID', 'Artifact evidence closure is incomplete')
            return toEvidenceDraft(ref)
          }),
        })
        artifactIds[artifact.artifactId] = appended.artifactId
      }
      await this.workflows.finishSkill(tx, context, {
        workflowExecutionId: workflow.executionId,
        skillExecutionId: skill.skillExecutionId,
        status: prepared.result.status,
        primaryArtifactId: primary.artifactId,
        completedAt: execution.completedAt,
        durationMs: prepared.result.telemetry.durationMs,
        toolCalls: prepared.result.telemetry.toolCalls,
        modelVersion: prepared.result.telemetry.modelVersion,
        promptVersion: prepared.result.telemetry.promptVersion,
        nextHandoffs: prepared.result.nextHandoffs,
        ...(prepared.result.error ? { safeError: prepared.result.error } : {}),
      })
      await this.workflows.finishWorkflow(tx, context, {
        workflowExecutionId: workflow.executionId,
        status: prepared.result.status,
        completedAt: execution.completedAt,
        ...(prepared.result.error ? { safeError: prepared.result.error } : {}),
      })
      return {
        replayed: false,
        workflowExecutionId: workflow.executionId,
        workflowRunAttemptId: workflow.runAttemptId,
        status: prepared.result.status,
        primaryArtifactId: primary.artifactId,
        artifactIds: Object.freeze(artifactIds),
        ...(prepared.result.error ? { safeError: {
          code: prepared.result.error.code,
          message: prepared.result.error.message,
        } } : {}),
        ...(domain === undefined ? {} : { domain }),
      }
    })
  }

  private async loadTerminalReplay(
    tx: Tx,
    workflow: { executionId: string, runAttemptId: string },
    status: string,
    storedSafeError: Prisma.JsonValue | null,
    skillId: AgentSkillId,
  ): Promise<PortableClaimedExecutionOutcome<TDomain>> {
    if (!isTerminalStatus(status)) fail('PORTABLE_EXECUTION_REPLAY_INCOMPLETE')
    const skill = await tx.agentSkillExecution.findFirst({
      where: { workflowExecutionId: workflow.executionId, skillId, status },
      orderBy: { attempt: 'desc' }, select: { primaryArtifactId: true },
    })
    if (!skill?.primaryArtifactId) fail('PORTABLE_EXECUTION_REPLAY_INCOMPLETE')
    return { replayed: true, workflowExecutionId: workflow.executionId,
      workflowRunAttemptId: workflow.runAttemptId, status,
      primaryArtifactId: skill.primaryArtifactId, artifactIds: Object.freeze({}),
      ...(storedSafeErrorValue(storedSafeError) ? { safeError: storedSafeErrorValue(storedSafeError)! } : {}) }
  }
}

async function loadTrustedClaim(tx: Tx, claim: PortableJobClaim) {
  const job = await tx.backgroundJob.findUnique({ where: { id: claim.jobId }, select: {
    id: true, tenantId: true, generation: true, attemptCount: true, status: true,
    requestedById: true, requestId: true, correlationId: true,
  } })
  if (!job || job.tenantId !== claim.tenantId || job.generation !== claim.generation
    || job.attemptCount !== claim.attemptNumber || job.status !== 'RUNNING') {
    fail('PORTABLE_EXECUTION_CLAIM_MISMATCH')
  }
  return { tenantId: job.tenantId, actorId: job.requestedById, requestId: job.requestId,
    correlationId: job.correlationId }
}

async function installTrustedScope(tx: Tx, context: AgentWorkflowExecutionContext): Promise<void> {
  await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
  await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
  await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
  await tx.$queryRaw`SELECT set_config('app.agent_id', ${context.agentId}, true)`
}

function validateInputScope(
  input: AgentSkillInput,
  trusted: { tenantId: string, actorId: string },
  module: PortableAgentModule,
  execution: PortableClaimedExecution,
  skillId: AgentSkillId,
): void {
  if (input.context.tenantId !== trusted.tenantId || input.context.actorId !== trusted.actorId
    || input.context.agentId !== module.agentId || input.context.agentRunId !== execution.ownerAgentRunId
    || input.context.skillRunId !== execution.skillExecutionId || !module.skillIds.includes(skillId)) {
    fail('PORTABLE_EXECUTION_VALIDATION', 'Portable input identity is outside the trusted execution scope')
  }
}

function validateExecution(execution: PortableClaimedExecution): void {
  for (const value of [execution.claim.tenantId, execution.claim.jobId, execution.ownerAgentRunId,
    execution.workflowExecutionId, execution.workflowRunAttemptId, execution.skillExecutionId,
    execution.primaryArtifactId]) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) {
      fail('PORTABLE_EXECUTION_VALIDATION', 'Portable execution identities must be UUIDs')
    }
  }
  if (!Number.isInteger(execution.claim.generation) || execution.claim.generation < 0
    || !Number.isInteger(execution.claim.attemptNumber) || execution.claim.attemptNumber < 1
    || !Number.isInteger(execution.skillAttempt) || execution.skillAttempt < 1) {
    fail('PORTABLE_EXECUTION_VALIDATION', 'Portable attempt coordinates are invalid')
  }
}

function toEvidenceDraft(ref: PreparedAgentExecution['evidenceProjections'][number]): AgentExecutionEvidenceDraft {
  return { evidenceId: ref.id, referenceKind: ref.referenceKind, sourceType: ref.sourceType,
    sourceId: ref.sourceId, claim: ref.claim, capturedAt: new Date(ref.capturedAt),
    ...(ref.observedAt ? { observedAt: new Date(ref.observedAt) } : {}),
    ...(ref.expiresAt ? { expiresAt: new Date(ref.expiresAt) } : {}),
    confidence: ref.confidence, ...(ref.critical === undefined ? {} : { critical: ref.critical }) }
}

function sameTrustedClaim(
  left: { tenantId: string, actorId: string, requestId: string, correlationId: string | null },
  right: { tenantId: string, actorId: string, requestId: string, correlationId: string | null },
): boolean {
  return left.tenantId === right.tenantId && left.actorId === right.actorId
    && left.requestId === right.requestId && left.correlationId === right.correlationId
}

function isTerminalStatus(value: string): value is PortableClaimedExecutionOutcome['status'] {
  return ['completed', 'needs_review', 'stopped', 'failed'].includes(value)
}

function storedSafeErrorValue(value: Prisma.JsonValue | null): { code: string, message: string } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return typeof value.code === 'string' && typeof value.message === 'string'
    ? { code: value.code, message: value.message }
    : null
}
